import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager'
import { EnvFileService } from '../services/EnvFileService'

export interface SetupStatus {
  isComplete: boolean
  provider?: string
  storageMode?: string
  hasApiKey: boolean
  errors: string[]
}

export class StatusService {
  private static statusBarItem: vscode.StatusBarItem | null = null
  private static outputChannel: vscode.OutputChannel | null = null

  static initialize(context: vscode.ExtensionContext) {
    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    )
    this.statusBarItem.command = 'ai-changelog.showStatus'
    context.subscriptions.push(this.statusBarItem)

    this.outputChannel = vscode.window.createOutputChannel('AI Changelog')
    context.subscriptions.push(this.outputChannel)
  }

  static async updateStatus(configManager: ExtensionConfigurationManager) {
    if (!this.statusBarItem) return

    const status = await this.getStatus(configManager)

    if (!status.isComplete) {
      this.statusBarItem.text = '$(warning) AI Changelog: Setup Required'
      this.statusBarItem.tooltip = 'Click to run setup wizard'
      this.statusBarItem.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground'
      )
    } else if (!status.hasApiKey) {
      this.statusBarItem.text = `$(error) AI Changelog: No API Key`
      this.statusBarItem.tooltip = `Provider: ${status.provider}\nNo API key configured`
      this.statusBarItem.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.errorBackground'
      )
    } else if (status.errors.length > 0) {
      this.statusBarItem.text = `$(alert) AI Changelog: ${status.provider}`
      this.statusBarItem.tooltip = `Issues:\n${status.errors.join('\n')}`
      this.statusBarItem.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground'
      )
    } else {
      this.statusBarItem.text = `$(check) AI Changelog: ${status.provider}`
      this.statusBarItem.tooltip = `Ready to generate\nProvider: ${status.provider}\nStorage: ${status.storageMode}`
      this.statusBarItem.backgroundColor = undefined
    }

    this.statusBarItem.show()
  }

  static async getStatus(
    configManager: ExtensionConfigurationManager
  ): Promise<SetupStatus> {
    const status: SetupStatus = {
      isComplete: configManager.isSetupComplete(),
      provider: configManager.getCurrentProvider(),
      storageMode: configManager.getStorageMode(),
      hasApiKey: false,
      errors: [],
    }

    if (status.isComplete) {
      // Check if API key exists
      const provider = status.provider || 'openai'

      if (provider === 'ollama' || provider === 'lmstudio') {
        status.hasApiKey = true // Local models don't need API keys
      } else {
        // Ensure config is initialized to load env vars
        if (!configManager.isInitialized()) {
          await configManager.initialize()
        }

        // Check for API key in loaded config (includes env vars)
        const keyName = configManager['getKeyNameForProvider'](provider)
        const apiKey = configManager.get(keyName)

        status.hasApiKey = !!apiKey && apiKey.length > 0

        if (!status.hasApiKey) {
          status.errors.push(`No API key found for ${provider}`)
        }
      }

      // Check environment file if using env storage
      if (status.storageMode === 'env') {
        const hasEnv = await EnvFileService.hasEnvVars()
        if (!hasEnv) {
          status.errors.push('Storage mode is "env" but no .env file found')
        }
      }
    }

    return status
  }

  static log(message: string, show: boolean = false) {
    if (this.outputChannel) {
      const timestamp = new Date().toLocaleTimeString()
      this.outputChannel.appendLine(`[${timestamp}] ${message}`)
      if (show) {
        this.outputChannel.show()
      }
    }
  }

  static async showStatusReport(configManager: ExtensionConfigurationManager) {
    const status = await this.getStatus(configManager)

    const lines: string[] = [
      '# AI Changelog Generator - Configuration Status',
      '',
      '## Setup Status',
      `- Setup Complete: ${status.isComplete ? '✅ Yes' : '❌ No'}`,
      `- AI Provider: ${status.provider || 'Not configured'}`,
      `- Storage Mode: ${status.storageMode || 'Not configured'}`,
      `- Has API Key: ${status.hasApiKey ? '✅ Yes' : '❌ No'}`,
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
    lines.push(`- Auto Detect Env: ${wsConfig.get('autoDetectEnv')}`)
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
      lines.push(`- Endpoint: ${wsConfig.get('azureEndpoint') || 'Not set'}`)
      lines.push(
        `- Deployment: ${wsConfig.get('azureDeploymentName') || 'Not set'}`
      )
      lines.push(`- API Version: ${wsConfig.get('azureApiVersion')}`)
      lines.push('')
    } else if (status.provider === 'lmstudio') {
      lines.push('## LM Studio Settings')
      lines.push(`- Base URL: ${wsConfig.get('lmstudioBaseUrl')}`)
      lines.push('')
    }

    // Environment file detection
    if (wsConfig.get('autoDetectEnv')) {
      const envVars = await EnvFileService.detectEnvironmentVariables()
      if (Object.keys(envVars).length > 0) {
        lines.push('## 🔍 Detected Environment Variables')
        Object.keys(envVars).forEach((key) => {
          lines.push(`- ${key}: ✅ Found`)
        })
        lines.push('')
      }
    }

    // Recommendations
    lines.push('## 💡 Recommendations')
    if (!status.isComplete) {
      lines.push('- Run the setup wizard: `AI Changelog: Setup Wizard`')
    } else if (!status.hasApiKey) {
      lines.push(
        `- Configure API key for ${status.provider}: \`AI Changelog: Configure AI Provider\``
      )
    } else if (status.storageMode === 'settings') {
      lines.push(
        '- Consider using secure storage instead of settings.json for better security'
      )
    }

    // Open in new document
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
