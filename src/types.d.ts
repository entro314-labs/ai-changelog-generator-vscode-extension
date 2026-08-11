declare module '@entro314labs/ai-changelog-generator/credentials/unified-credential-manager' {
  export enum StorageType {
    VSCODE_SECRETS = 'vscode_secrets',
    ENV = 'env',
    CONFIG = 'config',
    KEYCHAIN = 'keychain',
  }
  export enum AuthType {
    API_KEY = 'api_key',
    OAUTH_TOKEN = 'oauth_token',
    SERVICE_ACCOUNT = 'service_account',
  }

  export default class UnifiedCredentialManager {
    constructor(options: {
      workspaceRoot: string
      useSystemEnvironmentVariables?: boolean
      useGlobalEnvironmentFiles?: boolean
      globalEnvFilePath?: string
    })
    getCredential(provider: string): Promise<string | null>
    getActiveCredential(provider: string): Promise<any>
    setCredential(
      provider: string,
      credential: string,
      storageType: StorageType,
      metadata?: any
    ): Promise<void>
    deleteCredential(provider: string, storageType: StorageType): Promise<boolean>
    listProviders(): Promise<string[]>
    getAllCredentialsForProvider(provider: string): Promise<any[]>
    getPreferredSource(provider: string): string | undefined
    setPreferredSource(provider: string, source: string): void
    addDiscoveredCredential(provider: string, credential: any): void
    importDiscoveredCredential(
      provider: string,
      index: number,
      targetStorage: StorageType
    ): Promise<void>
    getDiagnostics(): Promise<any>
  }
}

declare module '@entro314labs/ai-changelog-generator/credentials/credential-testing-service' {
  export default class CredentialTestingService {
    testCredential(provider: string, credential: string, config?: any): Promise<any>
  }
}

declare module '@entro314labs/ai-changelog-generator/credentials/credential-discovery-service' {
  export default class CredentialDiscoveryService {
    constructor()
    discoverAll(options?: any): Promise<any[]>
    discoverForProvider(provider: string): Promise<any[]>
    getSummary(): Promise<any>
  }
}
