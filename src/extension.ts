import * as vscode from 'vscode'
import { CommitSidebarProvider } from './views/CommitSidebarProvider.js'
import { ReleaseSidebarProvider } from './views/ReleaseSidebarProvider.js'
import { SettingsPanelProvider } from './views/SettingsPanelProvider.js'
import { OnboardingPanelProvider } from './views/OnboardingPanelProvider.js'
import { ExtensionConfigurationManager } from './services/ExtensionConfigurationManager.js'
import { StatusService } from './services/StatusService.js'
import { configureProviderCommand } from './commands/configureProvider.js'
import { testConnection } from './commands/testConnection.js'
import { ExtensionCredentialAdapter } from './services/ExtensionCredentialAdapter.js'
import { CredentialPrecedencePanel } from './services/ui/CredentialPrecedencePanel.js'

export async function activate(context: vscode.ExtensionContext) {
  console.log('AI Changelog Generator extension is activating...')

  try {
    // Initialize StatusService first
    StatusService.initialize(context)
    StatusService.log('Extension activation started')

    // Initialize credential adapter (new unified system)
    const credentialAdapter = new ExtensionCredentialAdapter(context)
    await credentialAdapter.initialize()
    StatusService.log('Credential adapter initialized')

    // Initialize configuration manager with the credential adapter
    const configManager = new ExtensionConfigurationManager(
      context.secrets,
      context,
      credentialAdapter
    )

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
    }

    console.log('Configuration manager initialized')
    StatusService.log('Registering commands...')

    // Register Settings Panel Provider
    const settingsProvider = new SettingsPanelProvider(context.extensionUri, configManager)
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(SettingsPanelProvider.viewType, settingsProvider)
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
      vscode.commands.registerCommand('ai-changelog.showOnboarding', async () => {
        StatusService.log('Show onboarding command invoked')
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
      vscode.commands.registerCommand('ai-changelog.configure', () => {
        StatusService.log('Configure provider command invoked')
        configureProviderCommand(configManager)
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.detectEnv', async () => {
        StatusService.log('Detect environment command invoked')
        await configManager.initialize()
        const providers = configManager.getAvailableProviders()
        if (providers.length === 0) {
          vscode.window.showInformationMessage(
            'No provider credentials detected from current environment settings.'
          )
        } else {
          vscode.window.showInformationMessage(
            `Detected providers from environment/config sources: ${providers.join(', ')}`
          )
        }
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('ai-changelog.showEnvDiagnostics', async () => {
        StatusService.log('Show environment diagnostics command invoked')
        await StatusService.showEnvironmentDiagnostics(configManager)
      })
    )

    context.subscriptions.push(
      vscode.commands.registerCommand('aiChangelog.openCredentialPanel', async () => {
        StatusService.log('Open credential panel command invoked')
        await CredentialPrecedencePanel.createOrShow(context, credentialAdapter)
      })
    )

    // Listen for configuration changes and provide immediate feedback
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(async (e) => {
        if (e.affectsConfiguration('aiChangelog')) {
          StatusService.log('Configuration changed, validating...')

          // Reinitialize config manager
          await configManager.initialize()
          configManager.syncToConfigFile()

          // Update status bar
          StatusService.updateStatus(configManager)

          // Validate provider changes
          if (e.affectsConfiguration('aiChangelog.provider')) {
            const provider = vscode.workspace
              .getConfiguration('aiChangelog')
              .get<string>('provider')
            StatusService.log(`Provider changed to: ${provider}`)

            const hasCredential = await configManager.hasCredential(provider || 'openai')
            if (!hasCredential && provider !== 'ollama' && provider !== 'lmstudio') {
              vscode.window
                .showWarningMessage(
                  `⚠️ Provider changed to ${provider} but no credential is configured.`,
                  'Open Settings'
                )
                .then((action) => {
                  if (action === 'Open Settings') {
                    vscode.commands.executeCommand('ai-changelog-settings-view.focus')
                  }
                })
            } else {
              vscode.window.showInformationMessage(`✓ Provider set to ${provider}`)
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
    vscode.window.showErrorMessage(`AI Changelog Generator failed to activate: ${errorMessage}`)
  }
}

export function deactivate() {
  console.log('AI Changelog Generator extension is deactivating...')
  StatusService.log('Extension deactivating')
  StatusService.dispose()
}
