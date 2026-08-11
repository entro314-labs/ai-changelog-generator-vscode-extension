# Generate Release Notes & Changelogs

Create professional release notes automatically from your commit history with semantic versioning support.

## How It Works

1. **Open Release Manager**: Click the "Release Manager" view in the AI Changelog sidebar
2. **Select Range**: Choose commits to include (by version, date, or commit range)
3. **Generate**: Click "Generate Release" or use `Ctrl+Shift+G L` (Mac: `Cmd+Shift+G L`)

## Features

### Semantic Versioning

Automatically determines version bump based on commit types:

- `feat:` → Minor version (1.0.0 → 1.1.0)
- `fix:` → Patch version (1.0.0 → 1.0.1)
- `BREAKING CHANGE:` → Major version (1.0.0 → 2.0.0)

### Smart Organization

Changelogs are organized by type:

- ✨ Features
- 🐛 Bug Fixes
- 📚 Documentation
- 🔧 Configuration
- ⚡ Performance
- 🎨 Code Style
- ♻️ Refactoring
- ✅ Tests

### Output Formats

- **Markdown**: Human-readable changelog files
- **JSON**: Structured data for automation

## Best Practices

- Follow Conventional Commits for best results
- Tag your releases in Git
- Include breaking change notices in commit footers
- Use descriptive commit bodies for context

## Example Output

```markdown
# v1.2.0 (2026-01-10)

## ✨ Features

- **auth**: Add OAuth2 authentication (#123)
- **api**: Implement rate limiting middleware (#124)

## 🐛 Bug Fixes

- **ui**: Fix button alignment on mobile (#125)

## 📚 Documentation

- Update API documentation with new endpoints
```
