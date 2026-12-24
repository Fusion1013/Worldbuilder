---
title: Worldbuilder — dockable windows and layouts
status: draft
version: 0.1
date: 2026-12-21
tags: [ux, layout, docking, worldbuilder]
---

# Worldbuilder — dockable windows and layouts

> A plan to replace the fixed three-column workspace with a docking system modelled on the Unity editor. Every part of the app becomes a **panel** that can be moved, tabbed, split, maximized, closed and reopened, or popped out into its own OS window. Arrangements can be saved as named **layouts**, and **Reset to default** always brings the editor back to a known state.
>
> [§11](#11-phasing) splits the work into Phase 11a–11e, each with a *Done when*.
>
> **Decided after the Phase 11a spike ([PHASE11A.md](PHASE11A.md)):** docking is built on **dockview** (dockview-react, MIT); pop-outs share the main window's JavaScript context (§8.1), so §8.4 is dropped unless macOS fails; the open questions of §12 are answered there.

---

## 1. Goals and principles

### 1.1 Goals

- **Move anything anywhere.** Drag a panel's tab to dock it left, right, above or below another panel, add it as a tab to a group, or drop it on the window's outer edge.
- **Pop out.** Drag a tab outside the window, or choose *Pop out*, to put the panel in its own OS window (a second monitor for the map, say). Pop-outs are part of the layout and come back on restart.
- **Layouts.** Save the current arrangement under a name, switch between layouts in one click, delete and rename them, export and import them as files.
- **Reset to default.** One command restores the built-in Default layout, closing pop-outs. It is always reachable, whatever the layout.
- **No lost state.** Moving or popping out a panel keeps what it holds: the map's view, the editor's cursor and undo, the Timeline's zoom.

### 1.2 Principles carried over

- **Unity's model, not its looks.** The same verbs (dock, tab, float, maximize, lock, layouts menu) in the app's own style.
- **Nothing in the vault changes.** Layouts are UI preferences, kept out of the notes. Sharing a layout with a world is opt-in (§7.4).
- **The player window stays separate.** It is a different app with redacted data ([player/channel.ts](../apps/desktop/src/player/channel.ts)) and is not a dock window.
- **The web build keeps working.** Every feature works in the browser build, with `window.open` standing in for Tauri windows.

### 1.3 Non-goals

- Panels from plugins or user scripts.
- Docking inside modal dialogs (Types, Icons, Calendars stay modal for now, §11 Phase 11e moves some).
- Syncing a layout across machines.
- Floating panels inside the main window. Pop-outs are enough (decided 2026-12-21); dockview's floating groups stay turned off.

---

## 2. The workspace today

**What exists.** `Workspace` in [App.tsx](../apps/desktop/src/App.tsx) is one ~850-line component that owns about 60 pieces of state (selection, cursor, filter, layers, tool, edit mode, panes, players, text prefs…) and renders:

- a top bar with a **View** switch (Map, Timeline, Both, Table, Graph, Calc, Text) stored as `wb.view:<root>`;
- a second bar (filter, Panes, Layers, Ranges, Links, Export);
- `main.panes`: a CSS grid of **Explorer | centre pane | right column**, with clamped, non-resizable widths ([styles.css:40](../apps/desktop/src/styles.css));
- a right column that picks one of WriteSidebar, LocalityPanel, FeaturesPanel, ReadNote or NotePanel by priority;
- the Battle view, which takes over the centre and right columns;
- modals (Types, Icons, Calendars, Region checks, Export, New note, Quick switcher).

The map has its own multi-pane system ([MapPanes.tsx](../apps/desktop/src/MapPanes.tsx)): side by side, stacked, grid, overlay, inset and *Compare dates*, with linked panning and per-pane locks.

**What this means for docking.**
- Panels can't be moved today because their JSX and their state live in one function. Pulling state into a shared store is the first job (§5.1), and has no visible effect.
- Code says "go to the Text view" in 18 places (`setViewMode(...)`). Each becomes "reveal the Text panel" (§5.4).
- MapPanes' side by side, stacked and grid overlap with docking (§9). Overlay, inset and Compare dates do not.
- UX review §1.1 asks for toolbars that belong to their view. Docking gives each panel its own header, which delivers that.

---

## 3. Concepts and glossary

| Term | Meaning | Unity equivalent |
|---|---|---|
| **Panel** | One dockable unit: Map, Timeline, Inspector… It has a kind, an id and a small serializable state. | EditorWindow |
| **Panel kind** | The registered type of a panel: title, icon, whether there can be several, how to render it. | EditorWindow subclass |
| **Group** | A set of panels shown as tabs, one active. | DockArea |
| **Split** | A row or column of groups or other splits, with sizes. | SplitView |
| **Dock root** | The tree of splits and groups in one window. | — |
| **Pop-out** | An OS window holding its own dock root. | Floating ContainerWindow |
| **Layout** | The main root, the pop-outs, and each panel's state, as JSON. | Window Layout (.wlt) |
| **Current layout** | The layout as the user left it, saved per vault, restored on start. | Library/CurrentLayout |
| **Reveal** | Bring a panel to the front: activate its tab, focus its window, open it at its default place if it isn't open. | `EditorWindow.Focus` / `GetWindow` |
| **Maximize** | Show one panel over the whole dock root, until toggled back. | Maximize (Shift+Space) |
| **Lock** | Stop a panel following the selection. | Inspector lock |

---

## 4. Panels

### 4.1 Inventory

Every region of today's UI becomes a panel kind. *Multi* means several instances may be open.

| Panel | Built from | Multi | Notes |
|---|---|---|---|
| **Explorer** | `Explorer` | no | Search, folders, drag to map. |
| **Map** | `MapView`, `MapEditor`, overlays, map `TimeBar`, the map bar (picker, breadcrumb, filter, Layers, Ranges, Links, Export) | yes | Each instance has its own map, view and sync group. Overlay, inset and Compare dates stay inside the panel (§9). |
| **Timeline** | `Timeline`, its `TimeBar` | yes | |
| **Table** | `TableView` | yes | Each instance remembers its type and columns. |
| **Graph** | `GraphView` | yes | |
| **Calculators** | `CalculatorsView` | no | GM-only. |
| **Text** | `TextView`, `TabStrip` | yes | Its own note tabs live inside the panel, as now. |
| **Inspector** | `NotePanel` / `ReadNote` | yes | Follows the selection; lockable. |
| **Map features** | `FeaturesPanel` | no | Revealed when edit mode turns on. |
| **Locality** | `LocalityPanel` | no | Revealed by the Inspect tool. |
| **Writing sidebar** (kind `outline`) | `WriteSidebar` sections | no | Called *Outline* until UX review 2, §1.3. |
| **Minimap** | `Minimap` | no | |
| **Battle** | `BattleView` | no | Opening a battle reveals it instead of replacing the centre. |
| **Region checks** | `RegionChecks` | no | Phase 11e: from modal to panel. Since UX review 2 §8.2 it is the Workbench's *Problems* tab; the kind stays only for saved layouts. |
| **History** | `HistoryMenu` | no | Phase 11e: from menu to panel. |

The top bar (vault, Go to…, Commands, Players, Undo/Redo, Layouts menu, Window menu), the time bar at the bottom and the status bar are not dockable, so the menus that rescue a broken layout are always visible.

### 4.2 What a panel kind declares

```ts
interface PanelKind<S> {
  kind: string;                    // "map", "inspector"…
  title(state: S, ws: WorkspaceApi): string;   // "Map: Varn", "Inspector (locked)"
  icon: string;
  multi: boolean;
  gmOnly?: boolean;                // hidden in player preview
  defaultState(): S;
  validate(raw: unknown, ws: WorkspaceApi): S;  // fixes a saved state: deleted map → space's first map
  defaultPlacement: Placement;     // where Reveal opens it: "right of explorer", "tab with inspector"…
  keepAlive: boolean;              // stay mounted when its tab is hidden (Map, Text: yes)
  render(props: { id: string; state: S; setState(s: S): void; active: boolean }): ReactNode;
}
```

### 4.3 Context-sensitive panels

Today the right column swaps between five components. In the dock they are separate panels, and the same rules **reveal** them instead of swapping:

| Trigger | Today | Docked |
|---|---|---|
| Select a note | right column shows NotePanel | every unlocked Inspector follows; the first is revealed if hidden |
| Edit mode (E) | FeaturesPanel replaces it | Map features is revealed; the Inspector stays where it is |
| Inspect tool (I) | LocalityPanel replaces it | Locality is revealed |
| Open the Text view | WriteSidebar replaces it | Text is revealed, Outline and Minimap if open |
| Player preview | ReadNote replaces NotePanel | the Inspector renders ReadNote; GM-only panels show a "GM only" placeholder |

The built-in layouts put Inspector, Map features and Locality as tabs in one group on the right, so the default behaves almost exactly like today.

---

## 5. Architecture

### 5.1 Shared workspace state (prerequisite)

Move `Workspace`'s state into a **workspace store**: a plain object with `getState` / `setState` / `subscribe`, read through `useSyncExternalStore` with selectors (no new dependency). It holds what more than one panel needs:

- selection, focus, map cursor and timeline cursor, window days, sync groups;
- filter and the compiled `match`, layers, links, ranges;
- tool, edit mode, edit cursor and pin, active feature, locked, ghost, inspect, highlight;
- players and preview vault, text prefs, writing state;
- commands: `openNote`, `run`, `setStatus`, `newNote`, `goSpace`, `goMap`, `openBattle`, `reveal`…

Per-panel things move into the panel's own state: a Map panel's `where` and pane layout, a Table's type and columns, a Text panel's tabs.

This is the bulk of Phase 11a. It is a refactor with no visible change, done before any docking, so regressions are easy to spot.

### 5.2 The layout model

> **With dockview** the tree, its operations and `normalize` are dockview's: the layout below is stored as dockview's `toJSON()` plus our `panels` records and `closed` places. What stays ours is `validate`, the built-in layouts and Reveal, still pure TypeScript and unit tested.

Pure TypeScript in `apps/desktop/src/dock/model.ts`, with no React, so it can be unit tested.

```ts
type Node =
  | { type: "split"; id: string; dir: "row" | "column"; children: Node[]; sizes: number[] }   // sizes sum to 1
  | { type: "group"; id: string; panels: string[]; active: string };

interface PanelRecord { id: string; kind: string; state: unknown; locked?: boolean }

interface Layout {
  version: 1;
  main: { root: Node; maximized?: string; bounds?: Rect };
  popouts: { id: string; root: Node; bounds: Rect; maximized?: string }[];
  panels: Record<string, PanelRecord>;
  closed: Record<string, { lastPlace: Placement }>;   // so Reveal reopens a panel where it was
}
```

Operations, each returning a new layout: `movePanel(panel, target)` where target is a group and index, or an edge (`left | right | top | bottom`) of a group or of a root; `closePanel`, `openPanel`, `activate`, `resize(splitId, sizes)`, `popOut(panel | group, bounds)`, `dockBack(popoutId)`, `toggleMaximize`, and `normalize`, which removes empty groups, collapses one-child splits and merges a split into a parent of the same direction.

`validate(raw)` turns any saved JSON into a sound layout: unknown kinds dropped, missing singletons the layout requires (Explorer, Inspector) re-added at their default place, sizes clamped, panel state passed through each kind's `validate`. A layout that can't be read falls back to Default with a status message.

### 5.3 Rendering without remounting

> **With dockview** this is built in: the spike showed moves, splits and pop-outs keep the panel mounted. The resize signal stays ours (`api.onDidDimensionsChange`).

Moving a tab must not remount a Leaflet map or a CodeMirror editor. So:

- Each open panel renders once, through a React **portal**, into its own long-lived host `<div>`.
- A dock slot (the body of a group's active tab) appends that host `<div>` into itself in a layout effect. Moving a panel moves the DOM node; React's tree does not change, so nothing remounts.
- Hidden tabs: `keepAlive` panels stay attached but hidden (`display: none`), others unmount.
- When a panel's size or visibility changes, it gets a `resize` signal (Map calls `invalidateSize`, CodeMirror `requestMeasure`).

### 5.4 Reveal replaces the View switch

`reveal(kind, opts?)`:
1. finds the best open panel of that kind (the last focused, or the one in the main window);
2. activates its tab and un-maximizes anything covering it, and focuses its OS window if it is popped out;
3. if none is open, opens one at its last place (`closed[...]`) or its default placement.

The 18 `setViewMode(...)` calls become `reveal(...)`. The View switch in the top bar becomes a **workspace switch**: buttons for the built-in layouts *Map*, *Map + Timeline*, *Write*, *Calculators* (§7.2). Table and Graph move to the Window menu. *(Removed on 2026-12-22: the switch chose the same built-ins as the Layouts menu, §7.1, which is now the one place to choose a layout.)*

### 5.5 Focus and shortcuts

- The **focused panel** is the one last clicked or typed in. Its header is highlighted.
- Global shortcuts (Ctrl+Z, Ctrl+O, Ctrl+Shift+E) work in every window.
- Panel shortcuts (E, I, Delete on the map) go to the focused panel only. The window-level keydown listener in App.tsx is split: global ones in a top-level handler, the rest into each panel kind.
- Shift+Space toggles maximize on the panel under the pointer (as in Unity). Double-clicking a tab does the same.
- Ctrl+Tab cycles tabs in the focused group.

---

## 6. Interactions

### 6.1 Dragging tabs

- **Start:** pointer down on a tab, then a move of 6 px. A ghost of the tab follows the pointer.
- **Drop zones,** with a translucent preview of where the panel will land:
  - on a tab strip: insert as a tab at that index;
  - in the middle of a group: add as its last tab;
  - in a group's outer 25 %: split that group on that side;
  - within 24 px of the window's edge: dock on that edge of the whole root;
  - outside every window: pop out at the pointer.
- **Escape** cancels. Dragging a group's empty header area drags the whole group.
- A group's last tab can be dragged; the empty group disappears.
- Middle-clicking a tab closes it, as its × does.
- Drags use pointer events (dockview's `dndStrategy: "pointer"`), not HTML5 drag-and-drop, which Tauri's file-drop handler blocks in WebView2. Letting go outside the window is handled in `workspace/dragOut.ts`: over another window of the app, the panel docks into the group under the pointer (over the main window but no group: where it would open); outside every window, it pops out under the pointer.

### 6.2 Splitters

4 px handles between children, 8 px hit area. Each kind sets a minimum size (Explorer 160 px, Inspector 260 px, Map 240 px), and a split never shrinks a child below it. Double-click a splitter to share the space equally.

### 6.3 The tab menu (right-click a tab, or the ⋮ in the group header)

- **Maximize** (Shift+Space) / **Restore**
- **Close tab** (Ctrl+W when the panel has focus) — hidden for the last Explorer
- **Add tab ▸** a list of panel kinds, opened in this group
- **Move to ▸** left / right / top / bottom of the window, or another group by name
- **Pop out** / **Dock back**
- **Lock** (Inspector, Map, Timeline): stop following the selection or the main cursor

Everything drag does is also in this menu, so docking works from the keyboard and with a trackpad.

### 6.4 Window menu

A **Window** menu in the top bar lists every panel kind with its shortcut. Choosing one reveals it; for multi kinds there is also *New Map*, *New Table*… It also lists open pop-outs ("Map: Varn — window 2") to bring them forward. The kinds are grouped under headings, each with a few words on what it is for (`PANEL_GROUPS` and `about` in `panels.ts`).

---

## 7. Layouts

### 7.1 The Layouts menu

At the top right, as in Unity, a dropdown showing the current layout's name:

- the built-in layouts, then the user's layouts, alphabetically; choosing one replaces the current arrangement (pop-outs included);
- **Save layout…**: asks for a name; an existing name asks before overwriting; built-in names are refused;
- **Rename / Delete layout ▸**
- **Export layout…** / **Import layout…**: a `.wblayout.json` file;
- **Reset to default**: restores Default, closes pop-outs, keeps saved layouts, after a confirmation.

The button says "(changed)" once the current layout differs from the one last chosen ("Layout: Writing (changed)"), and the menu then starts with saving the changes and going back. *Map features* and *Locality* opened as tabs by Edit mode and the Inspect tool don't count.

### 7.2 Built-in layouts

Code-defined, read-only, rebuilt by `validate` so they are never stale:

| Layout | Arrangement | Replaces today's |
|---|---|---|
| **Default** = *Map* | Explorer \| Map \| Inspector · Map features · Locality (tabs) | Map |
| **Map + Timeline** | Explorer \| (Map over Timeline, 3 : 2) \| Inspector group | Both |
| **Timeline** | Explorer \| Timeline \| Inspector group | Timeline |
| **Write** | Explorer \| Text \| (Outline over Minimap) | Text |
| **Calculators** | Explorer \| Calculators \| Inspector group | Calc |
| **Battle** | The battle alone over the whole dock, only while one is open. It maximizes the Battle panel rather than rebuilding the dock, so the panels under it come back as they were | none |
| **Two maps** | Explorer \| Map \| Map \| Inspector group | side by side panes |

On first start after this lands, the current layout is the built-in that matches the old `wb.view:<root>`, so nobody's workspace jumps.

### 7.3 Storage

| What | Where | Key |
|---|---|---|
| Current layout | per vault | `wb.dock:<root>` |
| Saved layouts | per user, all vaults | `wb.layouts` (a map of name → layout) |
| Last chosen layout name | per vault | `wb.dock.name:<root>` |

The current layout is saved 500 ms after the last change and when a window closes. Layouts that mention a panel state bound to one vault (a map path) keep it, and `validate` repairs it in other vaults.

### 7.4 Layouts in the world (later)

Optionally, *Save to world* writes `_worldbuilder/layouts/<name>.json`, so a layout travels with the vault (a GM's table setup). World layouts list under their own heading. Not in the first phases.

### 7.5 Recovery

- **Reset to default** in the Layouts menu, never hidden by the layout.
- A layout that fails to load, or a crash during load, falls back to Default and says so in the status bar.
- Starting with `?resetLayout` (web) or holding Shift while the app starts (desktop) skips the saved layout.

---

## 8. Pop-out windows

### 8.1 Approach: one JavaScript app, several windows

The app's state (vault, undo, store) lives in one JavaScript context. A pop-out must render panels from that same context, or every panel would need a sync protocol like the player window's.

So a pop-out is a **child window opened by the main window with `window.open`**, whose document the main window writes into. Panels in it are rendered through portals from the main React tree (§5.3), exactly like docked panels. One vault, one store, no messages.

- **Web build:** `window.open(…, "popup")` on a same-origin blank page. This works in every browser.
- **Desktop:** Tauri 2 can intercept `window.open` (the `on_new_window` hook) and create a real window that keeps the opener relationship. **This must be proved in the spike (Phase 11a, step 0)**: WebView2 on Windows, WKWebView on macOS. If it can't work, the fallback is §8.4.

### 8.2 What a pop-out needs

- **Styles:** copy the main document's `<style>` and `<link rel="stylesheet">` into the child, and in dev mirror changes with a MutationObserver so HMR still applies.
- **The right `document` and `window`:** a `usePanelWindow()` hook gives each panel its owner window. About 37 `document.*` and `window.addEventListener` calls in panels move to it. CodeMirror gets `root: ownerDocument`. Leaflet binds some drag handlers to the global `document`; this must be checked in the spike and patched if dragging the map breaks in a pop-out.
- **Moving a panel between windows:** the host `<div>` is moved with `ownerDocument.adoptNode`. Kinds that bind to a document (Leaflet, CodeMirror) get `remountOnWindowChange: true` and are remounted from their saved view state instead.
- **Its own chrome:** the window title is the active panel's title. A slim header holds *Dock back* and the Layouts menu.
- **Dialogs** opened from a panel in a pop-out open in the main window for now, which is brought forward.
- **Bounds:** saved in the layout; on restore they are clamped to the monitors present (Tauri `availableMonitors`), so a layout saved on two screens still opens on one.
- **Closing a pop-out** closes its panels, as in Unity. Singletons it held go back to their default place so the Explorer and the Inspector can't be lost.
- **Main window closing** closes all pop-outs after saving the layout. Pop-outs are reopened on start.
- **Dragging between windows:** a tab dragged out of a pop-out and released over the main window docks there. Pointer capture does not cross windows, so the drop is found from screen coordinates against each window's bounds. The tab menu's *Dock back* / *Move to* is the reliable path.
- **Capabilities:** the Tauri capability file gains the pop-out window labels (`dock-*`) and the window permissions used: create, close, set position and size, focus, and the close-requested event.

### 8.3 Player preview

Previewing as a player applies to every window: each pop-out shows the preview banner, GM-only panels show their placeholder.

### 8.4 Fallback if one-context pop-outs fail on desktop

Each pop-out becomes its own webview (`index.html?panel=<id>`) running a small app with its own `Vault` over the same files, and a channel like the player window's for the shared UI state (selection, cursors, filter, tool). Edits go through that window's own vault; the file watcher keeps the others current. This is several times the work and loses shared undo, so it is a last resort. The spike decides.

---

## 9. The map's own panes

MapPanes and docking both put maps next to each other. They are reconciled in Phase 11e:

- **Side by side, stacked, grid** become docking: *Panes ▸ Side by side* opens a second Map panel to the right, linked. The link, lock and align controls move to the Map panel header and keep working across panels (and windows), since `paneBus` already broadcasts views.
- **Overlay, inset and Compare dates** stay inside one Map panel: they draw several maps in one canvas, which docking can't do.
- Until then, the Map panel hosts MapPanes unchanged.

---

## 10. Testing

- **Model tests** (`dock/model.test.ts`, node's test runner as in core): every operation, `normalize`, `validate` on broken, old and foreign layouts, and that built-ins validate to themselves.
- **Web build** at 1600 × 1000 and 1024 × 768 with the Erathis sample world, like earlier phases: drag to every drop zone, resize, maximize, close and reopen, save, switch and reset layouts, pop out and dock back, reload with pop-outs open.
- **No remount:** a check that the Leaflet map instance and the CodeMirror view are the same objects after a move between groups.
- **Native window:** pop-outs must be run in the Tauri app on Windows at least; earlier phase reports note it was often skipped, but here it is the riskiest part.

---

## 11. Phasing

### Phase 11a: spike, then the workspace store

0. **Spike (decides §8.1 vs §8.4).** In a throwaway branch: open a Tauri child window through `window.open`, render a React portal with a Leaflet map and a CodeMirror editor into it, pan the map, type, close the window. Also try **dockview** (MIT, no dependencies; tabs, splits, floating groups, popout windows and JSON serialization) against the requirements in §5–§8; if it fits, it replaces most of §5.2–§6 and the plan keeps the model as its config. Write up the result in `PHASE11A.md`.
1. The workspace store (§5.1) and the panel registry (§4.2).
2. Each region of `Workspace` becomes a panel kind, rendered into today's fixed grid from a hard-coded tree.

*Done when:* every view, mode and right-column behaviour works as before; App.tsx's `Workspace` is under 300 lines; the spike's verdict is written down.

### Phase 11b: docking in the main window

`dockview-react` as the dock renderer, with the app's own tab component and theme; the panel registry feeds its `components`; our `validate`, the built-in Default layout and Reveal over dockview's API; the tab menu, maximize, the Window menu, focus and shortcuts; the current layout saved per vault; **Reset to default**; the View switch becomes the workspace switch. Floating groups are off.

*Done when:* the Inspector can be dragged under the Explorer and the Timeline beside the Map, a reload restores it, the map isn't remounted by the moves, and Reset to default brings back today's look.

**Status: done in the web build; see [PHASE11B.md](PHASE11B.md).** The migration from `wb.view` is a one-way choice of built-in here; 11c still owns named layouts and their migration.

### Phase 11c: named layouts

The Layouts menu (§7.1), built-ins (§7.2), save, rename, delete, export and import, the modified asterisk, the migration from `wb.view`, and recovery (§7.5).

*Done when:* a "Writing" layout saved in one vault can be chosen in another; an imported file with an unknown panel kind loads without it; a corrupted `wb.dock` key starts on Default with a message.

**Status: done in the web build; see [PHASE11C.md](PHASE11C.md).** *Two maps* waits for multi-instance panels (11e); Shift at desktop start-up isn't built.

### Phase 11d: pop-out windows

§8 (or §8.4 if the spike said so): pop out and dock back, bounds and monitor clamping, restore on start, dragging back into the main window, player preview in pop-outs, the Tauri capabilities.

*Done when:* in the native app, the Map popped out onto a second window keeps its view and follows selections made in the main window's Explorer; edits in either window share one undo; closing and restarting the app brings the pop-out back where it was.

**Status: done in the native app on Windows; see [PHASE11D.md](PHASE11D.md).** Panels move between windows by menu, not by dragging a tab; dialogs still open in the main window; not run on macOS or from a packaged build.

### Phase 11e: multi-instance panels and clean-up

Several Map, Table, Graph, Text and Inspector panels; locks; per-panel toolbars (UX review §1.1); MapPanes' side by side, stacked and grid as docking (§9); Region checks and History as panels; optional world layouts (§7.4).

*Done when:* two Map panels on different maps link their panning across windows, a locked Inspector keeps its note while another follows the selection, and Panes ▸ Side by side opens a docked second Map.

**Status: done; see [PHASE11E.md](PHASE11E.md).** Not built: world layouts (§7.4) and a second Text or Timeline panel. The filter bar stayed global then; since 2026-12-24 it is a button in the panels it affects ([UX-REVIEW-2 §1.5](UX-REVIEW-2.md#15-the-filter-bar-is-always-there-and-its-scope-is-unclear-p2)).

---

## 12. Risks and open questions

| Risk | Mitigation |
|---|---|
| Tauri / WebView2 child windows can't share the JS context | The 11a spike; fallback §8.4. |
| Leaflet or CodeMirror misbehave in a child document | `remountOnWindowChange` with saved view state; patch Leaflet's document bindings. |
| The store refactor breaks subtle interactions between the 60 states | Done alone in 11a with no visible change; checked view by view. |
| Many Map panels are slow | Hidden Map tabs pause rendering; a soft warning past four open maps. |
| Layouts saved by a newer version | `version` field; unknown fields ignored, unknown kinds dropped. |

**Decisions (2026-12-21).**
1. Closing a pop-out **closes** its panels (Unity); singletons go back to their default place (§8.2).
2. Saved layouts are **per user across vaults** (§7.3).
3. Docking uses **dockview**.
4. **No in-app floating panels**; pop-outs are enough.
