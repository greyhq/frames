#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$DESKTOP_DIR/.." && pwd)"
ELECTRON_APP="$REPO_ROOT/node_modules/electron/dist/Electron.app"
APP_DIR="$REPO_ROOT/dist/Frames.app"
ICON_BUNDLE="$REPO_ROOT/assets/AppIcon.icon"
STANDALONE="${FRAMES_STANDALONE:-0}"

APP_VERSION="$(node -p "require('$REPO_ROOT/package.json').version")"
GITHUB_REPO="$(node -p "const p = require('$REPO_ROOT/package.json'); (typeof p.repository === 'string' ? p.repository : p.repository?.url || '')")"

if [ ! -d "$ELECTRON_APP" ]; then
  echo "Installing Electron runtime binary…"
  node "$REPO_ROOT/node_modules/electron/install.js"
fi

echo "Packaging Frames.app v$APP_VERSION (Electron + Chromium/Skia, standalone=$STANDALONE)…"
rm -rf "$APP_DIR"
mkdir -p "$REPO_ROOT/dist"
cp -R "$ELECTRON_APP" "$APP_DIR"

mv "$APP_DIR/Contents/MacOS/Electron" "$APP_DIR/Contents/MacOS/Frames"

APP_RES="$APP_DIR/Contents/Resources/app"
APP_BIN_DIR="$APP_DIR/Contents/Resources/bin"
rm -rf "$APP_DIR/Contents/Resources/default_app.asar" "$APP_RES"
mkdir -p "$APP_RES" "$APP_BIN_DIR"
cp "$DESKTOP_DIR/main.mjs" "$APP_RES/main.mjs"
cp "$DESKTOP_DIR/preload.cjs" "$APP_RES/preload.cjs"
cp -R "$DESKTOP_DIR/lib" "$APP_RES/lib"
cp -R "$DESKTOP_DIR/modes" "$APP_RES/modes"

# Compile in-process Vite runtime & CLI entry to plain ESM (runs on Electron's bundled Node 24 — zero Bun required at runtime!)
bun build "$REPO_ROOT/engine/runtime.ts" \
  --outfile="$APP_RES/engine-runtime.mjs" \
  --target=node \
  --format=esm \
  --packages=external >/dev/null

bun build "$REPO_ROOT/engine/cli.ts" \
  --outfile="$APP_RES/cli-entry.mjs" \
  --target=node \
  --format=esm \
  --packages=external >/dev/null

cp "$SCRIPT_DIR/frames-cli.sh" "$APP_BIN_DIR/frames"
chmod +x "$APP_BIN_DIR/frames"

if [ "$STANDALONE" = "1" ]; then
  echo "Bundling standalone engine + runtime dependencies into Frames.app…"
  cp -R "$REPO_ROOT/engine" "$APP_RES/engine"
  rm -rf "$APP_RES/engine/__tests__"
  cp "$REPO_ROOT/package.json" "$APP_RES/package.json"
  node -e '
    const fs = require("node:fs");
    const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    pkg.main = "main.mjs";
    delete pkg.devDependencies;
    fs.writeFileSync(process.argv[1], JSON.stringify(pkg, null, 2) + "\n");
  ' "$APP_RES/package.json"
  (cd "$APP_RES" && bun install --production --no-save >/dev/null 2>&1 || bun install --production >/dev/null)
else
  printf '%s\n' "$REPO_ROOT" > "$APP_RES/repo-root.txt"
  ln -s "$REPO_ROOT/node_modules" "$APP_RES/node_modules"
  node -e '
    const fs = require("node:fs");
    const src = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const out = {
      name: "frames-desktop",
      version: src.version,
      type: "module",
      main: "main.mjs",
      ...(src.repository ? { repository: src.repository } : {}),
    };
    fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 2) + "\n");
  ' "$REPO_ROOT/package.json" "$APP_RES/package.json"
fi

if [ -d "$ICON_BUNDLE" ]; then
  echo "Compiling Liquid Glass AppIcon.icon via actool…"
  ICON_STAGE="$REPO_ROOT/dist/.icon-stage"
  rm -rf "$ICON_STAGE"
  mkdir -p "$ICON_STAGE"
  if actool "$ICON_BUNDLE" \
    --compile "$ICON_STAGE" \
    --output-format human-readable-text \
    --notices --warnings --errors \
    --output-partial-info-plist "$REPO_ROOT/dist/icon-info.plist" \
    --app-icon AppIcon \
    --include-all-app-icons \
    --enable-on-demand-resources NO \
    --development-region en \
    --target-device mac \
    --minimum-deployment-target 26.0 \
    --platform macosx >/dev/null 2>&1 && [ -f "$ICON_STAGE/AppIcon.icns" ]; then
    cp -f "$ICON_STAGE"/* "$APP_DIR/Contents/Resources/"
  elif [ -f "$REPO_ROOT/assets/icon.png" ]; then
    # fallback needed because GitHub Actions macos-15 runners ship Xcode 16 without macOS 26 .icon support; without it CI packaging fails
    echo "actool lacks macOS 26 .icon support on this runner; generating AppIcon.icns from assets/icon.png…"
    ICONSET="$ICON_STAGE/AppIcon.iconset"
    mkdir -p "$ICONSET"
    for sz in 16 32 128 256 512; do
      sips -z "$sz" "$sz" "$REPO_ROOT/assets/icon.png" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
      sz2=$((sz * 2))
      sips -z "$sz2" "$sz2" "$REPO_ROOT/assets/icon.png" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
    done
    iconutil -c icns "$ICONSET" -o "$APP_DIR/Contents/Resources/AppIcon.icns"
  fi
  rm -rf "$ICON_STAGE" "$REPO_ROOT/dist/icon-info.plist"
fi

PLIST="$APP_DIR/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable Frames" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Frames" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName Frames" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier app.frames.desktop" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $APP_VERSION" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile AppIcon" "$PLIST"
/usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleIconName string AppIcon" "$PLIST"

if [ -n "${APPLE_CODESIGN_IDENTITY:-}" ]; then
  codesign --force --deep --options runtime --timestamp --sign "$APPLE_CODESIGN_IDENTITY" "$APP_DIR"
else
  codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true
fi

echo "Built $APP_DIR (v$APP_VERSION${GITHUB_REPO:+, repo=$GITHUB_REPO})"
