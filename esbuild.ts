import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import process from 'node:process'
import path from 'node:path'

import { context, type Plugin } from 'esbuild'

const production = process.argv.includes('--production')
const watch = process.argv.includes('--watch')
const localCoreRoot = path.resolve(process.cwd(), '../ai-changelog-generator')
const localCoreEntry = path.join(localCoreRoot, 'dist/src/ai-changelog-generator.js')
const installedCoreRoot = path.resolve(
  process.cwd(),
  'node_modules/@entro314labs/ai-changelog-generator'
)
const localCoreCredentialEntries: Record<string, string> = {
  '@entro314labs/ai-changelog-generator/credentials/unified-credential-manager':
    'dist/src/infrastructure/credentials/unified-credential-manager.js',
  '@entro314labs/ai-changelog-generator/credentials/credential-testing-service':
    'dist/src/infrastructure/credentials/credential-testing-service.js',
  '@entro314labs/ai-changelog-generator/credentials/credential-discovery-service':
    'dist/src/infrastructure/credentials/credential-discovery-service.js',
}

function ensureLocalCoreBuild(): void {
  if (!fs.existsSync(localCoreRoot) || fs.existsSync(localCoreEntry)) {
    return
  }

  execFileSync('pnpm', ['run', 'build'], {
    cwd: localCoreRoot,
    stdio: 'inherit',
  })
}

function resolveLocalCoreImport(specifier: string): string | null {
  const candidateRoots = [localCoreRoot, installedCoreRoot].filter((rootPath) =>
    fs.existsSync(rootPath)
  )

  for (const rootPath of candidateRoots) {
    if (specifier === '@entro314labs/ai-changelog-generator') {
      const entryPath = path.join(rootPath, 'dist/src/ai-changelog-generator.js')
      if (fs.existsSync(entryPath)) {
        return entryPath
      }
    }

    const relativePath = localCoreCredentialEntries[specifier]
    if (relativePath) {
      const resolvedPath = path.join(rootPath, relativePath)
      if (fs.existsSync(resolvedPath)) {
        return resolvedPath
      }
    }
  }

  return null
}

async function main(): Promise<void> {
  ensureLocalCoreBuild()

  const ctx = await context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'node',
    outfile: 'out/extension.cjs',
    external: ['vscode', 'keytar'],
    logLevel: 'silent',
    plugins: [localCoreAliasPlugin, esbuildProblemMatcherPlugin],
  })

  if (watch) {
    await ctx.watch()
  } else {
    await ctx.rebuild()
    await ctx.dispose()
  }
}

const localCoreAliasPlugin: Plugin = {
  name: 'local-core-alias',

  setup(build) {
    build.onResolve({ filter: /^@entro314labs\/ai-changelog-generator(?:\/.*)?$/ }, (args) => {
      const localPath = resolveLocalCoreImport(args.path)
      if (!localPath) {
        return null
      }

      return { path: localPath }
    })
  },
}

const esbuildProblemMatcherPlugin: Plugin = {
  name: 'esbuild-problem-matcher',

  setup(build) {
    build.onStart(() => {
      console.log('[watch] build started')
    })
    build.onEnd((result) => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`)
        console.error(`    ${location.file}:${location.line}:${location.column}:`)
      })
      console.log('[watch] build finished')
    })
  },
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`${message}\n`)

  if (process.env.DEBUG === 'true' && error instanceof Error && error.stack) {
    process.stderr.write(`${error.stack}\n`)
  }

  process.exitCode = 1
})
