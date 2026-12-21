# Phase 11a report: spike, then the workspace store

Date: 2026-12-21. Scope (from [DOCKING.md §11](DOCKING.md#11-phasing)):

0. **Spike:** decide [§8.1](DOCKING.md#81-approach-one-javascript-app-several-windows) (one JavaScript app, several windows) against [§8.4](DOCKING.md#84-fallback-if-one-context-pop-outs-fail-on-desktop) (one app per window), and whether dockview replaces most of §5.2–§6.
1. The workspace store (§5.1) and the panel registry (§4.2).
2. Each region of `Workspace` becomes a panel kind, rendered into today's fixed grid from a hard-coded tree.

*Done when:* every view, mode and right-column behaviour works as before; App.tsx's `Workspace` is under 300 lines; the spike's verdict is written down.

**Status: all three steps done.** The spike was run in the native app on Windows. Steps 1–2 were checked in the web build.

---

## Step 0: the spike

### Verdict

1. **§8.1 works on Windows.** A pop-out opened with `window.open` becomes a real Tauri window that shares the main window's JavaScript context. The §8.4 fallback isn't needed there.
2. **dockview fits.** It does tabs, splits, floating groups, pop-outs and JSON layouts, and none of the moves remount a panel. It replaces the hand-written docking in §5.2–§6. The Phase 11b plan should be redone around it (see [Consequences for the plan](#consequences-for-the-plan)).
3. **Leaflet needs a small patch** to drag in a pop-out, as §8.2 expected.

### How it was tested

On the throwaway branch `spike/11a-popout`, a page at `?spike` (or `VITE_SPIKE=auto`) runs the checks on its own and sends each result to the page, the console and, in the native app, the `tauri dev` output:

- **Part A (hand-written, §8.1):** a Leaflet map, a CodeMirror editor and a small inspector, rendered through one React portal into a long-lived host `<div>`. The host is moved between the main window and a pop-out.
- **Part B (dockview-react 8.11.1, MIT):** the same three panels in a `DockviewReact`.

Mouse drags and wheel events are synthetic but go through the browser's own event path. Typing uses `execCommand("insertText")`, which goes through the browser's input path as real typing does.

**Run:** native app on Windows 11 with WebView2, in `tauri dev`. **Result:** 37 pass, 1 fail, and the fail is the expected unpatched Leaflet drag.

### Setup it needed

- **Tauri:** `onNewWindow: { action: "allowTauriWindow", urls: [...] }` on the main window in `tauri.conf.json`. It's built into Tauri 2.13, so no Rust code is needed. Pop-outs get the labels `main-created-N`. `urls` is limited to `…/popout.html` in dev and in production.
- **A blank page:** `public/popout.html`, a same-origin page for both approaches (dockview asks for one by default).
- **Permissions:** the capability file gains `core:window:allow-minimize` and `allow-unminimize`, used only by the test. Closing a pop-out from the main window uses the existing `allow-close`.

### Results

| Check | Result |
|---|---|
| `window.open` returns a window in Tauri | ✅ a `main-created-0` Tauri window, loaded in about 130 ms |
| Same context: `child.document` and `child.opener === window` | ✅ |
| Live map and editor moved into the pop-out without remounting (adoption) | ✅ |
| Copied styles apply in the pop-out | ✅ |
| Leaflet drag in the pop-out, **unpatched** | ❌ as expected: Leaflet listens for `mousemove`/`mouseup` on the main `document` |
| Leaflet drag with the patch below | ✅ |
| Leaflet wheel zoom | ✅ no patch needed |
| CodeMirror made in the main window, moved: typing and measuring | ✅ |
| Map and editor remounted inside the pop-out | ✅ |
| React `onClick` inside the portal in the pop-out | ✅ |
| Store change in the main window re-renders the pop-out | ✅ |
| `keydown` in the pop-out reaches the main window's listeners | no, as expected: shortcuts need a listener in each window (§5.5) |
| Main window minimized: pop-out keeps animating (rAF), Leaflet pan animation finishes, React updates arrive | ✅ WebView2 didn't throttle the minimized main window: 92 frames in 1.5 s |
| Closing the pop-out (Tauri close request): `closed`, `pagehide`, panels go back | ✅ |
| Map and editor made in the pop-out still work after moving back to the main window | ✅ |
| dockview: move to another group, split: no remount | ✅ |
| dockview: floating group, `toJSON` / `fromJSON` | ✅ |
| dockview: `addPopoutGroup` in Tauri, map in the child document, no remount, patched drag | ✅ |
| dockview: closing the pop-out window puts the panel back in the grid | ✅ |

### The Leaflet patch

Leaflet's `Draggable` adds its move and up listeners to the global `document`, so in a pop-out it never sees them. The drag never starts, and `Draggable._dragging` stays set until a `mouseup` reaches the main document. The fix wraps `_onDown` and `finishDrag` so these listeners go on `this._element.ownerDocument` instead.

It is checked when each drag starts, so a map keeps working after it moves between windows. **The patch must be installed before the first map is created**, because Leaflet binds `_onDown` when dragging is enabled. The first spike run proved this the hard way: the patch had no effect on a map that already existed.

In the app it belongs in one module that `MapView` imports. Two other places use the main document but were not a problem in the spike:
- the `leaflet-dragging` class on `body`;
- `disableTextSelection`.

### Not proven yet

- **macOS (WKWebView) and Linux (WebKitGTK).** Only Windows was run. Tauri's `allowTauriWindow` targets all three, but on macOS the webview configuration has to match. Run the spike on a Mac before Phase 11d ships.
- **A packaged build.** Only `tauri dev` was run, with the origin `http://localhost:1420`. The `urls` scope also lists `http://tauri.localhost` and `tauri://localhost`, but neither was tried.
- **A real hand on the mouse.** The checks are synthetic. A one-minute manual check before 11d: drag the map, type, and close the pop-out with its own ✕ button.
- **A plain browser.** The built-in browser pane opens `window.open` in the same tab, so the web build wasn't run in Chrome. WebView2 is Chromium, so a difference is unlikely.
- **Touch and pen.** Leaflet's pointer code (`DomEvent.Pointer.js`) also binds to the main `document`, so a touch screen may need the same patch there.
- **A main window covered by another window, but not minimized.** Not tested. Minimized was fine.
- **Monitors and bounds:** restoring a pop-out's position and clamping it to the screens present (§8.2) is left for 11d.
- **Noise:** a `ResizeObserver loop completed with undelivered notifications` warning came up once when the host moved. It's harmless, but the map's `invalidateSize` should be deferred to a frame.

### Consequences for the plan

- **§8.4 is dropped** unless the macOS run fails.
- **Use dockview.** That answers [DOCKING.md §12](DOCKING.md#12-risks-and-open-questions) open question 3 with a yes, which is the user's call. dockview:
  - renders each panel once and moves its DOM, so it covers §5.3;
  - does drop zones, splitters, tabs and floating groups, which covers §6.1–§6.2;
  - serializes layouts, which covers the storage half of §7;
  - pops out with `window.open`, which covers most of §8.

  Our own `dock/model.ts` shrinks to: the panel registry, `validate` over dockview's JSON (unknown kinds dropped, required singletons re-added), the built-in layouts, and Reveal. Keep §6.3–§6.4 (the tab menu and Window menu) as our own UI, through dockview's API.
- **Still needed with dockview:**
  - the Leaflet patch;
  - a keydown listener in each pop-out, forwarding global shortcuts (§5.5);
  - CodeMirror's `root` set to the panel's document when an editor is created in a pop-out. A moved editor kept working in the spike, but a new one should still get the right root;
  - `usePanelWindow()` for the roughly 37 `document.*` and `window.addEventListener` calls.
- **dockview's remaining open questions:** its look (themes, and our own tab component to match the app's style) and its bundle size. Both should be checked when 11b starts.

---

## Steps 1–2: the workspace store and panel kinds

*Done when:*

| Check | Result |
|---|---|
| Every view, mode and right-column behaviour works as before | ✅ checked in the web build (below) |
| App.tsx's `Workspace` is under 300 lines | ✅ 8 lines; App.tsx is 76, down from 969 |
| The spike's verdict is written down | ✅ above |

No visible change. The code moved; the JSX inside each panel is today's, unchanged.

### What was built (`apps/desktop/src/workspace/`)

| File | What it holds |
|---|---|
| `model.ts` | `useWorkspaceModel(props)`: Workspace's state, derived values, effects and commands (about 190 names), moved as they were. `Ws` is its return type. |
| `store.ts` | The workspace store (`getState`, `publish`, `subscribe`) and `useWs(selector?)`, built on `useSyncExternalStore`. A selector's result is compared shallowly, so `(w) => ({ a: w.a, b: w.b })` doesn't cause extra renders. |
| `prefs.ts` | localStorage preferences (`store`), saved map layers, and new-map defaults. |
| `panels.ts` | The panel registry (§4.2): 12 kinds, each with a title, icon, `multi`, `gmOnly`, `keepAlive`, its default placement and its component. |
| `panels/*.tsx` | One component per kind: Explorer, Map, Timeline, Table, Graph, Calculators, Text, Inspector, Map features, Locality, Outline, Battle. Also the non-dockable TopBar, StatusBar and Dialogs. |
| `FixedLayout.tsx` | Today's three columns from a hard-coded tree. The View switch picks the centre panels, and the §4.3 rules pick the right-hand one. |

`Workspace` calls the model, publishes the snapshot to the store after each render, and renders a memoized shell. The panels read only from the store, so they need no props. They'll work the same inside dockview's portals and in pop-outs.

### Decisions made while building

- **The state stays in React hooks, with one owner.** §5.1 describes a plain-object store that owns the state. But the state is tied up with about 30 effects: saving preferences, the player link, shape checks, tools that end when their note goes away.
  - So `useWorkspaceModel` keeps them as they were, and the store is read-only to panels: it is the snapshot the Workspace publishes.
  - Commands such as `openNote`, `run` and `reveal` (from 11b) go through the snapshot.
  - A slice can move into the store later, one at a time, if a panel needs to change it without a Workspace render.
- **Per-panel state waits for Phase 11e.** Today each kind is open once, so the map's `where`, the Table's prefs and the Text panel's tabs stay in the model, keyed per vault as before. §5.1 moves them into each panel's own state when several instances can be open.
- **Minimap stays inside Outline.** It is a slot of `WriteSidebar`. It becomes its own panel in 11b, with the other kinds that need splitting out.
- **Two panels gained guards.** These states couldn't happen in the old layout, but can in a dock:
  - Battle with no battle open renders nothing.
  - Locality with no point picked shows a hint.
- **Table and Graph are separate kinds.** They used to share one column `<div>`, so switching between them now remounts the time bar under them. Nothing visible changes.
- **A one-off script did the move.** It sliced App.tsx and listed the names each panel uses, so no JSX was retyped. Later edits are by hand; the script isn't kept.

### Tests

- **Typecheck:** `npm run typecheck` is clean.
- **Core:** `npm test` passes, 212 of 212. Core is untouched.
- **Web build, sample world** (`worldbuilder-web`, Erathis):
  - **Views:** Map, Timeline, Both, Table, Graph, Calc and Text each show the right centre panels and the right-hand column.
  - **Right-hand column:** selecting a note shows the Inspector; E shows Map features with the tool rail; I and a click on the map show Locality; turning a mode off returns to the Inspector.
  - **Panes:** Side by side gives two maps; Single gives one.
  - **Editing:** an edit enables Undo; Undo reverts it and says so in the status bar.
  - **Ctrl+O:** opens the quick switcher.
  - **Player preview:** the banner shows, the Inspector reads the note, and Calc shows its GM-only placeholder.
  - **Battle view:** Battle of Greyford opens in place of the centre, and Back to the map returns to it.
  - **Console:** no errors.
- **Not run:** the native window for steps 1–2.
