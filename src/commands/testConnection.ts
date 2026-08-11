import * as vscode from 'vscode'
import { AIChangelogGenerator } from '@entro314labs/ai-changelog-generator'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'
import { StatusService } from '../services/StatusService.js'

export async function testConnection(configManager: ExtensionConfigurationManager): Promise<void> {
  const provider = configManager.getCurrentProvider()

  StatusService.log(`Testing connection to ${provider}...`, true)

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Testing ${provider} connection...`,
      cancellable: false,
    },
    async (progress) => {
      try {
        progress.report({ increment: 30, message: 'Checking configuration...' })

        // Ensure config manager is initialized to load env vars if needed
        if (!configManager.isInitialized()) {
          await configManager.initialize()
        }

        // Check if API key exists (for cloud providers)
        StatusService.log(`Checking ${provider} configuration...`)

        progress.report({ increment: 30, message: 'Initializing...' })

        const workspaceFolders = vscode.workspace.workspaceFolders
        if (!workspaceFolders) {
          throw new Error('No workspace folder open')
        }

        // Export configuration object (includes credentials from secure sources)
        const config = await configManager.exportForCoreLibrary()

        const generator = new AIChangelogGenerator({
          config,
          repositoryPath: workspaceFolders[0].uri.fsPath,
          silent: true,
        })

        progress.report({ increment: 40, message: 'Testing AI provider...' })

        const result = await generator.validateProvider(provider)
        if (!result?.success) {
          throw new Error(result?.error || `Connection test failed for ${provider}`)
        }

        StatusService.log(`✓ ${provider} connection validated`)

        vscode.window
          .showInformationMessage(
            `✓ Connection to ${provider} successful.\n\nProvider responded to a live validation check.`,
            'View Details'
          )
          .then((action) => {
            if (action === 'View Details') {
              vscode.commands.executeCommand('ai-changelog.showStatus')
            }
          })

        StatusService.log(`Connection test passed for ${provider}`)
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        StatusService.log(`✗ Connection test failed: ${errorMessage}`)

        const action = await vscode.window.showErrorMessage(
          `✗ Connection to ${provider} failed:\n\n${errorMessage}`,
          'View Logs',
          'Reconfigure',
          'Check Status'
        )

        if (action === 'View Logs') {
          vscode.commands.executeCommand('ai-changelog.showLogs')
        } else if (action === 'Reconfigure') {
          vscode.commands.executeCommand('ai-changelog.setup')
        } else if (action === 'Check Status') {
          vscode.commands.executeCommand('ai-changelog.showStatus')
        }

        // Callers use rejection as the durable outcome boundary. Swallowing this
        // error caused onboarding and settings to report success and mark setup
        // complete after a failed live validation.
        throw error
      }
    }
  )
}
