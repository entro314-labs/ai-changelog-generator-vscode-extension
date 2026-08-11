import * as vscode from 'vscode'
import { execSync } from 'child_process'
import { AIChangelogGenerator } from '@entro314labs/ai-changelog-generator'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'
import { StatusService } from '../services/StatusService.js'
import { getNonce } from '../utils/nonce.js'
import { discoverGitRepositories, getActiveRepository } from '../utils/gitDiscovery.js'

export class CommitSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ai-changelog-commit-view'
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
      StatusService.log('[CommitView] Using cached HTML', true)
    } else {
      this._cachedHtml = this._getHtmlForWebview(webviewView.webview)
      webviewView.webview.html = this._cachedHtml
      this._lastRefreshTime = Date.now()
      StatusService.log('[CommitView] Generated new HTML', true)

      // Only refresh data on initial load
      setTimeout(() => this.refresh(), 1000)
    }

    webviewView.webview.onDidReceiveMessage(async (data) => {
      switch (data.type) {
        case 'setup':
          await vscode.commands.executeCommand('ai-changelog.setup')
          setTimeout(() => this.refresh(), 1000)
          break
        case 'docs':
          vscode.env.openExternal(
            vscode.Uri.parse('https://github.com/entro314-labs/ai-changelog-generator-vscode')
          )
          break
        case 'refresh':
          await this.refresh()
          break
        case 'generate':
          await this.generateCommitMessage()
          break
        case 'useMessage':
          await this.useCommitMessage(data.message)
          break
        case 'copyMessage':
          await vscode.env.clipboard.writeText(data.message)
          vscode.window.showInformationMessage('✓ Commit message copied to clipboard!')
          break
      }
    })
  }

  public async refresh() {
    if (!this._view) {
      StatusService.log('[CommitView] No view available', true)
      return
    }

    StatusService.log('[CommitView] refresh() called', true)

    // Check if setup is complete
    if (!this._configManager.isSetupComplete()) {
      StatusService.log('[CommitView] Setup not complete, showing setup screen', true)
      this._view.webview.html = this._getSetupRequiredHtml()
      return
    }

    StatusService.log('[CommitView] Starting refresh...', true)

    try {
      const rootPath = await this.getGitRepository()
      if (!rootPath) {
        StatusService.log('[CommitView] No workspace folder', true)
        this._view.webview.postMessage({
          type: 'error',
          message: 'No workspace folder open. Please open a git repository.',
        })
        return
      }
      StatusService.log(`[CommitView] Repository: ${rootPath}`, true)

      // Use the AI Changelog Generator to analyze current changes
      StatusService.log('[CommitView] Creating generator...', true)

      // Export configuration object (includes credentials from secure sources)
      const config = await this._configManager.exportForCoreLibrary()

      const generator = new AIChangelogGenerator({
        repositoryPath: rootPath,
        silent: true,
        config, // Pass config object directly - no temp files!
      })

      StatusService.log('[CommitView] Calling analyzeCurrentChanges...', true)

      // Debug: manually check git status in the repository
      try {
        const gitResult = execSync('git status --short', {
          cwd: rootPath,
          encoding: 'utf8',
        })
        StatusService.log(`[CommitView] Direct git status result: "${gitResult}"`, true)
        StatusService.log(`[CommitView] Git status length: ${gitResult.length}`, true)
      } catch (e: any) {
        StatusService.log(`[CommitView] Git status failed: ${e.message}`, true)
      }

      // Analyze changes - no timeout, core library handles its own timeouts
      const analysis = await generator.analyzeCurrentChanges()

      StatusService.log(
        `[CommitView] Raw analysis keys: ${Object.keys(analysis || {}).join(', ')}`,
        true
      )
      if (analysis.changes) {
        StatusService.log(`[CommitView] analysis.changes length: ${analysis.changes.length}`, true)
      }

      // The actual structure has analysis.changes array with full change objects
      // Map to the format the webview expects
      const allFiles = (analysis.changes || []).map((change) => ({
        filePath: change.path || change.filePath,
        status: change.status || 'M',
        category: change.category || 'unknown',
        importance: change.importance || 'medium',
        diff: change.diff || '',
        additions: change.additions || 0,
        deletions: change.deletions || 0,
      }))

      StatusService.log(`[CommitView] Extracted ${allFiles.length} files from changes`, true)
      StatusService.log(`[CommitView] First file: ${JSON.stringify(allFiles[0] || {})}`, true)
      StatusService.log(`[CommitView] Posting ${allFiles.length} files`, true)
      this._view.webview.postMessage({ type: 'update', files: allFiles })
    } catch (error: any) {
      StatusService.log(`[CommitView] ERROR: ${error.message}`, true)
      if (error.stack) {
        StatusService.log(`[CommitView] Stack: ${error.stack}`, true)
      }
      console.error('Error refreshing commit view:', error)
      this._view.webview.postMessage({
        type: 'error',
        message: `Failed to refresh: ${error.message || 'Unknown error'}`,
      })
    }
  }

  /**
   * Get the current workspace folder, handling multi-root workspaces
   */
  private async getGitRepository(): Promise<string | undefined> {
    const workspaceFolders = vscode.workspace.workspaceFolders
    if (!workspaceFolders || workspaceFolders.length === 0) {
      return undefined
    }

    // Discover git repositories (supports monorepos and nested repos)
    const repos = await discoverGitRepositories(workspaceFolders[0])

    if (repos.length === 0) {
      StatusService.log('[CommitView] No git repositories found', true)
      return undefined
    }

    if (repos.length > 1) {
      StatusService.log(
        `[CommitView] Found ${repos.length} git repositories (monorepo detected)`,
        true
      )
    }

    // Get the active repository based on current file
    const activeRepo = getActiveRepository(repos)

    if (activeRepo) {
      StatusService.log(
        `[CommitView] Using repository: ${activeRepo.name} at ${activeRepo.path}`,
        true
      )
      if (activeRepo.isMonorepo) {
        StatusService.log(
          `[CommitView] Monorepo detected with ${activeRepo.subRepos?.length || 0} sub-repos`,
          true
        )
      }
      return activeRepo.path
    }

    return repos[0].path
  }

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

  private async generateCommitMessage() {
    const rootPath = await this.getGitRepository()
    if (!rootPath) {
      vscode.window.showErrorMessage('No workspace folder open')
      return
    }

    try {
      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Generating Commit Message...',
          cancellable: false,
        },
        async () => {
          try {
            // Ensure configuration is initialized
            if (!this._configManager.isInitialized()) {
              await this._configManager.initialize()
            }

            // Export configuration object (includes credentials from secure sources)
            const coreConfig = await this._configManager.exportForCoreLibrary()

            // Create AI Changelog Generator with configuration
            const generator = new AIChangelogGenerator({
              repositoryPath: rootPath,
              silent: true,
              config: coreConfig, // Pass config object directly - no temp files!
            })

            // Get settings
            const config = vscode.workspace.getConfiguration('aiChangelog')
            const conventionalEnabled = config.get<boolean>('conventionalCommits.enabled', true)
            const strictValidation = config.get<boolean>(
              'conventionalCommits.strictValidation',
              false
            )

            StatusService.log(
              `[CommitView] Settings: conventional=${conventionalEnabled}, strict=${strictValidation}`,
              true
            )

            // Use the proper generateCommitMessage method with AI + branch intelligence + validation
            const result = await generator.generateCommitMessage({
              enableValidation: conventionalEnabled,
              strictValidation,
            })

            if (!result?.message) {
              throw new Error('Failed to generate commit message - no result returned')
            }

            StatusService.log(`[CommitView] Generated message: ${result.message}`, true)
            StatusService.log(
              `[CommitView] Validation score: ${result.validation?.score || 0}/100`,
              true
            )
            StatusService.log(`[CommitView] Full result object:`, true)
            StatusService.log(JSON.stringify(result, null, 2), true)
            StatusService.log(
              `[CommitView] Branch: ${result.branchAnalysis?.branch || 'unknown'}`,
              true
            )
            StatusService.log(
              `[CommitView] Suggested type: ${result.suggestedType?.type || 'chore'}`,
              true
            )

            // Build suggestions from the result
            const suggestions: string[] = [result.message]

            // Add branch-aware alternative if available
            if (result.branchAnalysis && result.branchAnalysis.ticket) {
              const withTicket = `${result.suggestedType.type}: ${result.branchAnalysis.description || 'update'} (${result.branchAnalysis.ticket})`
              suggestions.push(withTicket)
            }

            // Add generic fallback
            const fileCount = result.stagedFiles?.length || 0
            suggestions.push(
              `${result.suggestedType.type}: update ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`
            )

            StatusService.log(`[CommitView] Suggestions: ${JSON.stringify(suggestions)}`, true)

            // Send to webview
            this._view?.webview.postMessage({
              type: 'commitMessage',
              message: result.message,
              suggestions,
              // Strict mode rejects invalid messages: the view must not offer to
              // insert one the setting says should be rejected.
              blocked: result.blocked === true,
              blockedReason: result.blockedReason,
              validation: {
                score: result.validation?.score || 0,
                errors: result.validation?.errors || [],
                warnings: result.validation?.warnings || [],
                suggestions: result.validation?.suggestions || [],
              },
              branchInfo: {
                branch: result.branchAnalysis?.branch || 'unknown',
                type: result.suggestedType?.type || 'chore',
                ticket: result.branchAnalysis?.ticket,
              },
            })
          } catch (error: any) {
            if (error instanceof Error && error.message.includes('No staged changes detected')) {
              vscode.window.showWarningMessage(
                'No staged changes detected. Stage the files you want to commit first.'
              )
              return
            }
            StatusService.log(`[CommitView] Generate error: ${error.message}`, true)
            this._view?.webview.postMessage({
              type: 'error',
              message: `Failed to generate: ${error.message}`,
            })
            vscode.window.showErrorMessage(`Failed to generate commit message: ${error.message}`)
          }
        }
      )
    } catch (error: any) {
      StatusService.log(`[CommitView] Generate outer error: ${error.message}`, true)
      vscode.window.showErrorMessage(`Failed to generate commit message: ${error.message}`)
    }
  }

  private async useCommitMessage(message: string) {
    try {
      const rootPath = await this.getGitRepository()
      if (!rootPath) {
        vscode.window.showErrorMessage('No workspace folder open')
        return
      }

      // Populate SCM Input
      const gitExtension = vscode.extensions.getExtension('vscode.git')
      StatusService.log(`[CommitView] Git extension found = ${!!gitExtension}`, true)

      if (gitExtension) {
        const git = gitExtension.exports.getAPI(1)

        // Find the repository for this workspace folder
        const repo =
          git.repositories.find((r: any) => r.rootUri.fsPath === rootPath) || git.repositories[0]

        if (repo) {
          repo.inputBox.value = message
          StatusService.log(`[CommitView] Set inputBox value`, true)

          vscode.window
            .showInformationMessage(
              `✓ Commit message set in Source Control!`,
              'Open Source Control'
            )
            .then((choice) => {
              if (choice === 'Open Source Control') {
                vscode.commands.executeCommand('workbench.view.scm')
              }
            })
        } else {
          await vscode.env.clipboard.writeText(message)
          vscode.window.showWarningMessage('Copied to clipboard - could not find Git repository')
        }
      } else {
        await vscode.env.clipboard.writeText(message)
        vscode.window.showWarningMessage('Copied to clipboard - Git extension not available')
      }
    } catch (error: any) {
      StatusService.log(`[CommitView] Use message error: ${error.message}`, true)
      await vscode.env.clipboard.writeText(message)
      vscode.window.showErrorMessage(`Error: ${error.message}. Message copied to clipboard.`)
    }
  }

  private _getHtmlForWebview(webview: vscode.Webview) {
    const nonce = getNonce()
    return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource} https://microsoft.github.io;">
				<title>AI Commit Assistant</title>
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
                    .codicon-folder:before { content: '\\ea83'; }
                    .codicon-sparkle:before { content: '\\eb56'; }
                    .codicon-file-text:before { content: '\\ea7c'; }
                    .codicon-git-branch:before { content: '\\ea99'; }
                    .codicon-tag:before { content: '\\eb70'; }
                    .codicon-check-circle:before { content: '\\eba4'; }
                    .codicon-copy:before { content: '\\ebcc'; }
                    .codicon-x-circle:before { content: '\\eb98'; }
                    .codicon-warning:before { content: '\\ea6c'; }
                    .codicon-ticket:before { content: '\\eb66'; }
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
                    .file-list { display: flex; flex-direction: column; gap: 6px; }
                    .file-item {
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
                    .file-item:hover {
                        border-color: var(--vscode-focusBorder);
                        box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
                    }
                    .file-status {
                        flex-shrink: 0;
                        width: 18px;
                        height: 18px;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: 10px;
                        font-weight: 600;
                        border-radius: 3px;
                        background: var(--vscode-badge-background);
                        color: var(--vscode-badge-foreground);
                    }
                    .file-path {
                        flex: 1;
                        font-size: 12px;
                        overflow: hidden;
                        text-overflow: ellipsis;
                        white-space: nowrap;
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
                    }
                    .btn:hover { transform: translateY(-1px); }
                    .btn-primary {
                        background: var(--vscode-button-background);
                        color: var(--vscode-button-foreground);
                    }
                    .btn-primary:hover { background: var(--vscode-button-hoverBackground); }
                    .btn-secondary {
                        background: var(--vscode-button-secondaryBackground);
                        color: var(--vscode-button-secondaryForeground);
                    }
                    .btn-secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
                    .card {
                        margin-top: 20px;
                        padding: 16px;
                        background: var(--vscode-editor-background);
                        border: 1px solid var(--vscode-panel-border);
                        border-radius: 8px;
                        display: none;
                    }
                    .card-header {
                        display: flex;
                        justify-content: space-between;
                        align-items: center;
                        margin-bottom: 12px;
                    }
                    .card-title {
                        font-size: 14px;
                        font-weight: 600;
                        display: flex;
                        align-items: center;
                        gap: 8px;
                    }
                    .badge {
                        display: inline-flex;
                        align-items: center;
                        gap: 4px;
                        padding: 2px 8px;
                        font-size: 11px;
                        font-weight: 500;
                        border-radius: 4px;
                        background: var(--vscode-badge-background);
                        color: var(--vscode-badge-foreground);
                    }
                    .message-text {
                        font-family: var(--vscode-editor-font-family);
                        font-size: 13px;
                        white-space: pre-wrap;
                        padding: 12px;
                        background: var(--vscode-input-background);
                        border: 1px solid var(--vscode-input-border);
                        border-radius: 6px;
                        margin: 12px 0;
                        line-height: 1.6;
                    }
                    .meta-info {
                        font-size: 12px;
                        color: var(--vscode-descriptionForeground);
                        margin-bottom: 12px;
                        display: flex;
                        align-items: center;
                        gap: 8px;
                    }
                    .btn-group { display: flex; gap: 8px; margin-top: 12px; }
                    .btn-group .btn { margin-top: 0; }
                    .validation-list { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
                    .validation-item {
                        display: flex;
                        align-items: center;
                        gap: 8px;
                        font-size: 12px;
                        padding: 6px 8px;
                        border-radius: 4px;
                    }
                    .validation-error {
                        color: var(--vscode-errorForeground);
                        background: rgba(255, 0, 0, 0.1);
                    }
                    .validation-warning {
                        color: var(--vscode-editorWarning-foreground);
                        background: rgba(255, 165, 0, 0.1);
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
                    <span class="codicon codicon-folder"></span>
                    <span>Changed Files</span>
                </div>
                <div id="file-list" class="file-list"></div>
                <button class="btn btn-primary" onclick="handleGenerate()">
                    <span class="codicon codicon-sparkle"></span>
                    <span>Generate Commit Message</span>
                </button>

                <div id="commit-message-container" class="card">
                    <div class="card-header">
                        <div class="card-title">
                            <span class="codicon codicon-file-text"></span>
                            <span>Commit Message</span>
                        </div>
                        <span id="validation-score" class="badge"></span>
                    </div>
                    <div id="branch-info" class="meta-info"></div>
                    <div id="commit-message-text" class="message-text"></div>
                    <div id="validation-feedback" class="validation-list"></div>
                    <div class="btn-group">
                        <button id="use-message-btn" class="btn btn-primary" onclick="handleUseMessage()">
                            <span class="codicon codicon-check-circle"></span>
                            <span>Use Message</span>
                        </button>
                        <button class="btn btn-secondary" onclick="handleCopyMessage()">
                            <span class="codicon codicon-copy"></span>
                            <span>Copy</span>
                        </button>
                    </div>
                </div>

                <script nonce="${nonce}">
                    const vscode = acquireVsCodeApi();
                    let currentMessage = '';

                    // Element builders. Everything repository-controlled goes in as
                    // textContent, so only the static class/icon names below are ever
                    // interpreted as markup.
                    function el(tag, className, text) {
                        const node = document.createElement(tag);
                        if (className) node.className = className;
                        if (text !== undefined && text !== null) node.textContent = String(text);
                        return node;
                    }

                    function icon(name) {
                        return el('span', 'codicon ' + name);
                    }

                    function validationRow(severityClass, iconName, text) {
                        const row = el('div', 'validation-item ' + severityClass);
                        row.appendChild(icon(iconName));
                        row.appendChild(el('span', null, text));
                        return row;
                    }

                    function buildEmptyState(iconName, text) {
                        const wrap = el('div', 'empty-state');
                        const glyph = icon(iconName);
                        glyph.style.fontSize = '32px';
                        glyph.style.opacity = '0.3';
                        glyph.style.marginBottom = '8px';
                        wrap.appendChild(glyph);
                        wrap.appendChild(el('div', null, text));
                        return wrap;
                    }

                    window.addEventListener('message', event => {
                        const message = event.data;
                        const list = document.getElementById('file-list');

                        if (message.type === 'update') {
                            list.replaceChildren();

                            if (message.files.length === 0) {
                                list.appendChild(buildEmptyState('codicon-folder', 'No changes detected'));
                                return;
                            }

                            for (const f of message.files) {
                                const item = el('div', 'file-item');
                                // Branch names, ticket ids and file paths are repository-controlled.
                                // They are assigned as text so a crafted path or ref cannot inject
                                // markup and misrepresent what is about to be committed.
                                item.title = \`\${f.category} - \${f.importance}\`;
                                item.appendChild(el('div', 'file-status', f.status));
                                item.appendChild(el('div', 'file-path', f.filePath));
                                list.appendChild(item);
                            }
                        } else if (message.type === 'commitMessage') {
                            currentMessage = message.message;
                            const container = document.getElementById('commit-message-container');
                            const messageText = document.getElementById('commit-message-text');
                            const scoreEl = document.getElementById('validation-score');
                            const branchInfo = document.getElementById('branch-info');
                            const feedback = document.getElementById('validation-feedback');
                            const useBtn = document.getElementById('use-message-btn');

                            messageText.textContent = message.message;
                            scoreEl.textContent = \`\${message.validation.score}/100\`;

                            branchInfo.replaceChildren(
                                icon('codicon-git-branch'),
                                document.createTextNode(\` \${message.branchInfo.branch} · \${message.branchInfo.type}\`)
                            );
                            if (message.branchInfo.ticket) {
                                branchInfo.appendChild(document.createTextNode(' · '));
                                branchInfo.appendChild(icon('codicon-ticket'));
                                branchInfo.appendChild(document.createTextNode(\` \${message.branchInfo.ticket}\`));
                            }

                            feedback.replaceChildren();
                            for (const e of message.validation.errors) {
                                feedback.appendChild(validationRow('validation-error', 'codicon-x-circle', e));
                            }
                            for (const w of message.validation.warnings) {
                                feedback.appendChild(validationRow('validation-warning', 'codicon-warning', w));
                            }
                            if (message.blocked) {
                                feedback.appendChild(validationRow(
                                    'validation-error',
                                    'codicon-error',
                                    message.blockedReason || 'Strict validation failed - this message cannot be used.'
                                ));
                            }

                            // Strict validation means "reject invalid messages", so insertion
                            // is disabled rather than merely warned about.
                            useBtn.disabled = message.blocked === true;
                            useBtn.title = message.blocked
                                ? (message.blockedReason || 'Strict validation failed')
                                : '';

                            container.style.display = 'block';
                            container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        } else if (message.type === 'error') {
                            const p = el('p', 'error', message.message);
                            list.replaceChildren(p);
                        }
                    });

                    function handleRefresh() {
                        vscode.postMessage({ type: 'refresh' });
                    }

                    function handleGenerate() {
                        vscode.postMessage({ type: 'generate' });
                    }

                    function handleUseMessage() {
                        vscode.postMessage({ type: 'useMessage', message: currentMessage });
                    }

                    function handleCopyMessage() {
                        vscode.postMessage({ type: 'copyMessage', message: currentMessage });
                    }
                </script>
			</body>
			</html>`
  }

  private _getSetupRequiredHtml() {
    const nonce = getNonce()
    return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src https://microsoft.github.io;">
				<title>AI Commit Assistant - Setup Required</title>
                <style>
                    @font-face {
                      font-family: 'codicon';
                      src: url('https://microsoft.github.io/vscode-codicons/dist/codicon.ttf') format('truetype');
                    }
                    .codicon {
                      font-family: 'codicon';
                      font-size: inherit;
                      display: inline-block;
                    }
                    .codicon-rocket:before { content: '\\eb44'; }
                    .codicon-target:before { content: '\\eb5a'; }
                    .codicon-book:before { content: '\\ea52'; }
                    body {
                        font-family: var(--vscode-font-family);
                        color: var(--vscode-foreground);
                        padding: 20px;
                        text-align: center;
                    }
                    .welcome {
                        margin: 40px 0;
                    }
                    .icon {
                        font-size: 48px;
                        margin-bottom: 20px;
                    }
                    h2 {
                        margin: 20px 0 10px 0;
                        color: var(--vscode-foreground);
                    }
                    p {
                        color: var(--vscode-descriptionForeground);
                        line-height: 1.6;
                        margin: 10px 0;
                    }
                    .button {
                        background-color: var(--vscode-button-background);
                        color: var(--vscode-button-foreground);
                        border: none;
                        padding: 12px 24px;
                        cursor: pointer;
                        font-size: 14px;
                        border-radius: 2px;
                        margin: 10px 5px;
                    }
                    .button:hover {
                        background-color: var(--vscode-button-hoverBackground);
                    }
                    .button-secondary {
                        background-color: var(--vscode-button-secondaryBackground);
                        color: var(--vscode-button-secondaryForeground);
                    }
                    .button-secondary:hover {
                        background-color: var(--vscode-button-secondaryHoverBackground);
                    }
                </style>
			</head>
			<body>
                <div class="welcome">
                    <div class="icon"><span class="codicon codicon-rocket"></span></div>
                    <h2>Welcome to AI Changelog Generator!</h2>
                    <p>
                        Generate intelligent commit messages and changelogs<br/>
                        powered by AI providers like OpenAI, Claude, and more.
                    </p>
                    <p style="margin-top: 30px;">
                        <button class="button" onclick="runSetup()">
                            <span class="codicon codicon-target"></span> Run Setup Wizard
                        </button>
                    </p>
                    <p>
                        <button class="button button-secondary" onclick="openDocs()">
                            <span class="codicon codicon-book"></span> View Documentation
                        </button>
                    </p>
                </div>

                <script nonce="${nonce}">
                    const vscode = acquireVsCodeApi();

                    function runSetup() {
                        vscode.postMessage({ type: 'setup' });
                    }

                    function openDocs() {
                        vscode.postMessage({ type: 'docs' });
                    }
                </script>
			</body>
			</html>`
  }
}
