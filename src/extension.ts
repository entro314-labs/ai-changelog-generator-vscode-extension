import * as vscode from 'vscode'
import { CommitSidebarProvider } from './views/CommitSidebarProvider'
import { ReleaseSidebarProvider } from './views/ReleaseSidebarProvider'
import { SettingsPanelProvider } from './views/SettingsPanelProvider'
import { OnboardingPanelProvider } from './views/OnboardingPanelProvider'
import { ExtensionConfigurationManager } from './services/ExtensionConfigurationManager'
import { EnvFileService } from './services/EnvFileService'
import { StatusService } from './services/StatusService'
import { configureProviderCommand } from './commands/configureProvider'
import { setupWizard } from './commands/setupWizard'
import { testConnection } from './commands/testConnection'

export async function activate(context: vscode.ExtensionContext) {
  console.log('AI Changelog Generator extension is activating...')

  try {
    // Initialize StatusService first
    StatusService.initialize(context)
    StatusService.log('Extension activation started')

    // Initialize configuration manager
    const configManager = new ExtensionConfigurationManager(context.secrets)

    // Check if setup is complete
    const setupComplete = configManager.isSetupComplete()
    StatusService.log(`Setup complete: ${setupComplete}`)

    if (!setupComplete) {
      // Update status bar
      StatusService.updateStatus(configManager)

      // Show onboarding panel
      StatusService.log('Opening onboarding panel...')
      OnboardingPanelProvider.createOrShow(context.extensionUri, configManager)
    } else {
      // Load configuration
      await configManager.initialize()
      StatusService.log('Configuration loaded successfully')

      // Update status bar
      StatusService.updateStatus(configManager)

      // Auto-detect environment variables if enabled
      const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
      const autoDetect = wsConfig.get<boolean>('autoDetectEnv', true)
      const storageMode = configManager.getStorageMode()

      if (autoDetect && storageMode !== 'env') {
        const hasEnvVars = await EnvFileService.hasEnvVars()
        if (hasEnvVars) {
          StatusService.log('Env vars detected, asking user...')
          const useEnv = await vscode.window.showInformationMessage(
            '🔍 Detected API keys in .env files. Would you like to use them?',
            'Use .env',
            'Keep Current',
            "Don't Ask Again"
          )

          if (useEnv === 'Use .env') {
            StatusService.log('Switching to .env storage mode')
            await wsConfig.update('storageMode', 'env', vscode.ConfigurationTarget.Workspace)
            await configManager.initialize() // Reload with env vars
            StatusService.updateStatus(configManager)
            vscode.window.showInformationMessage('✅ Now using API keys from .env file')
          } else if (useEnv === "Don't Ask Again") {
            StatusService.log('User disabled auto-detect')
            await wsConfig.update('autoDetectEnv', false, vscode.ConfigurationTarget.Workspace)
          }
        }
      }
    }

    console.log('Configuration manager initialized')
    StatusService.log('Registering commands...')

    // Register Settings Panel Provider
    const settingsProvider = new SettingsPanelProvider(context.extensionUri, configManager)
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(
        SettingsPanelProvider.viewType,
        settingsProvider
      )
    )
    StatusService.log('Settings panel provider registered')

    // Register all commands
    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.setup', async () => {
        StatusService.log('Setup command invoked - opening onboarding panel')
        OnboardingPanelProvider.createOrShow(context.extensionUri, configManager)
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.testConnection', async () => {
        StatusService.log('Test connection command invoked')
        await testConnection(configManager)
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.showStatus', async () => {
        StatusService.log('Show status command invoked')
        await StatusService.showStatusReport(configManager)
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.showLogs', () => {
        StatusService.log('Show logs command invoked')
        StatusService.showOutputChannel()
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.detectEnv', async () => {
        StatusService.log('Detect env command invoked')
        const envVars = await EnvFileService.detectEnvironmentVariables()
        if (Object.keys(envVars).length === 0) {
          vscode.window.showInformationMessage('No API keys found in .env files')
          StatusService.log('No env vars found')
        } else {
          const keys = Object.keys(envVars).join(', ')
          vscode.window.showInformationMessage(`Found keys: ${keys}`)
          StatusService.log(`Found env vars: ${keys}`)
        }
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.configure', () => {
        StatusService.log('Configure provider command invoked')
        configureProviderCommand(configManager)
      })
    )

    // Listen for configuration changes and provide immediate feedback
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(async (e) => {
        if (e.affectsConfiguration('aiChangelog')) {
          StatusService.log('Configuration changed, validating...')

          // Reinitialize config manager
          await configManager.initialize()

          // Update status bar
          StatusService.updateStatus(configManager)

          // Validate provider changes
          if (e.affectsConfiguration('aiChangelog.provider')) {
            const provider = vscode.workspace.getConfiguration('aiChangelog').get<string>('provider')
            StatusService.log(`Provider changed to: ${provider}`)

            const hasKey = await configManager.hasApiKey(provider || 'openai')
            if (!hasKey && provider !== 'ollama' && provider !== 'lmstudio') {
              vscode.window.showWarningMessage(
                `⚠️ Provider changed to ${provider} but no API key is configured.`,
                'Open Settings'
              ).then((action) => {
                if (action === 'Open Settings') {
                  vscode.commands.executeCommand('ai-changelog-settings-view.focus')
                }
              })
            } else {
              vscode.window.showInformationMessage(`✅ Provider set to ${provider}`)
            }
          }

          // Validate storage mode changes
          if (e.affectsConfiguration('aiChangelog.storageMode')) {
            const mode = vscode.workspace.getConfiguration('aiChangelog').get<string>('storageMode')
            StatusService.log(`Storage mode changed to: ${mode}`)

            if (mode === 'env') {
              const envVars = await EnvFileService.detectEnvironmentVariables()
              if (Object.keys(envVars).length === 0) {
                vscode.window.showWarningMessage(
                  '⚠️ Storage mode set to .env but no .env file found. Create .env.local in workspace root.'
                )
              } else {
                vscode.window.showInformationMessage(
                  `✅ Found ${Object.keys(envVars).length} API key(s) in .env file`
                )
              }
            } else {
              vscode.window.showInformationMessage(`✅ Storage mode set to ${mode}`)
            }
          }

          StatusService.log('Configuration validation complete')
        }
      })
    )

    // Register the Commit Sidebar Provider
    const sidebarProvider = new CommitSidebarProvider(context.extensionUri, configManager)
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider('ai-changelog-commit-view', sidebarProvider)
    )
    StatusService.log('Commit sidebar provider registered')

    // Register Release Provider
    const releaseProvider = new ReleaseSidebarProvider(context.extensionUri, configManager)
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider('ai-changelog-release-view', releaseProvider)
    )
    StatusService.log('Release sidebar provider registered')

    // Register Commands
    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.generateCommit', async () => {
        StatusService.log('Generate commit command invoked')
        if (!configManager.isSetupComplete()) {
          StatusService.log('Setup not complete, prompting user')
          const runSetup = await vscode.window.showWarningMessage(
            'AI Changelog Generator is not set up yet. Would you like to run the setup wizard?',
            'Setup Now',
            'Cancel'
          )
          if (runSetup === 'Setup Now') {
            await vscode.commands.executeCommand('ai-changelog.setup')
          }
          return
        }
        await vscode.commands.executeCommand('ai-changelog-commit-view.focus')
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.generateRelease', async () => {
        StatusService.log('Generate release command invoked')
        if (!configManager.isSetupComplete()) {
          StatusService.log('Setup not complete, prompting user')
          const runSetup = await vscode.window.showWarningMessage(
            'AI Changelog Generator is not set up yet. Would you like to run the setup wizard?',
            'Setup Now',
            'Cancel'
          )
          if (runSetup === 'Setup Now') {
            await vscode.commands.executeCommand('ai-changelog.setup')
          }
          return
        }
        await vscode.commands.executeCommand('ai-changelog-release-view.focus')
      })
    )

    console.log('AI Changelog Generator extension is now active!')
    StatusService.log('Extension activated successfully')
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    console.error('Failed to activate AI Changelog Generator extension:', errorMessage)
    StatusService.log(`✗ Extension activation failed: ${errorMessage}`)
    vscode.window.showErrorMessage(
      `AI Changelog Generator failed to activate: ${errorMessage}`
    )
  }
}

export function deactivate() {
  console.log('AI Changelog Generator extension is deactivating...')
  StatusService.log('Extension deactivating')
  StatusService.dispose()
}
