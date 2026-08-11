import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import { AIChangelogGenerator } from '@entro314labs/ai-changelog-generator'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'
import { StatusService } from '../services/StatusService.js'
import { discoverGitRepositories, getActiveRepository } from '../utils/gitDiscovery.js'
import { getNonce } from '../utils/nonce.js'

const SEMVER_INPUT_PATTERN = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

type CommitLike = {
  breaking?: boolean
  breakingChanges?: string[]
  message?: string
  type?: string
}

type GeneratedChangelogResult = {
  changelog?: string
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function getGeneratedChangelog(result: unknown): string | null {
  if (typeof result !== 'object' || result === null) {
    return null
  }

  const maybeResult = result as GeneratedChangelogResult
  return typeof maybeResult.changelog === 'string' ? maybeResult.changelog : null
}

function normalizeCommitList(result: unknown): CommitLike[] {
  if (Array.isArray(result)) {
    return result.filter((item): item is CommitLike => typeof item === 'object' && item !== null)
  }

  if (typeof result !== 'object' || result === null) {
    return []
  }

  const maybeRecord = result as { changes?: unknown; commits?: unknown }
  const nested = Array.isArray(maybeRecord.changes)
    ? maybeRecord.changes
    : Array.isArray(maybeRecord.commits)
      ? maybeRecord.commits
      : []

  return nested.filter((item): item is CommitLike => typeof item === 'object' && item !== null)
}

function readVersionFromPackageJson(packageJsonPath: string): string | null {
  if (!existsSync(packageJsonPath)) {
    return null
  }

  try {
    const parsed = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { version?: unknown }
    if (typeof parsed.version !== 'string' || parsed.version.length === 0) {
      return null
    }

    return parsed.version.startsWith('v') ? parsed.version : `v${parsed.version}`
  } catch {
    return null
  }
}

export class ReleaseSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ai-changelog-release-view'
  private _view?: vscode.WebviewView
  private _cachedHtml?: string
  private _lastRefreshTime: number = 0

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _configManager: ExtensionConfigurationManager
  ) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    }

    // Use cached HTML if available - don't regenerate on collapse/expand
    if (this._cachedHtml) {
      webviewView.webview.html = this._cachedHtml
      StatusService.log('[ReleaseView] Using cached HTML', true)
    } else {
      this._cachedHtml = this._getHtmlForWebview(webviewView.webview)
      webviewView.webview.html = this._cachedHtml
      this._lastRefreshTime = Date.now()
      StatusService.log('[ReleaseView] Generated new HTML', true)

      // Only refresh data on initial load
      setTimeout(() => this.refresh(), 1000)
    }

    webviewView.webview.onDidReceiveMessage(async (data) => {
      switch (data.type) {
        case 'refresh':
          await this.refresh()
          break
        case 'generate':
          await this.generateChangelog()
          break
      }
    })
  }

  public async refresh() {
    if (!this._view) {
      return
    }

    StatusService.log('[ReleaseView] Starting refresh...', true)

    try {
      const rootPath = await this.getGitRepository()
      if (!rootPath) {
        StatusService.log('[ReleaseView] No workspace folder', true)
        this._view.webview.postMessage({
          type: 'error',
          message: 'No workspace folder open. Please open a git repository.',
        })
        return
      }

      StatusService.log(`[ReleaseView] Repository: ${rootPath}`, true)

      // Get tags directly from git so refresh is independent from analysis payload shape.
      let tags: string[] = []
      try {
        StatusService.log('[ReleaseView] Reading git tags...', true)
        tags = this.getAllGitTags(rootPath)
        StatusService.log(`[ReleaseView] Found ${tags.length} tags`, true)
      } catch (error) {
        // No tags yet - that's okay
        StatusService.log(`[ReleaseView] No tags: ${getErrorMessage(error)}`, true)
      }

      StatusService.log(`[ReleaseView] Posting ${tags.length} tags`, true)
      this._view.webview.postMessage({ type: 'update', tags })
    } catch (error) {
      const message = getErrorMessage(error)
      StatusService.log(`[ReleaseView] ERROR: ${message}`, true)
      console.error('Error refreshing release view:', error)
      this._view.webview.postMessage({
        type: 'error',
        message: `Failed to refresh: ${message}`,
      })
    }
  }

  /**
   * Get the current workspace folder, handling multi-root workspaces
   */
  private getWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
    const workspaceFolders = vscode.workspace.workspaceFolders
    if (!workspaceFolders || workspaceFolders.length === 0) {
      return undefined
    }

    // If there's an active text editor, use its workspace folder
    if (vscode.window.activeTextEditor) {
      const activeFolder = vscode.workspace.getWorkspaceFolder(
        vscode.window.activeTextEditor.document.uri
      )
      if (activeFolder) {
        return activeFolder
      }
    }

    // Default to first workspace folder
    return workspaceFolders[0]
  }

  private async generateChangelog() {
    const rootPath = await this.getGitRepository()
    if (!rootPath) {
      vscode.window.showErrorMessage('No workspace folder open')
      return
    }

    try {
      // Ensure configuration is initialized
      if (!this._configManager.isInitialized()) {
        await this._configManager.initialize()
      }

      // Export configuration object (includes credentials from secure sources)
      const config = await this._configManager.exportForCoreLibrary()

      // Create AI Changelog Generator
      const generator = new AIChangelogGenerator({
        repositoryPath: rootPath,
        silent: true,
        config, // Pass config object directly - no temp files!
      })

      const latestTag = this.getLatestGitTag(rootPath)

      // Analyze only commits not already represented by the latest release.
      StatusService.log('[ReleaseView] Analyzing commits for version suggestion...', true)
      const recentCommits = await generator.analyzeRepository({
        type: 'commits',
        limit: 50,
        since: latestTag || undefined,
      })

      // With the range filter now actually applied, an empty result means there is
      // genuinely nothing new since the last tag. Suggesting a default patch bump
      // here would produce an empty release entry and a duplicate version.
      if (!recentCommits?.commits?.length) {
        vscode.window.showInformationMessage(
          latestTag
            ? `No commits since ${latestTag} - there is nothing to release yet.`
            : 'No commits found - there is nothing to release yet.'
        )
        return
      }

      // Calculate suggested version based on semantic versioning rules
      const currentVersion = await this.getCurrentVersion(rootPath)
      const suggestedVersion = this.calculateNextVersion(currentVersion, recentCommits)

      StatusService.log(
        `[ReleaseView] Current: ${currentVersion}, Suggested: ${suggestedVersion}`,
        true
      )

      const version = await vscode.window.showInputBox({
        prompt: `Enter release version (suggested: ${suggestedVersion} based on commit analysis)`,
        placeHolder: suggestedVersion,
        value: suggestedVersion,
        valueSelection: undefined,
        validateInput: (value) => {
          if (!value || value.trim() === '') {
            return 'Version is required'
          }

          if (!SEMVER_INPUT_PATTERN.test(value.trim())) {
            return 'Please use semantic versioning format (e.g., v1.0.1 or 1.0.1)'
          }

          return null
        },
      })

      if (!version) return
      const normalizedVersion = version.trim()

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Generating Changelog for ${normalizedVersion}...`,
          cancellable: false,
        },
        async () => {
          try {
            // The release view maintains CHANGELOG.md, a Markdown artifact whose
            // merge semantics (single H1, replace duplicate version section) only
            // make sense for Markdown, so `format` is pinned here rather than taken
            // from aiChangelog.outputFormat — that setting governs CLI/MCP output.
            const result = await generator.generateChangelog(normalizedVersion, latestTag, {
              format: 'markdown',
              analysisMode: config.DEFAULT_ANALYSIS_MODE,
              includeAttribution: config.INCLUDE_ATTRIBUTION,
            })
            const changelog = getGeneratedChangelog(result)

            if (changelog) {
              // Write changelog to file
              const changelogPath = path.join(rootPath, 'CHANGELOG.md')

              // Append or create changelog
              let existingContent = ''
              if (existsSync(changelogPath)) {
                existingContent = readFileSync(changelogPath, 'utf8')
              }

              // Merge while preserving a single top-level header and replacing duplicate versions.
              const newContent = this.mergeChangelogContent(
                existingContent,
                changelog,
                normalizedVersion
              )
              writeFileSync(changelogPath, newContent, 'utf8')

              StatusService.log(`[ReleaseView] Changelog written to ${changelogPath}`, true)

              const action = await vscode.window.showInformationMessage(
                `Changelog generated for ${normalizedVersion}. Commit it before creating the release tag.`,
                'Open File',
                'Open Source Control'
              )

              if (action === 'Open File') {
                const doc = await vscode.workspace.openTextDocument(changelogPath)
                await vscode.window.showTextDocument(doc)
              } else if (action === 'Open Source Control') {
                await vscode.commands.executeCommand('workbench.view.scm')
              }
            } else {
              vscode.window.showWarningMessage('No changelog content generated')
            }
          } catch (error) {
            const message = getErrorMessage(error)
            StatusService.log(`[ReleaseView] Error: ${message}`, true)
            vscode.window.showErrorMessage(`Failed to generate changelog: ${message}`)
          }
        }
      )
      // Refresh the view
      setTimeout(() => this.refresh(), 500)
    } catch (error) {
      const message = getErrorMessage(error)
      console.error('Changelog generation failed:', error)
      vscode.window.showErrorMessage(`Failed to generate changelog: ${message}`)
    }
  }

  private async getGitRepository(): Promise<string | undefined> {
    const workspaceFolder = this.getWorkspaceFolder()
    if (!workspaceFolder) {
      return undefined
    }

    const repositories = await discoverGitRepositories(workspaceFolder)
    if (repositories.length === 0) {
      return workspaceFolder.uri.fsPath
    }

    const activeRepo = getActiveRepository(repositories)
    return activeRepo?.path || repositories[0].path
  }

  /**
   * Get current version from git tags or package.json
   */
  private async getCurrentVersion(rootPath: string): Promise<string> {
    try {
      const latestTag = this.getLatestGitTag(rootPath)

      if (latestTag) {
        return latestTag
      }
    } catch {
      // No tags yet, try package.json
    }

    const packageVersion = readVersionFromPackageJson(path.join(rootPath, 'package.json'))
    if (packageVersion) {
      return packageVersion
    }

    return 'v0.0.0'
  }

  private getLatestGitTag(rootPath: string): string | null {
    try {
      return execFileSync('git', ['describe', '--tags', '--abbrev=0'], {
        cwd: rootPath,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch {
      return null
    }
  }

  private getAllGitTags(rootPath: string): string[] {
    try {
      const output = execFileSync('git', ['tag', '--sort=-version:refname'], {
        cwd: rootPath,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      return output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    } catch {
      return []
    }
  }

  private mergeChangelogContent(
    existingContent: string,
    generatedContent: string,
    version: string
  ): string {
    if (!existingContent.trim()) {
      return generatedContent
    }

    const existingBody = this.stripTopLevelHeader(existingContent)
    const incomingBody = this.stripTopLevelHeader(generatedContent)
    const mergedBody = this.upsertVersionSection(existingBody, incomingBody, version)

    return `# Changelog\n\n${mergedBody.trim()}\n`
  }

  private stripTopLevelHeader(content: string): string {
    const normalized = content.replace(/\r\n/g, '\n').trim()
    if (!normalized.startsWith('# Changelog')) {
      return normalized
    }

    const lines = normalized.split('\n')
    const firstSectionIndex = lines.findIndex((line, index) => index > 0 && line.startsWith('## '))
    if (firstSectionIndex === -1) {
      return lines.slice(1).join('\n').trim()
    }
    return lines.slice(firstSectionIndex).join('\n').trim()
  }

  private upsertVersionSection(
    existingBody: string,
    incomingBody: string,
    version: string
  ): string {
    const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const versionHeaderRegex = new RegExp(`^##\\s+\\[?${escapedVersion}\\]?\\b[^\\n]*`, 'm')
    const existingMatch = versionHeaderRegex.exec(existingBody)

    if (!existingMatch) {
      return `${incomingBody.trim()}\n\n${existingBody.trim()}`.trim()
    }

    const sectionStart = existingMatch.index
    const remaining = existingBody.slice(sectionStart + existingMatch[0].length)
    const nextSectionOffset = remaining.search(/\n##\s+/)
    const sectionEnd =
      nextSectionOffset === -1
        ? existingBody.length
        : sectionStart + existingMatch[0].length + nextSectionOffset + 1

    const before = existingBody.slice(0, sectionStart).trimEnd()
    const after = existingBody.slice(sectionEnd).trimStart()

    return `${before}${before ? '\n\n' : ''}${incomingBody.trim()}${after ? '\n\n' + after : ''}`.trim()
  }

  /**
   * Calculate next semantic version based on commit types
   * - feat = minor bump (0.1.0 -> 0.2.0)
   * - fix = patch bump (0.1.0 -> 0.1.1)
   * - breaking = major bump (0.1.0 -> 1.0.0)
   */
  private calculateNextVersion(currentVersion: string, commits: unknown): string {
    // Parse current version
    const versionMatch = currentVersion.match(/v?(\d+)\.(\d+)\.(\d+)/)
    if (!versionMatch) {
      return 'v0.1.0'
    }

    let [, major, minor, patch] = versionMatch.map(Number)
    const commitArray = normalizeCommitList(commits)

    if (!Array.isArray(commitArray) || commitArray.length === 0) {
      // Default to patch bump if no commits to analyze
      patch++
      return `v${major}.${minor}.${patch}`
    }

    // Analyze commits for version bump type
    const hasBreaking = commitArray.some(
      (commit) =>
        commit.breaking ||
        (commit.breakingChanges?.length ?? 0) > 0 ||
        commit.message?.includes('BREAKING CHANGE')
    )

    const hasFeat = commitArray.some(
      (commit) =>
        commit.type === 'feat' ||
        commit.message?.startsWith('feat:') ||
        commit.message?.startsWith('feat(')
    )

    const hasFix = commitArray.some(
      (commit) =>
        commit.type === 'fix' ||
        commit.message?.startsWith('fix:') ||
        commit.message?.startsWith('fix(')
    )

    StatusService.log(
      `[ReleaseView] Version analysis: breaking=${hasBreaking}, feat=${hasFeat}, fix=${hasFix}`,
      true
    )

    if (hasBreaking) {
      // Major version bump
      major++
      minor = 0
      patch = 0
    } else if (hasFeat) {
      // Minor version bump
      minor++
      patch = 0
    } else if (hasFix) {
      // Patch version bump
      patch++
    } else {
      // No significant changes, suggest patch bump
      patch++
    }

    return `v${major}.${minor}.${patch}`
  }

  private _getHtmlForWebview(webview: vscode.Webview) {
    const nonce = getNonce()
    return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource} https://microsoft.github.io;">
				<title>Release Manager</title>
                <style>
                    @font-face {
                      font-family: 'codicon';
                      src: url('https://microsoft.github.io/vscode-codicons/dist/codicon.ttf') format('truetype');
                    }
                    .codicon {
                      font-family: 'codicon';
                      font-size: inherit;
                      display: inline-block;
                      text-decoration: none;
                      text-rendering: auto;
                      text-align: center;
                      -webkit-font-smoothing: antialiased;
                    }
                    .codicon-tag:before { content: '\\eb70'; }
                    .codicon-refresh:before { content: '\\eb37'; }
                    .codicon-rocket:before { content: '\\eb44'; }
                    * { margin: 0; padding: 0; box-sizing: border-box; }
                    body {
                        font-family: var(--vscode-font-family);
                        font-size: 13px;
                        color: var(--vscode-foreground);
                        background: var(--vscode-sideBar-background);
                        padding: 16px;
                        line-height: 1.5;
                    }
                    .section-title {
                        font-size: 12px;
                        font-weight: 600;
                        text-transform: uppercase;
                        letter-spacing: 0.5px;
                        color: var(--vscode-descriptionForeground);
                        margin-bottom: 12px;
                        display: flex;
                        align-items: center;
                        gap: 8px;
                    }
                    .tag-list { display: flex; flex-direction: column; gap: 6px; }
                    .tag-item {
                        display: flex;
                        align-items: center;
                        gap: 10px;
                        padding: 10px 12px;
                        background: var(--vscode-editor-background);
                        border: 1px solid var(--vscode-panel-border);
                        border-radius: 6px;
                        transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
                        cursor: default;
                    }
                    .tag-item:hover {
                        border-color: var(--vscode-focusBorder);
                        box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
                    }
                    .tag-icon {
                        flex-shrink: 0;
                        width: 18px;
                        height: 18px;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: 14px;
                    }
                    .tag-name {
                        flex: 1;
                        font-size: 13px;
                        font-weight: 500;
                    }
                    .btn {
                        display: inline-flex;
                        align-items: center;
                        justify-content: center;
                        gap: 8px;
                        padding: 10px 16px;
                        font-size: 13px;
                        font-weight: 500;
                        border: none;
                        border-radius: 6px;
                        cursor: pointer;
                        transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
                        width: 100%;
                        margin-top: 16px;
                        background: var(--vscode-button-background);
                        color: var(--vscode-button-foreground);
                    }
                    .btn:hover {
                        background: var(--vscode-button-hoverBackground);
                        transform: translateY(-1px);
                    }
                    .empty-state {
                        text-align: center;
                        padding: 32px 16px;
                        color: var(--vscode-descriptionForeground);
                        font-size: 12px;
                    }
                </style>
			</head>
			<body>
                <div class="section-title">
                    <span class="codicon codicon-tag"></span>
                    <span>Git Tags</span>
                </div>
                <div id="tag-list" class="tag-list"></div>
                <button class="btn" onclick="handleGenerate()">Generate Release</button>
                <button class="btn" onclick="handleRefresh()">Refresh Tags</button>

                <script nonce="${nonce}">
                    const vscode = acquireVsCodeApi();

                    // Tag names and error text come from the repository, so they are
                    // assigned as text rather than parsed as markup: a tag such as
                    // "v1.0<img src=x>" must not be able to restyle or fake this list.
                    function el(tag, className, text) {
                        const node = document.createElement(tag);
                        if (className) node.className = className;
                        if (text !== undefined && text !== null) node.textContent = String(text);
                        return node;
                    }

                    window.addEventListener('message', event => {
                        const message = event.data;
                        const list = document.getElementById('tag-list');

                        if (message.type === 'update') {
                            list.replaceChildren();

                            if (message.tags.length === 0) {
                                const wrap = el('div', 'empty-state');
                                const glyph = el('div');
                                glyph.style.fontSize = '32px';
                                glyph.style.opacity = '0.3';
                                glyph.style.marginBottom = '8px';
                                glyph.appendChild(el('span', 'codicon codicon-tag'));
                                wrap.appendChild(glyph);
                                wrap.appendChild(el('div', null, 'No tags found'));
                                list.appendChild(wrap);
                                return;
                            }

                            for (const tag of message.tags) {
                                const item = el('div', 'tag-item');
                                const iconWrap = el('span', 'tag-icon');
                                iconWrap.appendChild(el('span', 'codicon codicon-tag'));
                                item.appendChild(iconWrap);
                                item.appendChild(el('span', 'tag-name', tag));
                                list.appendChild(item);
                            }
                        } else if (message.type === 'error') {
                            list.replaceChildren(el('p', 'error', message.message));
                        }
                    });

                    function handleRefresh() {
                        vscode.postMessage({ type: 'refresh' });
                    }

                    function handleGenerate() {
                        vscode.postMessage({ type: 'generate' });
                    }
                </script>
			</body>
			</html>`
  }
}
