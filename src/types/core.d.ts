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
    constructor(options: { config?: Record<string, any>; configManager?: any; cwd: string })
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

declare module '@entro314labs/ai-changelog-generator' {
  export interface CommitMessageResult {
    message: string
    /** True when strictValidation is on and the final message failed validation. */
    blocked?: boolean
    blockedReason?: string
    suggestedType: {
      type: string
      scope?: string
      confidence: number
    }
    branchAnalysis?: {
      branch: string
      ticket?: string
      description?: string
    }
    validation?: {
      score: number
      errors: string[]
      warnings: string[]
      suggestions: string[]
    }
    stagedFiles?: Array<{
      status: string
      path?: string
      filePath?: string
      diff?: string
      additions?: number
      deletions?: number
      [key: string]: any
    }>
  }

  export interface ChangelogResult {
    changelog: string
    insights?: Record<string, any>
    analyzedCommits?: any[]
    workingDirAnalysis?: any
  }

  export interface AnalysisResult {
    changes?: Array<{
      file?: string
      path?: string
      filePath?: string
      type?: string
      status?: string
      category?: string
      importance?: string
      additions?: number
      deletions?: number
      diff?: string
      [key: string]: any
    }>
    commits?: any[]
    summary?: string
    [key: string]: any
  }

  export class AIChangelogGenerator {
    constructor(options?: {
      repositoryPath?: string
      configPath?: string
      silent?: boolean
      analysisMode?: string
      modelOverride?: string
      dryRun?: boolean
      config?: Record<string, any>
    })
    generateChangelog(
      version?: string | null,
      since?: string | null,
      options?: {
        format?: string
        template?: string
        analysisMode?: string
        includeAttribution?: boolean
        includeAIAnalysis?: boolean
        outputFile?: string
        dryRun?: boolean
      }
    ): Promise<ChangelogResult>
    generateCommitMessage(options?: {
      enableValidation?: boolean
      strictValidation?: boolean
    }): Promise<CommitMessageResult>
    analyzeRepository(config?: any): Promise<AnalysisResult>
    analyzeCurrentChanges(): Promise<AnalysisResult>
    analyzeRecentCommits(
      limit?: number,
      config?: { since?: string; author?: string; tagRange?: string; includeAIAnalysis?: boolean }
    ): Promise<AnalysisResult>
    analyzeBranches(config?: any): Promise<AnalysisResult>
    analyzeComprehensive(config?: any): Promise<AnalysisResult>
    healthCheck(): Promise<any>
    validateProvider(providerName: string): Promise<{ success: boolean; error?: string }>
    validateAllProviders(): Promise<Record<string, { success: boolean; error?: string }>>
    switchProvider(providerName: string): Promise<{
      success: boolean
      provider?: string
      error?: string
    }>
  }
}
