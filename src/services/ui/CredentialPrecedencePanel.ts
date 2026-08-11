/**
 * Credential Precedence Panel
 *
 * Webview panel showing all available credentials for providers
 * with priority order, testing, and management options.
 */

import * as vscode from 'vscode'
import {
  BedrockCredentialInput,
  ExtensionCredentialAdapter,
} from '../ExtensionCredentialAdapter.js'

export class CredentialPrecedencePanel {
  private static currentPanel: CredentialPrecedencePanel | undefined
  private readonly panel: vscode.WebviewPanel
  private readonly adapter: ExtensionCredentialAdapter
  private readonly context: vscode.ExtensionContext
  private disposables: vscode.Disposable[] = []

  private constructor(
    panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    adapter: ExtensionCredentialAdapter
  ) {
    this.panel = panel
    this.context = context
    this.adapter = adapter

    // Set up webview content
    this._update()

    // Listen for messages from webview
    this.panel.webview.onDidReceiveMessage(
      (message) => this._handleMessage(message),
      null,
      this.disposables
    )

    // Clean up when panel is closed
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables)
  }

  /**
   * Create or show the panel
   */
  public static async createOrShow(
    context: vscode.ExtensionContext,
    adapter: ExtensionCredentialAdapter
  ): Promise<void> {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined

    // If panel already exists, show it
    if (CredentialPrecedencePanel.currentPanel) {
      CredentialPrecedencePanel.currentPanel.panel.reveal(column)
      CredentialPrecedencePanel.currentPanel._update()
      return
    }

    // Create new panel
    const panel = vscode.window.createWebviewPanel(
      'aiChangelogCredentials',
      'AI Changelog Credentials',
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    )

    CredentialPrecedencePanel.currentPanel = new CredentialPrecedencePanel(panel, context, adapter)
  }

  /**
   * Dispose the panel
   */
  public dispose(): void {
    CredentialPrecedencePanel.currentPanel = undefined

    this.panel.dispose()

    while (this.disposables.length) {
      const disposable = this.disposables.pop()
      if (disposable) {
        disposable.dispose()
      }
    }
  }

  /**
   * Update webview content
   */
  private async _update(): Promise<void> {
    this.panel.webview.html = await this._getHtmlContent()
  }

  /**
   * Handle messages from webview
   */
  private async _handleMessage(message: any): Promise<void> {
    switch (message.command) {
      case 'refresh':
        await this._update()
        break

      case 'testCredential':
        await this._handleTestCredential(message.provider, message.source)
        break

      case 'useCredential':
        await this._handleUseCredential(message.provider, message.source)
        break

      case 'deleteCredential':
        await this._handleDeleteCredential(message.provider, message.source)
        break

      case 'addCredential':
        await this._handleAddCredential(message.provider)
        break

      case 'importCredential':
        await this._handleImportCredential(message.provider, message.discoveryIndex)
        break

      case 'discoverCredentials':
        await this._handleDiscoverCredentials()
        break
    }
  }

  /**
   * Test a credential
   */
  private async _handleTestCredential(provider: string, source: string): Promise<void> {
    try {
      // Show progress
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Testing ${provider} credential from ${source}...`,
          cancellable: false,
        },
        async () => {
          const result = await this.adapter.testCredential(provider)

          if (result.valid) {
            vscode.window.showInformationMessage(`✓ ${provider} credential is valid (${source})`)
          } else {
            vscode.window.showErrorMessage(
              `✗ ${provider} credential is invalid: ${result.error || 'Unknown error'}`
            )
          }
        }
      )

      // Refresh panel
      await this._update()
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to test credential: ${error.message}`)
    }
  }

  /**
   * Set preferred credential source
   */
  private async _handleUseCredential(provider: string, source: string): Promise<void> {
    try {
      await this.adapter.setPreferredSource(provider, source)
      vscode.window.showInformationMessage(`Now using ${provider} credential from ${source}`)
      await this._update()
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to set preferred source: ${error.message}`)
    }
  }

  /**
   * Delete a credential
   */
  private async _handleDeleteCredential(provider: string, source: string): Promise<void> {
    const confirm = await vscode.window.showWarningMessage(
      `Delete ${provider} credential from ${source}?`,
      { modal: true },
      'Delete'
    )

    if (confirm !== 'Delete') {
      return
    }

    try {
      await this.adapter.deleteCredential(provider, source)
      vscode.window.showInformationMessage(`Deleted ${provider} credential from ${source}`)
      await this._update()
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to delete credential: ${error.message}`)
    }
  }

  /**
   * Add new credential
   */
  private async _handleAddCredential(provider: string): Promise<void> {
    let credential: string | BedrockCredentialInput | undefined
    if (provider === 'bedrock') {
      const accessKeyId = await vscode.window.showInputBox({
        prompt: 'Enter AWS access key ID',
        placeHolder: 'AKIA... or ASIA...',
        validateInput: (value) =>
          /^(AKIA|ASIA)[A-Z0-9]{16}$/.test(value)
            ? undefined
            : 'Enter a 20-character AKIA or ASIA access key ID',
      })
      if (!accessKeyId) return
      const secretAccessKey = await vscode.window.showInputBox({
        prompt: 'Enter AWS secret access key',
        password: true,
        validateInput: (value) => (value.trim() ? undefined : 'A value is required'),
      })
      if (!secretAccessKey) return
      const sessionToken = await vscode.window.showInputBox({
        prompt: 'Enter AWS session token (temporary credentials only)',
        password: true,
      })
      const region = await vscode.window.showInputBox({
        prompt: 'Enter AWS region',
        value: 'us-east-1',
        validateInput: (value) => (value.trim() ? undefined : 'A region is required'),
      })
      if (!region) return
      credential = { accessKeyId, secretAccessKey, sessionToken, region }
    } else {
      credential = await vscode.window.showInputBox({
        prompt: `Enter ${provider} API key or token`,
        password: true,
        placeHolder: 'sk-...',
      })
    }

    if (!credential) {
      return
    }

    // Prompt for storage location
    const storageType = await vscode.window.showQuickPick(
      [
        { label: 'VS Code Secret Storage', value: 'vscode_secrets', description: 'Recommended' },
        {
          label: 'OS Keychain',
          value: 'keychain',
          description: 'macOS/Windows/Linux secure storage',
        },
        {
          label: 'Encrypted Config File',
          value: 'config',
          description: '~/.config/ai-changelog/credentials.json',
        },
        { label: 'Environment Variable', value: 'env', description: 'Workspace .env file' },
      ],
      {
        placeHolder: 'Select storage location',
      }
    )

    if (!storageType) {
      return
    }

    try {
      await this.adapter.setCredential(provider, credential, storageType.value as any)
      vscode.window.showInformationMessage(`Added ${provider} credential to ${storageType.label}`)
      await this._update()
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to add credential: ${error.message}`)
    }
  }

  /**
   * Import discovered credential
   */
  private async _handleImportCredential(provider: string, discoveryIndex: number): Promise<void> {
    // Prompt for target storage
    const storageType = await vscode.window.showQuickPick(
      [
        { label: 'VS Code Secret Storage', value: 'vscode_secrets', description: 'Recommended' },
        { label: 'OS Keychain', value: 'keychain' },
        { label: 'Encrypted Config File', value: 'config' },
      ],
      {
        placeHolder: 'Import to which storage?',
      }
    )

    if (!storageType) {
      return
    }

    try {
      const success = await this.adapter.importDiscoveredCredential(
        provider,
        discoveryIndex,
        storageType.value
      )

      if (success) {
        vscode.window.showInformationMessage(
          `Imported ${provider} credential to ${storageType.label}`
        )
        await this._update()
      } else {
        vscode.window.showErrorMessage(`Failed to import credential`)
      }
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to import credential: ${error.message}`)
    }
  }

  /**
   * Discover credentials
   */
  private async _handleDiscoverCredentials(): Promise<void> {
    try {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Discovering credentials from CLI tools...',
          cancellable: false,
        },
        async () => {
          const count = await this.adapter.discoverAndImportCredentials({ silent: true })
          if (count > 0) {
            vscode.window.showInformationMessage(
              `Discovered ${count} credential(s). Review below to import.`
            )
          } else {
            vscode.window.showInformationMessage('No credentials discovered')
          }
        }
      )

      await this._update()
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to discover credentials: ${error.message}`)
    }
  }

  /**
   * Generate HTML content
   */
  private async _getHtmlContent(): Promise<string> {
    // Get credential status for all providers
    const credentialStatus = await this.adapter.getCredentialStatus()

    // Get all providers (including those without credentials)
    const allProviders = ['openai', 'anthropic', 'google', 'azure', 'bedrock', 'huggingface']

    const providerCards = await Promise.all(
      allProviders.map((provider) => this._getProviderCard(provider, credentialStatus))
    )

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AI Changelog Credentials</title>
  <style>
    body {
      padding: 20px;
      color: var(--vscode-foreground);
      background-color: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }

    .header {
      margin-bottom: 20px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--vscode-panel-border);
    }

    .header h1 {
      margin: 0 0 10px 0;
      font-size: 24px;
      font-weight: 600;
    }

    .header-actions {
      display: flex;
      gap: 10px;
      margin-top: 10px;
    }

    button {
      padding: 6px 12px;
      background-color: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      border-radius: 2px;
      cursor: pointer;
      font-size: 13px;
    }

    button:hover {
      background-color: var(--vscode-button-hoverBackground);
    }

    button.secondary {
      background-color: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }

    button.secondary:hover {
      background-color: var(--vscode-button-secondaryHoverBackground);
    }

    .provider-card {
      margin-bottom: 20px;
      padding: 15px;
      background-color: var(--vscode-editor-inactiveSelectionBackground);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px;
    }

    .provider-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 15px;
    }

    .provider-title {
      font-size: 18px;
      font-weight: 600;
    }

    .credential-item {
      margin-bottom: 12px;
      padding: 12px;
      background-color: var(--vscode-editor-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 3px;
    }

    .credential-item.active {
      border-color: var(--vscode-focusBorder);
      border-width: 2px;
    }

    .credential-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }

    .credential-source {
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .badge {
      padding: 2px 8px;
      border-radius: 10px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
    }

    .badge.active {
      background-color: var(--vscode-charts-green);
      color: white;
    }

    .badge.discovered {
      background-color: var(--vscode-charts-blue);
      color: white;
    }

    .credential-info {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      margin-bottom: 8px;
    }

    .credential-actions {
      display: flex;
      gap: 8px;
    }

    .credential-actions button {
      padding: 4px 8px;
      font-size: 12px;
    }

    .no-credentials {
      color: var(--vscode-descriptionForeground);
      font-style: italic;
      padding: 12px;
    }

    .icon {
      display: inline-block;
      width: 16px;
      height: 16px;
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>AI Changelog Credentials</h1>
    <p>Manage credentials for AI providers. Priority: User Preference > Primary Storage > Discovered.</p>
    <div class="header-actions">
      <button onclick="refreshPanel()"><span class="codicon codicon-refresh"></span> Refresh</button>
      <button class="secondary" onclick="discoverCredentials()"><span class="codicon codicon-search"></span> Discover from CLI Tools</button>
    </div>
  </div>

  ${providerCards.join('\n')}

  <script>
    const vscode = acquireVsCodeApi();

    function refreshPanel() {
      vscode.postMessage({ command: 'refresh' });
    }

    function testCredential(provider, source) {
      vscode.postMessage({ command: 'testCredential', provider, source });
    }

    function useCredential(provider, source) {
      vscode.postMessage({ command: 'useCredential', provider, source });
    }

    function deleteCredential(provider, source) {
      vscode.postMessage({ command: 'deleteCredential', provider, source });
    }

    function addCredential(provider) {
      vscode.postMessage({ command: 'addCredential', provider });
    }

    function importCredential(provider, discoveryIndex) {
      vscode.postMessage({ command: 'importCredential', provider, discoveryIndex });
    }

    function discoverCredentials() {
      vscode.postMessage({ command: 'discoverCredentials' });
    }
  </script>
</body>
</html>`
  }

  /**
   * Generate provider card HTML
   */
  private async _getProviderCard(provider: string, credentialStatus: any[]): Promise<string> {
    const providerLabel = this._getProviderLabel(provider)
    const status = credentialStatus.find((s) => s.provider === provider)

    // Get all credentials for this provider
    const precedence = await this.adapter.getCredentialPrecedence(provider)
    const hasCredentials = precedence.availableCredentials.length > 0

    let credentialsList = ''

    if (hasCredentials) {
      credentialsList = precedence.availableCredentials
        .map((cred) => {
          const isActive = cred.isActive
          const activeClass = isActive ? 'active' : ''
          const activeBadge = isActive ? '<span class="badge active">ACTIVE</span>' : ''

          return `
            <div class="credential-item ${activeClass}">
              <div class="credential-header">
                <div class="credential-source">
                  ${cred.sourceLabel}
                  ${activeBadge}
                </div>
              </div>
              <div class="credential-info">
                <div>Value: <code>${cred.displayValue}</code></div>
                <div>Type: ${cred.authType} | Priority: ${cred.priority}</div>
              </div>
              <div class="credential-actions">
                <button onclick="testCredential('${provider}', '${cred.source}')">Test</button>
                ${!isActive ? `<button onclick="useCredential('${provider}', '${cred.source}')">Use This</button>` : ''}
                <button class="secondary" onclick="deleteCredential('${provider}', '${cred.source}')">Delete</button>
              </div>
            </div>
          `
        })
        .join('\n')
    } else {
      credentialsList = '<div class="no-credentials">No credentials configured</div>'
    }

    // Check for discovered credentials
    let discoveredSection = ''
    if (status?.hasDiscovered) {
      discoveredSection = `
        <div class="credential-item">
          <div class="credential-header">
            <div class="credential-source">
              <span class="badge discovered">DISCOVERED</span>
              Credential available from CLI tool
            </div>
          </div>
          <div class="credential-info">
            Found credential that can be imported
          </div>
          <div class="credential-actions">
            <button onclick="importCredential('${provider}', 0)">Import</button>
          </div>
        </div>
      `
    }

    return `
      <div class="provider-card">
        <div class="provider-header">
          <div class="provider-title">${providerLabel}</div>
          <button onclick="addCredential('${provider}')">+ Add Credential</button>
        </div>
        ${credentialsList}
        ${discoveredSection}
      </div>
    `
  }

  /**
   * Get provider label
   */
  private _getProviderLabel(provider: string): string {
    const labels: Record<string, string> = {
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Google (Gemini)',
      azure: 'Azure OpenAI',
      bedrock: 'AWS Bedrock',
      huggingface: 'HuggingFace',
    }
    return labels[provider] || provider
  }
}

export default CredentialPrecedencePanel
