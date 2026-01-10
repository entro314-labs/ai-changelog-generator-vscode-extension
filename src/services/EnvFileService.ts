import * as vscode from 'vscode'
import * as fs from 'fs'
import * as path from 'path'

export interface DetectedEnvVars {
  [key: string]: string
}

export class EnvFileService {
  /**
   * Detect .env files in workspace and parse compatible API keys
   */
  static async detectEnvironmentVariables(): Promise<DetectedEnvVars> {
    const workspaceFolders = vscode.workspace.workspaceFolders
    if (!workspaceFolders || workspaceFolders.length === 0) {
      return {}
    }

    const rootPath = workspaceFolders[0].uri.fsPath
    const config = vscode.workspace.getConfiguration('aiChangelog')
    const envFilePath = config.get<string>('envFilePath', '.env.local')

    // Try multiple .env file locations
    const envFiles = [
      path.join(rootPath, envFilePath),
      path.join(rootPath, '.env.local'),
      path.join(rootPath, '.env'),
    ]

    let detectedVars: DetectedEnvVars = {}

    for (const envFile of envFiles) {
      if (fs.existsSync(envFile)) {
        try {
          const content = fs.readFileSync(envFile, 'utf8')
          const vars = this.parseEnvFile(content)
          detectedVars = { ...detectedVars, ...vars }
        } catch (error) {
          console.error(`Failed to read ${envFile}:`, error)
        }
      }
    }

    return detectedVars
  }

  /**
   * Parse .env file content and extract AI provider keys
   */
  private static parseEnvFile(content: string): DetectedEnvVars {
    const lines = content.split('\n')
    const vars: DetectedEnvVars = {}

    // Known API key and config patterns
    const keyPatterns = [
      'AI_PROVIDER',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'GOOGLE_API_KEY',
      'AZURE_OPENAI_KEY',
      'AZURE_OPENAI_API_KEY',
      'AZURE_OPENAI_ENDPOINT',
      'AZURE_OPENAI_DEPLOYMENT_NAME',
      'AZURE_OPENAI_API_VERSION',
      'AZURE_OPENAI_USE_V1_API',
      'AZURE_USE_AD_AUTH',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'HUGGINGFACE_API_KEY',
      'OLLAMA_HOST',
      'OLLAMA_MODEL',
      'LMSTUDIO_BASE_URL',
      'VERTEX_PROJECT_ID',
      'VERTEX_LOCATION',
      'GOOGLE_APPLICATION_CREDENTIALS',
    ]

    for (const line of lines) {
      const trimmed = line.trim()

      // Skip comments and empty lines
      if (trimmed.startsWith('#') || !trimmed || !trimmed.includes('=')) {
        continue
      }

      const [key, ...valueParts] = trimmed.split('=')
      const value = valueParts.join('=').trim()

      // Remove quotes
      const cleanValue = value.replace(/^["']|["']$/g, '')

      // Check if this is a known API key
      if (keyPatterns.includes(key.trim())) {
        vars[key.trim()] = cleanValue
      }
    }

    return vars
  }

  /**
   * Save API key to .env file
   */
  static async saveToEnvFile(key: string, value: string): Promise<void> {
    const workspaceFolders = vscode.workspace.workspaceFolders
    if (!workspaceFolders || workspaceFolders.length === 0) {
      throw new Error('No workspace folder open')
    }

    const rootPath = workspaceFolders[0].uri.fsPath
    const config = vscode.workspace.getConfiguration('aiChangelog')
    const envFilePath = config.get<string>('envFilePath', '.env.local')
    const envFile = path.join(rootPath, envFilePath)

    let content = ''
    let keyExists = false

    // Read existing content
    if (fs.existsSync(envFile)) {
      content = fs.readFileSync(envFile, 'utf8')
      const lines = content.split('\n')
      const updatedLines: string[] = []

      for (const line of lines) {
        if (line.trim().startsWith(`${key}=`)) {
          updatedLines.push(`${key}="${value}"`)
          keyExists = true
        } else {
          updatedLines.push(line)
        }
      }

      content = updatedLines.join('\n')
    }

    // Add key if it doesn't exist
    if (!keyExists) {
      if (content && !content.endsWith('\n')) {
        content += '\n'
      }
      content += `${key}="${value}"\n`
    }

    // Write to file
    fs.writeFileSync(envFile, content, 'utf8')
  }

  /**
   * Check if any environment variables are detected
   */
  static async hasEnvVars(): Promise<boolean> {
    const vars = await this.detectEnvironmentVariables()
    return Object.keys(vars).length > 0
  }

  /**
   * Get provider name from key name
   */
  static getProviderFromKey(key: string): string | null {
    const keyMap: Record<string, string> = {
      OPENAI_API_KEY: 'openai',
      ANTHROPIC_API_KEY: 'anthropic',
      GOOGLE_API_KEY: 'google',
      AZURE_OPENAI_KEY: 'azure',
      AZURE_OPENAI_API_KEY: 'azure',
      AWS_ACCESS_KEY_ID: 'bedrock',
      HUGGINGFACE_API_KEY: 'huggingface',
    }

    return keyMap[key] || null
  }
}
