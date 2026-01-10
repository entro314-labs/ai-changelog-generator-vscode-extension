import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager'

export async function configureProviderCommand(configManager: ExtensionConfigurationManager) {
  const provider = await vscode.window.showQuickPick(['openai', 'anthropic', 'google', 'azure'], {
    placeHolder: 'Select AI Provider to configure',
  })

  if (!provider) return

  const existingKey = await configManager.getApiKey(provider)
  const apiKey = await vscode.window.showInputBox({
    title: `Enter API Key for ${provider}`,
    password: true,
    placeHolder: existingKey ? 'Leave empty to keep existing key' : 'sk-...',
  })

  if (apiKey) {
    await configManager.storeApiKey(provider, apiKey)
    vscode.window.showInformationMessage(`API Key for ${provider} saved securely.`)

    // Update setting if different
    const wsConfig = vscode.workspace.getConfiguration('aiChangelog')
    if (wsConfig.get('provider') !== provider) {
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
    }
  }
}
