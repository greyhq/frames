# Frames

Minimal, 120fps native macOS SwiftUI infinite canvas for AI-driven UI exploration using your repository’s real components and CSS tokens.

- **Agent-optimized:** Agents write normal `.tsx` files into a gitignored `.frames/` folder using your real UI primitives (`@workspace/ui`, Tailwind CSS, icons, motion) and self-verify with `frames list` and `frames screenshot` (native Retina WebKit PNG capture, zero Chromium dependency).
- **No app backend required:** Runs a lightweight internal Vite engine scoped strictly to `.frames/`, your CSS entry, and your `tsconfig` aliases—no database, workers, auth, or env secrets.
- **Native macOS SwiftUI shell:** Real SwiftUI `NavigationSplitView` sidebar, native unified macOS toolbar with Liquid Glass styling, layered Apple Icon Composer `.icon` app icon, Retina-crisp zoom at any magnification, and Hand / Interact panning.

## Quick start

```bash
bun install
bun run build:macos
./bin/frames /path/to/your/project
```

To use `frames` globally from any repository:

```bash
ln -sf "$(pwd)/bin/frames" /usr/local/bin/frames
```

## Agent CLI

```bash
# List discovered exploration pages as JSON
frames list /path/to/project

# Capture a 2x Retina PNG of a specific frame (or omit --frame for the whole page)
frames screenshot /path/to/project \
  --page screener-exploration \
  --frame controls \
  --theme light \
  --output /tmp/controls-light.png
```

## Authoring explorations

Add `.frames/` to your project’s `.gitignore` (or `.git/info/exclude`), then create any `.tsx` file inside `.frames/`:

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
];
```

## Shortcuts

- Drag empty canvas background (or Hand tool `H` / hold `Space` + drag): Pan
- `V` / `H`: Switch between Interact and Hand tool
- Two-finger scroll / pinch: Pan & Retina-crisp zoom around cursor
- `⌘+` / `⌘-` / `⌘0` / `⌘1`: Zoom in / out / 100% / Fit
- `⇧⌘A`: Cycle Light / Dark / Both
- `⌘O`: Open project folder (or drag any folder onto the window)
- `⇧⌘R`: Reveal `.frames/` in Finder
