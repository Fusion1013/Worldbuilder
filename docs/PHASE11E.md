# Phase 11e report: multi-instance panels and clean-up

Date: 2026-12-21. Scope (from [DOCKING.md §11](DOCKING.md#phase-11e-multi-instance-panels-and-clean-up)):

- Several Map, Table, Graph, Text and Inspector panels.
- Locks.
- Per-panel toolbars (UX review §1.1).
- MapPanes' side by side, stacked and grid as docking (§9).
- Region checks and History as panels.
- Optional world layouts (§7.4).

*Done when:* two Map panels on different maps link their panning across windows, a locked Inspector keeps its note while another follows the selection, and Panes ▸ Side by side opens a docked second Map.

**Status: done, except world layouts and a second Text panel (see [Gaps](#gaps)).** Checked in the web build, and in the native app on Windows for linking across windows and restoring.

---

## What was built

### Second panels of a kind

- A panel's id is its kind for the first one (`map`, `inspector`) and `kind:instance` for the others (`inspector:2`, `table:3`, `map:<pane id>`). `kindOf(id)` gives the kind. Saved layouts, Reveal and the menus go by id; the registry goes by kind.
- Each panel gets its own state (`params`), which dockview saves with the layout, so it comes back on restart and travels in named layouts and exported files.
- **Window ▸ New panel ▸** Map, Table, Graph, Inspector. A tab's menu has **Another <kind>**, and *Add tab* offers a second one of a kind that is open. If none is open, the first one opens where it belongs.
- Which kinds can have more than one: Map, Table, Graph, Inspector. Timeline and Text stay single: they share the time cursor and the note tabs, so a second would only be a copy.

### Maps: side by side, stacked and grid are docking (§9)

- Each of MapPanes' extra panes is a Map panel of its own, `map:<pane id>`, titled by its map ("Map: Varn City"). Its header has the pane's map, date, link, lock and align controls as before.
- **Panes ▸ Side by side** opens a second Map to the right of the main one, **Stacked** below it, **Grid** three more in 2 × 2. **Single** closes them.
- **Overlay**, **inset** and **Compare dates** still draw inside the main Map, which docking can't do.
- Closing a docked Map's tab removes its pane. Closing the main Map hides the others until it's reopened; their panes are kept.
- A layout with Map panels that have no pane (a named layout applied in another vault, an imported file) gives them panes: the main map's parent map, or the same map.
- Linking works across windows: `usePaneLinks` links Leaflet maps wherever they are.
- More than four maps open shows a note that many can be slow (§12).

### Locked Inspectors

- Each Inspector has a bar: **🔒 Lock** keeps the note it shows when the selection changes, and **⧉ Keep** opens the note in another Inspector, locked, beside this one. A locked one shows *Locked to <note>* and **Unlock**.
- The lock is saved with the layout. If the note is deleted, the Inspector says so and offers Unlock.
- Selecting a note reveals an Inspector only when none is in front (as before).

### Tables

Each Table panel keeps its own type and hidden columns. The first keeps them under `wb.table:<root>` as before; the others keep them in their panel state. The tab is titled "Table: city".

### The map's own bar (UX review §1.1)

- The map picker, breadcrumb, Panes, Layers, Ranges, Links and Export map moved from the top bar into a bar at the top of the main Map panel. It stays on one row, scrolling sideways when narrow.
- The top bar keeps what is global: vault name, Go to…, the layouts, Window, Players, Undo, Redo, History. Types, Icons and Calendars are now in one **World ▾** menu.
- The filter bar stays under the top bar: it filters the map, the tables and the timeline alike.

### Checks and Edit history as panels

- **Checks** (regions, shapes, history) is a panel now, tabbed with the Inspector, instead of a dialog. The map's *Checks* button reveals it, and *Show* flashes a place on the map without closing it.
- **Edit history** is a panel with the same list as the *History ▾* menu. The menu has *Open as a panel*.
- Both are GM-only.

### Code (`apps/desktop/src/`)

| File | Change |
|---|---|
| `workspace/layouts.ts` | `kindOf`. Slots carry `params`; `dockToBuiltin` copies each panel's state. An instance id must match its kind. |
| `workspace/panels.ts` | `PanelProps` (id, params, setParams, setTitle). Checks and Edit history kinds. Timeline and Text single. |
| `workspace/dock.ts` | Kind lookups by `kindOf`; `newInstance`, `nextId`, `panelsOf`; `syncMapPanels` and its helpers. |
| `workspace/DockLayout.tsx` | Panel state from dockview params; tabs by id; open panels published; the Map panels kept in step with the panes. Pop-out titles follow title changes. |
| `workspace/model.ts` | `DockState.open`; kind-aware `shown`; `docked`, `newMapPanel`, `adoptPanes`; panes changed with functional updates; Checks opens as a panel. |
| `workspace/menus.ts` | *New panel ▸*, *Another <kind>*, `openAnother`. |
| `workspace/panels/MapPanel.tsx` | Split into the main map, `ExtraPane`, the docked `MapPanePanel` and `MapBar`. |
| `workspace/panels/InspectorPanel.tsx`, `TablePanel.tsx` | Lock and Keep; per-panel table state. |
| `workspace/panels/ChecksPanel.tsx`, `HistoryPanel.tsx` | New. |
| `workspace/panels/TopBar.tsx`, `Dialogs.tsx` | Map controls out, World ▾ in; the Checks dialog gone. |
| `RegionChecks.tsx`, `HistoryMenu.tsx` | A panel form; `HistoryList` shared by the menu and the panel. |

## Checks run

In the web build (browser pane, 1024 × 768 and 1600 × 1000, Erathis):

| Check | Result |
|---|---|
| Panes ▸ Side by side, Grid, Stacked, Overlay, Single | One, three, one, no and no extra Map panels; overlay draws inside the main Map. |
| The second Map on Varn City; pan the main map | The Varn City panel follows. |
| ⧉ Keep on Aldor, then select Varn | The new Inspector stays on Aldor; the first one shows Varn. |
| Two Tables, the second on *city*; reload | Both come back, the second on *city*. |
| Reload with a locked Inspector and a docked Map | Both come back as they were. |
| Close the main Map, reopen it | The docked Map goes and comes back. |
| The docked Map's × | Its pane goes; Panes shows Single. |
| New panel ▸ Map twice, then the built-in Map layout | Two extra Maps, then none. |
| Save a layout with a second Map; built-in Map; apply it again | The second Map comes back with a pane of its own. |
| The map's Checks button | Opens the Checks panel beside the Inspector, no dialog. |
| New panel ▸ Graph with no Graph open | Opens the first Graph (after a fix). |

In the native app (`tauri dev`, Windows):

| Check | Result |
|---|---|
| A docked Map on Varn City popped out; pan the main map, then the pop-out | Each follows the other. |
| That pop-out plus a locked Inspector beside it; close the app; start it | The window comes back with both panels: the Map on Varn City, still linked; the Inspector locked to Aldor. |

`npx tsc -p apps/desktop --noEmit` is clean. `npm test`: 212 core and 15 desktop tests pass (new: second panels in layouts). `vite build` succeeds.

The test runs' storage keys were removed afterwards, in both the native app and the browser pane.

## Decisions made while building

1. **A docked Map is a MapPanes pane.** Panes already had their own map, date, link, lock, alignment and pointer ghosts, so each docked Map panel shows one pane rather than duplicating that state. `wb.panes:<root>` and the dock agree through `syncMapPanels`.
2. **The first panel of a kind keeps the plain id.** Reveal, the context rules (§4.3) and the built-ins keep working unchanged; only second panels get `:instance`.
3. **Panel state in dockview's params**, so it is saved, restored, exported and imported with no new storage.
4. **The filter bar stays global.** It filters every view, so it isn't the map's alone; folding it below 1280 px (§1.1's last point) isn't done.

## Gaps

- **World layouts** (§7.4, optional) aren't built.
- **One Text and one Timeline.** A second Text panel needs the note tabs, the editor and the Outline per panel.
- The Timeline, Table and Graph keep their bars where they were; only the map's moved.
- Below 1280 px the filter chips aren't folded into one *Filter ▾* yet.
- Docked Maps opened from *Panes* go to the right of or below the main Map; *Grid* places three, and any more go to the right.
- Not run on macOS or from a packaged build.
