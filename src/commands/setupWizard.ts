import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager'
import { EnvFileService } from '../services/EnvFileService'
import { StatusService } from '../services/StatusService'

export async function setupWizard(
  configManager: ExtensionConfigurationManager
): Promise<boolean> {
  const config = vscode.workspace.getConfiguration('aiChangelog')

  StatusService.log('Setup wizard started')

  // Welcome message
  const proceed = await vscode.window.showInformationMessage(
    '🎉 Welcome to AI Changelog Generator!\n\nThis wizard will help you configure your AI provider in 3 simple steps:\n\n1️⃣ Choose storage method\n2️⃣ Select AI provider\n3️⃣ Enter credentials\n\nReady to begin?',
    { modal: true },
    'Start Setup',
    'Cancel'
  )

  if (proceed !== 'Start Setup') {
    StatusService.log('Setup wizard cancelled by user')
    return false
  }

  try {
    // Step 1: Check for existing environment variables
    const autoDetect = config.get<boolean>('autoDetectEnv', true)
    if (autoDetect) {
      const envVars = await EnvFileService.detectEnvironmentVariables()
      if (Object.keys(envVars).length > 0) {
        StatusService.log(`Found ${Object.keys(envVars).length} API keys in .env files`)

        const useEnv = await vscode.window.showInformationMessage(
          `🔍 Found API keys in .env file!\n\nDetected: ${Object.keys(envVars).join(', ')}\n\nWould you like to import these keys?`,
          { modal: true },
          'Import from .env',
          'Configure Manually'
        )

        if (useEnv === 'Import from .env') {
          StatusService.log('Importing keys from .env file...')

          // Import keys from .env
          for (const [key, value] of Object.entries(envVars)) {
            const provider = EnvFileService.getProviderFromKey(key)
            if (provider && value) {
              await configManager.storeApiKey(provider, value)
              StatusService.log(`✓ Imported ${key} for ${provider}`)
            }
          }

          // Set storage mode to env
          await config.update('storageMode', 'env', vscode.ConfigurationTarget.Workspace)

          // Determine primary provider
          const firstKey = Object.keys(envVars)[0]
          const primaryProvider = EnvFileService.getProviderFromKey(firstKey)
          if (primaryProvider) {
            await config.update('provider', primaryProvider, vscode.ConfigurationTarget.Workspace)
            StatusService.log(`Set primary provider to ${primaryProvider}`)
          }

          await config.update('setupCompleted', true, vscode.ConfigurationTarget.Workspace)

          vscode.window.showInformationMessage(
            '✅ Setup complete! API keys imported from .env file.',
            'Test Connection'
          ).then((action) => {
            if (action === 'Test Connection') {
              vscode.commands.executeCommand('ai-changelog.testConnection')
            }
          })

          StatusService.log('Setup completed successfully (env import)')
          return true
        }
      }
    }

    // Step 2: Choose storage mode
    await vscode.window.showInformationMessage(
      '📍 Step 1 of 3: Storage Method\n\nWhere should API keys be stored?',
      { modal: false }
    )

    const storageMode = await vscode.window.showQuickPick(
      [
        {
          label: '🔒 Secure Storage (Recommended)',
          description: 'Store keys in VS Code secret storage',
          value: 'secrets',
        },
        {
          label: '📄 Environment File',
          description: 'Store keys in .env.local file',
          value: 'env',
        },
        {
          label: '⚙️ Settings File',
          description: 'Store in settings.json (not recommended - not secure)',
          value: 'settings',
        },
      ],
      {
        placeHolder: 'Select where to store API keys',
        ignoreFocusOut: true,
      }
    )

    if (!storageMode) {
      StatusService.log('Setup cancelled: No storage mode selected')
      return false
    }

    await config.update('storageMode', storageMode.value, vscode.ConfigurationTarget.Workspace)
    StatusService.log(`Storage mode set to: ${storageMode.value}`)

    // Step 3: Choose provider
    await vscode.window.showInformationMessage(
      '📍 Step 2 of 3: AI Provider\n\nSelect your AI provider',
      { modal: false }
    )

    const provider = await vscode.window.showQuickPick(
      [
        { label: 'OpenAI', description: 'GPT-4, GPT-4 Turbo, GPT-4o', value: 'openai' },
        { label: 'Anthropic', description: 'Claude 3.5 Sonnet, Opus', value: 'anthropic' },
        { label: 'Google', description: 'Gemini Pro, Gemini Ultra', value: 'google' },
        { label: 'Azure OpenAI', description: 'Azure-hosted OpenAI models', value: 'azure' },
        {
          label: 'AWS Bedrock',
          description: 'Claude via AWS Bedrock',
          value: 'bedrock',
        },
        { label: 'Ollama', description: 'Local models via Ollama', value: 'ollama' },
        { label: 'LM Studio', description: 'Local models via LM Studio', value: 'lmstudio' },
      ],
      {
        placeHolder: 'Select your AI provider',
        ignoreFocusOut: true,
      }
    )

    if (!provider) {
      StatusService.log('Setup cancelled: No provider selected')
      return false
    }

    await config.update('provider', provider.value, vscode.ConfigurationTarget.Workspace)
    StatusService.log(`Provider set to: ${provider.value}`)

    // Step 4: Configure provider-specific settings
    await vscode.window.showInformationMessage(
      `📍 Step 3 of 3: Configure ${provider.label}\n\nAlmost there!`,
      { modal: false }
    )

    // Handle local providers (Ollama, LM Studio)
    if (provider.value === 'ollama') {
      const host = await vscode.window.showInputBox({
        prompt: 'Ollama API host',
        value: 'http://localhost:11434',
        placeHolder: 'http://localhost:11434',
        ignoreFocusOut: true,
      })

      if (host) {
        await config.update('ollamaHost', host, vscode.ConfigurationTarget.Workspace)
      }

      const model = await vscode.window.showInputBox({
        prompt: 'Ollama model name',
        value: 'mistral',
        placeHolder: 'mistral',
        ignoreFocusOut: true,
      })

      if (model) {
        await config.update('model', model, vscode.ConfigurationTarget.Workspace)
      }

      await config.update('setupCompleted', true, vscode.ConfigurationTarget.Workspace)
      StatusService.log('Setup completed successfully (Ollama)')

      const testNow = await vscode.window.showInformationMessage(
        '✅ Ollama configured successfully!\n\nWould you like to test the connection?',
        'Test Now',
        'Skip'
      )

      if (testNow === 'Test Now') {
        vscode.commands.executeCommand('ai-changelog.testConnection')
      }

      return true
    }

    if (provider.value === 'lmstudio') {
      const host = await vscode.window.showInputBox({
        prompt: 'LM Studio API host',
        value: 'http://localhost:1234',
        placeHolder: 'http://localhost:1234',
        ignoreFocusOut: true,
      })

      if (host) {
        await config.update('lmStudioHost', host, vscode.ConfigurationTarget.Workspace)
      }

      await config.update('setupCompleted', true, vscode.ConfigurationTarget.Workspace)
      StatusService.log('Setup completed successfully (LM Studio)')

      const testNow = await vscode.window.showInformationMessage(
        '✅ LM Studio configured successfully!\n\nWould you like to test the connection?',
        'Test Now',
        'Skip'
      )

      if (testNow === 'Test Now') {
        vscode.commands.executeCommand('ai-changelog.testConnection')
      }

      return true
    }

    // Step 5: Get API key for cloud providers
    const apiKey = await vscode.window.showInputBox({
      prompt: `Enter your ${provider.label} API key`,
      password: true,
      placeHolder: 'sk-...',
      ignoreFocusOut: true,
      validateInput: (value) => {
        if (!value || value.trim().length === 0) {
          return 'API key is required'
        }
        if (value.length < 10) {
          return 'API key seems too short. Please check it.'
        }
        return null
      },
    })

    if (!apiKey) {
      StatusService.log('Setup cancelled: No API key entered')
      return false
    }

    StatusService.log(`API key entered for ${provider.value} (${apiKey.length} characters)`)

    // Step 6: Save API key based on storage mode
    try {
      if (storageMode.value === 'env') {
        const keyName = configManager['getKeyNameForProvider'](provider.value)
        await EnvFileService.saveToEnvFile(keyName, apiKey)
        StatusService.log(`✓ API key saved to .env file`)
        vscode.window.showInformationMessage(`✅ API key saved to .env.local`)
      } else if (storageMode.value === 'settings') {
        // Save to workspace settings (not recommended)
        const keyName = `${provider.value}ApiKey`
        await config.update(keyName, apiKey, vscode.ConfigurationTarget.Workspace)
        StatusService.log(`✓ API key saved to settings.json`)
        vscode.window.showWarningMessage(
          '⚠️ API key stored in settings.json. This is visible in your workspace settings and not recommended for security.'
        )
      } else {
        // Default: secure storage
        await configManager.storeApiKey(provider.value, apiKey)
        StatusService.log(`✓ API key saved to secure storage`)
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      StatusService.log(`✗ Failed to save API key: ${errorMsg}`)
      vscode.window.showErrorMessage(`Failed to save API key: ${errorMsg}`)
      return false
    }

    // Azure-specific configuration
    if (provider.value === 'azure') {
      const endpoint = await vscode.window.showInputBox({
        prompt: 'Azure OpenAI endpoint',
        placeHolder: 'https://your-resource.openai.azure.com',
        ignoreFocusOut: true,
      })

      if (endpoint) {
        await config.update('azureEndpoint', endpoint, vscode.ConfigurationTarget.Workspace)
      }

      const deployment = await vscode.window.showInputBox({
        prompt: 'Azure deployment name',
        placeHolder: 'gpt-4',
        ignoreFocusOut: true,
      })

      if (deployment) {
        await config.update(
          'azureDeploymentName',
          deployment,
          vscode.ConfigurationTarget.Workspace
        )
      }
    }

    // Mark setup as completed
    await config.update('setupCompleted', true, vscode.ConfigurationTarget.Workspace)
    StatusService.log('Setup marked as complete')

    // Test connection
    const testConnection = await vscode.window.showInformationMessage(
      '✅ Configuration saved!\n\nWould you like to test the connection to verify everything works?',
      { modal: true },
      'Test Now',
      'Skip'
    )

    if (testConnection === 'Test Now') {
      StatusService.log('User requested connection test')
      await vscode.commands.executeCommand('ai-changelog.testConnection')
    } else {
      vscode.window.showInformationMessage(
        '🎉 Setup complete! You can test the connection anytime with "AI Changelog: Test Connection"'
      )
    }

    return true
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error)
    StatusService.log(`✗ Setup wizard failed: ${errorMsg}`)
    vscode.window.showErrorMessage(`Setup failed: ${errorMsg}`)
    return false
  }
}
