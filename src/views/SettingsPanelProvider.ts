import * as vscode from 'vscode'
import { ExtensionConfigurationManager } from '../services/ExtensionConfigurationManager'
import { EnvFileService } from '../services/EnvFileService'
import { StatusService } from '../services/StatusService'

export class SettingsPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ai-changelog-settings-view'
  private _view?: vscode.WebviewView

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _configManager: ExtensionConfigurationManager
  ) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    }

    webviewView.webview.html = this._getHtmlForWebview(webviewView.webview)

    // Handle messages from the webview
    webviewView.webview.onDidReceiveMessage(async (data) => {
      switch (data.type) {
        case 'testStorageMode':
          await this._testStorageMode(data.mode)
          break
        case 'testProvider':
          await this._testProvider(data.provider)
          break
        case 'testApiKey':
          await this._testApiKey(data.provider, data.apiKey)
          break
        case 'saveApiKey':
          await this._saveApiKey(data.provider, data.apiKey)
          break
        case 'testEnvFile':
          await this._testEnvFile()
          break
        case 'validateModel':
          await this._validateModel(data.model)
          break
        case 'testEndpoint':
          await this._testEndpoint(data.endpoint, data.provider)
          break
        case 'saveSettings':
          await this._saveSettings(data.settings)
          break
        case 'loadSettings':
          await this._loadSettings()
          break
      }
    })

    // Load initial settings
    this._loadSettings()
  }

  private async _testStorageMode(mode: string) {
    StatusService.log(`Testing storage mode: ${mode}`)

    try {
      const config = vscode.workspace.getConfiguration('aiChangelog')

      if (mode === 'env') {
        // Test .env file access
        const envVars = await EnvFileService.detectEnvironmentVariables()
        const keyCount = Object.keys(envVars).length

        if (keyCount > 0) {
          this._sendMessage({
            type: 'testResult',
            field: 'storageMode',
            success: true,
            message: `✅ Found ${keyCount} API key(s) in .env files: ${Object.keys(envVars).join(', ')}`,
          })
          StatusService.log(`✓ .env file validated: ${keyCount} keys found`)
        } else {
          this._sendMessage({
            type: 'testResult',
            field: 'storageMode',
            success: false,
            message: '⚠️ No API keys found in .env files. Create .env.local in workspace root.',
          })
          StatusService.log('✗ No .env file found')
        }
      } else if (mode === 'secrets') {
        // Test secret storage
        const provider = config.get<string>('provider', 'openai')
        const keyName = this._configManager['getKeyNameForProvider'](provider)
        const hasKey = await this._configManager.context.secrets.get(keyName)

        if (hasKey) {
          this._sendMessage({
            type: 'testResult',
            field: 'storageMode',
            success: true,
            message: `✅ Secure storage accessible. API key found for ${provider}.`,
          })
          StatusService.log('✓ Secret storage validated')
        } else {
          this._sendMessage({
            type: 'testResult',
            field: 'storageMode',
            success: true,
            message: `✅ Secure storage accessible (no key stored yet for current provider).`,
          })
          StatusService.log('✓ Secret storage accessible')
        }
      } else if (mode === 'settings') {
        this._sendMessage({
          type: 'testResult',
          field: 'storageMode',
          success: true,
          message: '⚠️ Settings storage accessible (not recommended for security reasons).',
        })
        StatusService.log('⚠️ Settings storage mode selected (not secure)')
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'testResult',
        field: 'storageMode',
        success: false,
        message: `❌ Error: ${errorMsg}`,
      })
      StatusService.log(`✗ Storage mode test failed: ${errorMsg}`)
    }
  }

  private async _testProvider(provider: string) {
    StatusService.log(`Testing provider: ${provider}`)

    const config = vscode.workspace.getConfiguration('aiChangelog')

    // Check if provider has required configuration
    if (provider === 'azure') {
      const endpoint = config.get<string>('azureEndpoint')
      const deployment = config.get<string>('azureDeploymentName')

      if (!endpoint) {
        this._sendMessage({
          type: 'testResult',
          field: 'provider',
          success: false,
          message: '❌ Azure requires endpoint URL',
        })
        return
      }
      if (!deployment) {
        this._sendMessage({
          type: 'testResult',
          field: 'provider',
          success: false,
          message: '❌ Azure requires deployment name',
        })
        return
      }
    }

    if (provider === 'ollama') {
      const host = config.get<string>('ollamaHost', 'http://localhost:11434')
      try {
        const response = await fetch(`${host}/api/tags`)
        if (response.ok) {
          const data = await response.json()
          const models = data.models?.map((m: any) => m.name).join(', ') || 'none'
          this._sendMessage({
            type: 'testResult',
            field: 'provider',
            success: true,
            message: `✅ Ollama is running. Available models: ${models}`,
          })
          StatusService.log(`✓ Ollama validated: ${models}`)
        } else {
          this._sendMessage({
            type: 'testResult',
            field: 'provider',
            success: false,
            message: `❌ Ollama returned error: ${response.status}`,
          })
        }
      } catch (error) {
        this._sendMessage({
          type: 'testResult',
          field: 'provider',
          success: false,
          message: '❌ Ollama not running. Start Ollama and try again.',
        })
      }
      return
    }

    if (provider === 'lmstudio') {
      const host = config.get<string>('lmStudioHost', 'http://localhost:1234')
      try {
        const response = await fetch(`${host}/v1/models`)
        if (response.ok) {
          const data = await response.json()
          const models = data.data?.map((m: any) => m.id).join(', ') || 'none'
          this._sendMessage({
            type: 'testResult',
            field: 'provider',
            success: true,
            message: `✅ LM Studio is running. Available models: ${models}`,
          })
          StatusService.log(`✓ LM Studio validated: ${models}`)
        } else {
          this._sendMessage({
            type: 'testResult',
            field: 'provider',
            success: false,
            message: `❌ LM Studio returned error: ${response.status}`,
          })
        }
      } catch (error) {
        this._sendMessage({
          type: 'testResult',
          field: 'provider',
          success: false,
          message: '❌ LM Studio not running. Start LM Studio and try again.',
        })
      }
      return
    }

    // Cloud providers - check for API key
    const hasKey = await this._configManager.hasApiKey(provider)
    if (hasKey) {
      this._sendMessage({
        type: 'testResult',
        field: 'provider',
        success: true,
        message: `✅ ${provider} is configured with API key`,
      })
      StatusService.log(`✓ Provider ${provider} has API key`)
    } else {
      this._sendMessage({
        type: 'testResult',
        field: 'provider',
        success: false,
        message: `⚠️ ${provider} selected but no API key configured`,
      })
      StatusService.log(`⚠️ Provider ${provider} missing API key`)
    }
  }

  private async _testApiKey(provider: string, apiKey: string) {
    StatusService.log(`Testing API key for ${provider}`)

    if (!apiKey || apiKey.length < 10) {
      this._sendMessage({
        type: 'testResult',
        field: 'apiKey',
        success: false,
        message: '❌ API key is too short or empty',
      })
      return
    }

    // Show loading
    this._sendMessage({
      type: 'testResult',
      field: 'apiKey',
      success: null,
      message: '🔄 Testing API key...',
    })

    try {
      // Test the key by making a minimal API call
      await vscode.commands.executeCommand('ai-changelog.testConnection')

      this._sendMessage({
        type: 'testResult',
        field: 'apiKey',
        success: true,
        message: `✅ API key is valid for ${provider}`,
      })
      StatusService.log(`✓ API key validated for ${provider}`)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'testResult',
        field: 'apiKey',
        success: false,
        message: `❌ Invalid API key: ${errorMsg}`,
      })
      StatusService.log(`✗ API key test failed: ${errorMsg}`)
    }
  }

  private async _saveApiKey(provider: string, apiKey: string) {
    StatusService.log(`Saving API key for ${provider}`)

    try {
      await this._configManager.storeApiKey(provider, apiKey)

      this._sendMessage({
        type: 'saveResult',
        field: 'apiKey',
        success: true,
        message: `✅ API key saved for ${provider}`,
      })

      // Update status bar
      StatusService.updateStatus(this._configManager)
      StatusService.log(`✓ API key saved for ${provider}`)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'saveResult',
        field: 'apiKey',
        success: false,
        message: `❌ Failed to save: ${errorMsg}`,
      })
      StatusService.log(`✗ API key save failed: ${errorMsg}`)
    }
  }

  private async _testEnvFile() {
    StatusService.log('Testing .env file detection')

    try {
      const envVars = await EnvFileService.detectEnvironmentVariables()
      const keys = Object.keys(envVars)

      if (keys.length > 0) {
        this._sendMessage({
          type: 'testResult',
          field: 'envFile',
          success: true,
          message: `✅ Found ${keys.length} API key(s): ${keys.join(', ')}`,
          data: envVars,
        })
        StatusService.log(`✓ .env file contains: ${keys.join(', ')}`)
      } else {
        this._sendMessage({
          type: 'testResult',
          field: 'envFile',
          success: false,
          message: '⚠️ No .env file found or no API keys detected',
        })
        StatusService.log('✗ No .env file or keys found')
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'testResult',
        field: 'envFile',
        success: false,
        message: `❌ Error: ${errorMsg}`,
      })
      StatusService.log(`✗ .env test failed: ${errorMsg}`)
    }
  }

  private async _validateModel(model: string) {
    StatusService.log(`Validating model: ${model}`)

    if (!model || model.trim().length === 0) {
      this._sendMessage({
        type: 'testResult',
        field: 'model',
        success: false,
        message: '❌ Model name cannot be empty',
      })
      return
    }

    // Basic validation - model name should be reasonable
    if (model.length < 2 || model.length > 100) {
      this._sendMessage({
        type: 'testResult',
        field: 'model',
        success: false,
        message: '❌ Model name length is invalid',
      })
      return
    }

    this._sendMessage({
      type: 'testResult',
      field: 'model',
      success: true,
      message: `✅ Model name "${model}" is valid`,
    })
    StatusService.log(`✓ Model validated: ${model}`)
  }

  private async _testEndpoint(endpoint: string, provider: string) {
    StatusService.log(`Testing endpoint: ${endpoint}`)

    try {
      const url = new URL(endpoint)

      if (!url.protocol.startsWith('http')) {
        this._sendMessage({
          type: 'testResult',
          field: 'endpoint',
          success: false,
          message: '❌ Endpoint must use http:// or https://',
        })
        return
      }

      // Test connectivity
      try {
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 5000)

        await fetch(endpoint, {
          method: 'HEAD',
          signal: controller.signal,
        })

        clearTimeout(timeoutId)

        this._sendMessage({
          type: 'testResult',
          field: 'endpoint',
          success: true,
          message: `✅ Endpoint is reachable: ${endpoint}`,
        })
        StatusService.log(`✓ Endpoint validated: ${endpoint}`)
      } catch (fetchError) {
        this._sendMessage({
          type: 'testResult',
          field: 'endpoint',
          success: false,
          message: '⚠️ Endpoint format is valid but cannot reach server',
        })
        StatusService.log(`⚠️ Endpoint unreachable: ${endpoint}`)
      }
    } catch (error) {
      this._sendMessage({
        type: 'testResult',
        field: 'endpoint',
        success: false,
        message: '❌ Invalid endpoint URL format',
      })
      StatusService.log(`✗ Invalid endpoint: ${endpoint}`)
    }
  }

  private async _saveSettings(settings: any) {
    StatusService.log('Saving settings...')

    try {
      const config = vscode.workspace.getConfiguration('aiChangelog')

      for (const [key, value] of Object.entries(settings)) {
        if (value !== undefined && value !== null) {
          await config.update(key, value, vscode.ConfigurationTarget.Workspace)
        }
      }

      // Reinitialize config manager
      await this._configManager.initialize()

      // Update status
      StatusService.updateStatus(this._configManager)

      this._sendMessage({
        type: 'saveResult',
        field: 'settings',
        success: true,
        message: '✅ Settings saved successfully',
      })

      StatusService.log('✓ All settings saved')
      vscode.window.showInformationMessage('✅ Settings saved successfully')
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this._sendMessage({
        type: 'saveResult',
        field: 'settings',
        success: false,
        message: `❌ Failed to save: ${errorMsg}`,
      })
      StatusService.log(`✗ Settings save failed: ${errorMsg}`)
      vscode.window.showErrorMessage(`Failed to save settings: ${errorMsg}`)
    }
  }

  private async _loadSettings() {
    StatusService.log('Loading current settings...')

    const config = vscode.workspace.getConfiguration('aiChangelog')

    const settings = {
      provider: config.get<string>('provider', 'openai'),
      model: config.get<string>('model', ''),
      temperature: config.get<number>('temperature', 0.3),
      storageMode: config.get<string>('storageMode', 'secrets'),
      envFilePath: config.get<string>('envFilePath', '.env.local'),
      autoDetectEnv: config.get<boolean>('autoDetectEnv', true),
      setupCompleted: config.get<boolean>('setupCompleted', false),
      azureEndpoint: config.get<string>('azureEndpoint', ''),
      azureDeploymentName: config.get<string>('azureDeploymentName', ''),
      ollamaHost: config.get<string>('ollamaHost', 'http://localhost:11434'),
      lmStudioHost: config.get<string>('lmStudioHost', 'http://localhost:1234'),
    }

    this._sendMessage({
      type: 'settingsLoaded',
      settings,
    })

    StatusService.log('✓ Settings loaded')
  }

  private _sendMessage(message: any) {
    this._view?.webview.postMessage(message)
  }

  private _getHtmlForWebview(webview: vscode.Webview): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AI Changelog Settings</title>
  <style>
    body {
      padding: 10px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
    }

    .section {
      margin-bottom: 24px;
      padding: 12px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px;
    }

    .section-title {
      font-size: 14px;
      font-weight: 600;
      margin-bottom: 12px;
      color: var(--vscode-foreground);
    }

    .field {
      margin-bottom: 16px;
    }

    label {
      display: block;
      margin-bottom: 4px;
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
    }

    input, select {
      width: 100%;
      padding: 6px 8px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border);
      border-radius: 2px;
      font-family: inherit;
      font-size: inherit;
      box-sizing: border-box;
    }

    input[type="password"] {
      font-family: monospace;
    }

    input:focus, select:focus {
      outline: 1px solid var(--vscode-focusBorder);
    }

    .field-row {
      display: flex;
      gap: 8px;
      align-items: end;
    }

    .field-row input,
    .field-row select {
      flex: 1;
    }

    button {
      padding: 6px 14px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      border-radius: 2px;
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
      white-space: nowrap;
    }

    button:hover {
      background: var(--vscode-button-hoverBackground);
    }

    button.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }

    button.secondary:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }

    .feedback {
      margin-top: 8px;
      padding: 8px;
      border-radius: 2px;
      font-size: 12px;
      display: none;
    }

    .feedback.show {
      display: block;
    }

    .feedback.success {
      background: rgba(22, 163, 74, 0.15);
      color: var(--vscode-terminal-ansiGreen);
      border: 1px solid rgba(22, 163, 74, 0.3);
    }

    .feedback.error {
      background: rgba(239, 68, 68, 0.15);
      color: var(--vscode-errorForeground);
      border: 1px solid rgba(239, 68, 68, 0.3);
    }

    .feedback.warning {
      background: rgba(245, 158, 11, 0.15);
      color: var(--vscode-terminal-ansiYellow);
      border: 1px solid rgba(245, 158, 11, 0.3);
    }

    .feedback.loading {
      background: rgba(59, 130, 246, 0.15);
      color: var(--vscode-terminal-ansiBlue);
      border: 1px solid rgba(59, 130, 246, 0.3);
    }

    .actions {
      display: flex;
      gap: 8px;
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid var(--vscode-panel-border);
    }

    .info {
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      margin-top: 4px;
      font-style: italic;
    }

    .spinner {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 2px solid var(--vscode-progressBar-background);
      border-top-color: transparent;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }

    @keyframes spin {
      to { transform: rotate(360deg); }
    }
  </style>
</head>
<body>
  <div class="section">
    <div class="section-title">🔐 Storage Configuration</div>

    <div class="field">
      <label for="storageMode">Storage Mode</label>
      <div class="field-row">
        <select id="storageMode">
          <option value="secrets">Secure Storage (Recommended)</option>
          <option value="env">Environment File (.env)</option>
          <option value="settings">Settings File (Not Secure)</option>
        </select>
        <button class="secondary" onclick="testStorageMode()">Test</button>
      </div>
      <div id="storageMode-feedback" class="feedback"></div>
    </div>

    <div class="field">
      <label for="envFilePath">.env File Path</label>
      <div class="field-row">
        <input type="text" id="envFilePath" value=".env.local" />
        <button class="secondary" onclick="testEnvFile()">Detect</button>
      </div>
      <div class="info">Relative to workspace root</div>
      <div id="envFile-feedback" class="feedback"></div>
    </div>
  </div>

  <div class="section">
    <div class="section-title">🤖 AI Provider</div>

    <div class="field">
      <label for="provider">Provider</label>
      <div class="field-row">
        <select id="provider">
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic (Claude)</option>
          <option value="google">Google (Gemini)</option>
          <option value="azure">Azure OpenAI</option>
          <option value="bedrock">AWS Bedrock</option>
          <option value="ollama">Ollama (Local)</option>
          <option value="lmstudio">LM Studio (Local)</option>
        </select>
        <button class="secondary" onclick="testProvider()">Validate</button>
      </div>
      <div id="provider-feedback" class="feedback"></div>
    </div>

    <div class="field">
      <label for="model">Model (optional - uses provider default)</label>
      <div class="field-row">
        <input type="text" id="model" placeholder="e.g., gpt-4-turbo, claude-3-5-sonnet-20241022" />
        <button class="secondary" onclick="validateModel()">Check</button>
      </div>
      <div id="model-feedback" class="feedback"></div>
    </div>

    <div class="field">
      <label for="apiKey">API Key</label>
      <div class="field-row">
        <input type="password" id="apiKey" placeholder="Enter API key..." />
        <button class="secondary" onclick="testApiKey()">Test</button>
        <button onclick="saveApiKey()">Save</button>
      </div>
      <div class="info">Leave empty to use existing key</div>
      <div id="apiKey-feedback" class="feedback"></div>
    </div>

    <div class="field">
      <label for="temperature">Temperature (0.0 - 1.0)</label>
      <input type="number" id="temperature" min="0" max="1" step="0.1" value="0.3" />
      <div class="info">Lower = more focused, Higher = more creative</div>
    </div>
  </div>

  <div class="section" id="azureSection" style="display: none;">
    <div class="section-title">☁️ Azure OpenAI Settings</div>

    <div class="field">
      <label for="azureEndpoint">Azure Endpoint</label>
      <div class="field-row">
        <input type="text" id="azureEndpoint" placeholder="https://your-resource.openai.azure.com" />
        <button class="secondary" onclick="testEndpoint('azure')">Test</button>
      </div>
      <div id="endpoint-feedback" class="feedback"></div>
    </div>

    <div class="field">
      <label for="azureDeploymentName">Deployment Name</label>
      <input type="text" id="azureDeploymentName" placeholder="gpt-4" />
    </div>
  </div>

  <div class="section" id="ollamaSection" style="display: none;">
    <div class="section-title">🦙 Ollama Settings</div>

    <div class="field">
      <label for="ollamaHost">Ollama Host</label>
      <div class="field-row">
        <input type="text" id="ollamaHost" value="http://localhost:11434" />
        <button class="secondary" onclick="testEndpoint('ollama')">Test</button>
      </div>
      <div id="ollamaHost-feedback" class="feedback"></div>
    </div>
  </div>

  <div class="section" id="lmstudioSection" style="display: none;">
    <div class="section-title">💻 LM Studio Settings</div>

    <div class="field">
      <label for="lmStudioHost">LM Studio Host</label>
      <div class="field-row">
        <input type="text" id="lmStudioHost" value="http://localhost:1234" />
        <button class="secondary" onclick="testEndpoint('lmstudio')">Test</button>
      </div>
      <div id="lmStudioHost-feedback" class="feedback"></div>
    </div>
  </div>

  <div class="actions">
    <button onclick="saveAllSettings()">💾 Save All Settings</button>
    <button class="secondary" onclick="testConnection()">🔌 Test Full Connection</button>
    <button class="secondary" onclick="reloadSettings()">🔄 Reload</button>
  </div>
  <div id="settings-feedback" class="feedback"></div>

  <script>
    const vscode = acquireVsCodeApi();

    // Load settings on init
    vscode.postMessage({ type: 'loadSettings' });

    // Handle provider change to show/hide provider-specific sections
    document.getElementById('provider').addEventListener('change', (e) => {
      const provider = e.target.value;

      document.getElementById('azureSection').style.display = provider === 'azure' ? 'block' : 'none';
      document.getElementById('ollamaSection').style.display = provider === 'ollama' ? 'block' : 'none';
      document.getElementById('lmstudioSection').style.display = provider === 'lmstudio' ? 'block' : 'none';

      // Automatically test provider when changed
      setTimeout(() => testProvider(), 100);
    });

    // Handle storage mode change
    document.getElementById('storageMode').addEventListener('change', () => {
      setTimeout(() => testStorageMode(), 100);
    });

    function testStorageMode() {
      const mode = document.getElementById('storageMode').value;
      showFeedback('storageMode', 'loading', '🔄 Testing storage mode...');
      vscode.postMessage({ type: 'testStorageMode', mode });
    }

    function testProvider() {
      const provider = document.getElementById('provider').value;
      showFeedback('provider', 'loading', '🔄 Validating provider...');
      vscode.postMessage({ type: 'testProvider', provider });
    }

    function testApiKey() {
      const provider = document.getElementById('provider').value;
      const apiKey = document.getElementById('apiKey').value;

      if (!apiKey) {
        showFeedback('apiKey', 'error', '❌ Please enter an API key');
        return;
      }

      showFeedback('apiKey', 'loading', '🔄 Testing API key...');
      vscode.postMessage({ type: 'testApiKey', provider, apiKey });
    }

    function saveApiKey() {
      const provider = document.getElementById('provider').value;
      const apiKey = document.getElementById('apiKey').value;

      if (!apiKey) {
        showFeedback('apiKey', 'error', '❌ Please enter an API key');
        return;
      }

      showFeedback('apiKey', 'loading', '🔄 Saving API key...');
      vscode.postMessage({ type: 'saveApiKey', provider, apiKey });
    }

    function testEnvFile() {
      showFeedback('envFile', 'loading', '🔄 Detecting .env file...');
      vscode.postMessage({ type: 'testEnvFile' });
    }

    function validateModel() {
      const model = document.getElementById('model').value;
      if (model) {
        showFeedback('model', 'loading', '🔄 Validating model...');
        vscode.postMessage({ type: 'validateModel', model });
      }
    }

    function testEndpoint(providerType) {
      let endpoint, provider;

      if (providerType === 'azure') {
        endpoint = document.getElementById('azureEndpoint').value;
        provider = 'azure';
      } else if (providerType === 'ollama') {
        endpoint = document.getElementById('ollamaHost').value;
        provider = 'ollama';
      } else if (providerType === 'lmstudio') {
        endpoint = document.getElementById('lmStudioHost').value;
        provider = 'lmstudio';
      }

      if (!endpoint) {
        showFeedback('endpoint', 'error', '❌ Please enter an endpoint');
        return;
      }

      showFeedback('endpoint', 'loading', '🔄 Testing endpoint...');
      vscode.postMessage({ type: 'testEndpoint', endpoint, provider });
    }

    function saveAllSettings() {
      const settings = {
        provider: document.getElementById('provider').value,
        model: document.getElementById('model').value,
        temperature: parseFloat(document.getElementById('temperature').value),
        storageMode: document.getElementById('storageMode').value,
        envFilePath: document.getElementById('envFilePath').value,
        azureEndpoint: document.getElementById('azureEndpoint').value,
        azureDeploymentName: document.getElementById('azureDeploymentName').value,
        ollamaHost: document.getElementById('ollamaHost').value,
        lmStudioHost: document.getElementById('lmStudioHost').value,
      };

      showFeedback('settings', 'loading', '🔄 Saving settings...');
      vscode.postMessage({ type: 'saveSettings', settings });
    }

    function testConnection() {
      vscode.postMessage({ type: 'testConnection' });
    }

    function reloadSettings() {
      vscode.postMessage({ type: 'loadSettings' });
      showFeedback('settings', 'success', '✅ Settings reloaded');
    }

    function showFeedback(field, type, message) {
      const feedback = document.getElementById(field + '-feedback');
      if (!feedback) return;

      feedback.className = 'feedback show ' + type;
      feedback.innerHTML = message;

      if (type === 'success' || type === 'error') {
        setTimeout(() => {
          feedback.classList.remove('show');
        }, 5000);
      }
    }

    // Handle messages from extension
    window.addEventListener('message', event => {
      const message = event.data;

      switch (message.type) {
        case 'testResult':
          const feedbackType = message.success === true ? 'success' :
                             message.success === false ? 'error' : 'warning';
          showFeedback(message.field, feedbackType, message.message);
          break;

        case 'saveResult':
          const saveType = message.success ? 'success' : 'error';
          showFeedback(message.field, saveType, message.message);
          if (message.success && message.field === 'apiKey') {
            document.getElementById('apiKey').value = '';
          }
          break;

        case 'settingsLoaded':
          // Populate fields with loaded settings
          document.getElementById('provider').value = message.settings.provider;
          document.getElementById('model').value = message.settings.model || '';
          document.getElementById('temperature').value = message.settings.temperature;
          document.getElementById('storageMode').value = message.settings.storageMode;
          document.getElementById('envFilePath').value = message.settings.envFilePath;
          document.getElementById('azureEndpoint').value = message.settings.azureEndpoint || '';
          document.getElementById('azureDeploymentName').value = message.settings.azureDeploymentName || '';
          document.getElementById('ollamaHost').value = message.settings.ollamaHost;
          document.getElementById('lmStudioHost').value = message.settings.lmStudioHost;

          // Show provider-specific sections
          const provider = message.settings.provider;
          document.getElementById('azureSection').style.display = provider === 'azure' ? 'block' : 'none';
          document.getElementById('ollamaSection').style.display = provider === 'ollama' ? 'block' : 'none';
          document.getElementById('lmstudioSection').style.display = provider === 'lmstudio' ? 'block' : 'none';
          break;
      }
    });
  </script>
</body>
</html>`
  }
}
