import * as vscode from 'vscode'
import { EnvFileService } from './EnvFileService'

export class ExtensionConfigurationManager {
  private secretStorage: vscode.SecretStorage
  private initialized = false
  private config: Record<string, any> = {}

  constructor(secretStorage: vscode.SecretStorage) {
    this.secretStorage = secretStorage
  }

  async initialize(): Promise<void> {
    if (this.initialized) return

    // Load base config
    this.loadConfig()

    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    const storageMode = wsConfig.get<string>('storageMode', 'secrets')

    if (storageMode === 'env') {
      await this.loadFromEnvFile()
    } else if (storageMode === 'settings') {
      this.loadFromSettings()
    } else {
      await this.loadFromSecrets()
    }

    this.initialized = true
  }

  private async loadFromSecrets(): Promise<void> {
    const providers = ['openai', 'anthropic', 'google', 'azure', 'bedrock', 'huggingface']

    for (const provider of providers) {
      const apiKey = await this.getApiKey(provider)
      if (apiKey) {
        const keyName = this.getKeyNameForProvider(provider)
        this.config[keyName] = apiKey
      }
    }
  }

  private async loadFromEnvFile(): Promise<void> {
    const envVars = await EnvFileService.detectEnvironmentVariables()

    // Load all env vars into config
    for (const [key, value] of Object.entries(envVars)) {
      this.config[key] = value
    }

    // Also set AI_PROVIDER from env
    if (!this.config.AI_PROVIDER && envVars.AI_PROVIDER) {
      this.config.AI_PROVIDER = envVars.AI_PROVIDER
    }
  }

  private loadFromSettings(): void {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    const providers = ['openai', 'anthropic', 'google', 'azure', 'bedrock', 'huggingface']

    for (const provider of providers) {
      const keyName = `${provider}ApiKey`
      const apiKey = wsConfig.get<string>(keyName)
      if (apiKey) {
        const configKeyName = this.getKeyNameForProvider(provider)
        this.config[configKeyName] = apiKey
      }
    }
  }

  private getKeyNameForProvider(provider: string): string {
    const keyMap: Record<string, string> = {
      openai: 'OPENAI_API_KEY',
      anthropic: 'ANTHROPIC_API_KEY',
      google: 'GOOGLE_API_KEY',
      azure: 'AZURE_OPENAI_KEY',
      bedrock: 'AWS_ACCESS_KEY_ID',
      huggingface: 'HUGGINGFACE_API_KEY',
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
    }

    // Model override
    const model = wsConfig.get<string>('model')
    if (model) {
      this.config.OPENAI_MODEL = model
    }

    // Ollama config
    this.config.OLLAMA_HOST = wsConfig.get<string>('ollamaHost', 'http://localhost:11434')
    this.config.OLLAMA_MODEL = wsConfig.get<string>('ollamaModel', 'llama3')

    // Azure config
    const azureEndpoint = wsConfig.get<string>('azureEndpoint')
    const azureDeployment = wsConfig.get<string>('azureDeploymentName')
    const azureVersion = wsConfig.get<string>('azureApiVersion')

    if (azureEndpoint) this.config.AZURE_OPENAI_ENDPOINT = azureEndpoint
    if (azureDeployment) this.config.AZURE_OPENAI_DEPLOYMENT_NAME = azureDeployment
    if (azureVersion) this.config.AZURE_OPENAI_API_VERSION = azureVersion

    // Vertex AI config
    const vertexProject = wsConfig.get<string>('vertexProjectId')
    const vertexLocation = wsConfig.get<string>('vertexLocation')

    if (vertexProject) this.config.VERTEX_PROJECT_ID = vertexProject
    if (vertexLocation) this.config.VERTEX_LOCATION = vertexLocation

    // LM Studio config
    const lmstudioUrl = wsConfig.get<string>('lmstudioBaseUrl')
    if (lmstudioUrl) this.config.LMSTUDIO_BASE_URL = lmstudioUrl
  }

  async getApiKey(provider: string): Promise<string | undefined> {
    const keyMap: Record<string, string> = {
      openai: 'OPENAI_API_KEY',
      anthropic: 'ANTHROPIC_API_KEY',
      google: 'GOOGLE_API_KEY',
      azure: 'AZURE_OPENAI_KEY',
      bedrock: 'AWS_ACCESS_KEY_ID',
      huggingface: 'HUGGINGFACE_API_KEY',
    }

    const secretKey = keyMap[provider]
    if (secretKey) {
      return await this.secretStorage.get(secretKey)
    }
    return undefined
  }

  async storeApiKey(provider: string, key: string): Promise<void> {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    const storageMode = wsConfig.get<string>('storageMode', 'secrets')
    const secretKey = this.getKeyNameForProvider(provider)

    if (storageMode === 'env') {
      await EnvFileService.saveToEnvFile(secretKey, key)
    } else if (storageMode === 'settings') {
      const keyName = `${provider}ApiKey`
      await wsConfig.update(keyName, key, vscode.ConfigurationTarget.Workspace)
    } else {
      await this.secretStorage.store(secretKey, key)
    }

    this.config[secretKey] = key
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
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    return wsConfig.get<boolean>('setupCompleted', false)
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

  async hasApiKey(provider: string): Promise<boolean> {
    const keyName = this.getKeyNameForProvider(provider)

    // Check in memory first
    if (this.config[keyName]) {
      return true
    }

    // Check based on storage mode
    const storageMode = this.getStorageMode()

    if (storageMode === 'secrets') {
      const key = await this.secretStorage.get(keyName)
      return !!key
    } else if (storageMode === 'env') {
      const envVars = await EnvFileService.detectEnvironmentVariables()
      return !!envVars[keyName]
    } else if (storageMode === 'settings') {
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      const settingsKey = `${provider}ApiKey`
      const key = wsConfig.get<string>(settingsKey)
      return !!key
    }

    return false
  }

  get context() {
    return { secrets: this.secretStorage }
  }
}
