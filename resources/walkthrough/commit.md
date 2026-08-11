# Generate Smart Commit Messages

AI Changelog Generator analyzes your code changes and creates meaningful commit messages following the Conventional Commits specification.

## How It Works

1. **Make Changes**: Edit your files as usual
2. **Stage Changes**: Stage files in the Source Control view
3. **Generate Message**: Click the AI Changelog icon in the SCM toolbar or use:
   - Keyboard: `Ctrl+Shift+G C` (Mac: `Cmd+Shift+G C`)
   - Command Palette: "AI Changelog: Generate Commit Message"

## Conventional Commits Format

Generated messages follow this pattern:

```
<type>(<scope>): <subject>

<body>

<footer>
```

**Example:**

```
feat(auth): add OAuth2 authentication

Implement OAuth2 flow with Google and GitHub providers.
Includes token refresh and secure storage.

Closes #123
```

## Smart Features

- **Branch Intelligence**: Automatically detects ticket numbers and commit types from branch names
- **Diff Analysis**: Understands what changed and why
- **Context-Aware**: Considers merge commits, file moves, and complex changes
- **Validation**: Ensures messages follow conventional commit standards

## Quick Access

Find the **AI Changelog** button in your Source Control view title bar for instant access!
