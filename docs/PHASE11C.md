# Phase 11c report: named layouts

Date: 2026-12-21. Scope (from [DOCKING.md §11](DOCKING.md#phase-11c-named-layouts)):

- The Layouts menu (§7.1) and the built-ins (§7.2).
- Save, rename, delete, export and import.
- The modified asterisk.
- The migration from `wb.view`.
- Recovery (§7.5).

*Done when:* a "Writing" layout saved in one vault can be chosen in another; an imported file with an unknown panel kind loads without it; a corrupted `wb.dock` key starts on Default with a message.

**Status: done in the web build.** The native app has not been run for this phase.

---

## What was built

### The Layouts menu

The top bar's *Layout ▾* button now shows the name of the current layout, with an asterisk once the panels differ from it (*Writing\**). Its menu has:

- **the built-ins:** Map (default), Map + Timeline, Timeline, Write, Calculators;
- **your layouts,** alphabetically, with a tick on the one chosen. Choosing the chosen one again reverts any changes;
- **Save layout…:** asks for a name. It asks again before overwriting, and refuses built-in names and "Default";
- **Rename layout ▸** and **Delete layout ▸;**
- **Export layout…:** downloads the current arrangement as `<name>.wblayout.json`;
- **Import layout…:** adds the file to your layouts and applies it. Panels this version doesn't know are left out and named in the status bar. A clashing name asks for another;
- **Reset to default,** after a confirmation. It keeps your saved layouts.

The workspace switch (Map, Timeline, Both, Calc, Text) is unchanged. It chooses the same built-ins.

### Storage (§7.3)

| What | Where | Key |
|---|---|---|
| Current layout | per vault | `wb.dock:<root>` (unchanged from 11b) |
| Saved layouts | per user, all vaults | `wb.layouts`: name → `{ version, name, dock, closed, saved }` |
| Last chosen layout, and its arrangement then | per vault | `wb.dock.name:<root>`: `{ kind: "builtin" \| "user", id, key }` |

`wb.layouts` is read again just before each change, and a `storage` listener picks up saves made in another window. So two windows on two vaults don't overwrite each other's new layouts.

### Code (`apps/desktop/src/workspace/`)

| File | Change |
|---|---|
| `layouts.ts` | Pure helpers: `arrangementKey`, `dockToBuiltin`, `nameProblem`, `sortedLayouts`, `chosenName`, and the file format (`layoutFile`, `parseLayoutFile`). |
| `useLayouts.ts` | New. The library, the chosen layout, and the commands: apply, save, rename, delete, export, import. |
| `model.ts` | `workspace` is now worked out from the chosen layout. `DockState` gains `key`, and `layoutModified` compares it with the chosen layout's. |
| `DockLayout.tsx` | Start-up restore follows §7.5 (see [Recovery](#recovery-75)) and publishes the arrangement key. |
| `dock.ts` | `ensureRequired`: the Explorer, and an Inspector unless an Outline stands in. Used at start and after applying a layout. |
| `menus.ts`, `TopBar.tsx` | The Layouts menu, the name and asterisk on its button, and a hidden file input for Import. |

## Decisions made while building

1. **Applying a saved layout moves panels; it doesn't reload them.**
   - `dockToBuiltin` turns the saved tree into the same placement steps the built-ins use. A branch's children are split out first, then each child is split in turn.
   - So `applyBuiltin` moves the panels that are already open, and the Map isn't remounted when you choose a layout that keeps it.
   - Sizes are scaled to the current dock: columns in px relative to the saved width, rows as a share of the height.
2. **What counts as "changed" (the asterisk):**
   - It is the arrangement: which panels share a group, their tab order, and how the groups are split.
   - Sizes and the tab in front don't count. Otherwise every splitter nudge, window resize and context reveal would mark the layout changed.
3. **The migration from `wb.view`** is still the 11b one-way choice: on the first start, the built-in that matches the old View switch is chosen.
   - A dock saved by 11b keeps its built-in name. Its old `workspace` field is read once into `wb.dock.name`.
   - The 11b dock is taken as unchanged, so a vault that was rearranged in 11b shows no asterisk until its next change.
4. **A broken saved layout gives Default, not the old View choice,** together with the message.
5. **Prompts are the browser's own** (`prompt`, `confirm`, `alert`), as the Battle and Asset dialogs already use.

### Recovery (§7.5)

| Case | What happens |
|---|---|
| `wb.dock:<root>` isn't JSON, or isn't a dock | Default, and "The saved layout couldn't be read, so the default one is used." |
| `fromJSON` throws | The dock is cleared, then Default, with the error in the message. |
| It names panels this version doesn't know | They're left out and named in the status bar. |
| Applying a saved layout throws | The message points to *Reset to default*. |
| `?resetLayout` | Starts on Default and says so. Saved layouts are kept. |

## Tests

- `npx tsc -p apps/desktop --noEmit`: clean.
- `npm test`: core 212/212, desktop 13/13. The 4 new tests cover:
  - the arrangement key;
  - a nested dock becoming placement steps in the right order, with scaled sizes;
  - names: built-ins refused, the case of an existing name matched;
  - a file that round-trips, and one with an unknown panel kind.
- `vite build`: builds.

### Checked in the web build (browser pane)

The Erathis and Avasar vaults were served in turn on the same origin (port 1423), so they share localStorage as two vaults do in the app.

| Check | Result |
|---|---|
| Write built-in, then the Inspector opened and dragged under the Explorer | The label goes from *Write* to *Write\** |
| Save as "Writing" | Saved in `wb.layouts`, label *Writing*, status message |
| Map, then Writing again | Explorer over Inspector \| Text \| Outline, at the saved sizes (260 / 504 / 260 px; rows 296 / 296) |
| Open the Timeline (*Writing\**), then choose Writing again | Reverted, no asterisk |
| **Avasar: Writing in the menu, and choosing it** | ✔ The same arrangement |
| **Import a file with an unknown `loom` panel** | ✔ Loaded without it. Listed as *Table night*. "…without the panels this version doesn't know (loom)." |
| Export | `Table night.wblayout.json`, format `worldbuilder-layout`, the four panels |
| Rename to "map" | Refused: "map" is a built-in layout |
| Rename to "Game night" | Renamed, label follows |
| Delete "Game night" | Gone, label *Custom* |
| **A corrupted `wb.dock` key at start** | ✔ Default, and "The saved layout couldn't be read, so the default one is used." |
| `?resetLayout` | Default, the message, and the library kept |
| Console errors | none |

The test layouts and the docks these checks saved were removed from the pane's storage afterwards.

### Not done, or not checked

- **The *Two maps* built-in (§7.2):** it needs two Map panels, which is multi-instance (Phase 11e).
- **Write as *Outline over Minimap*:** the minimap isn't a panel. Write stays Explorer \| Text \| Outline.
- **Holding Shift while the desktop app starts** to skip the saved layout (§7.5): not built. `?resetLayout` works in the web build, and *Reset to default* is always in the menu.
- **The native app:** not run. Export uses the same link-click download as *Export map* and the battle's SVG. Import uses a file input. Both should be tried in Tauri.
