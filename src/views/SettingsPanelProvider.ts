import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'
import { StatusService } from '../services/StatusService.js'
import { getNonce } from '../utils/nonce.js'

/**
 * Credential item for UI display
 */
interface CredentialItem {
  id: string
  provider: string
  providerDisplayName: string
  source: string
  sourceDisplayName: string
  authType: string
  isActive: boolean
  isRecommended: boolean
  description: string
  value: string // Redacted
}

/**
 * Settings Panel Provider with Credential Management
 *
 * Features:
 * - Active provider display with connection status
 * - All available credentials with ability to switch
 * - Model configuration (model, temperature, analysis level)
 * - Add new credentials (OAuth, API Key, Local AI)
 * - Advanced options (re-detect, clear, diagnostics)
 */
export class SettingsPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ai-changelog-settings-view'
  private _view?: vscode.WebviewView
  private _activeProvider: string = 'openai'
  private _connectionStatus: 'connected' | 'disconnected' | 'testing' | 'unknown' = 'unknown'
  private _cachedHtml?: string
  private _lastRefreshTime: number = 0

  // All supported providers - icons use codicon HTML for webview compatibility
  private readonly _providers = [
    {
      id: 'openai',
      name: 'OpenAI',
      icon: '<span class="codicon codicon-robot"></span>',
      models: [
        'gpt-5.2-pro',
        'gpt-5-pro',
        'gpt-5-codex',
        'o4-mini',
        'o3',
        'o3-pro',
        'gpt-4.1',
        'gpt-4.1-mini',
        'gpt-4o',
        'gpt-4o-mini',
      ],
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      icon: '<span class="codicon codicon-brain"></span>',
      models: [
        'claude-opus-4-5-20251101',
        'claude-sonnet-4-5-20250929',
        'claude-haiku-4-5-20251001',
        'claude-opus-4-20250617',
        'claude-sonnet-4-20250514',
      ],
    },
    {
      id: 'google',
      name: 'Google Gemini',
      icon: '<span class="codicon codicon-sparkle"></span>',
      models: [
        'gemini-3-pro',
        'gemini-3-flash',
        'gemini-3-pro-preview',
        'gemini-3-flash-preview',
        'gemini-2.5-pro',
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
      ],
    },
    {
      id: 'azure',
      name: 'Azure OpenAI',
      icon: '<span class="codicon codicon-cloud"></span>',
      models: [
        'gpt-5.2-pro',
        'gpt-5-pro',
        'o4-mini',
        'o3',
        'o3-pro',
        'gpt-4.1',
        'gpt-4.1-mini',
        'gpt-4o',
        'gpt-4o-mini',
      ],
    },
    {
      id: 'github-copilot',
      name: 'GitHub Copilot',
      icon: '<span class="codicon codicon-github"></span>',
      models: ['gpt-4o', 'claude-sonnet-4-5-20250929'],
    },
    {
      id: 'huggingface',
      name: 'Hugging Face',
      icon: '<span class="codicon codicon-hubot"></span>',
      models: [
        'deepseek-ai/DeepSeek-R1',
        'deepseek-ai/DeepSeek-V3',
        'Qwen/Qwen3-72B-Instruct',
        'meta-llama/Llama-4-70B-Instruct',
        'mistralai/Mistral-Large-3',
      ],
    },
    {
      id: 'ollama',
      name: 'Ollama',
      icon: '<span class="codicon codicon-server"></span>',
      models: [
        'llama3.3',
        'deepseek-r1',
        'gemma3',
        'qwen3',
        'phi4',
        'phi4-reasoning',
        'gpt-oss',
        'mistral-large-3',
        'llama3.2',
        'gemma2',
        'qwen2.5',
      ],
    },
    {
      id: 'lmstudio',
      name: 'LM Studio',
      icon: '<span class="codicon codicon-vm"></span>',
      models: ['local-model'],
    },
  ]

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

    // Use cached HTML if available and view was recently loaded
    const now = Date.now()
    if (this._cachedHtml && now - this._lastRefreshTime < 5000) {
      webviewView.webview.html = this._cachedHtml
    } else {
      this._cachedHtml = this._getHtmlForWebview()
      webviewView.webview.html = this._cachedHtml
      this._lastRefreshTime = now
    }

    webviewView.webview.onDidReceiveMessage(async (message) => {
      await this._handleMessage(message)
    })

    // Load initial state
    this._loadSettings()
  }

  /**
   * Handle messages from webview
   */
  private async _handleMessage(message: { type: string; [key: string]: unknown }): Promise<void> {
    switch (message.type) {
      case 'loadSettings':
        await this._loadSettings()
        break

      case 'refreshCredentials':
        await this._detectAndSendCredentials()
        break

      case 'switchCredential':
        await this._switchCredential(message.credentialId as string)
        break

      case 'testConnection':
        await this._testConnection()
        break

      case 'saveModelSettings':
        await this._saveModelSettings(message.settings as Record<string, unknown>)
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
          message.extraConfig as Record<string, string> | undefined
        )
        break

      case 'useLocalProvider':
        await this._useLocalProvider(message.provider as string)
        break

      case 'clearCredential':
        await this._clearCredential(message.provider as string)
        break

      case 'clearAllCredentials':
        await this._clearAllCredentials()
        break

      case 'showDiagnostics':
        await vscode.commands.executeCommand('ai-changelog.showEnvDiagnostics')
        break

      case 'openOnboarding':
        await vscode.commands.executeCommand('ai-changelog.showOnboarding')
        break
    }
  }

  /**
   * Load current settings and send to webview
   */
  private async _loadSettings(): Promise<void> {
    const config = vscode.workspace.getConfiguration('aiChangelog')
    this._activeProvider = config.get<string>('provider', 'openai')
    const analysisMode = config.get<string>('analysisMode', 'standard')

    // Load model settings
    const modelSettings = {
      provider: this._activeProvider,
      model: config.get<string>('model', ''),
      temperature: config.get<number>('temperature', 0.3),
      analysisMode,
      outputFormat: config.get<string>('outputFormat', 'markdown'),
      includeAttribution: config.get<boolean>('includeAttribution', true),
      // Azure specific - read from VSCode settings first, fallback to config manager
      azureEndpoint: (() => {
        const fromSettings = config.get<string>('azureEndpoint')
        const fromConfig = this._configManager.get('AZURE_OPENAI_ENDPOINT')
        return fromSettings || fromConfig || ''
      })(),
      azureDeploymentName: (() => {
        const fromSettings = config.get<string>('azureDeploymentName')
        const fromConfig = this._configManager.get('AZURE_OPENAI_DEPLOYMENT_NAME')
        return fromSettings || fromConfig || ''
      })(),
      // Local providers
      ollamaHost: config.get<string>('ollamaHost', 'http://localhost:11434'),
      ollamaModel: config.get<string>('ollamaModel', ''),
      lmStudioHost: config.get<string>('lmStudioHost', 'http://localhost:1234'),
    }

    // Get provider info
    const providerInfo = this._providers.find((p) => p.id === this._activeProvider)

    // Detect all credentials
    await this._detectAndSendCredentials()

    // Send settings
    this._sendMessage({
      type: 'settingsLoaded',
      settings: modelSettings,
      activeProvider: {
        id: this._activeProvider,
        name: providerInfo?.name || this._activeProvider,
        icon: providerInfo?.icon || '<span class="codicon codicon-robot"></span>',
        models: providerInfo?.models || [],
      },
      providers: this._providers,
      connectionStatus: this._connectionStatus,
    })
  }

  /**
   * Detect credentials and send to webview
   */
  private async _detectAndSendCredentials(): Promise<void> {
    try {
      const credentialAdapter = this._configManager.getCredentialAdapter()
      if (!credentialAdapter) {
        throw new Error('Credential adapter not initialized')
      }

      const credentialStatus = await credentialAdapter.getCredentialStatus()
      const credentialItems: CredentialItem[] = []

      for (const status of credentialStatus) {
        if (status.hasCredential) {
          credentialItems.push({
            id: `${status.provider}::${status.source}`,
            provider: status.provider,
            providerDisplayName: this._getProviderDisplayName(status.provider),
            source: status.source || 'unknown',
            sourceDisplayName: status.sourceLabel || status.source || 'Unknown',
            authType: status.authType || 'api_key',
            isActive: status.provider === this._activeProvider,
            isRecommended: status.authType === 'oauth_token',
            description: this._getCredentialDescriptionFromStatus(status),
            value: '***', // Redacted for security
          })
        }
      }

      // Check for local providers
      const localProviders = await this._checkLocalProviders()

      this._sendMessage({
        type: 'credentialsDetected',
        credentials: credentialItems,
        localProviders,
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'credentialsDetected',
        credentials: [],
        localProviders: [],
        error: errorMsg,
      })
    }
  }

  /**
   * Check for running local providers
   */
  private async _checkLocalProviders(): Promise<
    Array<{ id: string; name: string; icon: string; status: string }>
  > {
    const available: Array<{ id: string; name: string; icon: string; status: string }> = []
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
          id: 'ollama',
          name: 'Ollama',
          icon: '<span class="codicon codicon-hubot"></span>',
          status: `${modelCount} model${modelCount !== 1 ? 's' : ''} available`,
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
          id: 'lmstudio',
          name: 'LM Studio',
          icon: '<span class="codicon codicon-vm"></span>',
          status: `${modelCount} model${modelCount !== 1 ? 's' : ''} loaded`,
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
  private _getCredentialDescriptionFromStatus(status: any): string {
    const sourceDesc = status.sourceLabel || status.source || 'Unknown'

    if (status.authType === 'oauth_token') {
      return `OAuth token via ${sourceDesc}`
    }

    return `API key from ${sourceDesc}`
  }

  /**
   * Get provider display name
   */
  private _getProviderDisplayName(provider: string): string {
    const providerInfo = this._providers.find((p) => p.id === provider)
    return providerInfo ? providerInfo.name : provider
  }

  /**
   * Switch to a different credential
   */
  private async _switchCredential(credentialId: string): Promise<void> {
    // Parse credential ID (format: provider::source)
    const delimiterIndex = credentialId.indexOf('::')
    if (delimiterIndex === -1) {
      throw new Error(`Invalid credential ID format: ${credentialId}`)
    }
    const provider = credentialId.substring(0, delimiterIndex)
    const source = credentialId.substring(delimiterIndex + 2)

    try {
      const credentialAdapter = this._configManager.getCredentialAdapter()
      if (!credentialAdapter) {
        throw new Error('Credential adapter not initialized')
      }

      // Set preference for this provider/source combination
      await credentialAdapter.setPreferredSource(provider, source)

      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)

      this._activeProvider = provider

      // Reinitialize and test
      await this._configManager.initialize()
      await this._testConnection()

      // Refresh UI
      await this._loadSettings()

      StatusService.updateStatus(this._configManager)

      this._sendMessage({
        type: 'actionSuccess',
        message: `Switched to ${this._getProviderDisplayName(provider)}`,
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'actionError',
        error: errorMsg,
      })
    }
  }

  /**
   * Test current connection
   */
  private async _testConnection(): Promise<void> {
    this._connectionStatus = 'testing'
    this._sendMessage({ type: 'connectionTesting' })

    try {
      await vscode.commands.executeCommand('ai-changelog.testConnection')
      this._connectionStatus = 'connected'
      this._sendMessage({
        type: 'connectionResult',
        status: 'connected',
        message: 'Connection successful',
      })
    } catch (error) {
      this._connectionStatus = 'disconnected'
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'connectionResult',
        status: 'disconnected',
        message: errorMsg,
      })
    }
  }

  /**
   * Save model settings
   */
  private async _saveModelSettings(settings: Record<string, unknown>): Promise<void> {
    try {
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      const normalizedSettings = { ...settings }

      const globalSettings = [
        'provider',
        'model',
        'temperature',
        'analysisMode',
        'outputFormat',
        'includeAttribution',
        'azureEndpoint',
        'azureDeploymentName',
        'ollamaHost',
        'ollamaModel',
        'lmStudioHost',
      ]

      for (const [key, value] of Object.entries(normalizedSettings)) {
        if (value !== undefined && value !== null && globalSettings.includes(key)) {
          await wsConfig.update(key, value, vscode.ConfigurationTarget.Global)
        }
      }

      // If provider changed, update active provider
      if (normalizedSettings.provider && typeof normalizedSettings.provider === 'string') {
        this._activeProvider = normalizedSettings.provider
      }

      await this._configManager.initialize()
      StatusService.updateStatus(this._configManager)

      this._sendMessage({
        type: 'settingsSaved',
        message: 'Settings saved successfully',
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'actionError',
        error: `Failed to save: ${errorMsg}`,
      })
    }
  }

  /**
   * Start OAuth flow
   */
  private async _startOAuth(provider: 'google' | 'azure'): Promise<void> {
    this._sendMessage({ type: 'oauthStarted', provider })

    try {
      const result = await this._configManager.startOAuthFlow(provider)

      if (result.success) {
        const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
        await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
        this._activeProvider = provider

        await this._configManager.initialize()
        await this._testConnection()
        await this._loadSettings()

        StatusService.updateStatus(this._configManager)

        this._sendMessage({
          type: 'oauthComplete',
          provider,
        })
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
   * Login with GitHub for Copilot
   */
  private async _loginGitHub(): Promise<void> {
    this._sendMessage({ type: 'githubLoginStarted' })

    try {
      const success = await this._configManager.loginWithGitHub()

      if (success) {
        const copilotStatus = await this._configManager.checkCopilotAccess()

        if (copilotStatus.hasAccess) {
          const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
          await wsConfig.update('provider', 'github-copilot', vscode.ConfigurationTarget.Global)
          this._activeProvider = 'github-copilot'

          await this._configManager.initialize()
          await this._testConnection()
          await this._loadSettings()

          StatusService.updateStatus(this._configManager)

          this._sendMessage({
            type: 'githubLoginComplete',
          })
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
   * Save API key for a provider
   */
  private async _saveApiKey(
    provider: string,
    apiKey: string,
    extraConfig?: Record<string, string>
  ): Promise<void> {
    if (!apiKey || apiKey.length < 10) {
      this._sendMessage({
        type: 'apiKeyError',
        error: 'API key is too short or empty',
      })
      return
    }

    try {
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')

      const credential =
        provider === 'bedrock'
          ? {
              accessKeyId: apiKey,
              secretAccessKey: extraConfig?.awsSecretAccessKey || '',
              sessionToken: extraConfig?.awsSessionToken,
              region: extraConfig?.awsRegion || 'us-east-1',
            }
          : apiKey
      await this._configManager.storeCredential(provider, credential)

      // Set provider
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
      this._activeProvider = provider

      // Save extra config (Azure endpoint, etc.)
      if (extraConfig) {
        for (const [key, value] of Object.entries(extraConfig)) {
          if (value && !key.startsWith('aws')) {
            await wsConfig.update(key, value, vscode.ConfigurationTarget.Global)
          }
        }
      }

      await this._configManager.initialize()
      await this._testConnection()
      await this._loadSettings()

      StatusService.updateStatus(this._configManager)

      this._sendMessage({
        type: 'apiKeySaved',
        provider,
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'apiKeyError',
        error: errorMsg,
      })
    }
  }

  /**
   * Use a local provider
   */
  private async _useLocalProvider(provider: string): Promise<void> {
    try {
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
      this._activeProvider = provider

      await this._configManager.initialize()
      await this._testConnection()
      await this._loadSettings()

      StatusService.updateStatus(this._configManager)

      this._sendMessage({
        type: 'actionSuccess',
        message: `Switched to ${provider === 'ollama' ? 'Ollama' : 'LM Studio'}`,
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'actionError',
        error: errorMsg,
      })
    }
  }

  /**
   * Clear credential for a provider
   */
  private async _clearCredential(provider: string): Promise<void> {
    try {
      await this._configManager.clearCredential(provider)
      await this._loadSettings()

      this._sendMessage({
        type: 'actionSuccess',
        message: `Cleared credential for ${this._getProviderDisplayName(provider)}`,
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'actionError',
        error: errorMsg,
      })
    }
  }

  /**
   * Clear all stored credentials
   */
  private async _clearAllCredentials(): Promise<void> {
    const confirm = await vscode.window.showWarningMessage(
      'Clear all stored API keys and credentials?',
      { modal: true },
      'Clear All'
    )

    if (confirm !== 'Clear All') {
      return
    }

    try {
      const adapter = this._configManager.getCredentialAdapter()
      const providers = (await adapter?.listProviders()) || []
      for (const provider of providers) {
        await this._configManager.clearCredential(provider)
      }

      await this._loadSettings()
      const remainingProviders = (await adapter?.listProviders()) || []
      const message =
        remainingProviders.length > 0
          ? `Cleared extension-managed credentials. External credentials remain for: ${remainingProviders.join(', ')}`
          : 'Cleared all detected credentials'

      this._sendMessage({
        type: 'actionSuccess',
        message,
      })

      vscode.window.showInformationMessage(message)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'actionError',
        error: errorMsg,
      })
    }
  }

  private _sendMessage(message: Record<string, unknown>): void {
    this._view?.webview.postMessage(message)
  }

  private _getHtmlForWebview(): string {
    const nonce = getNonce()
    const webview = this._view?.webview
    const cspSource = webview?.cspSource || ''

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${cspSource} https://microsoft.github.io;">
  <title>AI Changelog Settings</title>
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
    .codicon-brain:before { content: '\\ea92'; }
    .codicon-sparkle:before { content: '\\eb56'; }
    .codicon-cloud:before { content: '\\ebaa'; }
    .codicon-github:before { content: '\\ea84'; }
    .codicon-hubot:before { content: '\\ea94'; }
    .codicon-server:before { content: '\\eb19'; }
    .codicon-vm:before { content: '\\ea7a'; }
    .codicon-plug:before { content: '\\eb11'; }
    .codicon-refresh:before { content: '\\eb37'; }
    .codicon-search:before { content: '\\ea6d'; }
    .codicon-checklist:before { content: '\\eb05'; }
    .codicon-trash:before { content: '\\ea81'; }
    .codicon-lock:before { content: '\\ea75'; }
    .codicon-key:before { content: '\\ea73'; }
    .codicon-folder:before { content: '\\ea83'; }
    .codicon-symbol-misc:before { content: '\\eb52'; }
    .codicon-desktop-download:before { content: '\\eb52'; }
    .codicon-graph:before { content: '\\eb66'; }
    .codicon-rocket:before { content: '\\eb44'; }

    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
      padding: 0;
    }

    .container {
      padding: 12px;
    }

    /* Views */
    .view {
      display: none;
      animation: fadeIn 0.2s ease;
    }

    .view.active {
      display: block;
    }

    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    /* Section */
    .section {
      margin-bottom: 20px;
      padding: 16px;
      background: var(--vscode-editor-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 8px;
    }

    .section-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }

    .section-title {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--vscode-descriptionForeground);
    }

    /* Active Provider Card */
    .active-provider {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px 14px;
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 8px;
      margin-bottom: 12px;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }

    .active-provider:hover {
      border-color: var(--vscode-focusBorder);
    }

    .active-provider-icon {
      font-size: 24px;
    }

    .active-provider-info {
      flex: 1;
    }

    .active-provider-name {
      font-weight: 600;
      font-size: 13px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .active-provider-status {
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }

    /* Status indicator */
    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
    }

    .status-dot.connected {
      background: var(--vscode-terminal-ansiGreen);
    }

    .status-dot.disconnected {
      background: var(--vscode-errorForeground);
    }

    .status-dot.testing {
      background: var(--vscode-terminal-ansiYellow);
      animation: pulse 1s infinite;
    }

    .status-dot.unknown {
      background: var(--vscode-descriptionForeground);
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }

    /* Credential list */
    .credential-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 200px;
      overflow-y: auto;
    }

    .credential-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 6px;
      cursor: pointer;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }

    .credential-item:hover {
      border-color: var(--vscode-focusBorder);
      background: var(--vscode-list-hoverBackground);
    }

    .credential-item.active {
      border-color: var(--vscode-focusBorder);
      background: var(--vscode-list-activeSelectionBackground);
    }

    .credential-item-icon {
      font-size: 16px;
    }

    .credential-item-info {
      flex: 1;
      min-width: 0;
    }

    .credential-item-name {
      font-size: 12px;
      font-weight: 500;
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .credential-item-source {
      font-size: 10px;
      color: var(--vscode-descriptionForeground);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Badges */
    .badge {
      padding: 1px 5px;
      border-radius: 8px;
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.2px;
    }

    .badge.oauth {
      background: rgba(59, 130, 246, 0.2);
      color: var(--vscode-terminal-ansiBlue);
    }

    .badge.active {
      background: rgba(22, 163, 74, 0.2);
      color: var(--vscode-terminal-ansiGreen);
    }

    .badge.local {
      background: rgba(168, 85, 247, 0.2);
      color: var(--vscode-terminal-ansiMagenta);
    }

    /* Form inputs */
    .form-group {
      margin-bottom: 16px;
    }

    .form-label {
      display: block;
      font-size: 12px;
      font-weight: 500;
      margin-bottom: 6px;
      color: var(--vscode-foreground);
    }

    .form-input,
    .form-select {
      width: 100%;
      padding: 8px 10px;
      font-size: 13px;
      font-family: var(--vscode-font-family);
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border);
      border-radius: 6px;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }

    input[type="password"] {
      font-family: monospace;
    }

    input:focus, select:focus {
      outline: none;
      border-color: var(--vscode-focusBorder);
    }

    input[type="range"] {
      padding: 0;
      height: 4px;
      -webkit-appearance: none;
      background: var(--vscode-input-border);
      border: none;
      border-radius: 2px;
    }

    input[type="range"]::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 14px;
      height: 14px;
      background: var(--vscode-button-background);
      border-radius: 50%;
      cursor: pointer;
    }

    .range-value {
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      margin-left: 8px;
    }

    .range-row {
      display: flex;
      align-items: center;
    }

    .range-row input {
      flex: 1;
    }

    .input-hint {
      font-size: 10px;
      color: var(--vscode-descriptionForeground);
      margin-top: 2px;
    }

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 8px 14px;
      font-size: 12px;
      font-weight: 500;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }

    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .btn-primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground);
      transform: translateY(-1px);
    }

    .btn-secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }

    .btn-secondary:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground);
    }

    .btn-icon {
      background: transparent;
      color: var(--vscode-foreground);
      padding: 4px 6px;
    }

    .btn-icon:hover:not(:disabled) {
      background: var(--vscode-list-hoverBackground);
    }

    .btn-danger {
      background: rgba(239, 68, 68, 0.15);
      color: var(--vscode-errorForeground);
    }

    .btn-danger:hover:not(:disabled) {
      background: rgba(239, 68, 68, 0.25);
    }

    .btn-row {
      display: flex;
      gap: 6px;
      margin-top: 10px;
    }

    .btn-full {
      width: 100%;
    }

    /* Status messages */
    .status-message {
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 12px;
      margin-top: 12px;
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

    /* Add credential section */
    .add-options {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 6px;
    }

    .add-option {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 12px 10px;
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 6px;
      cursor: pointer;
      transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }

    .add-option:hover {
      border-color: var(--vscode-focusBorder);
      box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
      transform: translateY(-1px);
    }

    .add-option-icon {
      font-size: 18px;
      margin-bottom: 4px;
    }

    .add-option-text {
      font-size: 10px;
      text-align: center;
      color: var(--vscode-foreground);
    }

    /* Back link */
    .back-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      color: var(--vscode-textLink-foreground);
      cursor: pointer;
      margin-bottom: 10px;
    }

    .back-link:hover {
      text-decoration: underline;
    }

    /* Empty state */
    .empty-state {
      text-align: center;
      padding: 16px;
      color: var(--vscode-descriptionForeground);
      font-size: 11px;
    }

    /* Divider */
    .divider {
      height: 1px;
      background: var(--vscode-panel-border);
      margin: 12px 0;
    }

    /* Actions row */
    .actions-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
    }

    /* Link button */
    .link-btn {
      background: transparent;
      color: var(--vscode-textLink-foreground);
      padding: 2px 0;
      font-size: 11px;
    }

    .link-btn:hover:not(:disabled) {
      text-decoration: underline;
      background: transparent;
    }

    /* Accordion */
    .accordion-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 0;
      cursor: pointer;
      user-select: none;
    }

    .accordion-header:hover {
      color: var(--vscode-textLink-foreground);
    }

    .accordion-content {
      display: none;
      padding-top: 8px;
    }

    .accordion-content.open {
      display: block;
    }

    .accordion-icon {
      transition: transform 0.2s;
    }

    .accordion-icon.open {
      transform: rotate(90deg);
    }

    /* Collapsible section */
    .collapsible {
      border-top: 1px solid var(--vscode-panel-border);
      padding-top: 8px;
      margin-top: 8px;
    }
  </style>
</head>
<body>
  <div class="container">
    <!-- Main Settings View -->
    <div class="view active" id="mainView">
      <!-- Active Provider Section -->
      <div class="section">
        <div class="section-header">
          <span class="section-title">Active Provider</span>
          <button class="btn-icon" onclick="testConnection()" title="Test Connection"><span class="codicon codicon-plug"></span></button>
        </div>

        <div class="active-provider" id="activeProviderCard">
          <div class="active-provider-icon" id="activeProviderIcon"><span class="codicon codicon-robot"></span></div>
          <div class="active-provider-info">
            <div class="active-provider-name">
              <span id="activeProviderName">OpenAI</span>
              <span class="status-dot" id="connectionDot"></span>
            </div>
            <div class="active-provider-status" id="activeProviderStatus">Not tested</div>
          </div>
        </div>

        <div id="connectionStatus" class="status-message"></div>
      </div>

      <!-- Available Credentials Section -->
      <div class="section">
        <div class="section-header">
          <span class="section-title">Credentials</span>
          <button class="btn-icon" onclick="refreshCredentials()" title="Refresh"><span class="codicon codicon-refresh"></span></button>
        </div>

        <div class="credential-list" id="credentialList">
          <div class="empty-state">No credentials detected</div>
        </div>

        <div id="localProviderList"></div>

        <div class="btn-row">
          <button class="btn-secondary btn-full" onclick="showAddCredential()">+ Add Credential</button>
        </div>
      </div>

      <!-- Model Settings Section -->
      <div class="section">
        <div class="accordion-header" onclick="toggleAccordion('modelSettings')">
          <span class="section-title">Model Settings</span>
          <span class="accordion-icon" id="modelSettingsIcon">▶</span>
        </div>

        <div class="accordion-content" id="modelSettings">
          <div class="form-group">
            <label for="modelSelect">Model</label>
            <select id="modelSelect">
              <option value="">Use provider default</option>
            </select>
          </div>

          <div class="form-group">
            <label>Temperature</label>
            <div class="range-row">
              <input type="range" id="temperatureSlider" min="0" max="1" step="0.1" value="0.3" />
              <span class="range-value" id="temperatureValue">0.3</span>
            </div>
            <div class="input-hint">Lower = focused, Higher = creative</div>
          </div>

          <div class="form-group">
            <label for="analysisModeSelect">Analysis Mode</label>
            <select id="analysisModeSelect">
              <option value="standard">Standard (Balanced)</option>
              <option value="detailed">Detailed (More context)</option>
              <option value="enterprise">Enterprise (Deepest analysis)</option>
            </select>
          </div>

          <div id="providerSpecificSettings"></div>

          <div class="btn-row">
            <button class="btn-primary btn-full" onclick="saveModelSettings()">Save Settings</button>
          </div>

          <div id="modelStatus" class="status-message"></div>
        </div>
      </div>

      <!-- Advanced Section -->
      <div class="section">
        <div class="accordion-header" onclick="toggleAccordion('advancedSettings')">
          <span class="section-title">Advanced</span>
          <span class="accordion-icon" id="advancedSettingsIcon">▶</span>
        </div>

        <div class="accordion-content" id="advancedSettings">
          <div class="actions-row">
            <button class="btn-secondary" onclick="showDiagnostics()"><span class="codicon codicon-search"></span> Diagnostics</button>
            <button class="btn-secondary" onclick="openOnboarding()"><span class="codicon codicon-checklist"></span> Setup Wizard</button>
          </div>
          <div class="actions-row">
            <button class="btn-danger" onclick="clearAllCredentials()"><span class="codicon codicon-trash"></span> Clear All Credentials</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Add Credential View -->
    <div class="view" id="addCredentialView">
      <div class="back-link" onclick="showMainView()">← Back to Settings</div>

      <div class="section">
        <div class="section-title" style="margin-bottom: 12px;">Add New Credential</div>

        <div class="add-options">
          <div class="add-option" onclick="showOAuthOptions()">
            <div class="add-option-icon"><span class="codicon codicon-lock"></span></div>
            <div class="add-option-text">Sign In<br>(OAuth)</div>
          </div>
          <div class="add-option" onclick="showApiKeyInput()">
            <div class="add-option-icon"><span class="codicon codicon-key"></span></div>
            <div class="add-option-text">API Key</div>
          </div>
          <div class="add-option" onclick="showLocalProviderSetup()">
            <div class="add-option-icon"><span class="codicon codicon-hubot"></span></div>
            <div class="add-option-text">Local AI</div>
          </div>
          <div class="add-option" onclick="refreshCredentials(); showMainView();">
            <div class="add-option-icon"><span class="codicon codicon-folder"></span></div>
            <div class="add-option-text">Re-detect<br>Existing</div>
          </div>
        </div>
      </div>
    </div>

    <!-- OAuth Options View -->
    <div class="view" id="oauthView">
      <div class="back-link" onclick="showAddCredential()">← Back</div>

      <div class="section">
        <div class="section-title" style="margin-bottom: 12px;">Sign In with OAuth</div>

        <div class="credential-list">
          <div class="credential-item" onclick="startOAuth('google')">
            <div class="credential-item-icon"><span class="codicon codicon-sparkle"></span></div>
            <div class="credential-item-info">
              <div class="credential-item-name">Google Gemini</div>
              <div class="credential-item-source">Sign in with Google account</div>
            </div>
          </div>

          <div class="credential-item" onclick="loginGitHub()">
            <div class="credential-item-icon"><span class="codicon codicon-github"></span></div>
            <div class="credential-item-info">
              <div class="credential-item-name">
                GitHub Copilot
                <span class="badge oauth">VS Code</span>
              </div>
              <div class="credential-item-source">Use existing Copilot subscription</div>
            </div>
          </div>

          <div class="credential-item" onclick="startOAuth('azure')">
            <div class="credential-item-icon"><span class="codicon codicon-cloud"></span></div>
            <div class="credential-item-info">
              <div class="credential-item-name">Azure AD</div>
              <div class="credential-item-source">Sign in with Azure account</div>
            </div>
          </div>
        </div>

        <div id="oauthStatus" class="status-message"></div>
      </div>
    </div>

    <!-- API Key Input View -->
    <div class="view" id="apiKeyView">
      <div class="back-link" onclick="showAddCredential()">← Back</div>

      <div class="section">
        <div class="section-title" style="margin-bottom: 12px;">Enter API Key</div>

        <div class="form-group">
          <label for="apiKeyProvider">Provider</label>
          <select id="apiKeyProvider" onchange="onApiKeyProviderChange()">
            <option value="">Select provider...</option>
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
          <input type="password" id="apiKeyInput" placeholder="Enter your API key..." oninput="updateSaveApiKeyBtn()" />
        </div>

        <div id="azureExtraFields" style="display: none;">
          <div class="form-group">
            <label for="azureEndpointInput">Azure Endpoint</label>
            <input type="text" id="azureEndpointInput" placeholder="https://your-resource.openai.azure.com" />
          </div>
          <div class="form-group">
            <label for="azureDeploymentInput">Deployment Name</label>
            <input type="text" id="azureDeploymentInput" placeholder="gpt-4" />
          </div>
        </div>

        <div id="bedrockExtraFields" style="display: none;">
          <div class="form-group">
            <label for="awsSecretAccessKeyInput">AWS Secret Access Key</label>
            <input type="password" id="awsSecretAccessKeyInput" placeholder="Enter the secret access key" />
          </div>
          <div class="form-group">
            <label for="awsSessionTokenInput">AWS Session Token (temporary credentials only)</label>
            <input type="password" id="awsSessionTokenInput" placeholder="Optional" />
          </div>
          <div class="form-group">
            <label for="awsRegionInput">AWS Region</label>
            <input type="text" id="awsRegionInput" value="us-east-1" />
          </div>
        </div>

        <div class="btn-row">
          <button class="btn-primary btn-full" id="saveApiKeyBtn" onclick="saveApiKey()" disabled>
            Save & Connect
          </button>
        </div>

        <div id="apiKeyStatus" class="status-message"></div>
      </div>
    </div>

    <!-- Local Provider Setup View -->
    <div class="view" id="localProviderView">
      <div class="back-link" onclick="showAddCredential()">← Back</div>

      <div class="section">
        <div class="section-title" style="margin-bottom: 12px;">Local AI Providers</div>

        <div class="credential-list">
          <div class="credential-item" onclick="useLocalProvider('ollama')">
            <div class="credential-item-icon"><span class="codicon codicon-hubot"></span></div>
            <div class="credential-item-info">
              <div class="credential-item-name">
                Ollama
                <span class="badge local">Free</span>
              </div>
              <div class="credential-item-source">Llama 3.3, DeepSeek-R1, Gemma 3</div>
            </div>
          </div>

          <div class="credential-item" onclick="useLocalProvider('lmstudio')">
            <div class="credential-item-icon"><span class="codicon codicon-vm"></span></div>
            <div class="credential-item-info">
              <div class="credential-item-name">
                LM Studio
                <span class="badge local">Free</span>
              </div>
              <div class="credential-item-source">Any GGUF model</div>
            </div>
          </div>
        </div>

        <div id="localProviderStatus" class="status-message"></div>
      </div>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();

    let currentView = 'mainView';
    let activeProvider = null;
    let credentials = [];
    let localProviders = [];
    let allProviders = [];

    // Initialize
    vscode.postMessage({ type: 'loadSettings' });

    function showView(viewId) {
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      document.getElementById(viewId).classList.add('active');
      currentView = viewId;
    }

    function showMainView() {
      showView('mainView');
    }

    function showAddCredential() {
      showView('addCredentialView');
    }

    function showOAuthOptions() {
      showView('oauthView');
    }

    function showApiKeyInput() {
      showView('apiKeyView');
    }

    function showLocalProviderSetup() {
      showView('localProviderView');
    }

    function toggleAccordion(id) {
      const content = document.getElementById(id);
      const icon = document.getElementById(id + 'Icon');
      content.classList.toggle('open');
      icon.classList.toggle('open');
    }

    function refreshCredentials() {
      vscode.postMessage({ type: 'refreshCredentials' });
    }

    function testConnection() {
      vscode.postMessage({ type: 'testConnection' });
    }

    function saveModelSettings() {
      const settings = {
        model: document.getElementById('modelSelect').value,
        temperature: parseFloat(document.getElementById('temperatureSlider').value),
        analysisMode: document.getElementById('analysisModeSelect').value,
      };

      // Add provider-specific settings
      const azureEndpoint = document.getElementById('azureEndpointSetting');
      const azureDeployment = document.getElementById('azureDeploymentSetting');
      const ollamaHost = document.getElementById('ollamaHostSetting');
      const lmStudioHost = document.getElementById('lmStudioHostSetting');

      if (azureEndpoint) settings.azureEndpoint = azureEndpoint.value;
      if (azureDeployment) settings.azureDeploymentName = azureDeployment.value;
      if (ollamaHost) settings.ollamaHost = ollamaHost.value;
      if (lmStudioHost) settings.lmStudioHost = lmStudioHost.value;

      vscode.postMessage({ type: 'saveModelSettings', settings });
    }

    function startOAuth(provider) {
      vscode.postMessage({ type: 'startOAuth', provider });
    }

    function loginGitHub() {
      vscode.postMessage({ type: 'loginGitHub' });
    }

    function onApiKeyProviderChange() {
      const provider = document.getElementById('apiKeyProvider').value;
      document.getElementById('azureExtraFields').style.display =
        provider === 'azure' ? 'block' : 'none';
      document.getElementById('bedrockExtraFields').style.display =
        provider === 'bedrock' ? 'block' : 'none';
      document.querySelector('label[for="apiKeyInput"]').textContent =
        provider === 'bedrock' ? 'AWS Access Key ID' : 'API Key';
      updateSaveApiKeyBtn();
    }

    function updateSaveApiKeyBtn() {
      const provider = document.getElementById('apiKeyProvider').value;
      const apiKey = document.getElementById('apiKeyInput').value;
      let canSave = provider && apiKey && apiKey.length >= 10;

      if (provider === 'azure') {
        const endpoint = document.getElementById('azureEndpointInput').value;
        const deployment = document.getElementById('azureDeploymentInput').value;
        canSave = canSave && endpoint && deployment;
      } else if (provider === 'bedrock') {
        const secretAccessKey = document.getElementById('awsSecretAccessKeyInput').value;
        const region = document.getElementById('awsRegionInput').value;
        canSave = /^(AKIA|ASIA)[A-Z0-9]{16}$/.test(apiKey) && secretAccessKey && region;
      }

      document.getElementById('saveApiKeyBtn').disabled = !canSave;
    }

    function saveApiKey() {
      const provider = document.getElementById('apiKeyProvider').value;
      const apiKey = document.getElementById('apiKeyInput').value;

      const extraConfig = {};
      if (provider === 'azure') {
        extraConfig.azureEndpoint = document.getElementById('azureEndpointInput').value;
        extraConfig.azureDeploymentName = document.getElementById('azureDeploymentInput').value;
      } else if (provider === 'bedrock') {
        extraConfig.awsSecretAccessKey = document.getElementById('awsSecretAccessKeyInput').value;
        extraConfig.awsSessionToken = document.getElementById('awsSessionTokenInput').value;
        extraConfig.awsRegion = document.getElementById('awsRegionInput').value;
      }

      vscode.postMessage({
        type: 'saveApiKey',
        provider,
        apiKey,
        extraConfig
      });
    }

    function useLocalProvider(provider) {
      vscode.postMessage({ type: 'useLocalProvider', provider });
    }

    function switchCredential(credentialId) {
      vscode.postMessage({ type: 'switchCredential', credentialId });
    }

    function showDiagnostics() {
      vscode.postMessage({ type: 'showDiagnostics' });
    }

    function openOnboarding() {
      vscode.postMessage({ type: 'openOnboarding' });
    }

    function clearAllCredentials() {
      vscode.postMessage({ type: 'clearAllCredentials' });
    }

    function showStatus(elementId, type, message) {
      const el = document.getElementById(elementId);
      if (!el) return;
      el.className = 'status-message show ' + type;
      el.textContent = message;

      if (type === 'success') {
        setTimeout(() => el.classList.remove('show'), 3000);
      }
    }

    // Icon class names are static and internal; returning the class rather than
    // a markup string keeps every render path free of innerHTML.
    function getProviderIconClass(provider) {
      const icons = {
        'openai': 'codicon-robot',
        'anthropic': 'codicon-brain',
        'google': 'codicon-sparkle',
        'azure': 'codicon-cloud',
        'github-copilot': 'codicon-github',
        'huggingface': 'codicon-hubot',
        'ollama': 'codicon-server',
        'lmstudio': 'codicon-desktop-download',
        'bedrock': 'codicon-rocket',
        'vertex': 'codicon-graph'
      };
      return icons[provider] || 'codicon-symbol-misc';
    }

    // Element builders. Provider names, descriptions, statuses and setting
    // values are assigned as text or via property assignment, never parsed as
    // markup. This matters for settings in particular: workspace settings are
    // supplied by the repository being analysed, so a crafted value must not be
    // able to escape an attribute.
    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    function buildCredentialItem(iconClass, name, source, badges, isActive, onClick) {
      const item = el('div', 'credential-item' + (isActive ? ' active' : ''));
      item.onclick = onClick;

      const icon = el('div', 'credential-item-icon');
      icon.appendChild(el('span', 'codicon ' + iconClass));
      item.appendChild(icon);

      const info = el('div', 'credential-item-info');
      const nameNode = el('div', 'credential-item-name', name);
      for (const badge of badges || []) {
        nameNode.appendChild(el('span', 'badge ' + badge.className, badge.label));
      }
      info.appendChild(nameNode);
      info.appendChild(el('div', 'credential-item-source', source));

      item.appendChild(info);
      return item;
    }

    function buildTextSetting(id, label, value, placeholder) {
      const group = el('div', 'form-group');
      const labelNode = el('label', null, label);
      labelNode.htmlFor = id;
      group.appendChild(labelNode);

      const input = document.createElement('input');
      input.type = 'text';
      input.id = id;
      // Property assignment, not attribute interpolation: a value containing a
      // quote cannot terminate the attribute and inject markup.
      input.value = value ?? '';
      if (placeholder) input.placeholder = placeholder;
      group.appendChild(input);

      return group;
    }

    function renderCredentials() {
      const container = document.getElementById('credentialList');
      container.replaceChildren();

      if (credentials.length === 0) {
        container.appendChild(el('div', 'empty-state', 'No credentials detected'));
        return;
      }

      for (const cred of credentials) {
        const badges = [];
        if (cred.isActive) badges.push({ className: 'active', label: 'Active' });
        if (cred.authType === 'oauth_token') badges.push({ className: 'oauth', label: 'OAuth' });

        container.appendChild(
          buildCredentialItem(
            getProviderIconClass(cred.provider),
            cred.providerDisplayName,
            cred.description,
            badges,
            cred.isActive,
            () => switchCredential(cred.id)
          )
        );
      }
    }

    function renderLocalProviders() {
      const container = document.getElementById('localProviderList');
      container.replaceChildren();

      if (localProviders.length === 0) {
        return;
      }

      container.appendChild(el('div', 'divider'));

      for (const provider of localProviders) {
        const isActive = activeProvider?.id === provider.id;
        const badges = [{ className: 'local', label: 'Local' }];
        if (isActive) badges.push({ className: 'active', label: 'Active' });

        container.appendChild(
          buildCredentialItem(
            getProviderIconClass(provider.id),
            provider.name,
            provider.status,
            badges,
            isActive,
            () => useLocalProvider(provider.id)
          )
        );
      }
    }

    function renderProviderSpecificSettings() {
      const container = document.getElementById('providerSpecificSettings');
      container.replaceChildren();

      if (!activeProvider) {
        return;
      }

      const settings = window.currentSettings || {};

      if (activeProvider.id === 'azure') {
        container.appendChild(
          buildTextSetting(
            'azureEndpointSetting',
            'Azure Endpoint',
            settings.azureEndpoint,
            'https://your-resource.openai.azure.com'
          )
        );
        container.appendChild(
          buildTextSetting(
            'azureDeploymentSetting',
            'Deployment Name',
            settings.azureDeploymentName,
            'gpt-5.6-terra'
          )
        );
      } else if (activeProvider.id === 'ollama') {
        container.appendChild(
          buildTextSetting(
            'ollamaHostSetting',
            'Ollama Host',
            settings.ollamaHost || 'http://localhost:11434'
          )
        );
      } else if (activeProvider.id === 'lmstudio') {
        container.appendChild(
          buildTextSetting(
            'lmStudioHostSetting',
            'LM Studio Host',
            settings.lmStudioHost || 'http://localhost:1234'
          )
        );
      }
    }

    function updateModelDropdown() {
      const select = document.getElementById('modelSelect');
      const currentValue = select.value;

      // Clear existing options except first
      while (select.options.length > 1) {
        select.remove(1);
      }

      // Add provider-specific models
      if (activeProvider && activeProvider.models && activeProvider.models.length > 0) {
        for (const model of activeProvider.models) {
          const option = document.createElement('option');
          option.value = model;
          option.textContent = model;
          select.appendChild(option);
        }
      }

      // Restore value if still valid
      if (currentValue) {
        select.value = currentValue;
      }
    }

    // Temperature slider
    document.getElementById('temperatureSlider').addEventListener('input', (e) => {
      document.getElementById('temperatureValue').textContent = e.target.value;
    });

    // Azure input listeners
    document.getElementById('azureEndpointInput').addEventListener('input', updateSaveApiKeyBtn);
    document.getElementById('azureDeploymentInput').addEventListener('input', updateSaveApiKeyBtn);
    document.getElementById('awsSecretAccessKeyInput').addEventListener('input', updateSaveApiKeyBtn);
    document.getElementById('awsRegionInput').addEventListener('input', updateSaveApiKeyBtn);

    // Handle messages from extension
    window.addEventListener('message', event => {
      const msg = event.data;

      switch (msg.type) {
        case 'settingsLoaded':
          window.currentSettings = msg.settings;
          activeProvider = msg.activeProvider;
          allProviders = msg.providers || [];

          // Update active provider display
          document.getElementById('activeProviderIcon').textContent = activeProvider.icon;
          document.getElementById('activeProviderName').textContent = activeProvider.name;

          // Update connection status
          const dot = document.getElementById('connectionDot');
          dot.className = 'status-dot ' + (msg.connectionStatus || 'unknown');
          document.getElementById('activeProviderStatus').textContent =
            msg.connectionStatus === 'connected' ? 'Connected' :
            msg.connectionStatus === 'disconnected' ? 'Connection failed' :
            msg.connectionStatus === 'testing' ? 'Testing...' : 'Click to test';

          // Update form values
          document.getElementById('modelSelect').value = msg.settings.model || '';
          document.getElementById('temperatureSlider').value = msg.settings.temperature || 0.3;
          document.getElementById('temperatureValue').textContent = msg.settings.temperature || 0.3;
          document.getElementById('analysisModeSelect').value = msg.settings.analysisMode || 'standard';

          updateModelDropdown();
          renderProviderSpecificSettings();
          break;

        case 'credentialsDetected':
          credentials = msg.credentials || [];
          localProviders = msg.localProviders || [];
          renderCredentials();
          renderLocalProviders();
          break;

        case 'connectionTesting':
          document.getElementById('connectionDot').className = 'status-dot testing';
          document.getElementById('activeProviderStatus').textContent = 'Testing...';
          showStatus('connectionStatus', 'loading', 'Testing connection...');
          break;

        case 'connectionResult':
          document.getElementById('connectionDot').className = 'status-dot ' + msg.status;
          document.getElementById('activeProviderStatus').textContent =
            msg.status === 'connected' ? 'Connected' : 'Connection failed';
          showStatus('connectionStatus', msg.status === 'connected' ? 'success' : 'error', msg.message);
          break;

        case 'settingsSaved':
          showStatus('modelStatus', 'success', msg.message);
          break;

        case 'actionSuccess':
          showStatus('connectionStatus', 'success', msg.message);
          showMainView();
          break;

        case 'actionError':
          showStatus('connectionStatus', 'error', msg.error);
          showStatus('apiKeyStatus', 'error', msg.error);
          showStatus('oauthStatus', 'error', msg.error);
          showStatus('localProviderStatus', 'error', msg.error);
          break;

        case 'oauthStarted':
          showStatus('oauthStatus', 'loading', 'Opening browser for authentication...');
          break;

        case 'oauthComplete':
          showStatus('oauthStatus', 'success', 'Authentication successful!');
          setTimeout(() => showMainView(), 1000);
          break;

        case 'oauthError':
          showStatus('oauthStatus', 'error', msg.error);
          break;

        case 'githubLoginStarted':
          showStatus('oauthStatus', 'loading', 'Authenticating with GitHub...');
          break;

        case 'githubLoginComplete':
          showStatus('oauthStatus', 'success', 'GitHub Copilot connected!');
          setTimeout(() => showMainView(), 1000);
          break;

        case 'githubLoginError':
          showStatus('oauthStatus', 'error', msg.error);
          break;

        case 'apiKeySaved':
          showStatus('apiKeyStatus', 'success', 'API key saved and connected!');
          document.getElementById('apiKeyInput').value = '';
          setTimeout(() => showMainView(), 1000);
          break;

        case 'apiKeyError':
          showStatus('apiKeyStatus', 'error', msg.error);
          break;
      }
    });
  </script>
</body>
</html>`
  }
}
