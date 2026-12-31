#!/usr/bin/env bash
set -euo pipefail

SOURCE="${BASH_SOURCE[0]}"
while [ -h "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  [[ "$SOURCE" != /* ]] && SOURCE="$DIR/$SOURCE"
done
BIN_DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
APP_PATH="$(cd "$BIN_DIR/../../.." && pwd)"
APP_BIN="$APP_PATH/Contents/MacOS/Frames"
CLI_ENTRY="$APP_PATH/Contents/Resources/app/cli-entry.mjs"

# Strip caller NODE_OPTIONS so packaged Electron never prints "Most NODE_OPTIONs are not supported".
unset NODE_OPTIONS

json_esc() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  printf '%s' "$s"
}

try_warm_socket() {
  local action="$1"
  shift
  local project_dir="" page_id="" frame_id="" block_id="" selector="" pad="16" theme="light" scale="" out_path=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --project) project_dir="${2:-}"; shift 2 ;;
      --page) page_id="${2:-}"; shift 2 ;;
      --frame) frame_id="${2:-}"; shift 2 ;;
      --block) block_id="${2:-}"; shift 2 ;;
      --selector) selector="${2:-}"; shift 2 ;;
      --pad) pad="${2:-16}"; shift 2 ;;
      --theme) theme="${2:-light}"; shift 2 ;;
      --scale) scale="${2:-}"; shift 2 ;;
      --output|-o) out_path="${2:-}"; shift 2 ;;
      -*) shift ;;
      *) if [ -z "$project_dir" ]; then project_dir="$1"; fi; shift ;;
    esac
  done

  if [ -z "$project_dir" ]; then
    project_dir="${FRAMES_PROJECT_DIR:-.}"
  fi
  [ -d "$project_dir" ] || return 1
  local abs_proj
  abs_proj="$(cd "$project_dir" && pwd -P)"
  local hash
  hash="$(printf '%s' "$abs_proj" | shasum -a 1 | awk '{print substr($1,1,12)}')"
  local sock="/tmp/frames-ctl-${hash}.sock"
  [ -S "$sock" ] || return 1

  if [ -n "$out_path" ] && [[ "$out_path" != /* ]]; then
    out_path="$(pwd -P)/$out_path"
  fi
  if [ -z "$scale" ]; then
    if [ -n "$block_id" ] || [ -n "$selector" ]; then scale="3"; else scale="2"; fi
  fi

  local payload
  payload=$(printf '{"pageId":"%s","frameId":"%s","blockId":"%s","selector":"%s","pad":%s,"theme":"%s","scale":%s,"outputPath":"%s"}' \
    "$(json_esc "$page_id")" "$(json_esc "$frame_id")" "$(json_esc "$block_id")" \
    "$(json_esc "$selector")" "$pad" "$(json_esc "$theme")" "$scale" "$(json_esc "$out_path")")

  local resp
  resp="$(curl -sS --max-time 15 --unix-socket "$sock" -w $'\n%{http_code}' \
    -H 'Content-Type: application/json' -d "$payload" "http://localhost/${action}" 2>/dev/null)" || return 1

  local code="${resp##*$'\n'}"
  local body="${resp%$'\n'*}"
  if [ "$code" = "200" ]; then
    printf '%s\n' "$body"
    exit 0
  elif [ "$code" = "400" ] || [ "$code" = "500" ]; then
    printf '%s\n' "$body" >&2
    exit 1
  fi
  return 1
}

run_headless_electron() {
  local err_file
  err_file="$(mktemp "${TMPDIR:-/tmp}/frames-stderr.XXXXXX")"
  local rc=0
  "$APP_BIN" --disable-logging "$@" 2>"$err_file" || rc=$?
  if [ -s "$err_file" ]; then
    grep -Ev 'NODE_OPTIONs are not supported|sandbox_extension_issue_file failed|Inconsistent LRU|Critical error found -8|DevTools listening on' "$err_file" >&2 || true
  fi
  rm -f "$err_file"
  return "$rc"
}

CMD="${1:-}"

case "$CMD" in
  screenshot)
    shift
    for arg in "$@"; do
      if [ "$arg" = "--help" ] || [ "$arg" = "-h" ]; then
        cat <<'HELP'
Usage: frames screenshot [project-dir] [options]

Options:
  --page <page-id>         Page filename without extension (default: first page)
  --frame <frame-id>       Capture a single frame instead of the full page
  --block <block-id>       Close-up crop of a [data-frame-block] (defaults to 3x)
  --selector <css>         Close-up crop of a CSS selector (defaults to 3x)
  --pad <px>               Padding around --block / --selector crop (default: 16)
  --theme <light|dark>     Theme to render (default: light)
  --scale <number>         Device scale factor (default: 2, or 3 for crops)
  -o, --output <path.png>  Output PNG path (required)
HELP
        exit 0
      fi
    done
    try_warm_socket screenshot "$@" || true
    run_headless_electron --screenshot "$@"
    exit $?
    ;;
  inspect)
    shift
    for arg in "$@"; do
      if [ "$arg" = "--help" ] || [ "$arg" = "-h" ]; then
        cat <<'HELP'
Usage: frames inspect [project-dir] [options]

Options:
  --page <page-id>         Page filename without extension (default: first page)
  --frame <frame-id>       Inspect a single frame instead of the full page
  --selector <css>         Measure matching elements and inter-element spacing
  --theme <light|dark>     Theme to render (default: light)
HELP
        exit 0
      fi
    done
    try_warm_socket inspect "$@" || true
    run_headless_electron --frames-inspect "$@"
    exit $?
    ;;
  init)
    shift
    TARGET_DIR="${1:-.}"
    ABS_TARGET="$(cd "$TARGET_DIR" && pwd)"
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" "$ABS_TARGET" --init
    ;;
  context)
    shift
    TARGET_DIR="${1:-.}"
    ABS_TARGET="$(cd "$TARGET_DIR" && pwd)"
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" "$ABS_TARGET" --context
    ;;
  list)
    shift
    TARGET_DIR="${1:-.}"
    ABS_TARGET="$(cd "$TARGET_DIR" && pwd)"
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" "$ABS_TARGET" --list
    ;;
  activity)
    shift
    SUBCMD="${1:-start}"
    shift || true
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" --activity "$SUBCMD" "$@"
    ;;
  hook)
    shift
    PHASE="${1:-pre}"
    shift || true
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" --hook "$PHASE" "$@"
    ;;
  --help|-h|help)
    cat <<'HELP'
Frames — local macOS canvas for exploring real React/Tailwind components

Usage:
  frames [project-dir]                   Open project in Frames.app (reuses running window)
  frames --new [project-dir]             Open project in a new Frames.app window
  frames init [project-dir]              Create .frames/, exclude in git, add starter frame
  frames context [project-dir]           Print compact JSON context (pages, frames, UI components)
  frames list [project-dir]              Print discovered pages in .frames/ as JSON
  frames screenshot [project-dir] [opts] Capture a 2x/3x Retina PNG (supports --block & --selector)
  frames inspect [project-dir] [opts]    Print rendered frame & block bounding boxes / spacing JSON
  frames hook <pre|post> [file]          Optional agent hook for pre-save edit highlights
  frames --web [project-dir]             Run engine in browser mode
HELP
    exit 0
    ;;
  *)
    WEB_MODE=false
    NEW_WINDOW=false
    TARGET_DIR="."
    for arg in "$@"; do
      if [ "$arg" = "--web" ]; then
        WEB_MODE=true
      elif [ "$arg" = "--new" ]; then
        NEW_WINDOW=true
      else
        TARGET_DIR="$arg"
      fi
    done
    ABS_TARGET="$(cd "$TARGET_DIR" && pwd)"
    if [ "$WEB_MODE" = true ]; then
      exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" "$ABS_TARGET"
    fi
    if [ "$NEW_WINDOW" = true ]; then
      open -n "$APP_PATH" --args --new --project "$ABS_TARGET"
    else
      open -n "$APP_PATH" --args --project "$ABS_TARGET"
    fi
    ;;
esac
