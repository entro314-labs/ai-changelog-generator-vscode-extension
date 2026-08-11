#!/bin/bash
# Test the packaged extension

set -e

PACKAGE_VERSION=$(node -p "require('./package.json').version")
VSIX_FILE="ai-changelog-generator-extension-${PACKAGE_VERSION}.vsix"

echo "🧪 Testing VS Code Extension"
echo ""

if [ ! -f "$VSIX_FILE" ]; then
    echo "❌ VSIX file not found: $VSIX_FILE"
    echo "Run: pnpm run package:vsix"
    exit 1
fi

echo "✅ Package found: $VSIX_FILE ($(du -h "$VSIX_FILE" | cut -f1))"
echo ""

# Extract and inspect contents
echo "📦 Package contents:"
unzip -l "$VSIX_FILE" | grep "extension/" | head -20
echo ""

echo "✅ Package created successfully!"
echo ""
echo "🚀 To install manually:"
echo "  1. Open VS Code"
echo "  2. Press Cmd+Shift+P (Mac) or Ctrl+Shift+P (Win/Linux)"
echo "  3. Type: 'Extensions: Install from VSIX'"
echo "  4. Select: $(pwd)/$VSIX_FILE"
echo ""
echo "Or use command line:"
echo "  /Applications/Visual\\ Studio\\ Code.app/Contents/Resources/app/bin/code --install-extension $VSIX_FILE --force"
echo ""
echo "🔍 To test in development mode instead:"
echo "  Press F5 in VS Code to launch Extension Development Host"
echo ""
