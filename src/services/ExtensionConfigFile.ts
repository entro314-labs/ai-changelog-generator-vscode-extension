import * as fs from 'fs'
import * as path from 'path'
import * as vscode from 'vscode'

/**
 * Extension Configuration File Manager
 *
 * Manages .ai-changelog.json file for non-sensitive settings:
 * - Provider selection
 * - Model selection
 * - Analysis mode
 * - Output format
 * - Provider-specific settings (endpoints, deployment names, etc.)
 *
 * Credentials (API keys, tokens) are NEVER stored in this file.
 * They remain in secure storage (VSCode secrets, OAuth, etc.)
 */

export interface ExtensionConfig {
  version: string
  provider: string
  model?: string
  analysisMode: string
  outputFormat: string
  includeAttribution: boolean

  // Provider-specific settings (no credentials)
  azure?: {
    endpoint?: string
    deploymentName?: string
  }

  vertex?: {
    projectId?: string
    location?: string
  }

  ollama?: {
    host?: string
    model?: string
  }

  lmstudio?: {
    baseUrl?: string
  }

  // Conventional commits settings
  conventionalCommits?: {
    enabled: boolean
    strictValidation: boolean
    scopes?: string[]
    requireScope: boolean
    useBranchIntelligence: boolean
  }

  // Storage mode preference
  storageMode: 'secrets' | 'env' | 'config' | 'keychain'

  // Credential source preferences (no credential values)
  useSystemEnvironmentVariables: boolean
  useGlobalEnvironmentFiles: boolean
  globalEnvFilePath?: string
}

export class ExtensionConfigFileService {
  private static readonly CONFIG_FILENAME = '.ai-changelog.json'
  private static readonly CONFIG_VERSION = '1.0.0'

  /**
   * Get the config file path for the current workspace
   */
  private static getConfigPath(): string | null {
    const workspaceFolders = vscode.workspace.workspaceFolders
    if (!workspaceFolders || workspaceFolders.length === 0) {
      return null
    }

    return path.join(workspaceFolders[0].uri.fsPath, this.CONFIG_FILENAME)
  }

  /**
   * Load configuration from .ai-changelog.json
   */
  static load(): ExtensionConfig | null {
    const configPath = this.getConfigPath()
    if (!configPath || !fs.existsSync(configPath)) {
      return null
    }

    try {
      const content = fs.readFileSync(configPath, 'utf8')
      const config = JSON.parse(content) as ExtensionConfig

      // Validate version
      if (config.version !== this.CONFIG_VERSION) {
        console.warn(
          `[AI Changelog] Config version mismatch: ${config.version} vs ${this.CONFIG_VERSION}`
        )
      }

      return config
    } catch (error) {
      console.error('[AI Changelog] Failed to load config file:', error)
      return null
    }
  }

  /**
   * Save configuration to .ai-changelog.json
   */
  static save(config: Partial<ExtensionConfig>): boolean {
    const configPath = this.getConfigPath()
    if (!configPath) {
      console.error('[AI Changelog] No workspace folder to save config')
      return false
    }

    try {
      // Load existing config or create new
      const existing = this.load() || this.getDefaultConfig()

      // Merge with new config
      const merged: ExtensionConfig = {
        ...existing,
        ...config,
        version: this.CONFIG_VERSION,
      }

      // Write to file
      fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8')
      return true
    } catch (error) {
      console.error('[AI Changelog] Failed to save config file:', error)
      return false
    }
  }

  /**
   * Get default configuration
   */
  static getDefaultConfig(): ExtensionConfig {
    return {
      version: this.CONFIG_VERSION,
      provider: 'openai',
      analysisMode: 'standard',
      outputFormat: 'markdown',
      includeAttribution: true,
      storageMode: 'secrets',
      useSystemEnvironmentVariables: true,
      useGlobalEnvironmentFiles: true,
      conventionalCommits: {
        enabled: true,
        strictValidation: false,
        requireScope: false,
        useBranchIntelligence: true,
      },
    }
  }

  /**
   * Check if config file exists
   */
  static exists(): boolean {
    const configPath = this.getConfigPath()
    return configPath !== null && fs.existsSync(configPath)
  }

  /**
   * Delete config file
   */
  static delete(): boolean {
    const configPath = this.getConfigPath()
    if (!configPath || !fs.existsSync(configPath)) {
      return false
    }

    try {
      fs.unlinkSync(configPath)
      return true
    } catch (error) {
      console.error('[AI Changelog] Failed to delete config file:', error)
      return false
    }
  }

  /**
   * Update specific provider settings
   */
  static updateProviderSettings(provider: string, settings: any): boolean {
    const config = this.load() || this.getDefaultConfig()

    // Update provider-specific settings
    switch (provider) {
      case 'azure':
        config.azure = { ...config.azure, ...settings }
        break
      case 'google':
      case 'vertex':
        config.vertex = { ...config.vertex, ...settings }
        break
      case 'ollama':
        config.ollama = { ...config.ollama, ...settings }
        break
      case 'lmstudio':
        config.lmstudio = { ...config.lmstudio, ...settings }
        break
    }

    return this.save(config)
  }

  /**
   * Sync from VSCode settings to config file
   * This is called after onboarding or when settings change
   */
  static syncFromVSCodeSettings(): boolean {
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')

    const config: Partial<ExtensionConfig> = {
      provider: wsConfig.get<string>('provider', 'openai'),
      model: wsConfig.get<string>('model'),
      analysisMode: wsConfig.get<string>('analysisMode', 'standard'),
      outputFormat: wsConfig.get<string>('outputFormat', 'markdown'),
      includeAttribution: wsConfig.get<boolean>('includeAttribution', true),
      storageMode: wsConfig.get<'secrets' | 'env' | 'config' | 'keychain'>(
        'storageMode',
        'secrets'
      ),
      useSystemEnvironmentVariables: wsConfig.get<boolean>('useSystemEnvironmentVariables', true),
      useGlobalEnvironmentFiles: wsConfig.get<boolean>('useGlobalEnvironmentFiles', true),
      globalEnvFilePath: wsConfig.get<string>('globalEnvFilePath'),
    }

    // Azure settings
    const azureEndpoint = wsConfig.get<string>('azureEndpoint')
    const azureDeployment = wsConfig.get<string>('azureDeploymentName')

    if (azureEndpoint || azureDeployment) {
      config.azure = {
        endpoint: azureEndpoint,
        deploymentName: azureDeployment,
      }
    }

    // Vertex settings
    const vertexProject = wsConfig.get<string>('vertexProjectId')
    const vertexLocation = wsConfig.get<string>('vertexLocation')

    if (vertexProject || vertexLocation) {
      config.vertex = {
        projectId: vertexProject,
        location: vertexLocation,
      }
    }

    // Ollama settings
    const ollamaHost = wsConfig.get<string>('ollamaHost')
    const ollamaModel = wsConfig.get<string>('ollamaModel')

    if (ollamaHost || ollamaModel) {
      config.ollama = {
        host: ollamaHost,
        model: ollamaModel,
      }
    }

    // LM Studio settings
    const lmstudioUrl = wsConfig.get<string>('lmStudioHost')

    if (lmstudioUrl) {
      config.lmstudio = {
        baseUrl: lmstudioUrl,
      }
    }

    // Conventional commits settings
    config.conventionalCommits = {
      enabled: wsConfig.get<boolean>('conventionalCommits.enabled', true),
      strictValidation: wsConfig.get<boolean>('conventionalCommits.strictValidation', false),
      scopes: wsConfig.get<string[]>('conventionalCommits.scopes'),
      requireScope: wsConfig.get<boolean>('conventionalCommits.requireScope', false),
      useBranchIntelligence: wsConfig.get<boolean>(
        'conventionalCommits.useBranchIntelligence',
        true
      ),
    }

    return this.save(config)
  }

  /**
   * Sync from config file to VSCode settings
   * This is called when loading the extension with an existing config file
   */
  static async syncToVSCodeSettings(): Promise<boolean> {
    const config = this.load()
    if (!config) {
      return false
    }

    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')

    try {
      // Update VSCode settings from config file
      await wsConfig.update('provider', config.provider, vscode.ConfigurationTarget.Workspace)

      if (config.model) {
        await wsConfig.update('model', config.model, vscode.ConfigurationTarget.Workspace)
      }

      await wsConfig.update(
        'analysisMode',
        config.analysisMode,
        vscode.ConfigurationTarget.Workspace
      )
      await wsConfig.update(
        'outputFormat',
        config.outputFormat,
        vscode.ConfigurationTarget.Workspace
      )
      await wsConfig.update(
        'includeAttribution',
        config.includeAttribution,
        vscode.ConfigurationTarget.Workspace
      )
      await wsConfig.update('storageMode', config.storageMode, vscode.ConfigurationTarget.Workspace)
      await wsConfig.update(
        'useSystemEnvironmentVariables',
        config.useSystemEnvironmentVariables,
        vscode.ConfigurationTarget.Workspace
      )
      await wsConfig.update(
        'useGlobalEnvironmentFiles',
        config.useGlobalEnvironmentFiles,
        vscode.ConfigurationTarget.Workspace
      )
      if (config.globalEnvFilePath !== undefined) {
        await wsConfig.update(
          'globalEnvFilePath',
          config.globalEnvFilePath,
          vscode.ConfigurationTarget.Workspace
        )
      }

      // Provider-specific settings
      if (config.azure) {
        if (config.azure.endpoint)
          await wsConfig.update(
            'azureEndpoint',
            config.azure.endpoint,
            vscode.ConfigurationTarget.Workspace
          )
        if (config.azure.deploymentName)
          await wsConfig.update(
            'azureDeploymentName',
            config.azure.deploymentName,
            vscode.ConfigurationTarget.Workspace
          )
      }

      if (config.vertex) {
        if (config.vertex.projectId)
          await wsConfig.update(
            'vertexProjectId',
            config.vertex.projectId,
            vscode.ConfigurationTarget.Workspace
          )
        if (config.vertex.location)
          await wsConfig.update(
            'vertexLocation',
            config.vertex.location,
            vscode.ConfigurationTarget.Workspace
          )
      }

      if (config.ollama) {
        if (config.ollama.host)
          await wsConfig.update(
            'ollamaHost',
            config.ollama.host,
            vscode.ConfigurationTarget.Workspace
          )
        if (config.ollama.model)
          await wsConfig.update(
            'ollamaModel',
            config.ollama.model,
            vscode.ConfigurationTarget.Workspace
          )
      }

      if (config.lmstudio?.baseUrl) {
        await wsConfig.update(
          'lmStudioHost',
          config.lmstudio.baseUrl,
          vscode.ConfigurationTarget.Workspace
        )
      }

      // Conventional commits settings
      if (config.conventionalCommits) {
        await wsConfig.update(
          'conventionalCommits.enabled',
          config.conventionalCommits.enabled,
          vscode.ConfigurationTarget.Workspace
        )
        await wsConfig.update(
          'conventionalCommits.strictValidation',
          config.conventionalCommits.strictValidation,
          vscode.ConfigurationTarget.Workspace
        )
        if (config.conventionalCommits.scopes) {
          await wsConfig.update(
            'conventionalCommits.scopes',
            config.conventionalCommits.scopes,
            vscode.ConfigurationTarget.Workspace
          )
        }
        await wsConfig.update(
          'conventionalCommits.requireScope',
          config.conventionalCommits.requireScope,
          vscode.ConfigurationTarget.Workspace
        )
        await wsConfig.update(
          'conventionalCommits.useBranchIntelligence',
          config.conventionalCommits.useBranchIntelligence,
          vscode.ConfigurationTarget.Workspace
        )
      }

      return true
    } catch (error) {
      console.error('[AI Changelog] Failed to sync config to VSCode settings:', error)
      return false
    }
  }
}
