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
   # Smaller payload once you already know the repo's UI components:
   frames context <project-dir> --page <page-id> --compact
   ```
   This returns existing `.frames/` pages, frame IDs, shared helper files, whether `_providers.tsx` exists, and importable UI component specifiers (e.g. `@workspace/ui/components/*`).

2. **Initialize if `.frames/` is empty:**
   ```bash
   frames init <project-dir>
   ```
   Creates `.frames/` and adds it to `.git/info/exclude` (never modifies tracked `.gitignore`).

3. **Import only design-system primitives — keep explorations self-contained:**
   - Import real UI primitives, Tailwind tokens, and icon libraries from the repo (`uiComponents` returned by `frames context`), and mirror the real parent card/layout shell before drawing inside it.
   - **Never import live app copy JSON (`messages/*.json`), live `apps/*/public/*` assets, or feature-specific app components into `.frames/`.** Implementing a redesign in the live app deletes or reshapes those files and breaks your `.frames/` views. Instead:
     - Inline mock copy and fixture data directly inside `.frames/` or `.frames/_components/*.tsx`.
     - Copy static images/SVGs you need into `.frames/assets/` (or snapshot a baseline view with `frames screenshot` into `.frames/_snapshots/*.png` and render via `<img>`).
     - Copy baseline feature components into `.frames/_components/` if you want a frozen "before" frame while refactoring the live component.
   - Put reusable exploration building blocks in `.frames/_components/*.tsx` or `_`-prefixed files — Frames ignores `_`-prefixed files/folders in the page switcher while still hot-reloading them.
   - If frames share context providers (TooltipProvider, QueryClient, router stub), put a default-exported wrapper in `.frames/_providers.tsx`; Frames wraps every frame with it automatically.
   - Once a redesign ships into the real app, delete or archive the finished `.frames/<page>.tsx` exploration rather than trying to keep it coupled to live app code.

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
   - **Naming (enforced):** Page filenames (`.frames/<kebab-case>.tsx`), `frame.id`, and `data-frame-block` values must all be unique `kebab-case` (`a-z`, `0-9`, hyphens). `frames screenshot` and `frames inspect` fail fast (`kind: "naming-error"`) with suggested replacements on any violation.
   - Add `data-frame-block="<block-id>"` on logical sections inside frames (enables live edit highlights, pinned review notes, close-up screenshots, and layout inspection).
   - Frames wrap to a new row automatically once a row passes ~4000px wide (or set `export const columns = 3`). Add `group: "Headers"` on frames to organize multi-section explorations into labeled rows.
   - Edit `.frames/*.tsx` directly with your file editing tool rather than fragile regex/script patching.

5. **Verify layout, spacing, and crisp alignment before presenting:**
   - **Batch capture + labeled contact sheet in one warm pass (no shell loops or ImageMagick needed):**
     ```bash
     # Capture multiple frames in light & dark into one labeled sheet (and optionally individual PNGs via --out-dir)
     frames screenshot <project-dir> --page <page-id> --frames opt-a,opt-b,opt-c --themes light,dark --sheet /tmp/compare.png
     # Or capture every frame on the page:
     frames screenshot <project-dir> --page <page-id> --all --themes light,dark --out-dir /tmp/shots --sheet /tmp/all.png
     ```
     Pass `--wait <ms>` if you need to capture a later frame of an animation, or `--sheet-cols <n>` to control grid columns.
   - **Single frame (2× Retina):**
     ```bash
     frames screenshot <project-dir> --page <page-id> --frame <frame-id> --theme light -o /tmp/frame-light.png
     ```
   - **Zoomed-in close-ups (3× Retina)** for intricate details (connector dots/lines, arrows, icon/text baselines, badges, tight borders) — never verify fine alignment from shrunk or tiled overview images:
     ```bash
     frames screenshot <project-dir> --page <page-id> --frame <frame-id> --block <block-id> -o /tmp/block-zoom.png
     frames screenshot <project-dir> --page <page-id> --frame <frame-id> --selector ".my-row" --scale 3 -o /tmp/row-zoom.png
     ```
   - **Exact geometry & spacing measurement** (no guessing pixels from screenshots):
     ```bash
     frames inspect <project-dir> --page <page-id> --frame <frame-id> [--selector "<css>"]
     ```
     Returns frame `width × height`, every `[data-frame-block]` rect (`x, y, width, height, centerX, centerY, overflowsFrame`), and for `--selector` matches, exact `gapFromPrevY`, `stepFromPrevY`, and `gapFromPrevX`.
   - **Debugging:** Compile/runtime errors fail fast (exit code 1) with structured JSON (`file`, `line`, `column`, `error`, `frame`, `availablePages`/`availableFrames`). Inspect `frames logs --tail 50` if a capture or renderer behaves unexpectedly.
