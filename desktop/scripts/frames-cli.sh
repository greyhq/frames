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
LOG_FILE="${FRAMES_LOG_FILE:-$HOME/.frames/logs/frames.jsonl}"

# Strip caller NODE_OPTIONS so packaged Electron never prints "Most NODE_OPTIONs are not supported".
unset NODE_OPTIONS

json_esc() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  printf '%s' "$s"
}

csv_to_json_array() {
  local csv="$1" out="[" first=1 item IFS=','
  [ -z "$csv" ] && { printf '[]'; return; }
  for item in $csv; do
    item="${item#"${item%%[![:space:]]*}"}"; item="${item%"${item##*[![:space:]]}"}"
    [ -z "$item" ] && continue
    [ "$first" -eq 0 ] && out="${out},"
    first=0; out="${out}\"$(json_esc "$item")\""
  done
  printf '%s]' "$out"
}

resolve_abs_path() {
  [ -z "$1" ] || [[ "$1" == /* ]] && printf '%s' "$1" || printf '%s/%s' "$(pwd -P)" "$1"
}

try_warm_socket() {
  local action="$1"
  shift
  local project_dir="" page_id="" frame_id="" frames_csv="" all_frames="false"
  local block_id="" selector="" pad="16" theme="light" themes_csv=""
  local scale="" out_path="" out_dir="" sheet_path="" sheet_cols="0" wait_ms="0"
  while [ $# -gt 0 ]; do
    case "$1" in
      --project) project_dir="${2:-}"; shift 2 ;;
      --page) page_id="${2:-}"; shift 2 ;;
      --frame) frame_id="${2:-}"; shift 2 ;;
      --frames) frames_csv="${2:-}"; shift 2 ;;
      --all) all_frames="true"; shift ;;
      --block) block_id="${2:-}"; shift 2 ;;
      --selector) selector="${2:-}"; shift 2 ;;
      --pad) pad="${2:-16}"; shift 2 ;;
      --theme) theme="${2:-light}"; shift 2 ;;
      --themes) themes_csv="${2:-}"; shift 2 ;;
      --scale) scale="${2:-}"; shift 2 ;;
      --output|-o) out_path="${2:-}"; shift 2 ;;
      --out-dir) out_dir="${2:-}"; shift 2 ;;
      --sheet) sheet_path="${2:-}"; shift 2 ;;
      --sheet-cols) sheet_cols="${2:-0}"; shift 2 ;;
      --wait) wait_ms="${2:-0}"; shift 2 ;;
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

  out_path="$(resolve_abs_path "$out_path")"
  out_dir="$(resolve_abs_path "$out_dir")"
  sheet_path="$(resolve_abs_path "$sheet_path")"
  if [ -z "$scale" ]; then
    if [ -n "$block_id" ] || [ -n "$selector" ]; then scale="3"; else scale="2"; fi
  fi

  local frames_json themes_json timeout="15"
  frames_json="$(csv_to_json_array "$frames_csv")"
  themes_json="$(csv_to_json_array "$themes_csv")"
  if [ "$all_frames" = "true" ] || [ -n "$frames_csv" ] || [ -n "$themes_csv" ] || [ -n "$sheet_path" ] || [ -n "$out_dir" ]; then
    timeout="90"
  fi

  local payload
  payload=$(printf '{"pageId":"%s","frameId":"%s","frames":%s,"allFrames":%s,"blockId":"%s","selector":"%s","pad":%s,"theme":"%s","themes":%s,"scale":%s,"outputPath":"%s","outDir":"%s","sheetPath":"%s","sheetCols":%s,"waitMs":%s}' \
    "$(json_esc "$page_id")" "$(json_esc "$frame_id")" "$frames_json" "$all_frames" \
    "$(json_esc "$block_id")" "$(json_esc "$selector")" "$pad" \
    "$(json_esc "$theme")" "$themes_json" "$scale" \
    "$(json_esc "$out_path")" "$(json_esc "$out_dir")" "$(json_esc "$sheet_path")" \
    "$sheet_cols" "$wait_ms")

  local resp
  resp="$(curl -sS --max-time "$timeout" --unix-socket "$sock" -w $'\n%{http_code}' \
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
  --page <page-id>            Page filename without extension (default: first page)
  --frame <frame-id>          Capture a single frame instead of the full page
  --frames <id1,id2,...>      Capture multiple frames in one warm pass
  --all                       Capture every frame on the page in one warm pass
  --block <block-id>          Close-up crop of a [data-frame-block] (defaults to 3x)
  --selector <css>            Close-up crop of a CSS selector (defaults to 3x)
  --pad <px>                  Padding around --block / --selector crop (default: 16)
  --theme <light|dark>        Theme to render (default: light)
  --themes <light,dark>       Capture both themes in one warm pass
  --wait <ms>                 Extra settle delay before capture (for animations)
  --scale <number>            Device scale factor (default: 2, or 3 for crops)
  -o, --output <path.png>     Single-shot output PNG path
  --out-dir <dir>             Directory for batch PNGs (<frame>-<theme>.png)
  --sheet <path.png>          Stitch batch captures into one labeled contact sheet PNG
  --sheet-cols <n>            Column count for --sheet grid (auto if omitted)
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
    TARGET_DIR="."
    EXTRA_ARGS=()
    while [ $# -gt 0 ]; do
      case "$1" in
        --page) EXTRA_ARGS+=("--page" "${2:-}"); shift 2 ;;
        --compact) EXTRA_ARGS+=("--compact"); shift ;;
        --help|-h)
          printf 'Usage: frames context [project-dir] [--page <id>] [--compact]\n'
          exit 0 ;;
        -*) EXTRA_ARGS+=("$1"); shift ;;
        *) TARGET_DIR="$1"; shift ;;
      esac
    done
    ABS_TARGET="$(cd "$TARGET_DIR" && pwd)"
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" "$ABS_TARGET" --context "${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}"
    ;;
  list)
    shift
    TARGET_DIR="${1:-.}"
    ABS_TARGET="$(cd "$TARGET_DIR" && pwd)"
    exec env ELECTRON_RUN_AS_NODE=1 "$APP_BIN" "$CLI_ENTRY" "$ABS_TARGET" --list
    ;;
  logs)
    shift
    TAIL_N="80" SHOW_PATH=false CLEAR_LOG=false
    while [ $# -gt 0 ]; do
      case "$1" in
        --tail|-n) TAIL_N="${2:-80}"; shift 2 ;;
        --path) SHOW_PATH=true; shift ;;
        --clear) CLEAR_LOG=true; shift ;;
        --help|-h) printf 'Usage: frames logs [--tail N] [--path] [--clear]\n'; exit 0 ;;
        *) shift ;;
      esac
    done
    [ "$SHOW_PATH" = true ] && { printf '%s\n' "$LOG_FILE"; exit 0; }
    if [ "$CLEAR_LOG" = true ]; then
      rm -f "$LOG_FILE" "${LOG_FILE%.jsonl}.prev.jsonl"
      printf '{"ok":true,"cleared":"%s"}\n' "$LOG_FILE"; exit 0
    fi
    [ -f "$LOG_FILE" ] && tail -n "$TAIL_N" "$LOG_FILE"
    exit 0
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
  frames context [project-dir] [opts]    Print JSON context (--page <id>, --compact)
  frames list [project-dir]              Print discovered pages in .frames/ as JSON
  frames screenshot [project-dir] [opts] Capture PNGs (--frames, --all, --themes, --sheet, --block)
  frames inspect [project-dir] [opts]    Print rendered frame & block bounding boxes / spacing JSON
  frames logs [--tail N|--path|--clear]  Show structured JSONL runtime logs (~/.frames/logs/frames.jsonl)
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
