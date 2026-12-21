# Phase 11d report: pop-out windows

Date: 2026-12-21. Scope (from [DOCKING.md §11](DOCKING.md#phase-11d-pop-out-windows)):

- Pop out and dock back.
- Bounds and monitor clamping.
- Restore on start.
- Dragging back into the main window.
- Player preview in pop-outs.
- The Tauri capabilities.

*Done when:* in the native app, the Map popped out onto a second window keeps its view and follows selections made in the main window's Explorer; edits in either window share one undo; closing and restarting the app brings the pop-out back where it was.

**Status: done in the native app on Windows (`tauri dev`).** Not run on macOS or from a packaged build. Moving a panel between windows is done from menus, not by dragging a tab (see [Gaps](#gaps)).

---

## What was built

### Popping out and docking back

- A tab's menu has **Pop out into a window**. The panel's group opens as a native window at the place and size it had in the dock, at least 640×480. The panel isn't remounted: the Map keeps its view, layers and selection.
- In a pop-out the tab menu has **Dock back to the main window**, and **Dock all back** when the window holds more than one panel.
  - A panel docks back to where it was last placed in the main window (the same `placeFor` the Window menu uses).
  - If it ends up alone in a new group, it gets a sensible size: half the width in the centre, 40% of the height above or below, otherwise a quarter of the width.
- **Move to ▸** works across windows, in both directions. This is how a panel joins an open pop-out.
- **Closing a pop-out** (its ✕, Alt+F4) closes the panels in it, as decided. The status bar names them and says the Window menu reopens them. If the Explorer or Inspector was among them, it is reopened in the main window (`ensureRequired`).
- Closing or reloading the main window closes all pop-outs first, after saving them, so none is left without its page.
- The Window menu's **reveal** focuses a pop-out's window when the panel is in one.
- A pop-out's title is "<front panel> · Worldbuilder".

### Restore on start and clamping (§8.2)

- `wb.dock:<root>` now keeps dockview's `popoutGroups`: the panels in each window and its screen box.
- `validateDock` checks them like the grid. Unknown panels are dropped, a panel may not be in two places, the URL is always `/popout.html`, and a box that isn't one is dropped.
- At start, the screens are read first (Tauri's monitors, as work areas, primary first), and each box is clamped by `clampBox`:
  - if the middle of the title bar is on a screen, the window stays on that screen, shrunk and moved to fit;
  - otherwise it is centred on the primary screen;
  - at least 320×240.
- The saved box is corrected by the window frame (`frameOffset`). Tauri places a window by its frame, while dockview saves the content's place, so without this a pop-out moved down by its title bar on every restart.
- Pop-out windows left over from an earlier page (after a reload) are closed before restoring, so the new ones don't collide with their labels.

### Named layouts

- A saved layout keeps its pop-outs. Applying it moves the panels into the grid first, then pops out each group at its clamped box.
- The arrangement key (for the asterisk) includes the pop-outs, so popping a panel out marks the layout as changed.

### Player preview

When previewing as a player, each pop-out shows a pill in its bottom-left corner: "Previewing what players see: <lens>". GM-only panels in a pop-out show their usual placeholder.

### Making the app work in a second document

A pop-out is the same React tree and store, rendered into another window's document. Some code assumed the main `window` and `document`:

| What | Fix |
|---|---|
| Key and pointer listeners on `window`/`document` (map tools, editor, battle, minimap, toolbar, workspace keys) | `windows.ts`: `winOn`/`winOff`/`docOn`/`docOff` attach a listener to every app window, including pop-outs opened later. |
| Leaflet dragging listens to the main document for move and up | `leafletPopout.ts` patches `L.Draggable` to use the map element's own document. |
| The map's resize handling used the main window's animation frame | `MapView` uses the container's own window. |
| Menus measured and portalled into the main window | `MenuList` takes the document of the element it opened from. |
| Theme CSS was scoped to `.wb-dock`, which a pop-out doesn't have | Rules use `.dockview-theme-dark`, which dockview puts on both. |

### Tauri

- `tauri.conf.json`: the main window allows `window.open` for `popout.html` only (`onNewWindow: allowTauriWindow`), at the dev URL and both packaged origins.
- `capabilities/default.json`: `core:window:allow-destroy`, which closing a window by its label needs.
- `apps/desktop/public/popout.html`: the blank page a pop-out loads.

### Code (`apps/desktop/src/`)

| File | Change |
|---|---|
| `workspace/windows.ts` | New. The listener registry over all app windows. |
| `workspace/popoutWindows.ts` | New. Screens, closing windows by label, the main window's close request, `frameOffset`. |
| `leafletPopout.ts` | New. The Leaflet drag patch. |
| `workspace/dock.ts` | `popOut`, `dockBack`, `isPoppedOut`. `reveal` focuses a pop-out. |
| `workspace/layouts.ts` | Pop-outs in `validateDock`, `clampBox`, `clampPopouts`, `popoutPanels`, `POPOUT_URL`. Pop-outs in the arrangement key. |
| `workspace/DockLayout.tsx` | Pop-out life cycle: opening, saving, closing, restoring, the title and preview pill. |
| `workspace/menus.ts`, `workspace/Menu.tsx` | The pop-out and dock-back items. Menus in the right document. |
| `workspace/useLayouts.ts` | Applying a layout with pop-outs. |
| `MapView.tsx`, `MapEditor.tsx`, `MapPanes.tsx`, `battle/BattleView.tsx`, `write/*.tsx`, `workspace/model.ts` | Listeners through `windows.ts`. |

## Checks run

In the native app (`npm run tauri dev`, WebView2), driven over the DevTools protocol, on the Erathis example:

| Check | Result |
|---|---|
| Pop out the Map | A native window; the same Leaflet element, not remounted; styles right. |
| Pan the map in the pop-out by dragging | Works. |
| Map key `i` pressed in the pop-out | Turns on the Inspect tool. |
| Tab menu in the pop-out → Dock back | The Map returns to its place at a usable size; the window closes. |
| Close the pop-out with its ✕ | Its panels close; the status bar says so; the Explorer and Inspector stay. |
| Map + Timeline in one pop-out; close the app; start it | The pop-out comes back with both panels. |
| Reload five times with a pop-out open | It comes back each time at the same place and size, no drift. |
| A saved box on a screen that isn't there (x = 9000) | Opens centred on the primary screen. |
| Select *Aldor* in the main window's Explorer | The popped-out Map's selection follows. |
| Change Aldor's coords in the Inspector, popped out with the Map; undo from the main window's toolbar | The main Undo shows "Set coords of Aldor"; undo restores 1300; the vault file is unchanged. |
| The Text panel (CodeMirror) in a pop-out | Typing and Ctrl+Z work; typing `e` there doesn't switch the map's tool. |
| Player preview with Map features in a pop-out | The pill shows in the pop-out; the GM-only placeholder shows; the pill goes when the preview stops. |
| Two pop-outs (Text, Map); close the app; start it | Both come back where they were. |

In the web build (browser pane): the dock, map keys and the tab menu (now with *Pop out into a window*) still work. Pop-outs themselves can't be tried in the pane, which opens `window.open` in the same tab.

`npx tsc -p apps/desktop --noEmit` is clean. `npm test`: 212 core and 14 desktop tests pass. `vite build` succeeds and includes `popout.html`.

The test runs added keys to the native app's storage; they were removed afterwards.

## Decisions made while building

1. **Menus, not drag, between windows.** dockview can't drag a tab from one native window into another. *Move to ▸*, *Dock back* and *Pop out* cover it.
2. **One scale for all screens.** Tauri gives monitors in physical pixels. Dividing each by its own scale opens gaps between screens with different scaling, so all are divided by the main window's scale. With mixed scaling the boxes are approximate, which is enough to tell whether a window is on a screen.
3. **The main window saves before dockview tears down.** The dock's own `beforeunload` listener is added before any pop-out exists, so it runs ahead of dockview's, which would otherwise close the pop-outs first and save a layout without them.
4. **Closing a pop-out while the app is closing or loading isn't the user closing it** (`quiet`), so its panels aren't closed and the saved layout keeps it.

## Gaps

- ~~No dragging of tabs between windows (decision 1).~~ Since added: a tab let go outside its window docks in the window under the pointer, or pops out (DOCKING.md §6.1, `dragOut.ts`).
- Dialogs (prompts, confirmations, the quick switcher) still open in the main window.
- Not run on macOS or from a packaged build. The packaged origins are in `onNewWindow`, untested.
- In the web build a popup blocker may stop pop-outs from coming back at start. The status bar says so when dockview reports the failure.
- The window title is set through `document.title` only.
- Development builds expose the dock as `window.__wbDock` for test scripts.
