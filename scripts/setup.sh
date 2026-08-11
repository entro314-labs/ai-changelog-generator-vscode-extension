#!/bin/bash
# Setup script for VS Code Extension development

set -e

echo "🚀 AI Changelog Generator - VS Code Extension Setup"
echo ""

# Check Node.js version
NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 24 ]; then
    echo "❌ Node.js 24.19.0 or higher required (found: $(node -v))"
    exit 1
fi

# Check pnpm
if ! command -v pnpm &> /dev/null; then
    echo "❌ pnpm not found. Install with: npm install -g pnpm"
    exit 1
fi

echo "✅ Node.js: $(node -v)"
echo "✅ pnpm: $(pnpm -v)"
echo ""

# Install dependencies
echo "📦 Installing dependencies..."
pnpm install

# Compile TypeScript
echo "🔨 Compiling TypeScript..."
pnpm run compile

# Verify build
if [ ! -f "out/extension.js" ]; then
    echo "❌ Build failed - out/extension.js not found"
    exit 1
fi

echo ""
echo "✅ Setup complete!"
echo ""
echo "🎯 Next steps:"
echo "  1. Press F5 in VS Code to launch Extension Host"
echo "  2. Open a git repository in the Extension Host window"
echo "  3. Look for 'AI Changelog' icon in the Activity Bar"
echo "  4. Run command: 'AI Changelog: Configure AI Provider'"
echo ""
echo "📖 Documentation:"
echo "  - User Guide: README.md"
echo "  - Developer Guide: DEVELOPMENT.md"
echo "  - Implementation: IMPLEMENTATION_SUMMARY.md"
echo ""
echo "💡 Development tips:"
echo "  - Use 'pnpm run watch' for auto-compile on save"
echo "  - Reload Extension Host with Cmd/Ctrl+R after changes"
echo "  - Check Debug Console for logs and errors"
echo ""
