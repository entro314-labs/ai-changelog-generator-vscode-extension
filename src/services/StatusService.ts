import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'

export interface SetupStatus {
  isComplete: boolean
  provider?: string
  storageMode?: string
  hasCredential: boolean
  errors: string[]
}

export class StatusService {
  private static statusBarItem: vscode.StatusBarItem | null = null
  private static outputChannel: vscode.OutputChannel | null = null

  static initialize(context: vscode.ExtensionContext) {
    this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100)
    this.statusBarItem.command = 'ai-changelog.showStatus'
    context.subscriptions.push(this.statusBarItem)

    this.outputChannel = vscode.window.createOutputChannel('AI Changelog')
    context.subscriptions.push(this.outputChannel)
  }

  static async updateStatus(configManager: ExtensionConfigurationManager) {
    if (!this.statusBarItem) return

    const status = await this.getStatus(configManager)
    const config = vscode.workspace.getConfiguration('aiChangelog')
    const iconOnly = config.get<boolean>('statusBarIconOnly', false)

    // Get provider icon from simple-icons mapping
    const providerIcons: Record<string, string> = {
      openai: '$(symbol-misc)',
      anthropic: '$(symbol-namespace)',
      google: '$(symbol-color)',
      azure: '$(azure)',
      'github-copilot': '$(github)',
      ollama: '$(server)',
      lmstudio: '$(desktop-download)',
      huggingface: '$(hubot)',
    }

    const providerIcon = (status.provider && providerIcons[status.provider]) || '$(symbol-misc)'
    const storageIcon =
      status.storageMode === 'env'
        ? '$(file)'
        : status.storageMode === 'secrets'
          ? '$(lock)'
          : '$(gear)'

    if (!status.isComplete) {
      this.statusBarItem.text = iconOnly ? '$(warning)' : '$(warning) Setup Required'
      this.statusBarItem.tooltip = 'AI Changelog: Click to run setup wizard'
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground')
    } else if (!status.hasCredential) {
      this.statusBarItem.text = iconOnly ? '$(error)' : `$(error) ${status.provider}`
      this.statusBarItem.tooltip = `AI Changelog\nProvider: ${status.provider}\nNo credential configured`
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground')
    } else if (status.errors.length > 0) {
      this.statusBarItem.text = iconOnly ? '$(alert)' : `$(alert) ${status.provider}`
      this.statusBarItem.tooltip = `AI Changelog\nIssues:\n${status.errors.join('\n')}`
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground')
    } else {
      this.statusBarItem.text = iconOnly
        ? providerIcon
        : `${providerIcon} ${status.provider} ${storageIcon}`
      this.statusBarItem.tooltip = `AI Changelog\nProvider: ${status.provider}\nStorage: ${status.storageMode}\n\nClick for status`
      this.statusBarItem.backgroundColor = undefined
    }

    this.statusBarItem.show()
  }

  static async getStatus(configManager: ExtensionConfigurationManager): Promise<SetupStatus> {
    const status: SetupStatus = {
      isComplete: configManager.isSetupComplete(),
      provider: configManager.getCurrentProvider(),
      storageMode: configManager.getStorageMode(),
      hasCredential: false,
      errors: [],
    }

    if (status.isComplete) {
      // Check if a provider credential exists
      const provider = status.provider || 'openai'

      if (provider === 'ollama' || provider === 'lmstudio') {
        status.hasCredential = true // Local models don't need credentials
      } else {
        // Ensure config is initialized to load env vars
        if (!configManager.isInitialized()) {
          await configManager.initialize()
        }

        // Check for a provider credential in loaded config (includes env vars)
        const keyName = configManager.getKeyNameForProvider(provider)
        const credential = configManager.get(keyName)

        status.hasCredential = !!credential && credential.length > 0

        if (!status.hasCredential) {
          status.errors.push(`No credential found for ${provider}`)
        }
      }
    }

    return status
  }

  static log(message: string, verbose = false, show = false) {
    if (!this.outputChannel) return

    // Check verbose logging setting
    const config = vscode.workspace.getConfiguration('aiChangelog')
    const verboseEnabled = config.get<boolean>('verboseLogging', false)

    // Skip verbose logs if setting is disabled
    if (verbose && !verboseEnabled) return

    const timestamp = new Date().toLocaleTimeString()
    this.outputChannel.appendLine(`[${timestamp}] ${message}`)
    if (show) {
      this.outputChannel.show()
    }
  }

  static async showStatusReport(configManager: ExtensionConfigurationManager) {
    const status = await this.getStatus(configManager)

    const lines: string[] = [
      '# AI Changelog Generator - Configuration Status',
      '',
      '## Setup Status',
      `- Setup Complete: ${status.isComplete ? '✓ Yes' : '✗ No'}`,
      `- AI Provider: ${status.provider || 'Not configured'}`,
      `- Storage Mode: ${status.storageMode || 'Not configured'}`,
      `- Has Credential: ${status.hasCredential ? '✓ Yes' : '✗ No'}`,
      '',
    ]

    if (status.errors.length > 0) {
      lines.push('## ⚠️ Issues Found')
      status.errors.forEach((error) => lines.push(`- ${error}`))
      lines.push('')
    }

    // Get detailed config
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    lines.push('## Current Settings')
    lines.push(`- Provider: ${wsConfig.get('provider')}`)
    lines.push(`- Model: ${wsConfig.get('model')}`)
    lines.push(`- Temperature: ${wsConfig.get('temperature')}`)
    lines.push(`- Storage Mode: ${wsConfig.get('storageMode')}`)
    lines.push(`- Env File Path: ${wsConfig.get('envFilePath')}`)
    lines.push(`- Analysis Mode: ${wsConfig.get('analysisMode')}`)
    lines.push('')

    // Provider-specific settings
    if (status.provider === 'ollama') {
      lines.push('## Ollama Settings')
      lines.push(`- Host: ${wsConfig.get('ollamaHost')}`)
      lines.push(`- Model: ${wsConfig.get('ollamaModel')}`)
      lines.push('')
    } else if (status.provider === 'azure') {
      lines.push('## Azure Settings')
      // Read from VSCode settings first, fallback to config manager's internal config
      const endpoint =
        wsConfig.get('azureEndpoint') || configManager.get('AZURE_OPENAI_ENDPOINT') || 'Not set'
      const deployment =
        wsConfig.get('azureDeploymentName') ||
        configManager.get('AZURE_OPENAI_DEPLOYMENT_NAME') ||
        'Not set'

      lines.push(`- Endpoint: ${endpoint}`)
      lines.push(`- Deployment: ${deployment}`)
      lines.push('')
    } else if (status.provider === 'lmstudio') {
      lines.push('## LM Studio Settings')
      lines.push(`- Base URL: ${wsConfig.get('lmStudioHost')}`)
      lines.push('')
    }

    // Recommendations
    lines.push('## 💡 Recommendations')
    if (!status.isComplete) {
      lines.push('- Run the setup wizard: `AI Changelog: Setup Wizard`')
    } else if (!status.hasCredential) {
      lines.push(
        `- Configure credentials for ${status.provider}: \`AI Changelog: Configure AI Provider\``
      )
    }

    // Open in new document
    const doc = await vscode.workspace.openTextDocument({
      content: lines.join('\n'),
      language: 'markdown',
    })
    await vscode.window.showTextDocument(doc)
  }

  static async showEnvironmentDiagnostics(configManager: ExtensionConfigurationManager) {
    if (!configManager.isInitialized()) {
      await configManager.initialize()
    }

    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    const availableProviders = configManager.getAvailableProviders()
    const provider = configManager.getCurrentProvider()

    const lines: string[] = [
      '# AI Changelog - Environment Diagnostics',
      '',
      '## Active Runtime',
      `- Provider: ${provider}`,
      `- Storage Mode: ${configManager.getStorageMode()}`,
      '',
      '## Environment Discovery Settings',
      `- envFilePath: ${wsConfig.get('envFilePath') || '(default)'}`,
      `- useGlobalEnvironmentFiles: ${wsConfig.get('useGlobalEnvironmentFiles')}`,
      `- globalEnvFilePath: ${wsConfig.get('globalEnvFilePath') || '(default)'}`,
      `- useSystemEnvironmentVariables: ${wsConfig.get('useSystemEnvironmentVariables')}`,
      '',
      '## Resolved Provider Availability',
      availableProviders.length > 0 ? `- ${availableProviders.join(', ')}` : '- none',
      '',
    ]

    const keyChecks = [
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'GOOGLE_API_KEY',
      'AZURE_OPENAI_KEY',
      'HUGGINGFACE_API_KEY',
      'GITHUB_COPILOT_TOKEN',
      'OLLAMA_HOST',
      'LMSTUDIO_BASE_URL',
      'VERTEX_PROJECT_ID',
    ]
    lines.push('## Key Presence')
    keyChecks.forEach((key) => {
      const value = configManager.get(key)
      lines.push(`- ${key}: ${value ? 'present' : 'missing'}`)
    })

    const doc = await vscode.workspace.openTextDocument({
      content: lines.join('\n'),
      language: 'markdown',
    })
    await vscode.window.showTextDocument(doc)
  }

  static dispose() {
    this.statusBarItem?.dispose()
    this.outputChannel?.dispose()
  }

  static showOutputChannel() {
    this.outputChannel?.show()
  }
}
