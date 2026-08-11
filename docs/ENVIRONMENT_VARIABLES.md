# Environment Variable Configuration Guide

The AI Changelog Generator extension supports multiple methods for loading API keys and configuration, providing flexibility for different use cases.

## Overview

The extension can load credentials from these sources:

1. **VS Code Secret Storage** (macOS Keychain/Windows Credential Vault/Linux Secret Service)
2. **OS-native keychain or credential vault**
3. **Encrypted AI Changelog config storage**
4. **Workspace .env files** (project-specific)
5. **Global .env files** (user home directory)
6. **System environment variables** (process.env)

VS Code settings contain non-sensitive preferences only. API keys are not read from or written to settings.

## Priority Order

When the same variable is defined in multiple locations, the extension uses this priority (highest to lowest):

```
Workspace .env > Global .env > System Environment Variables
```

This allows you to:

- Set global defaults in your home directory
- Override them per-workspace
- Use system environment variables as a fallback (e.g., in CI/CD)

## Configuration Methods

### 1. VS Code Secret Storage (Recommended)

**Best for**: Individual developers, maximum security

**How it works**:

- Credentials stored in OS-native secure storage
- macOS: Keychain Access (encrypted with "Code Safe Storage" key)
- Windows: Windows Credential Vault
- Linux: Secret Service API/libsecret
- Double-encrypted by VS Code before storing

**Setup**:

```json
// settings.json
{
  "aiChangelog.storageMode": "secrets"
}
```

Then use the extension's UI to enter your API keys securely.

### 2. Workspace .env Files

**Best for**: Project-specific credentials, team development

**Locations checked** (in order):

1. Custom path from `aiChangelog.envFilePath` setting
2. `.env.local` (default)
3. `.env`

**Setup**:

```json
// settings.json
{
  "aiChangelog.storageMode": "env",
  "aiChangelog.envFilePath": ".env.local"
}
```

```bash
# .env.local
OPENAI_API_KEY="sk-..."
ANTHROPIC_API_KEY="sk-ant-..."
AZURE_OPENAI_KEY="..."
AZURE_OPENAI_ENDPOINT="https://..."
AZURE_OPENAI_DEPLOYMENT_NAME="gpt-4"
```

**Important**: Add `.env.local` to your `.gitignore`!

### 3. Global .env Files (NEW)

**Best for**: Multi-workspace setups, personal default credentials

**Default locations**:

**macOS/Linux**:

- `~/.env`
- `~/.config/ai-changelog/.env`
- `~/.config/ai-changelog/.env.local`
- `~/.ai-changelog.env`

**Windows**:

- `%USERPROFILE%\.env`
- `%APPDATA%\ai-changelog\.env`
- `%APPDATA%\ai-changelog\.env.local`
- `%USERPROFILE%\.ai-changelog.env`

**Setup**:

```json
// settings.json
{
  "aiChangelog.useGlobalEnvironmentFiles": true,
  "aiChangelog.globalEnvFilePath": "~/.config/ai-changelog/.env" // optional custom path
}
```

```bash
# Create global config
mkdir -p ~/.config/ai-changelog
cat > ~/.config/ai-changelog/.env << EOF
OPENAI_API_KEY="sk-..."
ANTHROPIC_API_KEY="sk-ant-..."
EOF
chmod 600 ~/.config/ai-changelog/.env
```

### 4. System Environment Variables (NEW)

**Best for**: CI/CD pipelines, server environments, Docker containers

**How it works**: Reads from `process.env` in the Node.js runtime

**Setup**:

```json
// settings.json
{
  "aiChangelog.useSystemEnvironmentVariables": true
}
```

**macOS/Linux**:

```bash
# ~/.zshrc or ~/.bashrc
export OPENAI_API_KEY="sk-..."
export ANTHROPIC_API_KEY="sk-ant-..."
```

**Windows PowerShell**:

```powershell
[System.Environment]::SetEnvironmentVariable('OPENAI_API_KEY', 'sk-...', 'User')
```

**Docker**:

```dockerfile
ENV OPENAI_API_KEY="sk-..."
ENV ANTHROPIC_API_KEY="sk-ant-..."
```

**Note**: VS Code must be restarted to pick up new system environment variables.

### 5. Encrypted Config and OS Keychain

Select `"config"` to use the encrypted AI Changelog credential file, or `"keychain"` to use the OS-native credential store. VS Code settings store only the selected mode, never the credential value.

## Supported Environment Variables

The extension recognizes these variables:

### Provider Selection

- `AI_PROVIDER` - Which provider to use (openai, anthropic, azure, google, etc.)

### OpenAI

- `OPENAI_API_KEY` - OpenAI API key

### Anthropic (Claude)

- `ANTHROPIC_API_KEY` - Anthropic API key

### AWS Bedrock

- `AWS_ACCESS_KEY_ID` - AWS access key ID
- `AWS_SECRET_ACCESS_KEY` - AWS secret access key
- `AWS_SESSION_TOKEN` - Session token for temporary credentials
- `AWS_REGION` or `AWS_DEFAULT_REGION` - Bedrock region
- `AWS_PROFILE` - Optional profile for the standard AWS credential chain

The access key and secret are a single logical credential. Secure storage writes and reads them together; a lone access key is not treated as configured.

### Azure OpenAI

- `AZURE_OPENAI_KEY` - Azure OpenAI key
- `AZURE_OPENAI_ENDPOINT` - Azure resource endpoint URL. The runtime derives `/openai/v1/` automatically.
- `AZURE_OPENAI_DEPLOYMENT_NAME` - Deployment name
- `AZURE_USE_AD_AUTH` - Use Azure AD authentication

### Google AI

- `GOOGLE_API_KEY` - Google AI Studio API key

### Google Vertex AI

- `VERTEX_PROJECT_ID` - GCP project ID
- `VERTEX_LOCATION` - Region (e.g., us-central1)
- `GOOGLE_APPLICATION_CREDENTIALS` - Path to service account JSON

### AWS Bedrock

- `AWS_ACCESS_KEY_ID` - AWS access key
- `AWS_SECRET_ACCESS_KEY` - AWS secret key

### Hugging Face

- `HUGGINGFACE_API_KEY` - Hugging Face API token

### Local Models

- `OLLAMA_HOST` - Ollama server URL (default: http://localhost:11434)
- `OLLAMA_MODEL` - Ollama model name
- `LMSTUDIO_BASE_URL` - LM Studio API URL (default: http://localhost:1234)

## Configuration Settings

### Enable/Disable Sources

```json
{
  // Enable system environment variables (process.env)
  "aiChangelog.useSystemEnvironmentVariables": true,

  // Enable global .env files
  "aiChangelog.useGlobalEnvironmentFiles": true,

  // Custom global .env file path (supports ~ for home)
  "aiChangelog.globalEnvFilePath": "~/.config/ai-changelog/.env",

  // Workspace .env file path (relative to workspace root)
  "aiChangelog.envFilePath": ".env.local"
}
```

## Diagnostics

Use the built-in diagnostic command to troubleshoot credential loading:

**Command Palette**: `AI Changelog: Show Environment Diagnostics`

This shows:

- System environment variables found
- Global .env file paths checked and found
- Workspace .env variables
- Final merged configuration with sources
- Current configuration settings

Example output:

```
# Environment Variable Diagnostics

## System Environment Variables (process.env)
Found 2 variable(s):
  - OPENAI_API_KEY: sk-proj-...xyz (from system)
  - ANTHROPIC_API_KEY: sk-ant-a...ABC (from system)

## Global .env Files
Checked paths:
  ✓ /Users/username/.config/ai-changelog/.env
  ✗ /Users/username/.env
  ✗ /Users/username/.ai-changelog.env

Found 1 variable(s):
  - AZURE_OPENAI_KEY: abc12345...6789 (from global)

## Workspace .env Files
Found 2 variable(s):
  - OPENAI_API_KEY: sk-proj-...def (from workspace)
  - GOOGLE_API_KEY: AIzaSyC...123 (from workspace)

## Final Merged Configuration
Priority: Workspace > Global > System

Total 3 variable(s) available:
  - OPENAI_API_KEY: sk-proj-...def (from workspace)
  - ANTHROPIC_API_KEY: sk-ant-a...ABC (from system)
  - AZURE_OPENAI_KEY: abc12345...6789 (from global)
```

## Use Cases

### Personal Development

```json
{
  "aiChangelog.storageMode": "secrets"
}
```

Use VS Code Secret Storage for maximum security.

### Team Project

```bash
# .env.local (add to .gitignore)
OPENAI_API_KEY="sk-..."
```

```json
{
  "aiChangelog.storageMode": "env"
}
```

### Multi-Workspace Developer

```bash
# ~/.config/ai-changelog/.env
OPENAI_API_KEY="sk-..."
ANTHROPIC_API_KEY="sk-ant-..."
```

```json
{
  "aiChangelog.useGlobalEnvironmentFiles": true
}
```

### CI/CD Pipeline

```yaml
# .github/workflows/changelog.yml
env:
  OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

```json
{
  "aiChangelog.useSystemEnvironmentVariables": true
}
```

### Docker Container

```dockerfile
ENV OPENAI_API_KEY="sk-..."
ENV AI_PROVIDER="openai"
```

## Security Best Practices

1. **Never commit credentials**: Add `.env*` to `.gitignore`
2. **Use Secret Storage for personal use**: Most secure option
3. **Restrict file permissions**: `chmod 600 ~/.config/ai-changelog/.env`
4. **Use environment variables in CI/CD**: Leverage platform secret management
5. **Avoid Settings storage**: Plain text, synced, visible
6. **Rotate keys regularly**: Especially if exposed
7. **Use separate keys per environment**: Dev, staging, production

## Troubleshooting

### Keys not detected

1. Run `AI Changelog: Show Environment Diagnostics`
2. Check configuration settings are enabled
3. Verify file paths and permissions
4. Restart VS Code after setting system environment variables

### Wrong key being used

Check priority order: Workspace > Global > System
Use diagnostics to see which source is winning.

### Permission errors

```bash
chmod 600 ~/.config/ai-changelog/.env
```

### VS Code not picking up system env vars

Restart VS Code completely (not just reload window).

## Migration Guide

### From settings.json to Secret Storage

1. Note your current API keys from settings
2. Change `storageMode` to `"secrets"`
3. Use extension UI to re-enter keys
4. Remove keys from settings.json

### From workspace .env to global .env

1. Copy keys from workspace `.env.local`
2. Create `~/.config/ai-changelog/.env`
3. Paste keys there
4. Enable `useGlobalEnvironmentFiles`
5. Optionally remove workspace `.env.local`

## Additional Resources

- [VS Code Secret Storage API](https://code.visualstudio.com/api/references/vscode-api#SecretStorage)
- [Environment Variables Best Practices](https://12factor.net/config)
- [Extension Documentation](../README.md)
