# Phase 11b report: docking in the main window

Date: 2026-12-21. Scope (from [DOCKING.md §11](DOCKING.md#phase-11b-docking-in-the-main-window)):

- `dockview-react` as the dock renderer, with the app's own tab component and theme.
- The panel registry feeds its components.
- Our validate, the built-in Default layout and Reveal, over dockview's API.
- The tab menu, maximize, the Window menu, focus and shortcuts.
- The current layout saved per vault, and **Reset to default**.
- The View switch becomes the workspace switch.
- Floating groups are off.

*Done when:* the Inspector can be dragged under the Explorer and the Timeline beside the Map, a reload restores it, the map isn't remounted by the moves, and Reset to default brings back today's look.

**Status: done in the web build.** The native app has not been run for this phase.

---

## What was built (`apps/desktop/src/workspace/`)

| File | What it does |
|---|---|
| `layouts.ts` | Pure, no dockview import. It holds the built-in arrangements (Map, Both, Timeline, Write, Calc), `fromOldView` (the old `wb.view` value → a built-in), the `SavedDock` format, and `validateDock`. `validateDock` drops unknown panel kinds, mismatched ids, empty groups and branches, panels in no group, and floating and pop-out groups. |
| `layouts.test.ts` | 9 tests on the above. They run with `npm test` (the desktop app now has a `test` script). |
| `dock.ts` | Everything that works on dockview's API: `applyBuiltin`, `reveal` (with remembered places for closed panels and fallbacks), `rememberPlace`, `moveToEdge`, and `applyConstraints` (a group's minimum width is the largest of its panels'). |
| `DockLayout.tsx` | The `DockviewReact` host. It has the app's own tab (icon, title, ×; double-click maximizes; right-click opens the tab menu) and a ⋮ per group. It restores the layout on start and saves it 500 ms after a change, and again on `pagehide`. It publishes which panels are in front and which is focused, keeps the Map and Text mounted when hidden, and handles the dock shortcuts. |
| `menus.ts`, `Menu.tsx` | The tab menu (Maximize/Restore, Close, Add tab, Move to: the four window edges or another group), the Window menu and the Layout menu. Also a small menu component with one level of submenus. |
| `FixedLayout.tsx` | Deleted. |

### Other changes

- **`model.ts`:** `viewMode` is gone. What the code used to ask of the view now asks the dock:
  - `shown(kind)` tells whether a panel is in front;
  - `reveal(kind)` brings a panel forward or opens it;
  - `textShown` is true when the Text panel is in front;
  - `mapKeys` is false while a keyboard panel (Text, Timeline, Table, Graph, Calculators, Battle) is focused.
- **Context reveal at the right:** Locality when inspecting, Map features in edit mode, Outline while writing, otherwise the Inspector. Each comes forward when the context changes to it, not on every render, so a tab picked by hand stays put.
- **Battle:** opens as a tab of the Map's group. Closing its tab ends the battle.
- **Top bar:** the View switch is now the **workspace switch**: Map, Timeline, Both, Calc, Text. Each applies a built-in arrangement. Table and Graph moved to the **Window** menu, which lists every panel kind and ticks the ones in front. The **Layout** menu has *Reset to default*.
- **`MapEditor`:** gained a `keys` prop. While another panel has the keyboard, the map's single-key shortcuts are off.
- **`styles.css`:** the dock in the app's colours (the `--dv-*` variables), an accent line under the focused group's tabs, and the menus.
- **`package.json`:** `dockview-react@^8.11.1`. It had only been added on the spike branch.

### Keys

| Key | Does |
|---|---|
| Shift+Space | Maximize or restore the panel under the pointer. Not while typing. |
| Ctrl+Tab / Ctrl+Shift+Tab | Next or previous tab in the focused group. |
| Ctrl+W | Close the focused panel. Not the Explorer. |
| Ctrl+Shift+E | Bring the Text panel forward, or go back to the last Map or Timeline. Unchanged. |

## Decisions made while building

1. **Workspaces close what they don't use.** Choosing *Calc* closes the Map instead of hiding it behind a tab, so the built-ins look exactly like the old views. Going between Map and Both keeps the same Leaflet map, because the Map is in both.
2. **Kept-alive panels render with `renderer: "always"`.** For the Map and Text this is dockview's overlay mode, so they aren't torn down when another tab comes forward. In this mode they live in `.dv-render-overlay`, not inside their group's content element.
3. **Required panels.** There is always an Explorer. There is always an Inspector too, unless an Outline is open: the Write workspace has none.
4. **Restoring is defensive.**
   - A saved layout goes through `validateDock`, then `fromJSON` inside a try/catch.
   - If there's nothing usable, the old `wb.view` choice picks the built-in. That's a one-way migration of today's View switch; named layouts and their own migration come in 11c.
   - `?resetLayout` in the URL starts on the default layout.
   - Any repair is reported in the status bar.
5. **Saved per vault**, under `wb.dock:<vault root>`, with the remembered places of closed panels and the current workspace. Layouts shared across vaults come in 11c, as decided.
6. **Moves are possible without dragging.** Everything a drag does is also in the tab menu: Move to an edge of the window, or into another group. This is for the keyboard, a trackpad, and tests.

## Tests

- `npx tsc -p apps/desktop --noEmit`: clean.
- `npm test`: core 212/212, desktop 9/9.
- `vite build`: builds. There is a chunk-size warning, the same kind the app already had.

### Checked in the web build (browser pane, Erathis vault)

| Check | Result |
|---|---|
| Start: Explorer \| Map \| Inspector + Map features + Locality, sized like before (184 / 512 / 328 px at 1024 wide) | ✔ |
| Workspace switch through Both, Timeline, Calc, Text, Map | ✔ Each gives its arrangement. Map ↔ Both keeps the same Leaflet container. |
| **Inspector dragged under the Explorer** (tab drag onto the bottom of the Explorer's group) | ✔ |
| **Timeline dragged beside the Map** (tab drag onto the right edge of the Map's group) | ✔ The same Leaflet container before and after, so no remount. |
| The same moves through the tab menu (Move to → Right/Bottom of the window) | ✔ |
| **Reload restores the layout** | ✔ The same five groups at the same sizes. |
| **Reset to default** | ✔ Back to Explorer \| Map \| Inspector group at the default widths, map not remounted. |
| Context reveal: pick a note → Inspector; Edit → Map features; Edit off → Inspector | ✔ |
| Battle: opens as a tab beside the Map and in front; its × ends the battle and the Map comes back | ✔ |
| Ctrl+Shift+E: Text opens with its editor, then back to the Map | ✔ |
| Double-click a tab: maximizes, then restores | ✔ |
| Changing the map while it's hidden behind another tab: still framed right when shown | ✔ |
| Player preview: Map features shows the GM-only placeholder | ✔ |
| Window menu lists every panel (Table and Graph keep `view-table`/`view-graph`) | ✔ |
| Console errors from these page loads | none |

**How the drags were done.** The browser pane's mouse drag doesn't start HTML5 drag-and-drop, which is what dockview's tabs use. The two drags were made with real `DragEvent`s through the browser's own event path: dragstart on the tab, then dragover and drop on the element under the drop point. That exercises dockview's own drop handling. It isn't a physical mouse.

### Not checked

- The native app (Tauri and WebView2). Worth a run before 11d, and a hand drag with a real mouse there.
- Focus mode inside the dock. The code maximizes the Text panel, but only the maximize itself was checked.
- Narrow windows: the minimum widths are set, but not tried below 1024 px.
