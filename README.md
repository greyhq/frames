# Frames

Minimal, 120fps native macOS infinite canvas for AI-driven UI exploration using your repository’s real components and CSS tokens.

- **No manual drawing tools:** Agents write normal `.tsx` files into a gitignored `.frames/` folder using your real UI primitives (`@workspace/ui`, Tailwind CSS, icons, motion).
- **No app backend required:** Frames runs its own lightweight internal Vite engine scoped strictly to `.frames/`, your CSS entry, and your `tsconfig` aliases—no database, workers, auth, or env secrets.
- **120fps native macOS shell:** Frameless AppKit + `WKWebView` window with ProMotion 120Hz GPU-composited pan/zoom, native trackpad pinch-to-zoom, drag-and-drop project switching, and Light / Dark / Both mode.

## Quick start

```bash
bun install
bun run build:macos
./bin/frames /path/to/your/project
```

To use `frames .` globally from any repository:

```bash
ln -sf "$(pwd)/bin/frames" /usr/local/bin/frames
```

## Authoring explorations

Add `.frames/` to your project’s `.gitignore`, then create any `.tsx` file inside `.frames/`:

```tsx
// .frames/pricing-section.tsx
import { Button } from "@workspace/ui/components/button";

export const title = "Pricing exploration";

export const frames = [
  {
    id: "option-a",
    title: "Option A · Two tiers",
    note: "Clean split with usage meter",
    width: 1280,
    padding: 48,
    render: () => <OptionA />,
  },
  {
    id: "option-b",
    title: "Option B · Single plan",
    width: 1280,
    padding: 48,
    render: () => <OptionB />,
  },
];
```

Each file in `.frames/` becomes a page in the top switcher (grouped by subfolder). Edits hot-reload in place without resetting your camera position.

## Optional project config

Frames auto-detects common CSS entries and `tsconfig.json` paths. For monorepos or custom font wrappers, add `.frames/config.json` (gitignored) or `frames.config.json`:

```json
{
  "name": "Grey",
  "css": [
    "packages/ui/src/styles/globals.css",
    "apps/web/src/lib/app/fonts.css"
  ],
  "rootClassName": "grey-fonts",
  "tsconfig": "apps/web/tsconfig.json",
  "tailwindSources": ["packages/ui/src", "apps/web/src"]
}
```

## Shortcuts

- Two-finger scroll: Pan
- Pinch / `⌘+` / `⌘-`: Zoom around cursor
- `Space` + drag: Pan with mouse
- `⌘0`: Actual size (100%)
- `⌘1`: Zoom to fit all frames
- `⇧⌘A`: Cycle Light / Dark / Both
- `⌘O`: Open project folder (or drag any folder onto the window)
- `⇧⌘R`: Reveal `.frames/` in Finder
