#!/bin/sh
# Turns build/icon.png-sized pictures in $1 into build/icon.icns (macOS only).
set -e
T=$(mktemp -d)/icon.iconset; mkdir "$T"
for s in 16 32 128 256 512; do cp "$1/$s.png" "$T/icon_${s}x${s}.png"; cp "$1/$((s*2)).png" "$T/icon_${s}x${s}@2x.png"; done
iconutil -c icns "$T" -o build/icon.icns
