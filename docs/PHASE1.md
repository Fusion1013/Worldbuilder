# Phase 1 report: MVP

Date: 2026-12-14. Goal (from [DESIGN.md §15](DESIGN.md#15-roadmap)): keep Obsidian and Worldbuilder open together, edit a city in either one, and see the change in the other within a second, with no file damage.

## What was built

| Part | Where | What it does |
|---|---|---|
| Core library | `packages/core` | Lossless frontmatter editing (from the Phase 0 spike), link parsing and resolution, the vault index (types, tags, places, backlinks, spaces, attachments), all writes as undoable steps with compare-and-swap and replay, echo suppression, undo/redo. |
| Desktop backend | `apps/desktop/src-tauri` | Tauri 2 app. Rust commands to open a vault, list, read (single and batch), write (compare-and-swap, temp file + rename) and trash (to the vault's `.trash`). A `notify` watcher batches changes for 100 ms. The asset protocol is limited to the open vault. |
| UI | `apps/desktop/src` | React: explorer with search, a Leaflet map per space (image background from the map note's `image` + `bounds`, or a grid), type filter chips, name filter, link lines, drag to move, right-click to create, note panel with a properties form, CodeMirror text editor with autosave and a conflict banner, links and backlinks, undo/redo (buttons and Ctrl+Z / Ctrl+Shift+Z outside text fields). |
| Dev bridge | `apps/desktop/dev-bridge/server.ts` | Serves the same UI in an ordinary browser, with a Node file service over HTTP and server-sent events. Used for the end-to-end checks. Only answers requests from this machine. |
| Sample world | `examples/Erathis` (made by `scripts/make-sample-vault.mjs`) | 26 notes: a world map with a generated image, a city map without one, places, people, a faction. The same script makes the 10,000-note stress vault. |

Run it:

```powershell
npm install
npm run dev:web        # browser build at http://localhost:1421 on examples/Erathis
npm run dev            # desktop app (Tauri), with hot reload
npm test               # core tests
```

## Safety rules, and where they are enforced

- **Only the changed lines are written.** Frontmatter edits splice the value's text range; the body is untouched unless the user edits it. Checked: dragging Varn changed exactly its `coords` line (diffed against a fresh copy).
- **Never overwrite someone else's edit.** Every write states the hash it expects. If the file changed meanwhile, property edits are replayed on the new text; a text edit stops with a banner ("Keep my text" / "Use the other version"); undo and redo are refused and that step is dropped from the history.
- **Atomic writes.** Temp file (`.wbtmp`) plus rename, in both the Rust and Node backends. Temp files are invisible to the index and the watcher.
- **Deletes are recoverable.** Files move to the vault's `.trash` folder, as Obsidian does.
- **Bad files are left alone.** Unreadable frontmatter makes the properties form read-only. Files that aren't valid UTF-8 are refused on read, so they're never rewritten.
- **Paths stay inside the vault.** Absolute paths and `..` are rejected (Rust tests cover this).

## Checks run

Automated:

- `npm test`: 25 core tests pass, including the 13 frontmatter tests from Phase 0. The rest cover links, the index, echo suppression, external edits/creates/deletes/renames, replay on a race, the text-edit conflict, undo/redo, refused undo and dropping stale steps, all-or-nothing multi-file steps, no-op edits, and the Node file service on a real temp folder.
- `cargo test`: 6 Rust tests pass (listing skips hidden, `_worldbuilder` and temp files; path escapes; compare-and-swap; invalid UTF-8; trash; the JSON shape matches TypeScript).
- `npm run typecheck`: clean. `tauri build --no-bundle`: builds; the app starts and opens its window.

End to end in the browser pane (dev bridge, Erathis):

| Check | Result |
|---|---|
| Drag Varn on the map | File changed only on the `coords` line; "Move Varn" undoable |
| Outside edit (10 rewrites of Varn's coords, 0.7 s apart) | All 10 picked up, 109–120 ms after the write |
| Undo after an outside edit | Refused with a message; the outside edit kept |
| Right-click → new note | Note created in `Places/` with `type`, `space`, `coords`; opened and selected |
| Type in the note text | Saved about 1 s after typing stopped; new link listed |
| Outside edit while typing | Banner shown, nothing overwritten; "Use the other version" loads it |
| Add a property in the form | `population: 2400` written as a number |
| Ctrl+Z / Ctrl+Shift+Z | Property change undone and redone on disk |
| Create then Ctrl+Z | File moved to `.trash` |
| Links toggle, type chips, switch to the Varn city map | Lines drawn, regions hidden (13 of 16 shown), city map on a grid |

Performance (10,000 generated notes, 6,667 placed):

| Measure | Result | Target |
|---|---|---|
| Cold index in Node (`scripts/bench-index.ts`) | 1.3–1.9 s, ~90 MB heap | < 5 s |
| Cold index in the UI via the dev bridge | 11.7 s with one request per file → **2.9–3.2 s** after adding batch reads | < 5 s |
| Outside edit to screen | event 109–118 ms, rendered 261–306 ms | < 1 s |
| One map pan step with 6,667 markers (incl. canvas redraw) | ~5 ms | < 16 ms |

Frame rates couldn't be measured this time: the browser pane was throttled to 1 frame per second while not in front. The Phase 0 benchmark (60 fps with 5,000 markers) still stands.

## Changes made along the way

- **Batch reads** (`readMany` / `read_files`) were added to the file service after the first 10k-note run took 11.7 s.
- **Stale undo steps are dropped** after being refused, so one outside edit doesn't block everything older.
- **New number lists are written inline**, e.g. `coords: [939, 1800]`, matching the design doc (Obsidian writes text lists as block lists; those are left as they are).
- **Leaflet canvas guard.** Leaflet could run a queued redraw on a removed canvas ("reading 'clearRect'"); such redraws are now skipped.
- The dev bridge's hot reload shares the server port, so two bridges can run at once.

## Still to check by hand

1. **The desktop window itself.** Open `examples/Erathis` with "Open vault folder…", drag a place, edit text, undo. The Rust commands are unit-tested, and their TypeScript wrappers type-check, but nothing has clicked through the native window yet.
2. **Obsidian side by side.** Open the same vault in Obsidian, edit Varn's `coords` there, and watch it move; drag it in Worldbuilder and watch Obsidian's Properties panel update. This also covers Phase 0's open check of an atomic rename while a note is open.
3. The four Obsidian checks from [PHASE0.md](PHASE0.md) are still open.

## Known limits, left for Phase 2

- The explorer renders every note (about 20,000 DOM nodes at 10k notes) and the map re-syncs all markers on each change; that is most of the ~170 ms render time above. Virtualize the list and update markers incrementally.
- Names show on markers only when a map has 400 places or fewer; above that, on hover.
- Only the first map note with an image is used as a space's background; no calibration UI yet.
- `at`, temporal keys, renames with link updates, the SQLite cache and tiling are not used yet (as planned).
- Each autosave of the text is its own undo step.
