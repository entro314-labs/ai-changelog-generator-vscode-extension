# VS Code Extension Development Guide

## Project Overview

This VS Code extension provides AI-powered git commit and changelog generation by leveraging the core `@entro314labs/ai-changelog-generator` npm package.

## Architecture

```
Extension (TypeScript) → Core Package (Node.js) → AI Providers
```

**Key Components:**

- `src/extension.ts` - Entry point, registers commands and views
- `src/views/` - Webview providers for sidebar UI
- `src/services/ExtensionConfigurationManager.ts` - Config bridge between VS Code and core
- `src/commands/` - Command handlers
- `src/types/core.d.ts` - Type definitions for core package

## Development Setup

### Prerequisites

- Node.js >= 24.19.0
- pnpm >= 11.20.0
- VS Code >= 1.96.0

### Initial Setup

```bash
# Install dependencies
pnpm install

# Compile TypeScript
pnpm run compile

# Or watch mode for development
pnpm run watch
```

### Running the Extension

1. Press `F5` in VS Code (or Run → Start Debugging)
2. This opens a new "Extension Development Host" window
3. Open any git repository
4. Look for "AI Changelog" icon in the Activity Bar

### Debugging

- **Breakpoints:** Set in TypeScript files (they map to compiled JS)
- **Console:** Use `console.log()` - output appears in Debug Console
- **Reload:** Press `Ctrl+R` (Cmd+R on Mac) in Extension Host window

### Testing Changes

1. Make changes to TypeScript files
2. Save (if watch mode is running, it auto-compiles)
3. Reload Extension Host window (Cmd/Ctrl+R)
4. Test your changes

## Project Structure

```tree
vscode-extension/
├── src/
│   ├── extension.ts              # Main entry point
│   ├── types/core.d.ts          # Type definitions for core package
│   ├── commands/
│   │   └── configureProvider.ts # API key configuration
│   ├── services/
│   │   └── ExtensionConfigurationManager.ts  # Config management
│   └── views/
│       ├── CommitSidebarProvider.ts  # Commit UI
│       └── ReleaseSidebarProvider.ts # Release UI
├── .vscode/
│   ├── launch.json              # Debug configuration
│   └── tasks.json               # Build tasks
├── package.json                 # Extension manifest
└── tsconfig.json                # TypeScript config
```

## How It Works

### 1. Configuration Management

The extension extends the core `ConfigurationManager` to bridge VS Code settings and secrets:

```typescript
// VS Code Settings → Core Config
config.AI_PROVIDER = vscode.workspace.getConfiguration('aiChangelog').get('provider')

// Secrets (async) → Core Config (sync)
const apiKey = await secretStorage.get('OPENAI_API_KEY')
configManager.set('OPENAI_API_KEY', apiKey)
```

### 2. Commit Message Generation

```mermaid
User clicks "Generate"
  → Extension reads git status
  → Core GitService analyzes changes
  → Core ApplicationService calls AI
  → Extension shows suggestions in QuickPick
  → User selects → Extension populates SCM input
```

### 3. Changelog Generation

```mermaid
User enters version
  → Extension calls ApplicationService
  → Core analyzes commits since last tag
  → AI generates structured changelog
  → Extension opens in new editor
```

## Key Integration Points

### Git Extension Integration

```typescript
const gitExtension = vscode.extensions.getExtension('vscode.git')
const git = gitExtension.exports.getAPI(1)
const repo = git.repositories[0]
repo.inputBox.value = commitMessage // Populate commit input
```

### Secret Storage

```typescript
// Store API key securely
await context.secrets.store('OPENAI_API_KEY', apiKey)

// Retrieve
const apiKey = await context.secrets.get('OPENAI_API_KEY')
```

### Webview Communication

```typescript
// Extension → Webview
webview.postMessage({ type: 'update', files: [...] })

// Webview → Extension
webview.onDidReceiveMessage(data => {
  if (data.type === 'generate') {
    generateCommitMessage()
  }
})
```

## Building for Production

```bash
# Compile
pnpm run compile

# Package extension
pnpm run package

# Creates: ai-changelog-generator-extension-0.1.0.vsix
```

## Publishing

```bash
# First time: Get Personal Access Token from Azure DevOps
# https://dev.azure.com/[your-org]/_usersSettings/tokens

# Login
vsce login entro314labs

# Publish
pnpm run publish
```

## Common Tasks

### Add New Command

1. Define in `package.json`:

```json
{
  "command": "ai-changelog.newCommand",
  "title": "My New Command"
}
```

2. Register in `extension.ts`:

```typescript
context.subscriptions.push(
  vscode.commands.registerCommand('ai-changelog.newCommand', () => {
    // Implementation
  })
)
```

### Add Configuration Setting

1. Define in `package.json`:

```json
"aiChangelog.newSetting": {
  "type": "string",
  "default": "value",
  "description": "My setting"
}
```

2. Read in code:

```typescript
const value = vscode.workspace.getConfiguration('aiChangelog').get('newSetting')
```

### Update Core Package

```bash
# Get latest version
pnpm update @entro314labs/ai-changelog-generator

# Update types if API changed
# Edit: src/types/core.d.ts
```

## Troubleshooting

### "Cannot find module '@entro314labs/ai-changelog-generator'"

- Run: `pnpm install`
- Verify: `node_modules/@entro314labs/ai-changelog-generator` exists

### "Extension doesn't activate"

- Check Debug Console for errors
- Verify `activationEvents` in package.json
- Ensure workspace has a git repository

### "API Key not found"

- Run command: "AI Changelog: Configure AI Provider"
- Keys are stored in VS Code Secret Storage
- Check: `configManager.getApiKey(provider)` returns value

### TypeScript errors

- Run: `pnpm run compile` and check output
- Verify `src/types/core.d.ts` matches core package API
- Update `@types/vscode` if VS Code API changed

## Best Practices

1. **Always pre-load secrets** before calling core services (they're async)
2. **Handle multi-root workspaces** - don't assume `workspaceFolders[0]`
3. **Show progress notifications** for long AI operations
4. **Catch and display errors** user-friendly (no stack traces in UI)
5. **Use workspace configuration** for repo-specific settings
6. **Test with large repositories** (performance matters)

## Resources

- [VS Code Extension API](https://code.visualstudio.com/api)
- [Webview Guide](https://code.visualstudio.com/api/extension-guides/webview)
- [Core Package Docs](https://github.com/entro314-labs/AI-changelog-generator)
- [Publishing Guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)

## Next Steps

See the main project [README.md](./README.md) for user-facing documentation.

For issues and feature requests, visit:
https://github.com/entro314-labs/ai-changelog-generator-vscode/issues
