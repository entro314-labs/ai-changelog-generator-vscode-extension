import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager.js'

export async function configureProviderCommand(configManager: ExtensionConfigurationManager) {
  const provider = await vscode.window.showQuickPick(
    [
      'openai',
      'anthropic',
      'google',
      'azure',
      'bedrock',
      'huggingface',
      'github-copilot',
      'vertex',
      'ollama',
      'lmstudio',
    ],
    {
      placeHolder: 'Select AI Provider to configure',
    }
  )

  if (!provider) return

  const wsConfig = vscode.workspace.getConfiguration('aiChangelog')

  if (provider === 'ollama' || provider === 'lmstudio') {
    await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
    vscode.window.showInformationMessage(
      `${provider} selected. Configure host/model in AI Changelog settings.`
    )
    return
  }

  if (provider === 'bedrock') {
    await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
    vscode.window.showInformationMessage(
      'Bedrock selected. Configure AWS credentials via environment/profile and test connection.'
    )
    return
  }

  const existingKey = await configManager.getCredential(provider)
  const apiKey = await vscode.window.showInputBox({
    title: `Enter API Key for ${provider}`,
    password: true,
    placeHolder: existingKey ? 'Leave empty to keep existing key' : 'sk-...',
  })

  if (apiKey) {
    await configManager.storeCredential(provider, apiKey)
    vscode.window.showInformationMessage(`API Key for ${provider} saved securely.`)

    // Update setting if different
    if (wsConfig.get('provider') !== provider) {
      await wsConfig.update('provider', provider, vscode.ConfigurationTarget.Global)
    }
  }
}
