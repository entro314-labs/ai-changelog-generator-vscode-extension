import * as vscode from 'vscode'
import * as fs from 'fs'
import * as path from 'path'

/**
 * Git repository discovery utilities
 * Handles monorepo detection and recursive git repo discovery
 */

export interface GitRepository {
  path: string
  name: string
  isMonorepo: boolean
  subRepos?: GitRepository[]
}

/**
 * Detect if a directory is a monorepo
 */
export function isMonorepo(repoPath: string): boolean {
  // Check for common monorepo indicators
  const indicators = [
    'lerna.json',
    'pnpm-workspace.yaml',
    'nx.json',
    'turbo.json',
    'rush.json',
    'packages',
    'apps',
    'workspaces',
  ]

  for (const indicator of indicators) {
    const indicatorPath = path.join(repoPath, indicator)
    if (fs.existsSync(indicatorPath)) {
      return true
    }
  }

  // Check package.json for workspaces
  const packageJsonPath = path.join(repoPath, 'package.json')
  if (fs.existsSync(packageJsonPath)) {
    try {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
      if (packageJson.workspaces) {
        return true
      }
    } catch {
      // Ignore parse errors
    }
  }

  return false
}

/**
 * Find all git repositories in workspace
 * Supports recursive discovery if no repo found at root
 */
export async function discoverGitRepositories(
  workspaceFolder: vscode.WorkspaceFolder,
  maxDepth: number = 3
): Promise<GitRepository[]> {
  const repos: GitRepository[] = []
  const rootPath = workspaceFolder.uri.fsPath

  // Check if root is a git repo
  const rootGitPath = path.join(rootPath, '.git')
  if (fs.existsSync(rootGitPath)) {
    const isMonorepoRoot = isMonorepo(rootPath)
    repos.push({
      path: rootPath,
      name: path.basename(rootPath),
      isMonorepo: isMonorepoRoot,
      subRepos: isMonorepoRoot ? await findSubRepos(rootPath) : undefined,
    })
    // Even if root is a git repo, still search for nested repos
    const nestedRepos = await findGitReposRecursive(rootPath, 0, maxDepth)
    repos.push(...nestedRepos)
    return repos
  }

  // No git repo at root - search recursively
  const subRepos = await findGitReposRecursive(rootPath, 0, maxDepth)
  repos.push(...subRepos)

  return repos
}

/**
 * Find git repositories recursively
 */
async function findGitReposRecursive(
  dirPath: string,
  currentDepth: number,
  maxDepth: number
): Promise<GitRepository[]> {
  if (currentDepth >= maxDepth) {
    return []
  }

  const repos: GitRepository[] = []

  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })

    for (const entry of entries) {
      if (!entry.isDirectory()) continue

      // Skip common non-repo directories
      const skipDirs = [
        'node_modules',
        '.git',
        'dist',
        'build',
        'out',
        '.next',
        '.vscode',
        '.idea',
        'target',
        'bin',
        'obj',
      ]
      if (skipDirs.includes(entry.name)) continue

      // Skip hidden directories except .git
      if (entry.name.startsWith('.') && entry.name !== '.git') continue

      const fullPath = path.join(dirPath, entry.name)
      const gitPath = path.join(fullPath, '.git')

      if (fs.existsSync(gitPath)) {
        // Found a git repo - don't search inside it for more repos
        const isMonorepoRoot = isMonorepo(fullPath)
        repos.push({
          path: fullPath,
          name: entry.name,
          isMonorepo: isMonorepoRoot,
          subRepos: isMonorepoRoot ? await findSubRepos(fullPath) : undefined,
        })
      } else {
        // Continue searching deeper only if not a git repo
        const subRepos = await findGitReposRecursive(fullPath, currentDepth + 1, maxDepth)
        repos.push(...subRepos)
      }
    }
  } catch {
    // Silently skip directories we can't read
  }

  return repos
}

/**
 * Find sub-repositories in a monorepo
 */
async function findSubRepos(monorepoPath: string): Promise<GitRepository[]> {
  const subRepos: GitRepository[] = []

  // Common monorepo package locations
  const packageDirs = ['packages', 'apps', 'libs', 'modules', 'services']

  for (const packageDir of packageDirs) {
    const packagePath = path.join(monorepoPath, packageDir)
    if (!fs.existsSync(packagePath)) continue

    try {
      const entries = fs.readdirSync(packagePath, { withFileTypes: true })

      for (const entry of entries) {
        if (!entry.isDirectory()) continue

        const fullPath = path.join(packagePath, entry.name)
        const gitPath = path.join(fullPath, '.git')

        if (fs.existsSync(gitPath)) {
          subRepos.push({
            path: fullPath,
            name: entry.name,
            isMonorepo: false,
          })
        }
      }
    } catch (error) {
      console.warn(`[GitDiscovery] Error reading package directory ${packagePath}:`, error)
    }
  }

  return subRepos
}

/**
 * Get the active git repository based on current file
 */
export function getActiveRepository(repos: GitRepository[]): GitRepository | undefined {
  if (repos.length === 0) return undefined
  if (repos.length === 1) return repos[0]

  // Try to determine from active editor
  const activeEditor = vscode.window.activeTextEditor
  if (activeEditor) {
    const activeFilePath = activeEditor.document.uri.fsPath

    // Find the repo that contains this file
    for (const repo of repos) {
      if (activeFilePath.startsWith(repo.path)) {
        return repo
      }

      // Check sub-repos
      if (repo.subRepos) {
        for (const subRepo of repo.subRepos) {
          if (activeFilePath.startsWith(subRepo.path)) {
            return subRepo
          }
        }
      }
    }
  }

  // Default to first repo
  return repos[0]
}
