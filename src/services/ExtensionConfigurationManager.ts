import * as vscode from 'vscode'
import { ExtensionConfigFileService } from './ExtensionConfigFile.js'
import { GitHubAuthService } from './GitHubAuthService.js'
import { OAuthFlowService, OAuthResult } from './OAuthFlowService.js'
import {
  BedrockCredentialInput,
  decodeBedrockCredential,
  encodeBedrockCredential,
  ExtensionCredentialAdapter,
} from './ExtensionCredentialAdapter.js'

function normalizeAzureOpenAIBaseUrl(endpoint?: string): string | undefined {
  if (!endpoint) {
    return undefined
  }

  const trimmed = endpoint.trim()
  if (!trimmed) {
    return undefined
  }

  const normalized = trimmed.replace(/\/+$/, '')
  return normalized.includes('/openai/v1')
    ? `${normalized.replace(/\/openai\/v1.*$/, '')}/openai/v1/`
    : `${normalized}/openai/v1/`
}

/**
 * Extension Configuration Manager
 * Manages all configuration sources including:
 * - VS Code settings
 * - Unified credential system (via ExtensionCredentialAdapter)
 * - OAuth flows (Google, Azure)
 * - GitHub authentication (for Copilot)
 */
export class ExtensionConfigurationManager {
  private context: vscode.ExtensionContext
  private initialized = false
  private config: Record<string, any> = {}
  private credentialAdapter: ExtensionCredentialAdapter | null = null
  private gitHubAuthService: GitHubAuthService | null = null
  private oauthService: OAuthFlowService | null = null

  constructor(
    secretStorage: vscode.SecretStorage,
    extensionContext?: vscode.ExtensionContext,
    credentialAdapter?: ExtensionCredentialAdapter
  ) {
    this.context = extensionContext || ({ secrets: secretStorage } as vscode.ExtensionContext)
    this.credentialAdapter = credentialAdapter || null
  }

  /**
   * Initialize the configuration manager with all credential sources
   */
  async initialize(): Promise<void> {
    if (this.initialized) {
      this.loadConfig()
      await this.credentialAdapter?.initialize()
      await this.loadCredentials()
      return
    }

    // Load config file first (non-sensitive settings)
    const configFile = ExtensionConfigFileService.load()
    if (configFile) {
      // Sync config file to VSCode settings
      await ExtensionConfigFileService.syncToVSCodeSettings()
    }

    // Load base config from VS Code settings
    this.loadConfig()

    // Initialize unified credential adapter
    if (!this.credentialAdapter) {
      this.credentialAdapter = new ExtensionCredentialAdapter(this.context)
      await this.credentialAdapter.initialize()
    }

    // Load credentials into config
    await this.loadCredentials()

    // Initialize GitHub auth service for Copilot support
    await this.initializeGitHubAuth()

    this.initialized = true
  }

  /**
   * Load credentials from unified credential system
   */
  private async loadCredentials(): Promise<void> {
    try {
      const providers = [
        'openai',
        'anthropic',
        'google',
        'azure',
        'bedrock',
        'huggingface',
        'github-copilot',
      ]

      for (const provider of providers) {
        const credential = await this.credentialAdapter?.getActiveCredential(provider)
        if (credential) {
          this.applyCredentialToConfig(provider, credential.value, credential.authType)
        }
      }

      console.log(`[ConfigManager] Loaded credentials from unified credential system`)
    } catch (error) {
      console.warn(
        `[ConfigManager] Credential loading failed: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  /**
   * Initialize GitHub authentication service
   */
  private async initializeGitHubAuth(): Promise<void> {
    try {
      this.gitHubAuthService = new GitHubAuthService(this.context)

      // Check if already authenticated with GitHub
      const session = await this.gitHubAuthService.getSession()
      if (session) {
        // Get Copilot token if available
        const copilotToken = await this.gitHubAuthService.getCopilotToken()
        if (copilotToken && !this.config.GITHUB_COPILOT_TOKEN) {
          this.config.GITHUB_COPILOT_TOKEN = copilotToken
        }
      }
    } catch (error) {
      console.warn(
        `[AI Changelog] GitHub auth initialization failed: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  getKeyNameForProvider(provider: string): string {
    const keyMap: Record<string, string> = {
      openai: 'OPENAI_API_KEY',
      anthropic: 'ANTHROPIC_API_KEY',
      google: 'GOOGLE_API_KEY',
      azure: 'AZURE_OPENAI_KEY',
      bedrock: 'AWS_ACCESS_KEY_ID',
      huggingface: 'HUGGINGFACE_API_KEY',
      'github-copilot': 'GITHUB_COPILOT_TOKEN',
    }
    return keyMap[provider] || `${provider.toUpperCase()}_API_KEY`
  }

  loadConfig() {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')

    // Base configuration with defaults
    this.config = {
      AI_PROVIDER: wsConfig.get<string>('provider', 'openai'),
      DEFAULT_ANALYSIS_MODE: wsConfig.get<string>('analysisMode', 'standard'),
      OUTPUT_FORMAT: wsConfig.get<string>('outputFormat', 'markdown'),
      INCLUDE_ATTRIBUTION: wsConfig.get<boolean>('includeAttribution', true),
      RATE_LIMIT_DELAY: wsConfig.get<number>('rateLimitDelay', 1000),
      MAX_RETRIES: wsConfig.get<number>('maxRetries', 3),
      AI_TEMPERATURE: wsConfig.get<number>('temperature', 0.3),
    }

    // Model override. Core resolves the cross-provider override from AI_MODEL and
    // only falls back to <PROVIDER>_MODEL; exporting OPENAI_MODEL meant the
    // setting silently did nothing for Anthropic, Google, Bedrock or Ollama.
    const model = wsConfig.get<string>('model')
    if (model) {
      this.config.AI_MODEL = model
    }

    // Conventional-commit rules consumed by core's validation service, which
    // reads them from `config.convention`.
    this.config.convention = {
      commitScopes: wsConfig.get<string[]>('conventionalCommits.scopes', []),
      requireScope: wsConfig.get<boolean>('conventionalCommits.requireScope', false),
    }

    // Ollama config
    this.config.OLLAMA_HOST = wsConfig.get<string>('ollamaHost', 'http://localhost:11434')
    this.config.OLLAMA_MODEL = wsConfig.get<string>('ollamaModel', 'llama4:scout')

    // Azure config
    const azureEndpoint = wsConfig.get<string>('azureEndpoint')
    const azureDeployment = wsConfig.get<string>('azureDeploymentName')

    if (azureEndpoint) this.config.AZURE_OPENAI_ENDPOINT = azureEndpoint
    if (azureDeployment) this.config.AZURE_OPENAI_DEPLOYMENT_NAME = azureDeployment

    const normalizedAzureBaseUrl = normalizeAzureOpenAIBaseUrl(azureEndpoint)
    if (normalizedAzureBaseUrl) {
      this.config.OPENAI_BASE_URL = normalizedAzureBaseUrl
    }

    // Vertex AI config
    const vertexProject = wsConfig.get<string>('vertexProjectId')
    const vertexLocation = wsConfig.get<string>('vertexLocation')

    if (vertexProject) this.config.VERTEX_PROJECT_ID = vertexProject
    if (vertexLocation) this.config.VERTEX_LOCATION = vertexLocation

    // Bedrock config from environment/profile-backed variables
    if (process.env.AWS_ACCESS_KEY_ID) this.config.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID
    if (process.env.AWS_SECRET_ACCESS_KEY)
      this.config.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY
    if (process.env.AWS_SESSION_TOKEN) this.config.AWS_SESSION_TOKEN = process.env.AWS_SESSION_TOKEN
    if (process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION) {
      this.config.AWS_REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION
    }

    // LM Studio config
    const lmstudioUrl = wsConfig.get<string>('lmStudioHost')
    if (lmstudioUrl) {
      this.config.LMSTUDIO_BASE_URL = lmstudioUrl
    }
  }

  async getCredential(provider: string): Promise<string | undefined> {
    // Use unified credential adapter
    if (this.credentialAdapter) {
      return (await this.credentialAdapter.getCredential(provider)) || undefined
    }
    return undefined
  }

  async storeCredential(
    provider: string,
    key: string | BedrockCredentialInput,
    storageType: 'secrets' | 'env' | 'config' | 'keychain' = 'secrets'
  ): Promise<void> {
    if (this.credentialAdapter) {
      const adapterStorage = storageType === 'secrets' ? 'vscode_secrets' : storageType
      await this.credentialAdapter.setCredential(provider, key, adapterStorage, {
        authType: 'api_key',
      })
    }

    const storedValue = provider === 'bedrock' ? encodeBedrockCredential(key) : String(key)
    this.applyCredentialToConfig(provider, storedValue, 'api_key')

    // Update config file with current provider (non-sensitive settings only)
    ExtensionConfigFileService.save({ provider })
  }

  /**
   * Clear a stored provider credential
   */
  async clearCredential(provider: string): Promise<void> {
    const secretKey = this.getKeyNameForProvider(provider)

    // Use unified credential adapter to delete from all sources
    if (this.credentialAdapter) {
      await this.credentialAdapter.deleteCredential(provider)
    }

    // Clear OAuth tokens for providers that use them
    if (provider === 'google') {
      delete this.config.GOOGLE_OAUTH_TOKEN
    } else if (provider === 'azure') {
      delete this.config.AZURE_OAUTH_TOKEN
    }

    // Clear from memory
    delete this.config[secretKey]

    console.log(`[AI Changelog] Cleared credential for ${provider}`)
  }

  get(key: string): any {
    return this.config[key]
  }

  set(key: string, value: any) {
    this.config[key] = value
  }

  getAll(): Record<string, any> {
    return { ...this.config }
  }

  isSetupComplete(): boolean {
    const config = vscode.workspace.getConfiguration('aiChangelog')
    return config.get<boolean>('setupCompleted', false)
  }

  isInitialized(): boolean {
    return this.initialized
  }

  getCurrentProvider(): string {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    return wsConfig.get<string>('provider') || this.config.AI_PROVIDER || 'openai'
  }

  getStorageMode(): string {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    return wsConfig.get<string>('storageMode', 'secrets')
  }

  async hasCredential(provider: string): Promise<boolean> {
    const keyName = this.getKeyNameForProvider(provider)

    // Check in memory first
    if (this.config[keyName]) {
      return true
    }

    // Use unified credential adapter
    if (this.credentialAdapter) {
      const credential = await this.credentialAdapter.getCredential(provider)
      return !!credential
    }

    return false
  }

  /**
   * Get extension context for services that need it
   */
  get extensionContext(): vscode.ExtensionContext {
    return this.context
  }

  /**
   * Get the credential adapter
   */
  getCredentialAdapter(): ExtensionCredentialAdapter | null {
    return this.credentialAdapter
  }

  /**
   * Get the GitHub auth service
   */
  getGitHubAuthService(): GitHubAuthService | null {
    return this.gitHubAuthService
  }

  /**
   * Load credential for a specific provider into config
   */
  async loadCredentialForProvider(provider: string): Promise<void> {
    try {
      const credential = await this.credentialAdapter?.getActiveCredential(provider)
      if (credential) {
        this.applyCredentialToConfig(provider, credential.value, credential.authType)
      }
    } catch (error) {
      console.warn(`[ConfigManager] Failed to load credential for ${provider}:`, error)
    }
  }

  /**
   * Export configuration for the core library
   * Returns a configuration object that merges:
   * 1. Config file settings (non-sensitive)
   * 2. Secure credentials (from secrets/OAuth/etc)
   * 3. VSCode settings
   *
   * This object is passed directly to the core library - NO temporary files!
   */
  async exportForCoreLibrary(): Promise<Record<string, any>> {
    const exported: Record<string, any> = {}

    // Get the current provider
    const currentProvider = this.getCurrentProvider()

    // Ensure the current provider's credential is loaded
    await this.loadCredentialForProvider(currentProvider)

    // Copy all config values (includes credentials from secure sources)
    for (const [key, value] of Object.entries(this.config)) {
      if (value !== undefined && value !== null && value !== '') {
        exported[key] = value
      }
    }

    // Always set the provider explicitly
    exported.AI_PROVIDER = currentProvider

    return exported
  }

  /**
   * Sync current settings to config file
   * Called after onboarding or when settings change
   */
  syncToConfigFile(): boolean {
    return ExtensionConfigFileService.syncFromVSCodeSettings()
  }

  /**
   * Get the OAuth flow service (lazy initialization)
   */
  getOAuthService(): OAuthFlowService {
    if (!this.oauthService) {
      this.oauthService = new OAuthFlowService(this.context)
    }
    return this.oauthService
  }

  /**
   * Start OAuth flow for a provider
   * @param provider - 'google' or 'azure'
   */
  async startOAuthFlow(provider: 'google' | 'azure'): Promise<OAuthResult> {
    const oauthService = this.getOAuthService()
    const result = await oauthService.authenticate(provider)

    if (result.success && result.accessToken) {
      // Store via credential adapter
      if (this.credentialAdapter) {
        await this.credentialAdapter.setCredential(provider, result.accessToken, 'vscode_secrets', {
          authType: 'oauth_token',
        })
      }

      this.applyCredentialToConfig(provider, result.accessToken, 'oauth_token')
    }

    return result
  }

  /**
   * Login with GitHub for Copilot access
   */
  async loginWithGitHub(): Promise<boolean> {
    if (!this.gitHubAuthService) {
      this.gitHubAuthService = new GitHubAuthService(this.context)
    }

    const session = await this.gitHubAuthService.login()
    if (session) {
      // Try to get Copilot token
      const copilotToken = await this.gitHubAuthService.getCopilotToken()
      if (copilotToken) {
        if (this.credentialAdapter) {
          await this.credentialAdapter.setCredential(
            'github-copilot',
            copilotToken,
            'vscode_secrets',
            { authType: 'oauth_token' }
          )
        }
        this.config.GITHUB_COPILOT_TOKEN = copilotToken
        return true
      }

      // Even without Copilot token, GitHub token can be useful
      if (session.accessToken && this.credentialAdapter) {
        await this.credentialAdapter.setCredential('github', session.accessToken, 'vscode_secrets')
        return true
      }
    }
    return false
  }

  /**
   * Check GitHub Copilot access
   */
  async checkCopilotAccess(): Promise<{
    hasAccess: boolean
    plan?: string
    error?: string
  }> {
    if (!this.gitHubAuthService) {
      return { hasAccess: false, error: 'GitHub auth service not initialized' }
    }
    return await this.gitHubAuthService.checkCopilotAccess()
  }

  /**
   * Import credentials from Gemini CLI
   */
  async importFromGeminiCli(): Promise<boolean> {
    const oauthService = this.getOAuthService()
    const imported = await oauthService.importFromGeminiCli()

    if (imported) {
      // Refresh credentials
      await this.loadCredentials()
      return true
    }
    return false
  }

  /**
   * Check if GitHub Copilot provider is available
   */
  hasGitHubCopilot(): boolean {
    return !!this.config.GITHUB_COPILOT_TOKEN
  }

  /**
   * Check if Google provider is available (API key or OAuth)
   */
  hasGoogle(): boolean {
    return !!(this.config.GOOGLE_API_KEY || this.config.GOOGLE_OAUTH_TOKEN)
  }

  /**
   * Check if Azure provider is available (API key, OAuth, or AD auth)
   */
  hasAzure(): boolean {
    return !!(
      this.config.AZURE_OPENAI_KEY ||
      this.config.AZURE_OAUTH_TOKEN ||
      this.config.AZURE_USE_AD_AUTH === 'true'
    )
  }

  hasBedrock(): boolean {
    return !!(
      (this.config.AWS_ACCESS_KEY_ID && this.config.AWS_SECRET_ACCESS_KEY) ||
      this.config.AWS_REGION
    )
  }

  /**
   * Get available providers based on configured credentials
   */
  getAvailableProviders(): string[] {
    const providers: string[] = []

    if (this.config.OPENAI_API_KEY) providers.push('openai')
    if (this.config.ANTHROPIC_API_KEY) providers.push('anthropic')
    if (this.hasGoogle()) providers.push('google')
    if (this.hasAzure()) providers.push('azure')
    if (this.hasBedrock()) providers.push('bedrock')
    if (this.config.HUGGINGFACE_API_KEY) providers.push('huggingface')
    if (this.hasGitHubCopilot()) providers.push('github-copilot')
    if (this.config.OLLAMA_HOST) providers.push('ollama')
    if (this.config.LMSTUDIO_BASE_URL) providers.push('lmstudio')
    if (this.config.VERTEX_PROJECT_ID) providers.push('vertex')

    return providers
  }

  private applyCredentialToConfig(
    provider: string,
    credential: string,
    authType: 'api_key' | 'oauth_token' | 'service_account'
  ): void {
    switch (provider) {
      case 'google':
        delete this.config.GOOGLE_API_KEY
        delete this.config.GEMINI_API_KEY
        delete this.config.GOOGLE_OAUTH_TOKEN
        if (authType === 'oauth_token') {
          this.config.GOOGLE_OAUTH_TOKEN = credential
        } else {
          this.config.GOOGLE_API_KEY = credential
        }
        break
      case 'azure':
        delete this.config.AZURE_OPENAI_KEY
        delete this.config.AZURE_OAUTH_TOKEN
        if (authType === 'oauth_token') {
          this.config.AZURE_OAUTH_TOKEN = credential
        } else {
          this.config.AZURE_OPENAI_KEY = credential
        }
        break
      case 'github-copilot':
        this.config.GITHUB_COPILOT_TOKEN = credential
        break
      case 'bedrock': {
        const bundle = decodeBedrockCredential(credential)
        this.config.AWS_ACCESS_KEY_ID = bundle.accessKeyId
        this.config.AWS_SECRET_ACCESS_KEY = bundle.secretAccessKey
        this.config.AWS_SESSION_TOKEN = bundle.sessionToken
        this.config.AWS_REGION = bundle.region || this.config.AWS_REGION
        break
      }
      default: {
        const keyName = this.getKeyNameForProvider(provider)
        this.config[keyName] = credential
        break
      }
    }
  }

  /**
   * Dispose resources
   */
  dispose(): void {
    this.oauthService?.dispose()
    this.gitHubAuthService?.dispose()
  }
}
