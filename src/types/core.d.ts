/**
 * Type definitions for core ai-changelog-generator modules
 * These allow TypeScript to understand imports from the workspace dependency
 */

declare module '@entro314labs/ai-changelog-generator/src/domains/git/git-manager.js' {
  export class GitManager {
    constructor(options: { cwd: string })
    execGitSafe(command: string): string
    execGit(command: string): string
    getRepoRoot(): string
    getCurrentBranch(): string
    getTags(): string[]
    getCommits(count?: number): any[]
  }
}

declare module '@entro314labs/ai-changelog-generator/src/domains/git/git.service.js' {
  export class GitService {
    constructor(gitManager: any, tagger: any)
    analyzeWorkingDirectoryFileChange(status: string, filePath: string): Promise<any>
    getWorkingDirectoryChanges(): Promise<any[]>
    getCommitsBetweenTags(fromTag: string, toTag?: string): Promise<any[]>
    analyzeCommit(commitHash: string): Promise<any>
  }
}

declare module '@entro314labs/ai-changelog-generator/src/domains/git/commit-tagger.js' {
  export class CommitTagger {
    constructor()
    categorizeCommit(analysis: any): any
    determineImportance(analysis: any): string
  }
}

declare module '@entro314labs/ai-changelog-generator/src/application/services/application.service.js' {
  export class ApplicationService {
    constructor(options: { configManager: any; cwd: string })
    generateCommitMessage(): Promise<{
      success: boolean
      suggestions?: string[]
      error?: string
    }>
    generateChangelogFromChanges(version: string): Promise<{
      success: boolean
      changelog?: string
      error?: string
    }>
  }
}

declare module '@entro314labs/ai-changelog-generator/src/infrastructure/config/configuration.manager.js' {
  export class ConfigurationManager {
    constructor()
    config: Record<string, any>
    loadConfig(): Record<string, any>
    getAll(): Record<string, any>
    get(key: string): any
    set(key: string, value: any): void
  }
}

declare module '@entro314labs/ai-changelog-generator/src/application/orchestrators/changelog.orchestrator.js' {
  export class ChangelogOrchestrator {
    constructor(options: any)
    generateChangelog(options?: any): Promise<any>
    analyzeChanges(): Promise<any>
  }
}

declare module '@entro314labs/ai-changelog-generator/src/domains/ai/ai-analysis.service.js' {
  export class AIAnalysisService {
    constructor(aiProvider: any, promptEngine: any, tagger: any, analysisMode: string)
    analyzeCommit(commit: any): Promise<any>
    analyzeFileChange(analysis: any): Promise<any>
  }
}

declare module '@entro314labs/ai-changelog-generator/src/infrastructure/providers/provider-manager.service.js' {
  export class ProviderManagerService {
    constructor(config: any)
    getProvider(): any
    isProviderAvailable(providerName: string): boolean
  }
}
