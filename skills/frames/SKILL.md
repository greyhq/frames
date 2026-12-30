---
name: frames
description: Create, edit, and visually verify UI explorations in a repository's `.frames/` folder using real React/Tailwind components and the `frames` CLI.
---

# Frames

Use Frames to sketch and compare UI variations with a repository's real components and CSS tokens without touching tracked app code.

## Workflow

1. **Get full context in one call** before reading files or writing code:
   ```bash
   frames context <project-dir>
   ```
   This returns existing `.frames/` pages, frame IDs, shared helper files, whether `_providers.tsx` exists, and importable UI component specifiers (e.g. `@workspace/ui/components/*`).

2. **Initialize if `.frames/` is empty:**
   ```bash
   frames init <project-dir>
   ```
   Creates `.frames/` and adds it to `.git/info/exclude` (never modifies tracked `.gitignore`).

3. **Compose instead of copy-pasting:**
   - Import real primitives from the repo (`uiComponents` returned by `frames context`).
   - Put reusable exploration building blocks and mock data in `.frames/_components/*.tsx` or `_`-prefixed files — Frames ignores `_`-prefixed files/folders in the page switcher while still hot-reloading them.
   - If frames share context providers (TooltipProvider, QueryClient, router stub), put a default-exported wrapper in `.frames/_providers.tsx`; Frames wraps every frame with it automatically.

4. **Write/edit a page in `.frames/<kebab-case>.tsx`:**
   ```tsx
   import { Button } from "@workspace/ui/components/button";

   export const title = "Screener header";

   export const frames = [
     {
       id: "option-a",
       title: "Option A · Inline filter",
       width: 1120,
       padding: 32,
       render: () => (
         <div data-frame-block="actions">
           <Button variant="raised" tone="primary">Start Screening</Button>
         </div>
       ),
     },
   ];
   ```
   Add `data-frame-block="<block-id>"` on logical sections inside frames. Frames automatically detects file edits, diffs which frame and block changed, and highlights them (plus the page row in the switcher dropdown) with zero extra CLI calls.
   Frames wrap to a new row automatically once a row passes ~4000px wide (or set `export const columns = 3`). Add `group: "Headers"` on frames to organize multi-section explorations into labeled rows on the canvas.

5. **Verify with a 2x Retina screenshot (and inspect it):**
   ```bash
   frames screenshot <project-dir> --page <page-id> --frame <frame-id> --theme light -o /tmp/frame-light.png
   frames screenshot <project-dir> --page <page-id> --frame <frame-id> --theme dark -o /tmp/frame-dark.png
   ```
   If the frame throws during render, `frames screenshot` fails fast (exit code 1) with structured JSON containing the error message instead of returning an error screenshot.
