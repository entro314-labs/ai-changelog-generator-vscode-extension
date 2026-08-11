/**
 * OAuth Flow Service for VS Code Extension
 *
 * Handles OAuth 2.0 authentication flows for:
 * - Google (Gemini API)
 * - Azure AD (Azure OpenAI)
 *
 * Uses VS Code's URI handler for OAuth callbacks
 */

import * as vscode from 'vscode'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as https from 'https'
import * as os from 'os'
import * as path from 'path'

/**
 * OAuth provider configurations
 */
const OAUTH_CONFIGS = {
  google: {
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/generative-language.retriever',
      'https://www.googleapis.com/auth/cloud-platform',
    ],
    // Using Gemini CLI's client ID for compatibility
    clientId: '764086051850-6qr4p6gpi6hn506pt8ejuq83di341hur.apps.googleusercontent.com',
    clientSecret: '', // Public client
  },
  azure: {
    authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['https://ai.azure.com/.default', 'offline_access'],
    clientId: '', // Must be configured by user
    clientSecret: '', // Optional
  },
}

/**
 * Token storage structure
 */
interface StoredTokens {
  accessToken: string
  refreshToken?: string
  expiresAt?: number
  scope?: string
  tokenType?: string
  savedAt: number
}

/**
 * OAuth flow result
 */
export interface OAuthResult {
  success: boolean
  accessToken?: string
  refreshToken?: string
  expiresAt?: Date
  error?: string
}

export class OAuthFlowService implements vscode.UriHandler, vscode.Disposable {
  private context: vscode.ExtensionContext
  private pendingFlows: Map<
    string,
    {
      resolve: (value: string) => void
      reject: (reason: Error) => void
      verifier: string
      provider: string
    }
  > = new Map()
  private disposables: vscode.Disposable[] = []

  constructor(context: vscode.ExtensionContext) {
    this.context = context

    // Register URI handler for OAuth callbacks
    this.disposables.push(vscode.window.registerUriHandler(this))
  }

  /**
   * Handle OAuth callback URI
   */
  handleUri(uri: vscode.Uri): vscode.ProviderResult<void> {
    // Expected URI: vscode://entro314labs.ai-changelog-generator/oauth/callback?code=xxx&state=xxx
    if (uri.path !== '/oauth/callback') {
      return
    }

    const params = new URLSearchParams(uri.query)
    const code = params.get('code')
    const state = params.get('state')
    const error = params.get('error')

    if (!state) {
      vscode.window.showErrorMessage('OAuth callback missing state parameter')
      return
    }

    const pendingFlow = this.pendingFlows.get(state)
    if (!pendingFlow) {
      vscode.window.showErrorMessage('OAuth callback received but no pending flow found')
      return
    }

    this.pendingFlows.delete(state)

    if (error) {
      pendingFlow.reject(new Error(`OAuth error: ${error}`))
      return
    }

    if (!code) {
      pendingFlow.reject(new Error('No authorization code received'))
      return
    }

    pendingFlow.resolve(code)
  }

  /**
   * Start OAuth flow for a provider
   */
  async authenticate(
    provider: 'google' | 'azure',
    options?: { tenantId?: string; clientId?: string }
  ): Promise<OAuthResult> {
    const config = { ...OAUTH_CONFIGS[provider] }

    // For Azure, allow custom tenant ID and client ID
    if (provider === 'azure') {
      if (options?.tenantId && options.tenantId !== 'common') {
        config.authorizationEndpoint = `https://login.microsoftonline.com/${options.tenantId}/oauth2/v2.0/authorize`
        config.tokenEndpoint = `https://login.microsoftonline.com/${options.tenantId}/oauth2/v2.0/token`
      }
      if (options?.clientId) {
        config.clientId = options.clientId
      }

      if (!config.clientId) {
        return {
          success: false,
          error: 'Azure OAuth requires a client ID. Please configure AZURE_CLIENT_ID in settings.',
        }
      }
    }

    try {
      // Generate PKCE parameters
      const verifier = crypto.randomBytes(32).toString('base64url')
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
      const state = crypto.randomBytes(16).toString('hex')

      // Build authorization URL
      const redirectUri = `${vscode.env.uriScheme}://entro314labs.ai-changelog-generator/oauth/callback`
      const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: config.scopes.join(' '),
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
      })

      const authUrl = `${config.authorizationEndpoint}?${params.toString()}`

      // Create promise to wait for callback
      const codePromise = new Promise<string>((resolve, reject) => {
        this.pendingFlows.set(state, { resolve, reject, verifier, provider })

        // Timeout after 5 minutes
        setTimeout(
          () => {
            if (this.pendingFlows.has(state)) {
              this.pendingFlows.delete(state)
              reject(new Error('OAuth flow timed out'))
            }
          },
          5 * 60 * 1000
        )
      })

      // Open browser for authentication
      await vscode.env.openExternal(vscode.Uri.parse(authUrl))

      vscode.window.showInformationMessage(
        `Please complete ${provider === 'google' ? 'Google' : 'Azure AD'} authentication in your browser...`
      )

      // Wait for authorization code
      const code = await codePromise

      // Exchange code for tokens
      const tokens = await this.exchangeCodeForTokens(code, verifier, config, redirectUri)

      // Save tokens
      await this.saveTokens(provider, tokens)

      vscode.window.showInformationMessage(
        `✓ Successfully authenticated with ${provider === 'google' ? 'Google' : 'Azure AD'}!`
      )

      return {
        success: true,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : undefined,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      vscode.window.showErrorMessage(`OAuth authentication failed: ${message}`)
      return { success: false, error: message }
    }
  }

  /**
   * Exchange authorization code for tokens
   */
  private async exchangeCodeForTokens(
    code: string,
    verifier: string,
    config: (typeof OAUTH_CONFIGS)['google'],
    redirectUri: string
  ): Promise<StoredTokens> {
    const params = new URLSearchParams({
      client_id: config.clientId,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    })

    if (config.clientSecret) {
      params.append('client_secret', config.clientSecret)
    }

    return new Promise((resolve, reject) => {
      const url = new URL(config.tokenEndpoint)
      const postData = params.toString()

      const req = https.request(
        {
          hostname: url.hostname,
          port: 443,
          path: url.pathname,
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(postData),
          },
        },
        (res) => {
          let data = ''

          res.on('data', (chunk) => {
            data += chunk
          })

          res.on('end', () => {
            try {
              const response = JSON.parse(data) as {
                access_token?: string
                refresh_token?: string
                expires_in?: number
                scope?: string
                token_type?: string
                error?: string
                error_description?: string
              }

              if (response.error) {
                reject(
                  new Error(`Token error: ${response.error} - ${response.error_description || ''}`)
                )
                return
              }

              if (!response.access_token) {
                reject(new Error('No access token in response'))
                return
              }

              resolve({
                accessToken: response.access_token,
                refreshToken: response.refresh_token,
                expiresAt: response.expires_in
                  ? Date.now() + response.expires_in * 1000
                  : undefined,
                scope: response.scope,
                tokenType: response.token_type,
                savedAt: Date.now(),
              })
            } catch (error) {
              reject(new Error(`Failed to parse token response: ${error}`))
            }
          })
        }
      )

      req.on('error', (error) => {
        reject(new Error(`Token request failed: ${error.message}`))
      })

      req.write(postData)
      req.end()
    })
  }

  /**
   * Refresh access token
   */
  async refreshToken(
    provider: 'google' | 'azure',
    options?: { tenantId?: string; clientId?: string }
  ): Promise<OAuthResult> {
    const tokens = await this.loadTokens(provider)

    if (!tokens?.refreshToken) {
      return { success: false, error: 'No refresh token available' }
    }

    const config = { ...OAUTH_CONFIGS[provider] }

    if (provider === 'azure') {
      if (options?.tenantId && options.tenantId !== 'common') {
        config.tokenEndpoint = `https://login.microsoftonline.com/${options.tenantId}/oauth2/v2.0/token`
      }
      if (options?.clientId) {
        config.clientId = options.clientId
      }
    }

    try {
      const params = new URLSearchParams({
        client_id: config.clientId,
        refresh_token: tokens.refreshToken,
        grant_type: 'refresh_token',
      })

      if (config.clientSecret) {
        params.append('client_secret', config.clientSecret)
      }

      const newTokens = await this.makeTokenRequest(config.tokenEndpoint, params)

      // Merge with existing tokens
      const mergedTokens: StoredTokens = {
        ...tokens,
        ...newTokens,
        refreshToken: newTokens.refreshToken || tokens.refreshToken,
      }

      await this.saveTokens(provider, mergedTokens)

      return {
        success: true,
        accessToken: mergedTokens.accessToken,
        refreshToken: mergedTokens.refreshToken,
        expiresAt: mergedTokens.expiresAt ? new Date(mergedTokens.expiresAt) : undefined,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { success: false, error: message }
    }
  }

  /**
   * Make token request
   */
  private makeTokenRequest(endpoint: string, params: URLSearchParams): Promise<StoredTokens> {
    return new Promise((resolve, reject) => {
      const url = new URL(endpoint)
      const postData = params.toString()

      const req = https.request(
        {
          hostname: url.hostname,
          port: 443,
          path: url.pathname,
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(postData),
          },
        },
        (res) => {
          let data = ''

          res.on('data', (chunk) => {
            data += chunk
          })

          res.on('end', () => {
            try {
              const response = JSON.parse(data) as {
                access_token?: string
                refresh_token?: string
                expires_in?: number
                error?: string
                error_description?: string
              }

              if (response.error) {
                reject(new Error(`${response.error}: ${response.error_description || ''}`))
                return
              }

              if (!response.access_token) {
                reject(new Error('No access token in response'))
                return
              }

              resolve({
                accessToken: response.access_token,
                refreshToken: response.refresh_token,
                expiresAt: response.expires_in
                  ? Date.now() + response.expires_in * 1000
                  : undefined,
                savedAt: Date.now(),
              })
            } catch (error) {
              reject(new Error(`Failed to parse response: ${error}`))
            }
          })
        }
      )

      req.on('error', (error) => {
        reject(new Error(`Request failed: ${error.message}`))
      })

      req.write(postData)
      req.end()
    })
  }

  /**
   * Save tokens to secure storage
   */
  private async saveTokens(provider: string, tokens: StoredTokens): Promise<void> {
    const key = `oauth_tokens_${provider}`
    await this.context.secrets.store(key, JSON.stringify(tokens))
  }

  /**
   * Load tokens from secure storage
   */
  async loadTokens(provider: string): Promise<StoredTokens | null> {
    const key = `oauth_tokens_${provider}`

    try {
      const stored = await this.context.secrets.get(key)
      if (stored) {
        return JSON.parse(stored) as StoredTokens
      }
    } catch {
      // Failed to load from secrets
    }

    return null
  }

  /**
   * Clear stored tokens
   */
  async clearTokens(provider: string): Promise<void> {
    const key = `oauth_tokens_${provider}`
    await this.context.secrets.delete(key)
  }

  /**
   * Get valid access token, refreshing if needed
   */
  async getValidToken(
    provider: 'google' | 'azure',
    options?: { tenantId?: string; clientId?: string }
  ): Promise<string | null> {
    const tokens = await this.loadTokens(provider)

    if (!tokens?.accessToken) {
      return null
    }

    // Check if token is expired (with 5 minute buffer)
    if (tokens.expiresAt && Date.now() > tokens.expiresAt - 5 * 60 * 1000) {
      if (!tokens.refreshToken) {
        return null
      }

      const result = await this.refreshToken(provider, options)
      return result.success ? result.accessToken || null : null
    }

    return tokens.accessToken
  }

  /**
   * Check if authenticated with a provider
   */
  async isAuthenticated(provider: string): Promise<boolean> {
    const tokens = await this.loadTokens(provider)
    return !!tokens?.accessToken
  }

  /**
   * Get authentication status for a provider
   */
  async getAuthStatus(provider: string): Promise<{
    authenticated: boolean
    expired: boolean
    canRefresh: boolean
    expiresAt?: Date
  }> {
    const tokens = await this.loadTokens(provider)

    if (!tokens?.accessToken) {
      return { authenticated: false, expired: false, canRefresh: false }
    }

    const expired = tokens.expiresAt ? Date.now() > tokens.expiresAt : false
    const canRefresh = !!tokens.refreshToken

    return {
      authenticated: true,
      expired,
      canRefresh,
      expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : undefined,
    }
  }

  /**
   * Import tokens from Gemini CLI
   */
  async importFromGeminiCli(): Promise<boolean> {
    const geminiTokensPath = path.join(os.homedir(), '.gemini', 'oauth_creds.json')

    if (!fs.existsSync(geminiTokensPath)) {
      return false
    }

    try {
      const content = fs.readFileSync(geminiTokensPath, 'utf8')
      const geminiTokens = JSON.parse(content) as {
        access_token?: string
        refresh_token?: string
        expiry_date?: number
        expires_in?: number
        scope?: string
        token_type?: string
      }

      if (geminiTokens.access_token) {
        await this.saveTokens('google', {
          accessToken: geminiTokens.access_token,
          refreshToken: geminiTokens.refresh_token,
          expiresAt:
            geminiTokens.expiry_date ||
            (geminiTokens.expires_in ? Date.now() + geminiTokens.expires_in * 1000 : undefined),
          scope: geminiTokens.scope,
          tokenType: geminiTokens.token_type,
          savedAt: Date.now(),
        })

        vscode.window.showInformationMessage('✓ Imported Google OAuth tokens from Gemini CLI')
        return true
      }
    } catch {
      // Failed to import
    }

    return false
  }

  /**
   * Dispose resources
   */
  dispose(): void {
    this.disposables.forEach((d) => d.dispose())
    this.pendingFlows.clear()
  }
}
