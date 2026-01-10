import * as vscode from 'vscode'
import { AIChangelogGenerator } from '@entro314labs/ai-changelog-generator'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager'
import { StatusService } from '../services/StatusService'

export class CommitSidebarProvider implements vscode.WebviewViewProvider {
  _view?: vscode.WebviewView

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _configManager: ExtensionConfigurationManager
  ) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    }

    webviewView.webview.html = this._getHtmlForWebview(webviewView.webview)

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
          vscode.window.showInformationMessage('✅ Commit message copied to clipboard!')
          break
      }
    })

    // Initial refresh
    setTimeout(() => this.refresh(), 1000)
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

    // Always ensure the webview HTML is properly set before posting data
    StatusService.log('[CommitView] Setting webview HTML', true)
    this._view.webview.html = this._getHtmlForWebview(this._view.webview)

    // Give the webview a moment to initialize before posting data
    await new Promise(resolve => setTimeout(resolve, 100))

    StatusService.log('[CommitView] Starting refresh...', true)

    try {
      const workspaceFolder = this.getWorkspaceFolder()
      if (!workspaceFolder) {
        StatusService.log('[CommitView] No workspace folder', true)
        this._view.webview.postMessage({
          type: 'error',
          message: 'No workspace folder open. Please open a git repository.',
        })
        return
      }

      const rootPath = workspaceFolder.uri.fsPath
      const configPath = require('path').join(rootPath, '.env.local')

      StatusService.log(`[CommitView] Repository: ${rootPath}`, true)

      // Use the AI Changelog Generator to analyze current changes
      StatusService.log('[CommitView] Creating generator...', true)
      const generator = new AIChangelogGenerator({
        repositoryPath: rootPath,
        configPath: require('fs').existsSync(configPath) ? configPath : undefined,
        silent: true,
      })

      StatusService.log('[CommitView] Calling analyzeCurrentChanges...', true)

      // Debug: manually check git status in the repository
      const { execSync } = require('child_process')
      try {
        const gitResult = execSync('git status --short', {
          cwd: rootPath,
          encoding: 'utf8'
        })
        StatusService.log(`[CommitView] Direct git status result: "${gitResult}"`, true)
        StatusService.log(`[CommitView] Git status length: ${gitResult.length}`, true)
      } catch (e: any) {
        StatusService.log(`[CommitView] Git status failed: ${e.message}`, true)
      }

      // Add timeout to prevent hanging
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Analysis timeout after 15 seconds')), 15000)
      )

      const analysis = await Promise.race([
        generator.analyzeCurrentChanges(),
        timeoutPromise
      ])

      StatusService.log(`[CommitView] Raw analysis keys: ${Object.keys(analysis || {}).join(', ')}`, true)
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
        deletions: change.deletions || 0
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
    const workspaceFolder = this.getWorkspaceFolder()
    if (!workspaceFolder) {
      vscode.window.showErrorMessage('No workspace folder open')
      return
    }
    const rootPath = workspaceFolder.uri.fsPath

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

            const configPath = require('path').join(rootPath, '.env.local')

            // Create AI Changelog Generator with configuration
            const generator = new AIChangelogGenerator({
              repositoryPath: rootPath,
              configPath: require('fs').existsSync(configPath) ? configPath : undefined,
              silent: true,
            })

            // Analyze current changes
            const analysis = await generator.analyzeCurrentChanges()

            StatusService.log(`[CommitView] Generate: analysis keys = ${Object.keys(analysis || {}).join(', ')}`, true)
            StatusService.log(`[CommitView] Generate: changes count = ${analysis.changes?.length || 0}`, true)

            // Get settings
            const config = vscode.workspace.getConfiguration('aiChangelog')
            const conventionalEnabled = config.get<boolean>('conventionalCommits.enabled', true)
            const strictValidation = config.get<boolean>('conventionalCommits.strictValidation', false)

            StatusService.log(`[CommitView] Settings: conventional=${conventionalEnabled}, strict=${strictValidation}`, true)

            // Use the proper ApplicationService method with AI + branch intelligence + validation
            const result = await (generator as any).appService.generateCommitMessage({
              enableValidation: conventionalEnabled,
              strictValidation
            })

            if (!result || !result.message) {
              throw new Error('Failed to generate commit message - no result returned')
            }

            StatusService.log(`[CommitView] Generated message: ${result.message}`, true)
            StatusService.log(`[CommitView] Validation score: ${result.validation?.score || 0}/100`, true)
            StatusService.log(`[CommitView] Full result object:`, true)
            StatusService.log(JSON.stringify(result, null, 2), true)
            StatusService.log(`[CommitView] Branch: ${result.branchAnalysis?.branch || 'unknown'}`, true)
            StatusService.log(`[CommitView] Suggested type: ${result.suggestedType?.type || 'chore'}`, true)

            // Build suggestions from the result
            const suggestions: string[] = [result.message]

            // Add branch-aware alternative if available
            if (result.branchAnalysis && result.branchAnalysis.ticket) {
              const withTicket = `${result.suggestedType.type}: ${result.branchAnalysis.description || 'update'} (${result.branchAnalysis.ticket})`
              suggestions.push(withTicket)
            }

            // Add generic fallback
            const fileCount = analysis.changes?.length || 0
            suggestions.push(`${result.suggestedType.type}: update ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`)

            StatusService.log(`[CommitView] Suggestions: ${JSON.stringify(suggestions)}`, true)

            // Send to webview
            this._view?.webview.postMessage({
              type: 'commitMessage',
              message: result.message,
              suggestions,
              validation: {
                score: result.validation?.score || 0,
                errors: result.validation?.errors || [],
                warnings: result.validation?.warnings || [],
                suggestions: result.validation?.suggestions || []
              },
              branchInfo: {
                branch: result.branchAnalysis?.branch || 'unknown',
                type: result.suggestedType?.type || 'chore',
                ticket: result.branchAnalysis?.ticket
              }
            })
          } catch (error: any) {
            StatusService.log(`[CommitView] Generate error: ${error.message}`, true)
            this._view?.webview.postMessage({
              type: 'error',
              message: `Failed to generate: ${error.message}`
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
      const workspaceFolder = this.getWorkspaceFolder()
      if (!workspaceFolder) {
        vscode.window.showErrorMessage('No workspace folder open')
        return
      }

      const rootPath = workspaceFolder.uri.fsPath

      // Populate SCM Input
      const gitExtension = vscode.extensions.getExtension('vscode.git')
      StatusService.log(`[CommitView] Git extension found = ${!!gitExtension}`, true)

      if (gitExtension) {
        const git = gitExtension.exports.getAPI(1)

        // Find the repository for this workspace folder
        const repo = git.repositories.find((r: any) =>
          r.rootUri.fsPath === rootPath
        ) || git.repositories[0]

        if (repo) {
          repo.inputBox.value = message
          StatusService.log(`[CommitView] Set inputBox value`, true)

          vscode.window.showInformationMessage(
            `✅ Commit message set in Source Control!`,
            'Open Source Control'
          ).then(choice => {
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
    return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<title>AI Commit Assistant</title>
                <link href="https://unpkg.com/@phosphor-icons/web@2.0.3/src/regular/style.css" rel="stylesheet" />
                <style>
                    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 10px; }
                    .file-item { display: flex; align-items: center; margin-bottom: 5px; padding: 5px; background: var(--vscode-list-hoverBackground); border-radius: 4px; }
                    .file-status { width: 20px; font-weight: bold; margin-right: 10px; }
                    .file-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                    .button { background-color: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 8px 12px; cursor: pointer; width: 100%; margin-top: 10px; border-radius: 2px; display: flex; align-items: center; justify-content: center; gap: 6px; }
                    .button:hover { background-color: var(--vscode-button-hoverBackground); }
                    .button-secondary { background-color: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
                    .button-secondary:hover { background-color: var(--vscode-button-secondaryHoverBackground); }
                    .error { color: var(--vscode-errorForeground); }
                    .commit-message-container { margin-top: 20px; padding: 12px; background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); border-radius: 4px; display: none; }
                    .commit-message-header { font-weight: bold; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; }
                    .commit-message-score { font-size: 12px; color: var(--vscode-descriptionForeground); }
                    .commit-message-text { font-family: var(--vscode-editor-font-family); font-size: 13px; white-space: pre-wrap; padding: 10px; background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border); border-radius: 2px; margin: 10px 0; line-height: 1.5; }
                    .commit-message-actions { display: flex; gap: 8px; margin-top: 10px; }
                    .commit-message-actions button { flex: 1; }
                    .branch-info { font-size: 12px; color: var(--vscode-descriptionForeground); margin: 8px 0; display: flex; align-items: center; gap: 6px; }
                    .section-header { display: flex; align-items: center; gap: 8px; }
                    .ph { font-size: 16px; }
                    .validation-item { display: flex; align-items: center; gap: 6px; margin: 4px 0; font-size: 12px; }
                    .validation-error { color: var(--vscode-errorForeground); }
                    .validation-warning { color: var(--vscode-editorWarning-foreground); }
                </style>
            </head>
            <body>
                <h3 class="section-header"><i class="ph ph-folder-open"></i>Changed Files</h3>
                <div id="file-list"></div>
                <button class="button" onclick="handleGenerate()">
                    <i class="ph ph-sparkle"></i>
                    <span>Generate Commit Message</span>
                </button>

                <div id="commit-message-container" class="commit-message-container">
                    <div class="commit-message-header">
                        <span class="section-header"><i class="ph ph-file-text"></i>Generated Commit Message</span>
                        <span id="validation-score" class="commit-message-score"></span>
                    </div>
                    <div id="branch-info" class="branch-info"></div>
                    <div id="commit-message-text" class="commit-message-text"></div>
                    <div id="validation-feedback"></div>
                    <div class="commit-message-actions">
                        <button class="button" onclick="handleUseMessage()">
                            <i class="ph ph-check-circle"></i>
                            <span>Use This Message</span>
                        </button>
                        <button class="button button-secondary" onclick="handleCopyMessage()">
                            <i class="ph ph-copy"></i>
                            <span>Copy</span>
                        </button>
                    </div>
                </div>

                <script>
                    const vscode = acquireVsCodeApi();
                    let currentMessage = '';

                    window.addEventListener('message', event => {
                        const message = event.data;
                        const list = document.getElementById('file-list');

                        if (message.type === 'update') {
                            if (message.files.length === 0) {
                                list.innerHTML = '<p>No changes detected.</p>';
                                return;
                            }

                            list.innerHTML = message.files.map(f => \`
                                <div class="file-item" title="\${f.category} - \${f.importance}">
                                    <span class="file-status">\${f.status}</span>
                                    <span class="file-path">\${f.filePath}</span>
                                </div>
                            \`).join('');
                        } else if (message.type === 'commitMessage') {
                            currentMessage = message.message;
                            const container = document.getElementById('commit-message-container');
                            const messageText = document.getElementById('commit-message-text');
                            const scoreEl = document.getElementById('validation-score');
                            const branchInfo = document.getElementById('branch-info');
                            const feedback = document.getElementById('validation-feedback');

                            messageText.textContent = message.message;
                            scoreEl.textContent = \`Score: \${message.validation.score}/100\`;

                            // Branch info
                            let branchHtml = \`<i class="ph ph-git-branch"></i> Branch: \${message.branchInfo.branch} | Type: \${message.branchInfo.type}\`;
                            if (message.branchInfo.ticket) {
                                branchHtml += \` | <i class="ph ph-ticket"></i> \${message.branchInfo.ticket}\`;
                            }
                            branchInfo.innerHTML = branchHtml;

                            // Validation feedback
                            let feedbackHtml = '';
                            if (message.validation.errors.length > 0) {
                                feedbackHtml += message.validation.errors.map(e =>
                                    \`<div class="validation-item validation-error"><i class="ph ph-x-circle"></i>\${e}</div>\`
                                ).join('');
                            }
                            if (message.validation.warnings.length > 0) {
                                feedbackHtml += message.validation.warnings.map(w =>
                                    \`<div class="validation-item validation-warning"><i class="ph ph-warning"></i>\${w}</div>\`
                                ).join('');
                            }
                            feedback.innerHTML = feedbackHtml;

                            container.style.display = 'block';
                            container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        } else if (message.type === 'error') {
                            list.innerHTML = \`<p class="error">\${message.message}</p>\`;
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
    return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<title>AI Commit Assistant - Setup Required</title>
                <style>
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
                    <div class="icon">🚀</div>
                    <h2>Welcome to AI Changelog Generator!</h2>
                    <p>
                        Generate intelligent commit messages and changelogs<br/>
                        powered by AI providers like OpenAI, Claude, and more.
                    </p>
                    <p style="margin-top: 30px;">
                        <button class="button" onclick="runSetup()">
                            🎯 Run Setup Wizard
                        </button>
                    </p>
                    <p>
                        <button class="button button-secondary" onclick="openDocs()">
                            📖 View Documentation
                        </button>
                    </p>
                </div>

                <script>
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
