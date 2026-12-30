#!/usr/bin/env bash
set -euo pipefail

REPO="${FRAMES_REPO:-greyhq/frames}"
ARCH="$(uname -m)"
if [ "$ARCH" != "arm64" ]; then
  ARCH="x64"
fi

API_URL="https://api.github.com/repos/${REPO}/releases/latest"
echo "Fetching latest Frames release from ${REPO}…"
RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL")"

read -r VERSION ASSET_NAME DOWNLOAD_URL CHECKSUMS_URL < <(
  RELEASE_JSON="$RELEASE_JSON" ARCH="$ARCH" python3 - <<'PY'
import json, os, sys
rel = json.loads(os.environ["RELEASE_JSON"])
arch = os.environ["ARCH"]
tokens = ["arm64", "aarch64"] if arch == "arm64" else ["x64", "x86_64"]
assets = rel.get("assets", [])
zips = [a for a in assets if a.get("name", "").endswith(".zip")]
match = next((a for a in zips if any(t in a["name"].lower() for t in tokens)), None)
if not match:
    sys.stderr.write(f"No macOS {arch} zip asset found in latest release.\n")
    sys.exit(1)
sums = next((a for a in assets if a.get("name") == "SHA256SUMS.txt"), None)
version = str(rel.get("tag_name") or rel.get("name") or "").lstrip("v")
print(version, match["name"], match["browser_download_url"], sums["browser_download_url"] if sums else "")
PY
)

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/frames-install.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

ZIP_PATH="$WORK_DIR/$ASSET_NAME"
echo "Downloading Frames v${VERSION} (${ASSET_NAME})…"
curl -fL --progress-bar "$DOWNLOAD_URL" -o "$ZIP_PATH"

if [ -n "${CHECKSUMS_URL:-}" ]; then
  SUMS_PATH="$WORK_DIR/SHA256SUMS.txt"
  curl -fsSL "$CHECKSUMS_URL" -o "$SUMS_PATH"
  EXPECTED="$(awk -v name="$ASSET_NAME" '$2 == name || $2 ~ ("/" name "$") { print $1; exit }' "$SUMS_PATH")"
  if [ -n "$EXPECTED" ]; then
    ACTUAL="$(shasum -a 256 "$ZIP_PATH" | awk '{ print $1 }')"
    if [ "$ACTUAL" != "$EXPECTED" ]; then
      echo "Error: SHA-256 mismatch for ${ASSET_NAME} (expected ${EXPECTED}, got ${ACTUAL})" >&2
      exit 1
    fi
    echo "Verified SHA-256 checksum."
  fi
fi

UNPACK_DIR="$WORK_DIR/unpacked"
mkdir -p "$UNPACK_DIR"
ditto -xk "$ZIP_PATH" "$UNPACK_DIR"

if [ -w "/Applications" ]; then
  TARGET_APP="/Applications/Frames.app"
else
  mkdir -p "$HOME/Applications"
  TARGET_APP="$HOME/Applications/Frames.app"
fi

rm -rf "$TARGET_APP"
mv "$UNPACK_DIR/Frames.app" "$TARGET_APP"
xattr -cr "$TARGET_APP" 2>/dev/null || true

CLI_SOURCE="$TARGET_APP/Contents/Resources/bin/frames"
CLI_TARGET=""
for dir in "/usr/local/bin" "/opt/homebrew/bin" "$HOME/.local/bin"; do
  if [ "$dir" = "$HOME/.local/bin" ]; then
    mkdir -p "$dir"
  fi
  if [ -d "$dir" ] && [ -w "$dir" ]; then
    ln -sf "$CLI_SOURCE" "$dir/frames"
    CLI_TARGET="$dir/frames"
    break
  fi
done

echo ""
echo "Installed Frames v${VERSION} to ${TARGET_APP}"
if [ -n "$CLI_TARGET" ]; then
  echo "Linked CLI command at ${CLI_TARGET}"
  echo "Run: frames /path/to/your/project"
else
  echo "Open ${TARGET_APP} and click Frames -> Install 'frames' Command in PATH…"
fi
