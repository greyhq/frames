<p align="center">
  <img src="assets/icon.png" width="96" height="96" alt="Frames app icon" />
</p>

<h1 align="center">Frames</h1>

<p align="center">
  A local macOS canvas for exploring UI with real React and Tailwind components.
</p>

---

An internal tool we built at Grey for exploring UI locally with a repo’s real components and CSS tokens.

You or your coding agent drop `.tsx` files into a gitignored `.frames/` folder inside a repo, import your actual components, and review variations side by side on a macOS canvas. Built for fast solo and agent-driven iteration, not multiplayer design files.

<p align="center">
  <img src="assets/screenshot-light.png" alt="Frames canvas showing Billing & Usage React/Tailwind explorations in light mode" />
</p>

## Install (macOS)

```bash
curl -fsSL https://raw.githubusercontent.com/greyhq/frames/main/scripts/install.sh | bash
```

Installs `Frames.app` in `/Applications` and links the `frames` CLI. No Bun or Node required.

## Set up with your agent

Point your coding agent at this repo and tell it:

> Set up Frames for this repo using https://github.com/greyhq/frames — run `frames init`, inspect `frames context`, and create a first exploration in `.frames/` using our real UI components.

Frames auto-detects Tailwind CSS entries, `tsconfig.json` aliases, and workspace packages with zero config, and excludes `.frames/` locally in `.git/info/exclude` so your `.gitignore` stays untouched.

## Usage

```bash
frames /path/to/repo        # Open in Frames.app
frames --web /path/to/repo  # Open in browser
```

Any `.tsx` file in `.frames/` becomes a page on the canvas:

```tsx
// .frames/header-ideas.tsx
import { Button } from "@workspace/ui/components/button";

export const title = "Header ideas";

export const frames = [
  {
    id: "option-a",
    title: "Option A · Inline filter",
    width: 1120,
    padding: 32,
    render: () => (
      <div data-frame-block="actions">
        <Button variant="raised" tone="primary">
          Start Screening
        </Button>
      </div>
    ),
  },
];
```

- **Automatic wrapping & groups:** Frames wrap into rows automatically once a row exceeds ~4000px (or set `export const columns = 3`), and frames with a `group: "Headers"` label stack into labeled rows.
- **Shared helpers & providers:** Put reusable building blocks or mock data in `.frames/_components/` (`_`-prefixed files/folders are hidden from the page switcher) and an optional wrapper in `.frames/_providers.tsx`.
- **Agent screenshots & layout inspection:** `frames screenshot <repo> --page <id> --frame <id> [-o /tmp/frame.png]` captures a 2× Retina PNG, `--block <id>` or `--selector "<css>"` captures a 3× close-up crop, and `frames inspect` prints exact rendered bounding boxes, row spacing, and overflow flags. Compile and render errors fail fast as structured JSON.
- **Animations paused by default:** CSS and Motion animations inside frames rest until you toggle Interact mode (`I`), so side-by-side reviews stay calm.
- **Quick feedback for your agent:** Right-click any frame/block to copy its reference, copy a 2× PNG, or drop numbered review notes (`N`), then click **Copy feedback** to paste structured notes straight into chat.
- **Live edit highlights:** File changes hot-reload automatically and highlight the changed frame, `[data-frame-block]`, and page switcher row. For pre-save highlights, wire `frames hook pre` and `frames hook post` into your agent’s `PreToolUse` / `PostToolUse` hooks.

<p align="center">
  <img src="assets/screenshot-dark.png" alt="Frames canvas in dark mode with pinned review notes and Copy feedback button" />
</p>

## Shortcuts

- **Drag / scroll:** Pan · **`I`:** Interact mode · **`N`:** Note mode
- **Right-click frame:** Copy reference, copy 2× PNG, or add note
- **Pinch / `⌘` + scroll:** Zoom · **`⌘0`** / **`⌘1`:** 100% / Zoom to Fit
- **`⌘K`:** Switch pages · **`⇧⌘A`:** Cycle Light / Dark / Both
- **`⌘O`** / **`⇧⌘R`:** Open project / Reveal `.frames/` in Finder
