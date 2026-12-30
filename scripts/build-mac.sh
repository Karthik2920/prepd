#!/bin/sh
# Builds Prepd.app and the .dmg people download. It's put together outside the project, because macOS adds
# Finder tags to files on the Desktop and then refuses to sign them. The result lands in dist/.
set -e
cd "$(dirname "$0")/.."
OUT="$HOME/Library/Caches/prepd-build"
rm -rf "$OUT"
node scripts/vendor.js
npx electron-builder --mac --config.directories.output="$OUT" "$@"
mkdir -p dist
cp "$OUT"/*.dmg dist/ 2>/dev/null || true
