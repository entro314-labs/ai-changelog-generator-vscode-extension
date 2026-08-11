import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'
import { StatusService } from '../services/StatusService.js'
import { getNonce } from '../utils/nonce.js'

/**
 * Credential option for the UI
 */
interface CredentialOption {
  id: string
  provider: string
  providerDisplayName: string
  source: string
  sourceDisplayName: string
  authType: string
  isRecommended: boolean
  description: string
}

/**
 * Provider option for manual configuration
 */
interface ProviderOption {
  id: string
  name: string
  description: string
  icon: string
  category: 'cloud' | 'local'
  supportsOAuth: boolean
  requiresApiKey: boolean
}

/**
 * Detection-first Onboarding Panel Provider
 *
 * Flow:
 * 1. Automatic credential detection on open
 * 2. Show discovered credentials with choice to use or configure manually
 * 3. If manual: show provider selection, then auth method, then input
 * 4. Test connection and complete setup
 */
export class OnboardingPanelProvider {
  public static currentPanel: OnboardingPanelProvider | undefined
  private readonly _panel: vscode.WebviewPanel
  private _disposables: vscode.Disposable[] = []

  // All supported providers
  private readonly _providers: ProviderOption[] = [
    {
      id: 'openai',
      name: 'OpenAI',
      description: 'GPT-5 series, o3/o4 reasoning models',
      icon: '<span class="codicon codicon-robot"></span>',
      category: 'cloud',
      supportsOAuth: false,
      requiresApiKey: true,
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      description: 'Claude 4.5 Opus, Sonnet, Haiku',
      icon: '<span class="codicon codicon-lightbulb"></span>',
      category: 'cloud',
      supportsOAuth: false,
      requiresApiKey: true,
    },
    {
      id: 'google',
      name: 'Google Gemini',
      description: 'Gemini 3 Pro/Flash, 2.5 series',
      icon: '<span class="codicon codicon-sparkle"></span>',
      category: 'cloud',
      supportsOAuth: true,
      requiresApiKey: true,
    },
    {
      id: 'azure',
      name: 'Azure OpenAI',
      description: 'Enterprise OpenAI deployments',
      icon: '<span class="codicon codicon-cloud"></span>',
      category: 'cloud',
      supportsOAuth: true,
      requiresApiKey: true,
    },
    {
      id: 'github-copilot',
      name: 'GitHub Copilot',
      description: 'Uses your GitHub Copilot subscription',
      icon: '<span class="codicon codicon-github"></span>',
      category: 'cloud',
      supportsOAuth: true,
      requiresApiKey: false,
    },
    {
      id: 'huggingface',
      name: 'Hugging Face',
      description: 'DeepSeek, Qwen, Llama, Mistral',
      icon: '<span class="codicon codicon-heart"></span>',
      category: 'cloud',
      supportsOAuth: false,
      requiresApiKey: true,
    },
    {
      id: 'ollama',
      name: 'Ollama',
      description: 'Llama 3.3, DeepSeek-R1, Gemma 3',
      icon: '<span class="codicon codicon-hubot"></span>',
      category: 'local',
      supportsOAuth: false,
      requiresApiKey: false,
    },
    {
      id: 'lmstudio',
      name: 'LM Studio',
      description: 'Any GGUF model locally',
      icon: '<span class="codicon codicon-vm"></span>',
      category: 'local',
      supportsOAuth: false,
      requiresApiKey: false,
    },
  ]

  public static createOrShow(
    extensionUri: vscode.Uri,
    configManager: ExtensionConfigurationManager
  ) {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : vscode.ViewColumn.One

    if (OnboardingPanelProvider.currentPanel) {
      OnboardingPanelProvider.currentPanel._panel.reveal(column)
      return
    }

    const panel = vscode.window.createWebviewPanel(
      'aiChangelogOnboarding',
      'AI Changelog Setup',
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        localResourceRoots: [extensionUri],
        retainContextWhenHidden: true,
      }
    )

    OnboardingPanelProvider.currentPanel = new OnboardingPanelProvider(
      panel,
      extensionUri,
      configManager
    )
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly _configManager: ExtensionConfigurationManager
  ) {
    this._panel = panel

    this._panel.webview.html = this._getHtmlForWebview()

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables)

    this._panel.webview.onDidReceiveMessage(
      async (message) => {
        await this._handleMessage(message)
      },
      null,
      this._disposables
    )

    // Start credential detection immediately
    this._detectCredentials()
  }

  /**
   * Detect all available credentials and send to webview
   */
  private async _detectCredentials(): Promise<void> {
    StatusService.log('[Onboarding] Starting credential detection...')

    this._sendMessage({ type: 'detectionStarted' })

    try {
      const credentialAdapter = this._configManager.getCredentialAdapter()
      if (!credentialAdapter) {
        throw new Error('Credential adapter not initialized')
      }

      // Get credential status from the unified adapter
      const credentialStatus = await credentialAdapter.getCredentialStatus()

      // Also check for local providers
      const localProviders = await this._checkLocalProviders()

      // Build credential options for UI
      const credentialOptions: CredentialOption[] = []

      for (const status of credentialStatus) {
        if (status.hasCredential) {
          credentialOptions.push({
            id: `${status.provider}::${status.source}`,
            provider: status.provider,
            providerDisplayName: this._getProviderDisplayName(status.provider),
            source: status.source || 'unknown',
            sourceDisplayName: status.sourceLabel || status.source || 'Unknown',
            authType: status.authType || 'api_key',
            isRecommended: status.authType === 'oauth_token',
            description: this._getCredentialDescriptionFromStatus(status),
          })
        }
      }

      // Sort: OAuth first, then by provider name
      credentialOptions.sort((a, b) => {
        if (a.isRecommended !== b.isRecommended) {
          return a.isRecommended ? -1 : 1
        }
        return a.providerDisplayName.localeCompare(b.providerDisplayName)
      })

      StatusService.log(
        `[Onboarding] Found ${credentialOptions.length} credentials, ${localProviders.length} local providers`
      )

      this._sendMessage({
        type: 'detectionComplete',
        credentials: credentialOptions,
        localProviders,
        hasCredentials: credentialOptions.length > 0 || localProviders.length > 0,
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      StatusService.log(`[Onboarding] Detection failed: ${errorMsg}`)

      this._sendMessage({
        type: 'detectionComplete',
        credentials: [],
        localProviders: [],
        hasCredentials: false,
        error: errorMsg,
      })
    }
  }

  /**
   * Check for running local providers (Ollama, LM Studio)
   */
  private async _checkLocalProviders(): Promise<ProviderOption[]> {
    const available: ProviderOption[] = []
    const config = vscode.workspace.getConfiguration('aiChangelog')

    // Check Ollama
    const ollamaHost = config.get<string>('ollamaHost', 'http://localhost:11434')
    try {
      const response = await fetch(`${ollamaHost}/api/tags`, {
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) {
        const data = (await response.json()) as { models?: Array<{ name: string }> }
        const modelCount = data.models?.length || 0
        available.push({
          ...this._providers.find((p) => p.id === 'ollama')!,
          description: `${modelCount} model${modelCount !== 1 ? 's' : ''} available`,
        })
      }
    } catch {
      // Ollama not running
    }

    // Check LM Studio
    const lmStudioHost = config.get<string>('lmStudioHost', 'http://localhost:1234')
    try {
      const response = await fetch(`${lmStudioHost}/v1/models`, {
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) {
        const data = (await response.json()) as { data?: Array<{ id: string }> }
        const modelCount = data.data?.length || 0
        available.push({
          ...this._providers.find((p) => p.id === 'lmstudio')!,
          description: `${modelCount} model${modelCount !== 1 ? 's' : ''} available`,
        })
      }
    } catch {
      // LM Studio not running
    }

    return available
  }

  /**
   * Get description for a credential from status
   */
  private _getCredentialDescriptionFromStatus(status: {
    source?: string
    sourceLabel?: string
    authType?: string
  }): string {
    const sourceDesc = status.sourceLabel || status.source || 'Unknown'

    if (status.authType === 'oauth_token') {
      return `OAuth token via ${sourceDesc}, auto-refreshes`
    }

    return `API key from ${sourceDesc}`
  }

  /**
   * Get provider display name
   */
  private _getProviderDisplayName(provider: string): string {
    const displayNames: Record<string, string> = {
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Google Gemini',
      azure: 'Azure OpenAI',
      bedrock: 'AWS Bedrock',
      huggingface: 'HuggingFace',
      ollama: 'Ollama',
      lmstudio: 'LM Studio',
    }
    return displayNames[provider] || provider
  }

  /**
   * Handle messages from webview
   */
  private async _handleMessage(message: { type: string; [key: string]: unknown }): Promise<void> {
    switch (message.type) {
      case 'useCredential':
        await this._useCredential(message.credentialId as string)
        break

      case 'useLocalProvider':
        await this._useLocalProvider(message.provider as string)
        break

      case 'startOAuth':
        await this._startOAuth(message.provider as 'google' | 'azure')
        break

      case 'loginGitHub':
        await this._loginGitHub()
        break

      case 'saveApiKey':
        await this._saveApiKey(
          message.provider as string,
          message.apiKey as string,
          message.storageMode as string,
          message.extraConfig as Record<string, string> | undefined
        )
        break

      case 'testConnection':
        await this._testConnection()
        break

      case 'skipSetup':
        await this._skipSetup()
        break

      case 'refreshDetection':
        await this._detectCredentials()
        break

      case 'getProviders':
        this._sendMessage({
          type: 'providers',
          cloud: this._providers.filter((p) => p.category === 'cloud'),
          local: this._providers.filter((p) => p.category === 'local'),
        })
        break
    }
  }

  /**
   * Use a detected credential
   */
  private async _useCredential(credentialId: string): Promise<void> {
    StatusService.log(`[Onboarding] Using credential: ${credentialId}`)

    // Parse credential ID without conflating hyphens in provider/source names.
    const delimiterIndex = credentialId.indexOf('::')
    if (delimiterIndex === -1) {
      throw new Error(`Invalid credential ID format: ${credentialId}`)
    }
    const provider = credentialId.substring(0, delimiterIndex)
    const source = credentialId.substring(delimiterIndex + 2)

    const credentialAdapter = this._configManager.getCredentialAdapter()
    if (!credentialAdapter) {
      this._sendMessage({
        type: 'setupError',
        error: 'Credential adapter not initialized',
      })
      return
    }

    try {
      // Set the preferred source for this provider
      await credentialAdapter.setPreferredSource(provider, source)

      // Set provider in config
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)

      // Test connection
      await this._testAndComplete(provider)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'setupError',
        error: errorMsg,
      })
    }
  }

  /**
   * Use a local provider (Ollama, LM Studio)
   */
  private async _useLocalProvider(provider: string): Promise<void> {
    StatusService.log(`[Onboarding] Using local provider: ${provider}`)

    try {
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
      await wsConfig.update('storageMode', 'secrets', vscode.ConfigurationTarget.Global)

      await this._testAndComplete(provider)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'setupError',
        error: errorMsg,
      })
    }
  }

  /**
   * Start OAuth flow for Google or Azure
   */
  private async _startOAuth(provider: 'google' | 'azure'): Promise<void> {
    StatusService.log(`[Onboarding] Starting OAuth for ${provider}`)

    this._sendMessage({ type: 'oauthStarted', provider })

    try {
      const result = await this._configManager.startOAuthFlow(provider)

      if (result.success) {
        const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
        await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
        await wsConfig.update('storageMode', 'secrets', vscode.ConfigurationTarget.Global)

        await this._testAndComplete(provider)
      } else {
        this._sendMessage({
          type: 'oauthError',
          provider,
          error: result.error || 'OAuth authentication failed',
        })
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'oauthError',
        provider,
        error: errorMsg,
      })
    }
  }

  /**
   * Login with GitHub for Copilot access
   */
  private async _loginGitHub(): Promise<void> {
    StatusService.log('[Onboarding] Starting GitHub login for Copilot')

    this._sendMessage({ type: 'githubLoginStarted' })

    try {
      const success = await this._configManager.loginWithGitHub()

      if (success) {
        // Check Copilot access
        const copilotStatus = await this._configManager.checkCopilotAccess()

        if (copilotStatus.hasAccess) {
          const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
          await wsConfig.update('provider', 'github-copilot', vscode.ConfigurationTarget.Global)
          await wsConfig.update('storageMode', 'secrets', vscode.ConfigurationTarget.Global)

          await this._testAndComplete('github-copilot')
        } else {
          this._sendMessage({
            type: 'githubLoginError',
            error: copilotStatus.error || 'No GitHub Copilot subscription found',
          })
        }
      } else {
        this._sendMessage({
          type: 'githubLoginError',
          error: 'GitHub login failed',
        })
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'githubLoginError',
        error: errorMsg,
      })
    }
  }

  /**
   * Save API key and configure provider
   */
  private async _saveApiKey(
    provider: string,
    apiKey: string,
    storageMode: string,
    extraConfig?: Record<string, string>
  ): Promise<void> {
    StatusService.log(`[Onboarding] Saving API key for ${provider}`)

    if (!apiKey || apiKey.length < 10) {
      this._sendMessage({
        type: 'apiKeyError',
        error: 'API key is too short or empty',
      })
      return
    }

    try {
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')

      // Set storage mode
      await wsConfig.update('storageMode', storageMode, vscode.ConfigurationTarget.Global)

      // Store API key
      if (!['secrets', 'env', 'config', 'keychain'].includes(storageMode)) {
        throw new Error(`Unsupported credential storage mode: ${storageMode}`)
      }
      const credential =
        provider === 'bedrock'
          ? {
              accessKeyId: apiKey,
              secretAccessKey: extraConfig?.awsSecretAccessKey || '',
              sessionToken: extraConfig?.awsSessionToken,
              region: extraConfig?.awsRegion || 'us-east-1',
            }
          : apiKey
      await this._configManager.storeCredential(
        provider,
        credential,
        storageMode as 'secrets' | 'env' | 'config' | 'keychain'
      )

      // Set provider
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)

      // Save extra config (Azure endpoint, deployment name, etc.)
      if (extraConfig) {
        for (const [key, value] of Object.entries(extraConfig)) {
          if (value && !key.startsWith('aws')) {
            await wsConfig.update(key, value, vscode.ConfigurationTarget.Global)
          }
        }
      }

      await this._testAndComplete(provider)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'apiKeyError',
        error: errorMsg,
      })
    }
  }

  /**
   * Test connection and complete setup
   */
  private async _testAndComplete(provider: string): Promise<void> {
    this._sendMessage({ type: 'testingConnection' })

    try {
      // Reinitialize config manager to pick up new settings
      await this._configManager.initialize()

      // Test connection
      await vscode.commands.executeCommand('ai-changelog.testConnection')

      // Mark setup as complete globally
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      await wsConfig.update('setupCompleted', true, vscode.ConfigurationTarget.Global)

      StatusService.updateStatus(this._configManager)

      this._sendMessage({
        type: 'setupComplete',
        provider,
        providerName: this._getProviderDisplayName(provider),
      })

      StatusService.log(`[Onboarding] Setup complete with ${provider}`)

      // Close panel after delay
      setTimeout(() => {
        vscode.window
          .showInformationMessage(
            'AI Changelog Generator is ready!',
            'Generate Commit',
            'Generate Release'
          )
          .then((action) => {
            if (action === 'Generate Commit') {
              vscode.commands.executeCommand('ai-changelog.generateCommit')
            } else if (action === 'Generate Release') {
              vscode.commands.executeCommand('ai-changelog.generateRelease')
            }
          })

        this._panel.dispose()
      }, 1500)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'connectionError',
        error: errorMsg,
      })
    }
  }

  /**
   * Test current connection
   */
  private async _testConnection(): Promise<void> {
    this._sendMessage({ type: 'testingConnection' })

    try {
      await vscode.commands.executeCommand('ai-changelog.testConnection')
      this._sendMessage({ type: 'connectionSuccess' })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'connectionError',
        error: errorMsg,
      })
    }
  }

  /**
   * Skip setup
   */
  private async _skipSetup(): Promise<void> {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    await wsConfig.update('setupCompleted', true, vscode.ConfigurationTarget.Global)

    vscode.window
      .showInformationMessage('Setup skipped. Configure settings when ready.', 'Open Settings')
      .then((action) => {
        if (action === 'Open Settings') {
          vscode.commands.executeCommand('ai-changelog-settings-view.focus')
        }
      })

    this._panel.dispose()
  }

  private _sendMessage(message: Record<string, unknown>): void {
    this._panel.webview.postMessage(message)
  }

  public dispose(): void {
    OnboardingPanelProvider.currentPanel = undefined

    this._panel.dispose()

    while (this._disposables.length) {
      const disposable = this._disposables.pop()
      if (disposable) {
        disposable.dispose()
      }
    }
  }

  private _getHtmlForWebview(): string {
    const nonce = getNonce()
    const cspSource = this._panel.webview.cspSource

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${cspSource} https://microsoft.github.io;">
  <title>AI Changelog Setup</title>
  <style>
    @font-face {
      font-family: 'codicon';
      src: url('https://microsoft.github.io/vscode-codicons/dist/codicon.ttf') format('truetype');
    }

    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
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
    .codicon-robot:before { content: '\\ea99'; }
    .codicon-lightbulb:before { content: '\\ea61'; }
    .codicon-sparkle:before { content: '\\eb56'; }
    .codicon-cloud:before { content: '\\ebaa'; }
    .codicon-github:before { content: '\\ea84'; }
    .codicon-heart:before { content: '\\ea87'; }
    .codicon-hubot:before { content: '\\ea94'; }
    .codicon-vm:before { content: '\\ea7a'; }
    .codicon-lock:before { content: '\\ea75'; }
    .codicon-key:before { content: '\\ea73'; }
    .codicon-server:before { content: '\\eb19'; }

    body {
      font-family: var(--vscode-font-family);
      font-size: 13px;
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 0;
      overflow-x: hidden;
      line-height: 1.5;
    }

    .container {
      max-width: 640px;
      margin: 0 auto;
      padding: 32px 24px;
    }

    /* Header */
    .header {
      text-align: center;
      margin-bottom: 40px;
    }

    .header h1 {
      font-size: 32px;
      font-weight: 600;
      margin-bottom: 12px;
      letter-spacing: -0.5px;
    }

    .header p {
      color: var(--vscode-descriptionForeground);
      font-size: 15px;
      line-height: 1.6;
    }

    /* Views */
    .view {
      display: none;
      animation: fadeIn 0.25s ease;
    }

    .view.active {
      display: block;
    }

    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(8px); }
      to { opacity: 1; transform: translateY(0); }
    }

    /* Loading state */
    .loading {
      text-align: center;
      padding: 60px 20px;
    }

    .spinner {
      width: 40px;
      height: 40px;
      border: 3px solid var(--vscode-input-border);
      border-top-color: var(--vscode-textLink-foreground);
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      margin: 0 auto 20px;
    }

    @keyframes spin {
      to { transform: rotate(360deg); }
    }

    .loading-text {
      color: var(--vscode-descriptionForeground);
      font-size: 14px;
    }

    /* Section titles */
    .section-title {
      font-size: 20px;
      font-weight: 600;
      margin-bottom: 20px;
      letter-spacing: -0.3px;
    }

    .section-subtitle {
      color: var(--vscode-descriptionForeground);
      font-size: 14px;
      margin-bottom: 24px;
      line-height: 1.6;
    }

    /* Credential/Option cards */
    .card-group {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-bottom: 24px;
    }

    .provider-card {
      padding: 18px 20px;
      margin-bottom: 12px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 8px;
      cursor: pointer;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
      background: var(--vscode-input-background);
      display: flex;
      align-items: center;
      gap: 14px;
    }

    .provider-card:hover {
      border-color: var(--vscode-focusBorder);
      box-shadow: 0 2px 4px 0 rgba(0, 0, 0, 0.08);
      transform: translateY(-1px);
    }

    .provider-card.selected {
      border-color: var(--vscode-focusBorder);
      background: var(--vscode-editor-background);
      box-shadow: 0 2px 6px 0 rgba(0, 0, 0, 0.12);
    }

    .card-icon {
      font-size: 24px;
      flex-shrink: 0;
    }

    .card-content {
      flex: 1;
      min-width: 0;
    }

    .card-title {
      font-weight: 600;
      font-size: 13px;
      margin-bottom: 2px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .card-description {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .badge {
      padding: 2px 6px;
      border-radius: 10px;
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }

    .badge.recommended {
      background: rgba(22, 163, 74, 0.2);
      color: var(--vscode-terminal-ansiGreen);
    }

    .badge.oauth {
      background: rgba(59, 130, 246, 0.2);
      color: var(--vscode-terminal-ansiBlue);
    }

    .badge.local {
      background: rgba(168, 85, 247, 0.2);
      color: var(--vscode-terminal-ansiMagenta);
    }

    /* Divider */
    .divider {
      display: flex;
      align-items: center;
      margin: 24px 0;
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }

    .divider::before,
    .divider::after {
      content: '';
      flex: 1;
      height: 1px;
      background: var(--vscode-panel-border);
    }

    .divider span {
      padding: 0 16px;
    }

    /* Action links */
    .action-link {
      color: var(--vscode-textLink-foreground);
      cursor: pointer;
      font-size: 13px;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .action-link:hover {
      text-decoration: underline;
    }

    /* Buttons */
    .btn-row {
      display: flex;
      gap: 10px;
      margin-top: 24px;
    }

    button {
      padding: 10px 20px;
      border: none;
      border-radius: 4px;
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    button:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .btn-primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      flex: 1;
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground);
    }

    .btn-secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }

    .btn-secondary:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground);
    }

    .btn-text {
      background: transparent;
      color: var(--vscode-textLink-foreground);
      padding: 10px 12px;
    }

    .btn-text:hover:not(:disabled) {
      background: var(--vscode-list-hoverBackground);
    }

    /* Form elements */
    .form-group {
      margin-bottom: 16px;
    }

    label {
      display: block;
      margin-bottom: 6px;
      font-size: 12px;
      font-weight: 500;
      color: var(--vscode-foreground);
    }

    input[type="text"],
    input[type="password"],
    select {
      width: 100%;
      padding: 10px 14px;
      font-size: 14px;
      font-family: inherit;
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border);
      border-radius: 6px;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }

    input:focus,
    select:focus {
      outline: none;
      border-color: var(--vscode-focusBorder);
      box-shadow: 0 0 0 2px rgba(0, 122, 204, 0.1);
    }

    .input-hint {
      margin-top: 4px;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }

    /* Status messages */
    .status-message {
      padding: 12px 16px;
      border-radius: 6px;
      font-size: 13px;
      margin-top: 16px;
      display: none;
      animation: slideIn 0.2s ease;
    }

    @keyframes slideIn {
      from { opacity: 0; transform: translateY(-4px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .status-message.show {
      display: block;
    }

    .status-message.success {
      background: rgba(22, 163, 74, 0.15);
      color: var(--vscode-terminal-ansiGreen);
      border: 1px solid rgba(22, 163, 74, 0.3);
    }

    .status-message.error {
      background: rgba(239, 68, 68, 0.15);
      color: var(--vscode-errorForeground);
      border: 1px solid rgba(239, 68, 68, 0.3);
    }

    .status-message.loading {
      background: rgba(59, 130, 246, 0.15);
      color: var(--vscode-terminal-ansiBlue);
      border: 1px solid rgba(59, 130, 246, 0.3);
    }

    /* Empty state */
    .empty-state {
      text-align: center;
      padding: 32px 20px;
      background: var(--vscode-input-background);
      border: 1px dashed var(--vscode-input-border);
      border-radius: 8px;
      margin-bottom: 24px;
    }

    .empty-state-icon {
      font-size: 40px;
      margin-bottom: 12px;
    }

    .empty-state-title {
      font-weight: 600;
      font-size: 14px;
      margin-bottom: 6px;
    }

    .empty-state-text {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }

    /* Provider grid (for manual selection) */
    .provider-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
      margin-bottom: 24px;
    }

    .provider-grid .card {
      flex-direction: column;
      align-items: flex-start;
      padding: 14px;
    }

    .provider-grid .card-icon {
      margin-bottom: 8px;
    }

    .provider-grid .card-content {
      width: 100%;
    }

    /* Category header */
    .category-header {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--vscode-descriptionForeground);
      margin: 20px 0 10px;
    }

    .category-header:first-child {
      margin-top: 0;
    }

    /* Success view */
    .success-view {
      text-align: center;
      padding: 40px 20px;
    }

    .success-icon {
      font-size: 56px;
      margin-bottom: 16px;
    }

    .success-title {
      font-size: 22px;
      font-weight: 600;
      margin-bottom: 8px;
    }

    .success-text {
      color: var(--vscode-descriptionForeground);
      font-size: 14px;
    }

    /* Back link */
    .back-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--vscode-textLink-foreground);
      font-size: 13px;
      cursor: pointer;
      margin-bottom: 20px;
    }

    .back-link:hover {
      text-decoration: underline;
    }

    /* Storage option inline */
    .storage-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 12px;
    }

    .storage-row label {
      margin: 0;
      flex-shrink: 0;
    }

    .storage-row select {
      flex: 1;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>AI Changelog Generator</h1>
      <p>Let's get you set up</p>
    </div>

    <!-- Loading View -->
    <div class="view active" id="loadingView">
      <div class="loading">
        <div class="spinner"></div>
        <div class="loading-text">Scanning for existing credentials...</div>
      </div>
    </div>

    <!-- Discovery View (credentials found) -->
    <div class="view" id="discoveryView">
      <h2 class="section-title">We Found Existing Credentials</h2>
      <p class="section-subtitle">
        Select a credential source to use, or configure a different provider.
      </p>

      <div class="card-group" id="credentialCards"></div>

      <div id="localProviderSection" style="display: none;">
        <p class="category-header">Local AI (Running)</p>
        <div class="card-group" id="localProviderCards"></div>
      </div>

      <div class="divider"><span>or</span></div>

      <div class="action-link" onclick="showManualSetup()">
        Configure a different provider...
      </div>

      <div class="btn-row">
        <button class="btn-text" onclick="skipSetup()">Skip for now</button>
      </div>
    </div>

    <!-- No Credentials View -->
    <div class="view" id="noCredentialsView">
      <div class="empty-state">
        <div class="empty-state-icon">&#128269;</div>
        <div class="empty-state-title">No Credentials Detected</div>
        <div class="empty-state-text">
          We didn't find any existing AI credentials on your system.
        </div>
      </div>

      <h2 class="section-title">How would you like to authenticate?</h2>

      <div class="card-group">
        <div class="card" onclick="showOAuthOptions()">
          <div class="card-icon">&#128273;</div>
          <div class="card-content">
            <div class="card-title">
              Sign In with OAuth
              <span class="badge recommended">Recommended</span>
            </div>
            <div class="card-description">Sign in with Google or Azure AD - no API key needed</div>
          </div>
        </div>

        <div class="card" onclick="showApiKeySetup()">
          <div class="card-icon">&#128274;</div>
          <div class="card-content">
            <div class="card-title">Enter API Key</div>
            <div class="card-description">Use an API key for any supported provider</div>
          </div>
        </div>

        <div class="card" onclick="showLocalProviders()">
          <div class="card-icon">&#129433;</div>
          <div class="card-content">
            <div class="card-title">
              Local AI
              <span class="badge local">Free</span>
            </div>
            <div class="card-description">Use Ollama or LM Studio - runs on your machine</div>
          </div>
        </div>
      </div>

      <div class="btn-row">
        <button class="btn-text" onclick="skipSetup()">Skip for now</button>
      </div>
    </div>

    <!-- OAuth Options View -->
    <div class="view" id="oauthView">
      <div class="back-link" onclick="goBack()">&#8592; Back</div>

      <h2 class="section-title">Sign In with OAuth</h2>
      <p class="section-subtitle">
        Choose a provider to sign in with. Your credentials will be stored securely.
      </p>

      <div class="card-group">
        <div class="card" onclick="startOAuth('google')">
          <div class="card-icon">&#10024;</div>
          <div class="card-content">
            <div class="card-title">Google Gemini</div>
            <div class="card-description">Sign in with your Google account</div>
          </div>
        </div>

        <div class="card" onclick="loginGitHub()">
          <div class="card-icon">&#128025;</div>
          <div class="card-content">
            <div class="card-title">
              GitHub Copilot
              <span class="badge oauth">Uses VS Code Auth</span>
            </div>
            <div class="card-description">Use your existing GitHub Copilot subscription</div>
          </div>
        </div>

        <div class="card" onclick="startOAuth('azure')">
          <div class="card-icon">&#9729;</div>
          <div class="card-content">
            <div class="card-title">Azure AD</div>
            <div class="card-description">Sign in with your Azure Active Directory account</div>
          </div>
        </div>
      </div>

      <div id="oauthStatus" class="status"></div>
    </div>

    <!-- API Key Setup View -->
    <div class="view" id="apiKeyView">
      <div class="back-link" onclick="goBack()">&#8592; Back</div>

      <h2 class="section-title">Enter Provider Credentials</h2>
      <p class="section-subtitle">
        Select a provider and enter your API key.
      </p>

      <div class="form-group">
        <label for="providerSelect">Provider</label>
        <select id="providerSelect" onchange="onProviderChange()">
          <option value="">Select a provider...</option>
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic (Claude)</option>
          <option value="google">Google Gemini</option>
          <option value="azure">Azure OpenAI</option>
          <option value="bedrock">AWS Bedrock</option>
          <option value="huggingface">Hugging Face</option>
        </select>
      </div>

      <div class="form-group">
        <label for="apiKeyInput">API Key</label>
        <input type="password" id="apiKeyInput" placeholder="Enter your API key..." />
      </div>

      <div id="azureFields" style="display: none;">
        <div class="form-group">
          <label for="azureEndpoint">Azure Endpoint</label>
          <input type="text" id="azureEndpoint" placeholder="https://your-resource.openai.azure.com" />
        </div>
        <div class="form-group">
          <label for="azureDeployment">Deployment Name</label>
          <input type="text" id="azureDeployment" placeholder="gpt-4" />
        </div>
      </div>

      <div id="bedrockFields" style="display: none;">
        <div class="form-group">
          <label for="awsSecretAccessKey">AWS Secret Access Key</label>
          <input type="password" id="awsSecretAccessKey" placeholder="Enter the secret access key" />
        </div>
        <div class="form-group">
          <label for="awsSessionToken">AWS Session Token (temporary credentials only)</label>
          <input type="password" id="awsSessionToken" placeholder="Optional" />
        </div>
        <div class="form-group">
          <label for="awsRegion">AWS Region</label>
          <input type="text" id="awsRegion" value="us-east-1" />
        </div>
      </div>

      <div class="storage-row">
        <label>Store in:</label>
        <select id="storageSelect">
          <option value="secrets">Secure Storage (Recommended)</option>
          <option value="env">Environment File (.env.local)</option>
          <option value="keychain">OS Keychain</option>
          <option value="config">Encrypted Config File</option>
        </select>
      </div>

      <div id="apiKeyStatus" class="status"></div>

      <div class="btn-row">
        <button class="btn-primary" onclick="saveApiKey()" id="saveApiKeyBtn" disabled>
          Save & Continue
        </button>
      </div>
    </div>

    <!-- Local Providers View -->
    <div class="view" id="localView">
      <div class="back-link" onclick="goBack()">&#8592; Back</div>

      <h2 class="section-title">Local AI Providers</h2>
      <p class="section-subtitle">
        Use AI models running on your machine. No API key or internet required.
      </p>

      <div class="card-group">
        <div class="card" onclick="useLocalProvider('ollama')">
          <div class="card-icon">&#129433;</div>
          <div class="card-content">
            <div class="card-title">Ollama</div>
            <div class="card-description">Run Llama 3.3, DeepSeek-R1, Gemma 3, and more</div>
          </div>
        </div>

        <div class="card" onclick="useLocalProvider('lmstudio')">
          <div class="card-icon">&#128187;</div>
          <div class="card-content">
            <div class="card-title">LM Studio</div>
            <div class="card-description">Load any GGUF model with a visual interface</div>
          </div>
        </div>
      </div>

      <div id="localStatus" class="status"></div>
    </div>

    <!-- Manual Provider Selection View -->
    <div class="view" id="manualView">
      <div class="back-link" onclick="goBack()">&#8592; Back</div>

      <h2 class="section-title">Choose AI Provider</h2>

      <p class="category-header">Cloud Providers</p>
      <div class="provider-grid" id="cloudProviders"></div>

      <p class="category-header">Local Providers (Free, Private)</p>
      <div class="provider-grid" id="localProviderGrid"></div>
    </div>

    <!-- Success View -->
    <div class="view" id="successView">
      <div class="success-view">
        <div class="success-icon">&#9989;</div>
        <div class="success-title">You're All Set!</div>
        <div class="success-text" id="successText">
          Connected to OpenAI. You can now generate commit messages and changelogs.
        </div>
      </div>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();

    let currentView = 'loadingView';
    let previousView = null;
    let detectedCredentials = [];
    let localProviders = [];

    function showView(viewId) {
      previousView = currentView;
      currentView = viewId;

      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      document.getElementById(viewId).classList.add('active');
    }

    function goBack() {
      if (previousView) {
        showView(previousView);
      }
    }

    // Message handlers
    window.addEventListener('message', event => {
      const msg = event.data;

      switch (msg.type) {
        case 'detectionStarted':
          showView('loadingView');
          break;

        case 'detectionComplete':
          detectedCredentials = msg.credentials || [];
          localProviders = msg.localProviders || [];

          if (msg.hasCredentials) {
            renderCredentials();
            showView('discoveryView');
          } else {
            showView('noCredentialsView');
          }
          break;

        case 'oauthStarted':
          showStatus('oauthStatus', 'loading', 'Opening browser for authentication...');
          break;

        case 'oauthError':
          showStatus('oauthStatus', 'error', msg.error);
          break;

        case 'githubLoginStarted':
          showStatus('oauthStatus', 'loading', 'Authenticating with GitHub...');
          break;

        case 'githubLoginError':
          showStatus('oauthStatus', 'error', msg.error);
          break;

        case 'testingConnection':
          showStatus('apiKeyStatus', 'loading', 'Testing connection...');
          showStatus('localStatus', 'loading', 'Testing connection...');
          showStatus('oauthStatus', 'loading', 'Testing connection...');
          break;

        case 'connectionError':
          showStatus('apiKeyStatus', 'error', msg.error);
          showStatus('localStatus', 'error', msg.error);
          showStatus('oauthStatus', 'error', msg.error);
          break;

        case 'apiKeyError':
          showStatus('apiKeyStatus', 'error', msg.error);
          break;

        case 'setupError':
          showStatus('apiKeyStatus', 'error', msg.error);
          showStatus('localStatus', 'error', msg.error);
          showStatus('oauthStatus', 'error', msg.error);
          break;

        case 'setupComplete':
          document.getElementById('successText').textContent =
            'Connected to ' + msg.providerName + '. You can now generate commit messages and changelogs.';
          showView('successView');
          break;

        case 'providers':
          renderProviderGrid(msg.cloud, msg.local);
          break;
      }
    });

    // Element builders. Every provider-supplied value (names, descriptions,
    // credential metadata) is assigned as text, so nothing reaching this panel
    // can be parsed as markup. Only the static class names below are markup.
    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    function buildCard(icon, title, description, badges) {
      const card = el('div', 'card');
      card.appendChild(el('div', 'card-icon', icon));

      const content = el('div', 'card-content');
      const titleNode = el('div', 'card-title', title);
      for (const badge of badges || []) {
        titleNode.appendChild(el('span', 'badge ' + badge.className, badge.label));
      }
      content.appendChild(titleNode);
      content.appendChild(el('div', 'card-description', description));

      card.appendChild(content);
      return card;
    }

    function renderCredentials() {
      const container = document.getElementById('credentialCards');
      container.replaceChildren();

      for (const cred of detectedCredentials) {
        const badges = [];
        if (cred.isRecommended) {
          badges.push({ className: 'recommended', label: 'Recommended' });
        }
        if (cred.authType === 'oauth_token') {
          badges.push({ className: 'oauth', label: 'OAuth' });
        }

        const card = buildCard(
          getProviderIcon(cred.provider),
          cred.providerDisplayName,
          cred.description,
          badges
        );
        card.onclick = () => useCredential(cred.id);
        container.appendChild(card);
      }

      // Render local providers if any
      if (localProviders.length > 0) {
        document.getElementById('localProviderSection').style.display = 'block';
        const localContainer = document.getElementById('localProviderCards');
        localContainer.replaceChildren();

        for (const provider of localProviders) {
          const card = buildCard(provider.icon, provider.name, provider.description, [
            { className: 'local', label: 'Local' },
          ]);
          card.onclick = () => useLocalProvider(provider.id);
          localContainer.appendChild(card);
        }
      }
    }

    function renderProviderGrid(cloud, local) {
      const cloudContainer = document.getElementById('cloudProviders');
      const localContainer = document.getElementById('localProviderGrid');

      cloudContainer.replaceChildren();
      localContainer.replaceChildren();

      for (const p of cloud) {
        cloudContainer.appendChild(createProviderCard(p));
      }

      for (const p of local) {
        localContainer.appendChild(createProviderCard(p));
      }
    }

    function createProviderCard(provider) {
      const card = buildCard(provider.icon, provider.name, provider.description, []);
      card.onclick = () => selectProvider(provider);
      return card;
    }

    function getProviderIcon(provider) {
      // Literal characters rather than HTML entities: these are assigned via
      // textContent, which does not decode entity references.
      const icons = {
        'openai': '🤖',
        'anthropic': '🧠',
        'google': '✨',
        'azure': '☁',
        'github-copilot': '🐙',
        'huggingface': '🤗',
        'ollama': '🦙',
        'lmstudio': '💻',
        'bedrock': '🚀',
        'vertex': '📊'
      };
      return icons[provider] || '🤖';
    }

    function useCredential(credentialId) {
      vscode.postMessage({ type: 'useCredential', credentialId });
    }

    function useLocalProvider(provider) {
      vscode.postMessage({ type: 'useLocalProvider', provider });
    }

    function showManualSetup() {
      vscode.postMessage({ type: 'getProviders' });
      showView('manualView');
    }

    function showOAuthOptions() {
      showView('oauthView');
    }

    function showApiKeySetup() {
      showView('apiKeyView');
    }

    function showLocalProviders() {
      showView('localView');
    }

    function selectProvider(provider) {
      if (provider.category === 'local') {
        useLocalProvider(provider.id);
      } else if (provider.supportsOAuth && provider.id !== 'huggingface') {
        if (provider.id === 'github-copilot') {
          loginGitHub();
        } else {
          startOAuth(provider.id);
        }
      } else {
        document.getElementById('providerSelect').value = provider.id;
        onProviderChange();
        showView('apiKeyView');
      }
    }

    function startOAuth(provider) {
      vscode.postMessage({ type: 'startOAuth', provider });
    }

    function loginGitHub() {
      vscode.postMessage({ type: 'loginGitHub' });
    }

    function onProviderChange() {
      const provider = document.getElementById('providerSelect').value;
      document.getElementById('azureFields').style.display =
        provider === 'azure' ? 'block' : 'none';
      document.getElementById('bedrockFields').style.display =
        provider === 'bedrock' ? 'block' : 'none';
      document.querySelector('label[for="apiKeyInput"]').textContent =
        provider === 'bedrock' ? 'AWS Access Key ID' : 'API Key';

      updateSaveButton();
    }

    function updateSaveButton() {
      const provider = document.getElementById('providerSelect').value;
      const apiKey = document.getElementById('apiKeyInput').value;

      let canSave = provider && apiKey && apiKey.length >= 10;

      if (provider === 'azure') {
        const endpoint = document.getElementById('azureEndpoint').value;
        const deployment = document.getElementById('azureDeployment').value;
        canSave = canSave && endpoint && deployment;
      } else if (provider === 'bedrock') {
        const secretAccessKey = document.getElementById('awsSecretAccessKey').value;
        const region = document.getElementById('awsRegion').value;
        canSave = /^(AKIA|ASIA)[A-Z0-9]{16}$/.test(apiKey) && secretAccessKey && region;
      }

      document.getElementById('saveApiKeyBtn').disabled = !canSave;
    }

    // Add input listeners
    document.getElementById('apiKeyInput').addEventListener('input', updateSaveButton);
    document.getElementById('azureEndpoint').addEventListener('input', updateSaveButton);
    document.getElementById('azureDeployment').addEventListener('input', updateSaveButton);
    document.getElementById('awsSecretAccessKey').addEventListener('input', updateSaveButton);
    document.getElementById('awsRegion').addEventListener('input', updateSaveButton);

    function saveApiKey() {
      const provider = document.getElementById('providerSelect').value;
      const apiKey = document.getElementById('apiKeyInput').value;
      const storageMode = document.getElementById('storageSelect').value;

      const extraConfig = {};
      if (provider === 'azure') {
        extraConfig.azureEndpoint = document.getElementById('azureEndpoint').value;
        extraConfig.azureDeploymentName = document.getElementById('azureDeployment').value;
      } else if (provider === 'bedrock') {
        extraConfig.awsSecretAccessKey = document.getElementById('awsSecretAccessKey').value;
        extraConfig.awsSessionToken = document.getElementById('awsSessionToken').value;
        extraConfig.awsRegion = document.getElementById('awsRegion').value;
      }

      vscode.postMessage({
        type: 'saveApiKey',
        provider,
        apiKey,
        storageMode,
        extraConfig
      });
    }

    function skipSetup() {
      vscode.postMessage({ type: 'skipSetup' });
    }

    function showStatus(elementId, type, message) {
      const el = document.getElementById(elementId);
      if (!el) return;

      el.className = 'status show ' + type;
      el.textContent = message;
    }
  </script>
</body>
</html>`
  }
}
