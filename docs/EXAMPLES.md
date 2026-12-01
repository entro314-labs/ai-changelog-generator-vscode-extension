# Environment Variable Configuration Examples

This document provides practical examples for configuring the AI Changelog Generator extension using different credential storage methods.

## Example 1: Global .env File for Multiple Projects

**Scenario**: You work on multiple projects and want to use the same API keys across all of them.

**Setup**:

```bash
# Create global config directory
mkdir -p ~/.config/ai-changelog

# Create global .env file
cat > ~/.config/ai-changelog/.env << 'EOF'
# AI Provider Configuration
AI_PROVIDER=openai

# OpenAI
OPENAI_API_KEY="sk-proj-abc123..."

# Anthropic (Claude) - backup provider
ANTHROPIC_API_KEY="sk-ant-xyz789..."

# Azure OpenAI - for enterprise projects
AZURE_OPENAI_KEY="abc123def456..."
AZURE_OPENAI_ENDPOINT="https://mycompany.openai.azure.com"
AZURE_OPENAI_DEPLOYMENT_NAME="gpt-4"
EOF

# Secure the file
chmod 600 ~/.config/ai-changelog/.env
```

**VS Code Settings**:

```json
{
  "aiChangelog.useGlobalEnvironmentFiles": true,
  "aiChangelog.globalEnvFilePath": "~/.config/ai-changelog/.env"
}
```

**Result**: All your workspaces will use these credentials by default.

---

## Example 2: Override Global Config Per Project

**Scenario**: You have global credentials but one project needs different keys (e.g., client-specific Azure account).

**Global config** (from Example 1):

```bash
# ~/.config/ai-changelog/.env
OPENAI_API_KEY="sk-proj-personal..."
```

**Project-specific override**:

```bash
# /path/to/client-project/.env.local
OPENAI_API_KEY="sk-proj-client-specific..."
AZURE_OPENAI_KEY="client-azure-key..."
AZURE_OPENAI_ENDPOINT="https://client.openai.azure.com"
AZURE_OPENAI_DEPLOYMENT_NAME="gpt-4-client"
```

**VS Code Settings** (workspace):

```json
{
  "aiChangelog.storageMode": "env",
  "aiChangelog.useGlobalEnvironmentFiles": true
}
```

**Result**: This project uses client-specific keys, other projects use global keys.

---

## Example 3: CI/CD Pipeline with System Environment Variables

**Scenario**: GitHub Actions workflow that generates changelogs automatically.

**GitHub Actions Workflow**:

```yaml
# .github/workflows/changelog.yml
name: Generate Changelog

on:
  push:
    tags:
      - 'v*'

jobs:
  changelog:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '20'

      - name: Install AI Changelog Generator
        run: npm install -g @entro314labs/ai-changelog-generator

      - name: Generate Changelog
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          AI_PROVIDER: openai
        run: |
          ai-changelog generate --output CHANGELOG.md

      - name: Commit Changelog
        run: |
          git config user.name "GitHub Actions"
          git config user.email "actions@github.com"
          git add CHANGELOG.md
          git commit -m "docs: update changelog for ${{ github.ref_name }}"
          git push
```

**Extension Configuration**:

```json
{
  "aiChangelog.useSystemEnvironmentVariables": true
}
```

**Result**: Extension reads `OPENAI_API_KEY` from GitHub Actions secrets.

---

## Example 4: Docker Development Environment

**Scenario**: Running VS Code in a Docker container with credentials passed via environment variables.

**Dockerfile**:

```dockerfile
FROM mcr.microsoft.com/vscode/devcontainers/typescript-node:20

# Install extension dependencies
RUN npm install -g @entro314labs/ai-changelog-generator

# Environment variables will be set at runtime
ENV AI_PROVIDER=openai
```

**docker-compose.yml**:

```yaml
version: '3.8'
services:
  vscode:
    build: .
    volumes:
      - .:/workspace
      - vscode-extensions:/root/.vscode-server/extensions
    environment:
      - OPENAI_API_KEY=${OPENAI_API_KEY}
      - ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}
    env_file:
      - .env.docker
```

**.env.docker** (add to .gitignore):

```bash
OPENAI_API_KEY=sk-proj-...
ANTHROPIC_API_KEY=sk-ant-...
```

**VS Code Settings**:

```json
{
  "aiChangelog.useSystemEnvironmentVariables": true
}
```

**Run**:

```bash
docker-compose up -d
code --folder-uri vscode-remote://attached-container+...
```

---

## Example 5: Team Development with Shared Config Template

**Scenario**: Team project where each developer has their own API keys.

**Repository structure**:

```tree
project/
├── .env.example          # Template (committed)
├── .env.local            # Actual keys (gitignored)
├── .gitignore
└── .vscode/
    └── settings.json     # Team settings (committed)
```

**.env.example** (committed to git):

```bash
# AI Changelog Generator Configuration
# Copy this file to .env.local and add your API keys

# Choose your provider: openai, anthropic, azure, google
AI_PROVIDER=openai

# OpenAI Configuration
OPENAI_API_KEY="your-openai-key-here"

# Anthropic Configuration (optional)
# ANTHROPIC_API_KEY="your-anthropic-key-here"

# Azure OpenAI Configuration (optional)
# AZURE_OPENAI_KEY="your-azure-key-here"
# AZURE_OPENAI_ENDPOINT="https://your-resource.openai.azure.com"
# AZURE_OPENAI_DEPLOYMENT_NAME="gpt-4"
```

**.gitignore**:

```
.env.local
.env
*.env
!.env.example
```

**.vscode/settings.json** (committed):

```json
{
  "aiChangelog.storageMode": "env",
  "aiChangelog.envFilePath": ".env.local",
  "aiChangelog.provider": "openai",
  "aiChangelog.conventionalCommits.enabled": true
}
```

**Setup instructions for new team members**:

```bash
# Clone repo
git clone https://github.com/company/project.git
cd project

# Setup credentials
cp .env.example .env.local
# Edit .env.local and add your API keys
nano .env.local

# Open in VS Code
code .
```

---

## Example 6: Multi-Provider Setup with Fallbacks

**Scenario**: Use different providers for different purposes, with automatic fallback.

**Global config**:

```bash
# ~/.config/ai-changelog/.env
# Primary provider for commits
OPENAI_API_KEY="sk-proj-..."

# Fallback for when OpenAI is down
ANTHROPIC_API_KEY="sk-ant-..."

# Enterprise provider for production releases
AZURE_OPENAI_KEY="..."
AZURE_OPENAI_ENDPOINT="https://prod.openai.azure.com"
AZURE_OPENAI_DEPLOYMENT_NAME="gpt-4"
```

**Development project** (.env.local):

```bash
AI_PROVIDER=openai
```

**Production project** (.env.local):

```bash
AI_PROVIDER=azure
```

**VS Code Settings**:

```json
{
  "aiChangelog.useGlobalEnvironmentFiles": true,
  "aiChangelog.storageMode": "env"
}
```

---

## Example 7: Secure Personal Setup with Secret Storage

**Scenario**: Individual developer who wants maximum security.

**Setup**:

1. Open VS Code
2. Open Command Palette (Cmd/Ctrl+Shift+P)
3. Run: `AI Changelog: Configure AI Provider`
4. Select provider (e.g., OpenAI)
5. Enter API key when prompted
6. Key is stored in macOS Keychain/Windows Credential Vault

**VS Code Settings**:

```json
{
  "aiChangelog.storageMode": "secrets",
  "aiChangelog.provider": "openai"
}
```

**Verify**:

- macOS: Open "Keychain Access" app → Search "Code Safe Storage"
- Windows: Open "Credential Manager" → Windows Credentials
- Linux: Use `secret-tool` or `seahorse`

---

## Example 8: Mixed Environment (System + Global + Workspace)

**Scenario**: Complex setup using all three sources with clear priority.

**System environment** (lowest priority):

```bash
# ~/.zshrc
export OPENAI_API_KEY="sk-proj-system-fallback..."
export OLLAMA_HOST="http://localhost:11434"
```

**Global .env** (medium priority):

```bash
# ~/.config/ai-changelog/.env
OPENAI_API_KEY="sk-proj-global-default..."
ANTHROPIC_API_KEY="sk-ant-global..."
```

**Workspace .env.local** (highest priority):

```bash
# /path/to/special-project/.env.local
OPENAI_API_KEY="sk-proj-project-specific..."
```

**Result**:

- Special project uses: `sk-proj-project-specific...`
- Other projects use: `sk-proj-global-default...`
- If global file is deleted: Falls back to `sk-proj-system-fallback...`
- Anthropic key comes from global config
- Ollama host comes from system environment

**Check with diagnostics**:

```
Command Palette → AI Changelog: Show Environment Diagnostics
```

---

## Example 9: Windows PowerShell Setup

**Scenario**: Windows user setting up system environment variables.

**PowerShell (Run as Administrator)**:

```powershell
# Set user-level environment variables
[System.Environment]::SetEnvironmentVariable('OPENAI_API_KEY', 'sk-proj-...', 'User')
[System.Environment]::SetEnvironmentVariable('AI_PROVIDER', 'openai', 'User')

# Verify
[System.Environment]::GetEnvironmentVariable('OPENAI_API_KEY', 'User')

# Restart VS Code to pick up changes
```

**Or use GUI**:

1. Windows Key → "Environment Variables"
2. User variables → New
3. Variable name: `OPENAI_API_KEY`
4. Variable value: `sk-proj-...`
5. OK → Restart VS Code

---

## Example 10: Debugging Configuration Issues

**Scenario**: Keys not being detected, need to troubleshoot.

**Steps**:

1. **Run diagnostics**:

   ```
   Command Palette → AI Changelog: Show Environment Diagnostics
   ```

2. **Check output**:

   ```
   ## System Environment Variables (process.env)
   No system environment variables found.

   ## Global .env Files
   Checked paths:
     ✗ /Users/username/.env
     ✓ /Users/username/.config/ai-changelog/.env

   Found 2 variable(s):
     - OPENAI_API_KEY: sk-proj-...xyz
     - ANTHROPIC_API_KEY: sk-ant-...abc
   ```

3. **Verify settings**:

   ```json
   {
     "aiChangelog.useSystemEnvironmentVariables": true,
     "aiChangelog.useGlobalEnvironmentFiles": true,
     "aiChangelog.globalEnvFilePath": "~/.config/ai-changelog/.env"
   }
   ```

4. **Test connection**:

   ```
   Command Palette → AI Changelog: Test Connection
   ```

5. **Check file permissions**:

   ```bash
   ls -la ~/.config/ai-changelog/.env
   # Should show: -rw------- (600)

   # Fix if needed:
   chmod 600 ~/.config/ai-changelog/.env
   ```

---

## Quick Reference

| Method         | Security   | Scope        | Best For             |
| -------------- | ---------- | ------------ | -------------------- |
| Secret Storage | ⭐⭐⭐⭐⭐ | Per-user     | Personal development |
| Workspace .env | ⭐⭐⭐⭐   | Per-project  | Team projects        |
| Global .env    | ⭐⭐⭐     | All projects | Multi-workspace      |
| System env     | ⭐⭐⭐     | System-wide  | CI/CD, Docker        |
| Settings       | ⭐         | Synced       | Non-secrets only     |

## Common Commands

```bash
# Show diagnostics
Command Palette → AI Changelog: Show Environment Diagnostics

# Detect environment variables
Command Palette → AI Changelog: Detect Environment Variables

# Test connection
Command Palette → AI Changelog: Test Connection

# Configure provider
Command Palette → AI Changelog: Configure AI Provider

# Show status
Command Palette → AI Changelog: Show Status
```
