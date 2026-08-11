/**
 * Extension Credential Adapter
 *
 * Wraps UnifiedCredentialManager from core and adds VS Code-specific features:
 * - VS Code Secret Storage support
 * - UI integration helpers
 * - Settings synchronization (minimal)
 */

import * as vscode from 'vscode'
import UnifiedCredentialManager from '@entro314labs/ai-changelog-generator/credentials/unified-credential-manager'
import CredentialTestingService from '@entro314labs/ai-changelog-generator/credentials/credential-testing-service'
import CredentialDiscoveryService from '@entro314labs/ai-changelog-generator/credentials/credential-discovery-service'

export interface ActiveCredential {
  provider: string
  value: string
  displayValue: string
  source: string
  sourceLabel: string
  priority: number
  authType: 'api_key' | 'oauth_token' | 'service_account'
  isValid: boolean
  lastTested?: Date
  metadata?: Record<string, any>
}

export interface CredentialStatus {
  provider: string
  hasCredential: boolean
  source?: string
  sourceLabel?: string
  isActive: boolean
  authType?: string
  isValid?: boolean
  lastTested?: Date
  availableCount: number
  hasDiscovered: boolean
  userPreference?: string
}

export interface PrecedenceInfo {
  provider: string
  availableCredentials: {
    source: string
    sourceLabel: string
    priority: number
    authType: string
    isActive: boolean
    displayValue: string
    metadata?: Record<string, any>
  }[]
  activeCredential: string
  userPreference?: string
}

export interface BedrockCredentialInput {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  region?: string
}

export function encodeBedrockCredential(input: BedrockCredentialInput | string): string {
  let value: BedrockCredentialInput
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as BedrockCredentialInput
    } catch {
      throw new Error('Bedrock requires an AWS access key ID and secret access key')
    }
  } else {
    value = input
  }

  const accessKeyId = value.accessKeyId?.trim()
  const secretAccessKey = value.secretAccessKey?.trim()
  if (!/^(AKIA|ASIA)[A-Z0-9]{16}$/.test(accessKeyId)) {
    throw new Error('AWS access key ID must be a 20-character AKIA or ASIA key')
  }
  if (!secretAccessKey) {
    throw new Error('AWS secret access key is required')
  }

  return JSON.stringify({
    accessKeyId,
    secretAccessKey,
    ...(value.sessionToken?.trim() ? { sessionToken: value.sessionToken.trim() } : {}),
    ...(value.region?.trim() ? { region: value.region.trim() } : {}),
  })
}

export function decodeBedrockCredential(value: string): BedrockCredentialInput {
  return JSON.parse(encodeBedrockCredential(value)) as BedrockCredentialInput
}

export class ExtensionCredentialAdapter {
  private static readonly PREFERENCE_KEY = 'aiChangelog.credentialPreferences'
  private coreManager: UnifiedCredentialManager
  private testingService: CredentialTestingService
  private discoveryService: CredentialDiscoveryService
  private discoveredProviders = new Set<string>()
  private secretStorage: vscode.SecretStorage
  private context: vscode.ExtensionContext

  constructor(context: vscode.ExtensionContext) {
    this.context = context
    this.secretStorage = context.secrets

    this.coreManager = this._createCoreManager()
    this.testingService = new CredentialTestingService()
    this.discoveryService = new CredentialDiscoveryService()
  }

  /**
   * Initialize the adapter
   */
  async initialize(): Promise<void> {
    // Rebuild the core manager so changes to environment-source preferences are
    // reflected without reloading the extension host.
    this.coreManager = this._createCoreManager()
    const preferences = this.context.workspaceState.get<Record<string, string>>(
      ExtensionCredentialAdapter.PREFERENCE_KEY,
      {}
    )
    for (const [provider, source] of Object.entries(preferences)) {
      this.coreManager.setPreferredSource(provider, source)
    }
  }

  /**
   * Get credential for a provider
   */
  async getCredential(provider: string): Promise<string | null> {
    const activeCredential = await this.getActiveCredential(provider)
    return activeCredential?.value || null
  }

  /**
   * Get active credential with full metadata
   */
  async getActiveCredential(provider: string): Promise<ActiveCredential | null> {
    const allCredentials = await this.getAllCredentialsForProvider(provider)
    const supportedCredentials = allCredentials.filter((credential) =>
      this._isAuthTypeSupported(provider, credential.authType)
    )

    if (supportedCredentials.length === 0) {
      return null
    }

    return this._sortCredentials(provider, supportedCredentials)[0] || null
  }

  /**
   * Set credential
   */
  async setCredential(
    provider: string,
    credential: string | BedrockCredentialInput,
    storageType: 'vscode_secrets' | 'env' | 'config' | 'keychain',
    metadata: Record<string, any> = {}
  ): Promise<void> {
    const storedCredential =
      provider === 'bedrock'
        ? encodeBedrockCredential(credential)
        : typeof credential === 'string'
          ? credential
          : (() => {
              throw new Error(`Structured credentials are not supported for ${provider}`)
            })()

    if (storageType === 'vscode_secrets') {
      const secretKey = this._getSecretKey(provider)
      await this.secretStorage.store(secretKey, storedCredential)
      await this.secretStorage.store(
        this._getSecretMetadataKey(provider),
        JSON.stringify({
          authType: metadata.authType || 'api_key',
          ...metadata,
        })
      )
    } else {
      await this.coreManager.setCredential(provider, storedCredential, storageType as any, metadata)
    }

    // Update provider in settings (non-sensitive)
    await this._syncProviderToSettings(provider)
  }

  /**
   * Delete credential
   */
  async deleteCredential(provider: string, storageType?: string): Promise<boolean> {
    let deleted = false

    if (!storageType || storageType === 'vscode_secrets') {
      const secretKey = this._getSecretKey(provider)
      await this.secretStorage.delete(secretKey)
      await this.secretStorage.delete(this._getSecretMetadataKey(provider))
      deleted = true
    }

    if (!storageType || storageType !== 'vscode_secrets') {
      const result = await this.coreManager.deleteCredential(provider, storageType as any)
      deleted = deleted || result
    }

    const preferredSource = this.coreManager.getPreferredSource(provider)
    if (!storageType || preferredSource === storageType) {
      // The published core API exposes setPreferredSource/getPreferredSource;
      // an empty source clears selection semantics without reaching into its map.
      this.coreManager.setPreferredSource(provider, '')
      await this._persistPreferredSources()
    }

    return deleted
  }

  /**
   * List all providers with credentials
   */
  async listProviders(): Promise<string[]> {
    const providers = new Set<string>()

    // Get from core manager
    const coreProviders = await this.coreManager.listProviders()
    for (const provider of coreProviders) {
      providers.add(provider)
    }

    // Check VS Code Secret Storage
    // Note: VS Code doesn't provide a way to list all secrets,
    // so we check known providers
    const knownProviders = [
      'openai',
      'anthropic',
      'google',
      'azure',
      'bedrock',
      'huggingface',
      'github-copilot',
      'vertex',
    ]
    for (const provider of knownProviders) {
      const secretKey = this._getSecretKey(provider)
      const hasSecret = await this.secretStorage.get(secretKey)
      if (hasSecret) {
        providers.add(provider)
      }
    }

    return Array.from(providers)
  }

  /**
   * Get credential status for all providers (for UI)
   */
  async getCredentialStatus(): Promise<CredentialStatus[]> {
    const providers = await this.listProviders()
    const status: CredentialStatus[] = []

    for (const provider of providers) {
      const activeCredential = await this.getActiveCredential(provider)
      const allCredentials = await this.getAllCredentialsForProvider(provider)

      status.push({
        provider,
        hasCredential: !!activeCredential,
        source: activeCredential?.source,
        sourceLabel: activeCredential?.sourceLabel,
        isActive: true,
        authType: activeCredential?.authType,
        isValid: activeCredential?.isValid,
        lastTested: activeCredential?.lastTested,
        availableCount: allCredentials.length,
        hasDiscovered: this.discoveredProviders.has(provider),
        userPreference: this.coreManager.getPreferredSource(provider),
      })
    }

    return status
  }

  /**
   * Get all available credentials for a provider (for precedence UI)
   */
  async getAllCredentialsForProvider(provider: string): Promise<any[]> {
    const credentials = []

    // Check VS Code Secret Storage
    const secretCredential = await this._getCredentialFromSecrets(provider)
    if (secretCredential) {
      credentials.push(secretCredential)
    }

    // Get from core manager
    const coreCredentials = await this.coreManager.getAllCredentialsForProvider(provider)
    credentials.push(...coreCredentials)

    return credentials
  }

  /**
   * Get credential precedence info (for UI)
   */
  async getCredentialPrecedence(provider: string): Promise<PrecedenceInfo> {
    const availableCredentials = await this.getAllCredentialsForProvider(provider)
    const activeCredential = await this.getActiveCredential(provider)
    const userPreference = this.coreManager.getPreferredSource(provider)

    return {
      provider,
      availableCredentials: availableCredentials.map((cred) => ({
        source: cred.source,
        sourceLabel: cred.sourceLabel,
        priority: cred.priority,
        authType: cred.authType,
        isActive: cred.source === activeCredential?.source,
        displayValue: cred.displayValue,
        metadata: cred.metadata,
      })),
      activeCredential: activeCredential?.source || 'none',
      userPreference,
    }
  }

  /**
   * Set user preference for provider storage
   */
  async setPreferredSource(provider: string, source: string): Promise<void> {
    const available = await this.getAllCredentialsForProvider(provider)
    if (!available.some((credential) => credential.source === source)) {
      throw new Error(`Credential source ${source} is not available for ${provider}`)
    }

    this.coreManager.setPreferredSource(provider, source)
    await this._persistPreferredSources()
  }

  /**
   * Test a credential
   */
  async testCredential(provider: string, credential?: string): Promise<any> {
    const activeCredential = credential
      ? {
          value: credential,
          authType: 'api_key',
          metadata: {},
        }
      : await this.getActiveCredential(provider)

    if (!activeCredential?.value) {
      return {
        valid: false,
        error: 'No credential found',
      }
    }

    const config = await this._getProviderConfig(provider)
    config.authType = activeCredential.authType
    config.metadata = activeCredential.metadata

    return await this.testingService.testCredential(provider, activeCredential.value, config)
  }

  /**
   * Test active credential for provider
   */
  async testActiveCredential(provider: string): Promise<any> {
    return await this.testCredential(provider)
  }

  /**
   * Discover available credentials
   */
  async discoverCredentials(options: any = {}): Promise<any[]> {
    const discovered = await this.discoveryService.discoverAll(options)
    this.discoveredProviders = new Set(discovered.map((credential) => credential.provider))
    return discovered
  }

  /**
   * Import discovered credential
   */
  async importDiscoveredCredential(
    provider: string,
    discoveryIndex: number = 0,
    targetStorage: string = 'config'
  ): Promise<boolean> {
    const discovered = await this.discoveryService.discoverForProvider(provider)
    if (!discovered || !discovered[discoveryIndex]) {
      return false
    }

    const credential = discovered[discoveryIndex]
    this.discoveredProviders.add(provider)

    // Add to core manager's discovered credentials
    this.coreManager.addDiscoveredCredential(provider, credential)

    // Import to target storage
    if (targetStorage === 'vscode_secrets') {
      await this.setCredential(provider, credential.value, 'vscode_secrets', credential.metadata)
    } else {
      await this.coreManager.importDiscoveredCredential(provider, 0, targetStorage as any)
    }

    return true
  }

  /**
   * Discover and import credentials (user-initiated)
   */
  async discoverAndImportCredentials(options: { silent?: boolean } = {}): Promise<number> {
    const discovered = await this.discoverCredentials()
    let imported = 0

    for (const cred of discovered) {
      this.coreManager.addDiscoveredCredential(cred.provider, cred)
      imported++
    }

    if (!options.silent && imported > 0) {
      vscode.window.showInformationMessage(
        `Discovered ${imported} credential(s). View in Settings to import.`
      )
    }

    return imported
  }

  /**
   * Get diagnostics
   */
  async getDiagnostics(): Promise<any> {
    const coreDiagnostics = await this.coreManager.getDiagnostics()
    const discoverySummary = await this.discoveryService.getSummary()

    return {
      core: coreDiagnostics,
      discovery: discoverySummary,
      vscodeSecrets: {
        available: true,
        // Can't list secrets, but can report if we've checked known providers
      },
    }
  }

  /**
   * Get secret key for provider
   * @private
   */
  private _getSecretKey(provider: string): string {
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

  private _getSecretMetadataKey(provider: string): string {
    return `${this._getSecretKey(provider)}__metadata`
  }

  /**
   * Redact credential value for display
   * @private
   */
  private _redactValue(provider: string, value: string): string {
    if (provider === 'bedrock') {
      try {
        const { accessKeyId } = decodeBedrockCredential(value)
        return `${accessKeyId.slice(0, 4)}...${accessKeyId.slice(-4)}`
      } catch {
        return '***'
      }
    }
    if (!value || value.length < 12) {
      return '***'
    }
    return `${value.substring(0, 8)}...${value.substring(value.length - 4)}`
  }

  private async _getCredentialFromSecrets(provider: string): Promise<ActiveCredential | null> {
    const secretKey = this._getSecretKey(provider)
    const fromSecrets = await this.secretStorage.get(secretKey)
    if (!fromSecrets) {
      return null
    }

    const rawMetadata = await this.secretStorage.get(this._getSecretMetadataKey(provider))
    let metadata: Record<string, any> = {}

    if (rawMetadata) {
      try {
        metadata = JSON.parse(rawMetadata)
      } catch {
        metadata = {}
      }
    }

    return {
      provider,
      value: fromSecrets,
      displayValue: this._redactValue(provider, fromSecrets),
      source: 'vscode_secrets',
      sourceLabel: 'VS Code Secret Storage',
      priority: 1,
      authType: (metadata.authType || 'api_key') as ActiveCredential['authType'],
      isValid: true,
      metadata,
    }
  }

  private _isAuthTypeSupported(provider: string, authType: string | undefined): boolean {
    if (provider === 'anthropic' && authType === 'oauth_token') {
      return false
    }

    return true
  }

  private _sortCredentials(provider: string, credentials: ActiveCredential[]): ActiveCredential[] {
    const preferredSource = this.coreManager.getPreferredSource(provider)
    const authPriority: Record<string, number> = {
      oauth_token: 1,
      service_account: 2,
      api_key: 3,
    }

    return [...credentials].sort((left, right) => {
      const leftPriority = left.source === preferredSource ? 0 : left.priority
      const rightPriority = right.source === preferredSource ? 0 : right.priority

      if (leftPriority !== rightPriority) {
        return leftPriority - rightPriority
      }

      const leftAuthPriority = authPriority[left.authType] || 999
      const rightAuthPriority = authPriority[right.authType] || 999
      if (leftAuthPriority !== rightAuthPriority) {
        return leftAuthPriority - rightAuthPriority
      }

      const leftTimestamp = new Date(
        left.metadata?.updatedAt || left.metadata?.createdAt || 0
      ).getTime()
      const rightTimestamp = new Date(
        right.metadata?.updatedAt || right.metadata?.createdAt || 0
      ).getTime()

      return rightTimestamp - leftTimestamp
    })
  }

  /**
   * Sync provider selection to settings (non-sensitive only)
   * @private
   */
  private async _syncProviderToSettings(provider: string): Promise<void> {
    const config = vscode.workspace.getConfiguration('aiChangelog')
    const currentProvider = config.get<string>('provider')

    // Only update if not already set
    if (!currentProvider) {
      await config.update('provider', provider, vscode.ConfigurationTarget.Workspace)
    }
  }

  /**
   * Get provider configuration
   * @private
   */
  private async _getProviderConfig(provider: string): Promise<any> {
    const config = vscode.workspace.getConfiguration('aiChangelog')

    if (provider === 'azure') {
      return {
        endpoint: config.get<string>('azureEndpoint'),
        deploymentName: config.get<string>('azureDeploymentName'),
      }
    }

    if (provider === 'ollama') {
      return {
        ollamaHost: config.get<string>('ollamaHost', 'http://localhost:11434'),
      }
    }

    if (provider === 'lmstudio') {
      return {
        lmstudioHost: config.get<string>('lmStudioHost', 'http://localhost:1234'),
      }
    }

    return {}
  }

  private async _persistPreferredSources(): Promise<void> {
    const preferences: Record<string, string> = {}
    for (const provider of await this.listProviders()) {
      const source = this.coreManager.getPreferredSource(provider)
      if (source) {
        preferences[provider] = source
      }
    }

    await this.context.workspaceState.update(ExtensionCredentialAdapter.PREFERENCE_KEY, preferences)
  }

  private _createCoreManager(): UnifiedCredentialManager {
    const workspaceRoot =
      vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0
        ? vscode.workspace.workspaceFolders[0].uri.fsPath
        : process.cwd()
    const config = vscode.workspace.getConfiguration('aiChangelog')

    return new UnifiedCredentialManager({
      workspaceRoot,
      useSystemEnvironmentVariables: config.get<boolean>('useSystemEnvironmentVariables', true),
      useGlobalEnvironmentFiles: config.get<boolean>('useGlobalEnvironmentFiles', true),
      globalEnvFilePath: config.get<string>('globalEnvFilePath'),
    })
  }
}

export default ExtensionCredentialAdapter
