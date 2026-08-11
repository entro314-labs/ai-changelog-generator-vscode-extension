/**
 * GitHub Authentication Service for VS Code Extension
 *
 * Uses VS Code's built-in GitHub authentication provider to:
 * - Get GitHub OAuth tokens
 * - Access GitHub Copilot through authenticated sessions
 * - Manage GitHub authentication state
 */

import * as vscode from 'vscode'

/**
 * GitHub Copilot subscription status
 */
export interface CopilotStatus {
  hasAccess: boolean
  plan?: string
  organization?: string
  error?: string
}

/**
 * GitHub session information
 */
export interface GitHubSession {
  accessToken: string
  accountId: string
  accountLabel: string
  scopes: readonly string[]
}

export class GitHubAuthService {
  private context: vscode.ExtensionContext
  private onAuthStateChanged: vscode.EventEmitter<boolean>
  public readonly authStateChanged: vscode.Event<boolean>

  constructor(context: vscode.ExtensionContext) {
    this.context = context
    this.onAuthStateChanged = new vscode.EventEmitter<boolean>()
    this.authStateChanged = this.onAuthStateChanged.event

    // Listen for authentication changes
    vscode.authentication.onDidChangeSessions((e) => {
      if (e.provider.id === 'github') {
        this.checkAuthState().then((isAuthenticated) => {
          this.onAuthStateChanged.fire(isAuthenticated)
        })
      }
    })
  }

  /**
   * Check if user is authenticated with GitHub
   */
  async checkAuthState(): Promise<boolean> {
    try {
      const session = await vscode.authentication.getSession('github', ['user'], {
        createIfNone: false,
      })
      return !!session
    } catch {
      return false
    }
  }

  /**
   * Get current GitHub session without prompting
   */
  async getSession(): Promise<GitHubSession | null> {
    try {
      const session = await vscode.authentication.getSession('github', ['user'], {
        createIfNone: false,
      })

      if (session) {
        return {
          accessToken: session.accessToken,
          accountId: session.account.id,
          accountLabel: session.account.label,
          scopes: session.scopes,
        }
      }
    } catch {
      // Not authenticated
    }

    return null
  }

  /**
   * Login with GitHub (prompts user if not authenticated)
   */
  async login(): Promise<GitHubSession | null> {
    try {
      const session = await vscode.authentication.getSession('github', ['user'], {
        createIfNone: true,
      })

      if (session) {
        // Store in secret storage for other services
        await this.context.secrets.store('GITHUB_TOKEN', session.accessToken)

        vscode.window.showInformationMessage(`✓ Logged in to GitHub as ${session.account.label}`)

        return {
          accessToken: session.accessToken,
          accountId: session.account.id,
          accountLabel: session.account.label,
          scopes: session.scopes,
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      vscode.window.showErrorMessage(`GitHub login failed: ${message}`)
    }

    return null
  }

  /**
   * Logout from GitHub
   */
  async logout(): Promise<void> {
    try {
      await this.context.secrets.delete('GITHUB_TOKEN')
      vscode.window.showInformationMessage('Logged out from GitHub')
      this.onAuthStateChanged.fire(false)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      vscode.window.showErrorMessage(`Logout failed: ${message}`)
    }
  }

  /**
   * Get GitHub token for API calls
   */
  async getToken(): Promise<string | null> {
    const session = await this.getSession()
    return session?.accessToken || null
  }

  /**
   * Check if user has GitHub Copilot access
   * Note: This requires the token to have appropriate permissions
   */
  async checkCopilotAccess(): Promise<CopilotStatus> {
    const session = await this.getSession()

    if (!session) {
      return { hasAccess: false, error: 'Not authenticated with GitHub' }
    }

    try {
      // Try to get a Copilot token (this will fail if user doesn't have Copilot)
      const response = await fetch('https://api.github.com/copilot_internal/v2/token', {
        method: 'GET',
        headers: {
          Authorization: `token ${session.accessToken}`,
          'User-Agent': 'ai-changelog-generator-vscode',
          Accept: 'application/json',
        },
      })

      if (response.ok) {
        const data = (await response.json()) as Record<string, unknown>
        return {
          hasAccess: true,
          plan: (data.plan as string) || 'unknown',
        }
      } else if (response.status === 401 || response.status === 403) {
        return {
          hasAccess: false,
          error: 'No Copilot subscription or insufficient permissions',
        }
      } else {
        return {
          hasAccess: false,
          error: `API error: ${response.status}`,
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { hasAccess: false, error: message }
    }
  }

  /**
   * Get authenticated user info
   */
  async getUserInfo(): Promise<{
    login: string
    name?: string
    avatarUrl?: string
  } | null> {
    const session = await this.getSession()

    if (!session) {
      return null
    }

    try {
      const response = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `token ${session.accessToken}`,
          'User-Agent': 'ai-changelog-generator-vscode',
          Accept: 'application/vnd.github.v3+json',
        },
      })

      if (response.ok) {
        const data = (await response.json()) as {
          login: string
          name?: string
          avatar_url?: string
        }
        return {
          login: data.login,
          name: data.name,
          avatarUrl: data.avatar_url,
        }
      }
    } catch {
      // Failed to get user info
    }

    return null
  }

  /**
   * Get Copilot API token (short-lived token for Copilot API calls)
   */
  async getCopilotToken(): Promise<string | null> {
    const session = await this.getSession()

    if (!session) {
      return null
    }

    try {
      const response = await fetch('https://api.github.com/copilot_internal/v2/token', {
        method: 'GET',
        headers: {
          Authorization: `token ${session.accessToken}`,
          'User-Agent': 'ai-changelog-generator-vscode',
          Accept: 'application/json',
          'Editor-Version': 'vscode/1.95.0',
          'Editor-Plugin-Version': 'copilot/1.250.0',
        },
      })

      if (response.ok) {
        const data = (await response.json()) as { token?: string }
        return data.token || null
      }
    } catch {
      // Failed to get Copilot token
    }

    return null
  }

  /**
   * Show authentication status in quick pick
   */
  async showAuthStatus(): Promise<void> {
    const session = await this.getSession()
    const copilotStatus = session ? await this.checkCopilotAccess() : null

    const items: vscode.QuickPickItem[] = []

    if (session) {
      items.push({
        label: '$(check) GitHub Connected',
        description: session.accountLabel,
        detail: 'You are logged in to GitHub',
      })

      if (copilotStatus?.hasAccess) {
        items.push({
          label: '$(check) Copilot Access',
          description: copilotStatus.plan,
          detail: 'GitHub Copilot is available',
        })
      } else {
        items.push({
          label: '$(x) No Copilot Access',
          description: copilotStatus?.error,
          detail: 'GitHub Copilot subscription required',
        })
      }

      items.push({
        label: '$(sign-out) Logout',
        description: 'Sign out of GitHub',
      })
    } else {
      items.push({
        label: '$(sign-in) Login to GitHub',
        description: 'Sign in to access GitHub Copilot',
      })
    }

    const selected = await vscode.window.showQuickPick(items, {
      title: 'GitHub Authentication Status',
      placeHolder: 'Select an action',
    })

    if (selected?.label.includes('Login')) {
      await this.login()
    } else if (selected?.label.includes('Logout')) {
      await this.logout()
    }
  }

  /**
   * Dispose resources
   */
  dispose(): void {
    this.onAuthStateChanged.dispose()
  }
}
