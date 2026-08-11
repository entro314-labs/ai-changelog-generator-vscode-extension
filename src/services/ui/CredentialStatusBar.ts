/**
 * Credential Status Bar Component
 *
 * Displays active credential status in VS Code status bar.
 * Shows:
 * - Active provider and source
 * - Validation status
 * - Clickable to open credential precedence panel
 */

import * as vscode from 'vscode'
import { ExtensionCredentialAdapter } from '../ExtensionCredentialAdapter.js'

export class CredentialStatusBar {
  private statusBarItem: vscode.StatusBarItem
  private adapter: ExtensionCredentialAdapter
  private context: vscode.ExtensionContext
  private updateInterval: NodeJS.Timeout | null = null

  constructor(context: vscode.ExtensionContext, adapter: ExtensionCredentialAdapter) {
    this.context = context
    this.adapter = adapter

    // Create status bar item (right side, high priority)
    this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100)

    // Make clickable
    this.statusBarItem.command = 'aiChangelog.openCredentialPanel'

    // Add to subscriptions for cleanup
    context.subscriptions.push(this.statusBarItem)
  }

  /**
   * Initialize the status bar
   */
  async initialize(): Promise<void> {
    // Initial update
    await this.update()

    // Show status bar
    this.statusBarItem.show()

    // Auto-update every 30 seconds
    this.updateInterval = setInterval(() => {
      this.update().catch((error) => {
        console.error('Failed to update credential status bar:', error)
      })
    }, 30000)

    // Listen for configuration changes
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('aiChangelog')) {
          this.update()
        }
      })
    )
  }

  /**
   * Update status bar display
   */
  async update(): Promise<void> {
    try {
      // Get current provider from config
      const config = vscode.workspace.getConfiguration('aiChangelog')
      const selectedProvider = config.get<string>('provider')

      if (!selectedProvider) {
        this._showNoProvider()
        return
      }

      // Get active credential for provider
      const activeCredential = await this.adapter.getActiveCredential(selectedProvider)

      if (!activeCredential) {
        this._showNoCredential(selectedProvider)
        return
      }

      // Get validation status
      let isValid = activeCredential.isValid
      if (isValid === undefined || isValid === null) {
        // Unknown validation status, test it
        const testResult = await this.adapter.testActiveCredential(selectedProvider)
        isValid = testResult.valid
      }

      // Update display
      this._showActiveCredential(selectedProvider, activeCredential.sourceLabel, isValid)
    } catch (error: any) {
      this._showError(error.message)
    }
  }

  /**
   * Dispose resources
   */
  dispose(): void {
    if (this.updateInterval) {
      clearInterval(this.updateInterval)
      this.updateInterval = null
    }
    this.statusBarItem.dispose()
  }

  /**
   * Show active credential
   * @private
   */
  private _showActiveCredential(provider: string, source: string, isValid: boolean): void {
    const providerLabel = this._getProviderLabel(provider)
    const sourceLabel = this._getShortSourceLabel(source)
    const icon = isValid ? '$(check)' : '$(warning)'
    const status = isValid ? 'Active' : 'Invalid'

    this.statusBarItem.text = `${icon} ${providerLabel} (${sourceLabel})`
    this.statusBarItem.tooltip = `AI Changelog Credentials\n\nProvider: ${providerLabel}\nSource: ${source}\nStatus: ${status}\n\nClick to manage credentials`
    this.statusBarItem.backgroundColor = isValid
      ? undefined
      : new vscode.ThemeColor('statusBarItem.warningBackground')
  }

  /**
   * Show no provider selected
   * @private
   */
  private _showNoProvider(): void {
    this.statusBarItem.text = '$(warning) AI Changelog'
    this.statusBarItem.tooltip = 'AI Changelog: No provider selected\n\nClick to configure'
    this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground')
  }

  /**
   * Show no credential configured
   * @private
   */
  private _showNoCredential(provider: string): void {
    const providerLabel = this._getProviderLabel(provider)
    this.statusBarItem.text = `$(warning) ${providerLabel}`
    this.statusBarItem.tooltip = `AI Changelog: No credential configured for ${providerLabel}\n\nClick to add credentials`
    this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground')
  }

  /**
   * Show error state
   * @private
   */
  private _showError(errorMessage: string): void {
    this.statusBarItem.text = '$(error) AI Changelog'
    this.statusBarItem.tooltip = `AI Changelog: Error\n\n${errorMessage}\n\nClick to view details`
    this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground')
  }

  /**
   * Get human-readable provider label
   * @private
   */
  private _getProviderLabel(provider: string): string {
    const labels: Record<string, string> = {
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Google',
      azure: 'Azure',
      bedrock: 'Bedrock',
      huggingface: 'HuggingFace',
      ollama: 'Ollama',
      lmstudio: 'LM Studio',
    }
    return labels[provider] || provider
  }

  /**
   * Get short source label for status bar
   * @private
   */
  private _getShortSourceLabel(sourceLabel: string): string {
    const shortLabels: Record<string, string> = {
      'VS Code Secret Storage': 'VS Code',
      'Environment Variable': 'Env',
      'Encrypted Config File': 'Config',
      'OS Keychain': 'Keychain',
      'Gemini CLI': 'Gemini',
      'Claude Code': 'Claude',
      'GitHub Copilot': 'GitHub',
    }

    for (const [full, short] of Object.entries(shortLabels)) {
      if (sourceLabel.includes(full)) {
        return short
      }
    }

    return sourceLabel
  }
}

export default CredentialStatusBar
