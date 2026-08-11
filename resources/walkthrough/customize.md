# Customize Your Experience

Tailor AI Changelog Generator to match your workflow and preferences.

## Key Settings

### AI Behavior

- **Temperature** (0.0-1.0): Control creativity vs consistency
  - `0.1-0.3`: Consistent, focused output (recommended)
  - `0.4-0.7`: Balanced creativity
  - `0.8-1.0`: More varied, creative responses

- **Analysis Mode**:
  - `standard`: Fast analysis for typical commits
  - `detailed`: Deep analysis for complex changes
  - `enterprise`: Maximum context and detail

### Conventional Commits

- **Strict Validation**: Enforce conventional commit format
- **Required Scope**: Make scope mandatory in commit messages
- **Custom Scopes**: Define allowed scopes (e.g., `api`, `ui`, `docs`)
- **Branch Intelligence**: Auto-detect commit type from branch name

### Model Selection

- **Model Override**: Specify exact model (e.g., `gpt-5.2`, `claude-opus-4-5-20251124`)
- **Provider-Specific Settings**: Configure Azure endpoints, Ollama hosts, etc.

## Quick Settings Access

Press `Ctrl+Shift+G S` (Mac: `Cmd+Shift+G S`) to open settings configuration.

## Tips

- Lower temperature = more consistent commit messages
- Enable strict validation for team consistency
- Use branch intelligence with feature branches like `feat/ABC-123-new-feature`
