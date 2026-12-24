// The dock (DOCKING.md §5–§8): dockview renders the panels of the registry, with the app's own tabs and
// menus, in the main window and in pop-out windows. The layout is saved per vault, pop-outs included,
// restored on start, and repaired when it can't be.
import { memo, useEffect, useMemo, useReducer, useRef, useState, type FunctionComponent } from "react";
import { createPortal } from "react-dom";
import { DockviewReact, themeDark, type DockviewApi, type DockviewReadyEvent, type IDockviewHeaderActionsProps, type IDockviewPanel, type IDockviewPanelHeaderProps, type IDockviewPanelProps } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { applyBuiltin, applyConstraints, ensureRequired, reveal, rememberPlace, syncMapPanels } from "./dock.ts";
import { watchDragOut } from "./dragOut.ts";
import { arrangementKey, clampPopouts, DEFAULT_LAYOUT, fromOldView, TOOL_PANELS, validateDock, type Box, type SavedDock } from "./layouts.ts";
import { MenuList } from "./Menu.tsx";
import { closePanel, tabMenu, toggleMaximize } from "./menus.ts";
import { kindOf, PANELS } from "./panels.ts";
import { closeAllPopoutWindows, closeWindow, frameOffset, getScreens, onMainWindowCloseRequested, openableBox } from "./popoutWindows.ts";
import { store } from "./prefs.ts";
import { useWorkspaceStore, useWs } from "./store.ts";
import { addAppWindow, removeAppWindow, winOff, winOn } from "./windows.ts";
import type { Ws } from "./model.ts";

const KNOWN = new Set(Object.keys(PANELS));
const dockKey = (root: string) => `wb.dock:${root}`;
type MenuAt = { x: number; y: number; doc: Document };

/** A panel's body: its component with its id and own state, or a placeholder for a GM-only panel while previewing. */
function PanelHost({ kind, props }: { kind: string; props: IDockviewPanelProps }) {
  const previewing = useWs((w) => w.previewing);
  const k = PANELS[kind];
  const C = k.component;
  const { api } = props;
  // the panel's own state lives in dockview's params, so it is saved with the layout
  const [params, setParamsState] = useState<Record<string, unknown>>(() => ({ ...(props.params ?? {}) }));
  const seen = useRef(props.params);
  useEffect(() => {
    const d = api.onDidParametersChange((p) => setParamsState({ ...(p as Record<string, unknown>) }));
    // a panel may set its state as it opens, before this listens
    const now = api.getParameters<Record<string, unknown>>();
    if (JSON.stringify(now) !== JSON.stringify(seen.current ?? {})) setParamsState({ ...now });
    return () => d.dispose();
  }, [api]);
  const setParams = useMemo(() => (p: Record<string, unknown>) => api.updateParameters(p), [api]);
  // a panel opened with addPanel renders before addPanel applies the kind's title: set ours again after
  const setTitle = useMemo(() => {
    let want = "";
    return (t: string) => { want = t; if (api.title !== t) api.setTitle(t); setTimeout(() => { if (api.title !== want) api.setTitle(want); }, 0); };
  }, [api]);
  return (
    <div className="wb-dock-panel" data-wb-panel={kind} data-wb-id={api.id}>
      {previewing && k.gmOnly && kind !== "calculators"
        ? <div className="center muted" data-testid="gm-only">{k.title} is for the GM: players don't see it.</div>
        : <C id={api.id} params={params} setParams={setParams} setTitle={setTitle} />}
    </div>
  );
}
const COMPONENTS: Record<string, FunctionComponent<IDockviewPanelProps>> = Object.fromEntries(
  Object.keys(PANELS).map((kind) => [kind, memo(function DockPanel(props: IDockviewPanelProps) { return <PanelHost kind={kind} props={props} />; })]),
);

/** The app's own tab: icon, title, close; right-click for the tab menu, double-click to maximize, middle-click to close. */
function Tab(props: IDockviewPanelHeaderProps) {
  const ws = useWorkspaceStore();
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // a panel may name itself after it opens (a board, a locked Inspector): show the new title
  const [, retitled] = useState(0);
  useEffect(() => {
    const d = props.api.onDidTitleChange(() => retitled((x) => x + 1));
    retitled((x) => x + 1);   // it may have changed between this tab's render and now
    return () => d.dispose();
  }, [props.api]);
  const id = props.api.id, kind = kindOf(id);
  const panel = () => props.containerApi.getPanel(id);
  const k = PANELS[kind];
  return (
    <div className="wb-tab" data-testid={"tab-" + id} title={props.api.title ?? k?.title}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, doc: e.currentTarget.ownerDocument }); }}
      onDoubleClick={() => { const p = panel(); if (p) toggleMaximize(p); }}
      // the middle button: no autoscroll, and dockview doesn't take it for a drag
      onPointerDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onAuxClick={(e) => { if (e.button !== 1) return; e.preventDefault(); e.stopPropagation(); const p = panel(); if (p && kind !== "explorer") closePanel(ws.getState(), p); }}>
      <span className="wb-tab-icon" aria-hidden>{k?.icon}</span>
      <span className="wb-tab-title">{props.api.title ?? k?.title ?? kind}</span>
      {kind !== "explorer" && (
        <button className="wb-tab-close" title={kind === "battle" ? "Close the battle" : "Close (Ctrl+W)"} aria-label={"Close " + (props.api.title ?? k?.title ?? kind)} data-testid={"close-" + id}
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); const p = panel(); if (p) closePanel(ws.getState(), p); }}>×</button>
      )}
      {menu && panel() && <MenuList items={tabMenu(ws.getState(), props.containerApi, panel()!)} at={menu} doc={menu.doc} onClose={() => setMenu(null)} label={"Tab: " + (k?.title ?? kind)} />}
    </div>
  );
}

/** The ⋮ at the right of a group's tab strip: the same menu as right-clicking its active tab. */
function GroupActions(props: IDockviewHeaderActionsProps) {
  const ws = useWorkspaceStore();
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const p = props.activePanel;
  if (!p) return null;
  return (
    <div className="wb-group-actions">
      <button className="icon" title="Panel menu" aria-label="Panel menu" data-testid={"group-menu-" + p.id}
        onClick={(e) => { const el = e.currentTarget as HTMLElement, r = el.getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 2, doc: el.ownerDocument }); }}>⋮</button>
      {menu && <MenuList items={tabMenu(ws.getState(), props.containerApi, p)} at={menu} doc={menu.doc} onClose={() => setMenu(null)} label="Panel menu" />}
    </div>
  );
}

/** What a pop-out window shows besides its panels: the player-preview banner (§8.3) and its title. */
function PopoutChrome({ win, api }: { win: Window; api: DockviewApi }) {
  const previewing = useWs((w) => w.previewing);
  const lensLbl = useWs((w) => w.lensLbl);
  const active = useWs((w) => w.dock.active);
  const open = useWs((w) => w.dock.open.join());
  // a panel's title can change while it stays in front ("Map: Varn")
  const [titles, bumpTitles] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { const ds = api.panels.map((p) => p.api.onDidTitleChange(bumpTitles)); return () => ds.forEach((d) => d.dispose()); }, [api, open]);
  useEffect(() => {
    // the title: the pop-out's front tab
    const here = api.panels.filter((p) => p.group.element.ownerDocument === win.document);
    const front = here.find((p) => p.api.isActive) ?? here.find((p) => p.api.isVisible) ?? here[0];
    try { win.document.title = (front ? (front.title ?? PANELS[kindOf(front.id)]?.title ?? front.id) + " · " : "") + "Worldbuilder"; } catch { /* closing */ }
  });
  void active; void titles;
  if (!previewing) return null;
  return createPortal(<div className="wb-popout-preview" data-testid="popout-preview">Previewing what players see: {lensLbl}</div>, win.document.body);
}

/**
 * Put the vault's layout back (§7.5): the saved one if it reads and loads, pop-outs clamped to the
 * screens there now, else the built-in matching the old View switch. Returns a message for the status
 * bar when it had to fall back or repair.
 */
function restore(api: DockviewApi, ws: Ws, screens: Box[]): string | null {
  const root = ws.info.root;
  const skip = new URLSearchParams(location.search).has("resetLayout");
  let msg: string | null = skip ? "Started with the default layout (?resetLayout); your saved layouts are kept." : null;
  let saved: SavedDock | null = null;
  const raw = skip ? null : localStorage.getItem(dockKey(root));
  if (raw) {
    try { saved = JSON.parse(raw); } catch { msg = "The saved layout couldn't be read, so the default one is used."; }
  }
  if (saved) {
    const v = saved.version === 1 ? validateDock(saved.dock, KNOWN) : { dock: null, dropped: [] };
    if (v.dock) {
      try {
        // a pop-out saved on a screen left of or above the main one opens at its edge: a negative place would crash (openableBox)
        api.fromJSON(clampPopouts(v.dock, screens, openableBox));
        ws.closedPlaces.current = saved.closed ?? {};
        // nothing is being edited or inspected yet, so the panels that came with a tool wait for it
        for (const kind of saved.tools ?? TOOL_PANELS) {
          const p = api.getPanel(kind);
          if (p && p.group.panels.length > 1) { rememberPlace(p, ws.closedPlaces.current); p.api.close(); }
        }
        // before 11c the built-in chosen was kept with the dock
        if (!ws.chosen && saved.workspace) ws.setChosen({ kind: "builtin", id: saved.workspace, key: arrangementKey(v.dock) });
        if (v.dropped.length) msg = `The saved layout had panels this version doesn't know (${[...new Set(v.dropped)].join(", ")}); they were left out.`;
      } catch (e) {
        api.clear();
        msg = "The saved layout couldn't be restored, so the default one is used: " + (e instanceof Error ? e.message : String(e));
      }
    } else msg = "The saved layout couldn't be read, so the default one is used.";
  }
  if (!api.panels.length) {
    // the first start after docking keeps the old View choice, so nobody's workspace jumps; a broken layout gets Default
    const { layout, reveal: also } = msg && !skip ? { layout: DEFAULT_LAYOUT, reveal: undefined } : fromOldView(store.get<string | null>(`wb.view:${root}`, null));
    applyBuiltin(api, layout, (p) => rememberPlace(p, ws.closedPlaces.current));
    ws.setChosen({ kind: "builtin", id: layout.id, key: arrangementKey(api.toJSON()) });
    if (also) reveal(api, also, ws.closedPlaces.current, { focus: true });
  }
  ensureRequired(api, ws.closedPlaces.current);
  return msg;
}

/** Shrink the tabs behind to icons in every strip too narrow for its tabs, and bring the front one into view. */
function fitTabs(api: DockviewApi, strips: Set<Element>, resized: ResizeObserver) {
  const now = new Set<Element>();
  for (const g of api.groups) {
    const el = g.element.querySelector<HTMLElement>(".dv-tabs-container");
    if (!el) continue;
    now.add(el);
    if (!strips.has(el)) { strips.add(el); resized.observe(el.closest(".dv-tabs-and-actions-container") ?? el); }
    el.classList.remove("wb-tabs-tight");
    if (el.scrollWidth > el.clientWidth + 1) el.classList.add("wb-tabs-tight");
    const front = el.querySelector<HTMLElement>(".dv-active-tab");
    if (!front) continue;
    const a = front.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (a.left < b.left) el.scrollLeft -= b.left - a.left;
    else if (a.right > b.right) el.scrollLeft += a.right - b.right;
  }
  for (const el of strips) if (!now.has(el)) { strips.delete(el); resized.unobserve(el.closest(".dv-tabs-and-actions-container") ?? el); }
}

export const DockLayout = memo(function DockLayout() {
  const ws = useWorkspaceStore();
  const [api, setApi] = useState<DockviewApi | null>(null);
  const [popouts, setPopouts] = useState<Window[]>([]);
  /** While the dock itself replaces or tears down its windows: a pop-out closing then isn't the user closing it. */
  const quiet = useRef(true);
  /** What to do before the page unloads; listened to before any pop-out exists, so it runs ahead of dockview's own listener. */
  const unloading = useRef<(() => void) | null>(null);

  // publish what's in front and focused; keep hidden Map and Text mounted; save the layout
  useEffect(() => {
    if (!api) return;
    const get = ws.getState;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let frozen = false;
    // each pop-out's frame offset, so its saved place is where its content is (see frameOffset)
    const offsets = new WeakMap<Window, { dx: number; dy: number }>();
    const save = () => {
      if (frozen) return;
      const w = get();
      const dock = api.toJSON();
      const wins = api.getPopouts().map((x) => x.window);
      dock.popoutGroups?.forEach((pg, i) => {
        const o = wins[i] && offsets.get(wins[i]);
        if (o && pg.position) pg.position = { ...pg.position, left: pg.position.left + o.dx, top: pg.position.top + o.dy };
      });
      const data: SavedDock = { version: 1, dock, closed: w.closedPlaces.current, tools: [...w.broughtIn.current] };
      store.set(dockKey(w.info.root), data);
    };
    const publish = () => queueMicrotask(() => {
      fit();
      get().setDock({ visible: api.panels.filter((p) => p.api.isVisible).map((p) => p.id), open: api.panels.map((p) => p.id), active: api.activePanel?.id ?? null, key: arrangementKey(api.toJSON()) });
    });
    const later = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 500); };
    const prepare = (p: IDockviewPanel) => { if (PANELS[kindOf(p.id)]?.keepAlive && p.api.renderer !== "always") p.api.setRenderer("always"); };
    api.panels.forEach(prepare);
    applyConstraints(api);
    // tabs that don't fit shrink to icons, and the one in front stays in view
    let fitFrame = 0;
    const strips = new Set<Element>();
    const fit = () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => fitTabs(api, strips, resized)); };
    const resized = new ResizeObserver(fit);
    publish();

    // pop-outs (§8.2): every window gets the app's listeners; closing one closes its panels
    const opened = (w: Window) => {
      addAppWindow(w);
      setPopouts((l) => (l.includes(w) ? l : [...l, w]));
      setTimeout(() => void frameOffset(w).then((o) => { offsets.set(w, o); if (import.meta.env.DEV) (w as unknown as { __wbOffset?: unknown }).__wbOffset = o; later(); }), 300);
    };
    api.getPopouts().map((x) => x.window).forEach(opened);
    const subs: { dispose(): void }[] = [
      api.onDidAddPanel((p) => { prepare(p); applyConstraints(api); publish(); }),
      api.onDidRemovePanel((p) => {
        publish();
        if (p.id === "battle" && get().battle) get().closeBattle();
        // a docked map pane's panel closed by the user (its ×, its window): the pane goes too
        if (kindOf(p.id) === "map" && p.id !== "map" && !syncing && !quiet.current && !frozen) {
          const id = p.id.slice(4), w = get();
          if (w.panes.panes.some((x) => x.id === id)) w.closePane(id);
        }
      }),
      api.onDidActivePanelChange(publish),
      api.onDidMovePanel(() => { applyConstraints(api); publish(); }),
      api.onDidLayoutChange(() => { publish(); later(); }),
      api.onDidAddPopoutGroup((pg) => { opened(pg.window); publish(); later(); }),
      api.onDidPopoutGroupPositionChange(later),
      api.onDidPopoutGroupSizeChange(later),
      api.onWillClosePopoutWindow((e) => {
        const w = e.window;
        // the panels still in it: the user closed the window, or the main window is going
        const inside = api.panels.filter((p) => p.group.element.ownerDocument === w.document).map((p) => p.id);
        removeAppWindow(w);
        setPopouts((l) => l.filter((x) => x !== w));
        void closeWindow(w);
        if (quiet.current || !inside.length) return;
        // dockview puts them back in the grid; closing a pop-out closes them, as in Unity (decision 1)
        setTimeout(() => {
          if (quiet.current) return;
          const names = inside.map((id) => api.getPanel(id)?.title ?? PANELS[kindOf(id)]?.title ?? id).join(", ");
          for (const id of inside) {
            const p = api.getPanel(id);
            if (!p) continue;
            if (id === "battle") get().closeBattle(); else p.api.close();
          }
          ensureRequired(api, get().closedPlaces.current);
          get().setStatus({ text: `Closed the window and its panels (${names}). The Window menu reopens them.`, kind: "info" });
        }, 0);
      }),
      api.onDidOpenPopoutWindowFail((f) => {
        get().setStatus({ text: `A pop-out window couldn't open (${f.reason}); its panels stay in the main window.`, kind: "error" });
      }),
    ];
    // docked map panes (§9): one Map panel per extra pane, kept in step with the workspace's panes.
    // Panels a restored or applied layout brings with no pane of their own get one (adopt).
    let syncing = false, lastPanes: unknown = null, lastMain: boolean | null = null;
    const sync = (adopt: boolean) => {
      const w = get(), main = !!api.getPanel("map");
      if (syncing || (!adopt && w.panes === lastPanes && main === lastMain)) return;
      lastPanes = w.panes; lastMain = main;
      syncing = true;
      try { syncMapPanels(api, w, adopt); } finally { syncing = false; }
    };
    sync(true);
    const stopSync = ws.subscribe(() => sync(false));
    subs.push({ dispose: stopSync }, api.onDidLayoutFromJSON(() => sync(true)),
      api.onDidAddPanel((p) => { if (kindOf(p.id) === "map") queueMicrotask(() => sync(p.id !== "map")); }),
      api.onDidRemovePanel((p) => { if (p.id === "map") queueMicrotask(() => sync(false)); }));

    // the main window closing or reloading: save with the pop-outs, then close them so none is left without its opener
    const leaving = async () => {
      if (frozen) return;
      clearTimeout(saveTimer);
      save();
      frozen = true;
      quiet.current = true;
      await closeAllPopoutWindows(api.getPopouts().map((x) => x.window));
    };
    unloading.current = () => void leaving();
    const stopClosing = onMainWindowCloseRequested(leaving);
    // a tab or group let go outside its window: docked in another window, or popped out (§6.1)
    subs.push({ dispose: watchDragOut(api, () => get().closedPlaces.current) });
    const flush = () => { clearTimeout(saveTimer); save(); };
    addEventListener("pagehide", flush);
    return () => { unloading.current = null; subs.forEach((s) => s.dispose()); cancelAnimationFrame(fitFrame); resized.disconnect(); stopClosing(); removeEventListener("pagehide", flush); flush(); };
  }, [api, ws]);

  // keys (§5.5), in every window: Shift+Space maximizes the panel under the pointer, Ctrl+Tab cycles a group's tabs, Ctrl+W closes the focused one
  useEffect(() => {
    if (!api) return;
    let px = 0, py = 0, pdoc: Document = document;
    const move = (e: PointerEvent) => { px = e.clientX; py = e.clientY; pdoc = (e.target as Node | null)?.ownerDocument ?? document; };
    const key = (e: KeyboardEvent) => {
      const t = e.target as Element | null;
      const typing = !!t?.closest?.(".cm-editor, input, textarea, select, [contenteditable=true]");
      if (e.code === "Space" && e.shiftKey && !e.ctrlKey && !e.altKey && !typing) {
        const kind = pdoc.elementFromPoint(px, py)?.closest("[data-wb-panel]")?.getAttribute("data-wb-panel");
        const p = kind ? api.getPanel(kind) : undefined;
        if (p) { e.preventDefault(); toggleMaximize(p); }
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key === "Tab") {
        const g = api.activeGroup;
        if (!g || g.panels.length < 2) return;
        e.preventDefault();
        const i = g.panels.findIndex((p) => p.id === g.activePanel?.id);
        g.panels[(i + (e.shiftKey ? -1 : 1) + g.panels.length) % g.panels.length].api.setActive();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "w") {
        const p = api.activePanel;
        if (p && p.id !== "explorer") { e.preventDefault(); closePanel(ws.getState(), p); }
      }
    };
    winOn("pointermove", move, true);
    winOn("keydown", key);
    return () => { winOff("pointermove", move, true); winOff("keydown", key); };
  }, [api, ws]);

  const onReady = useMemo(() => (e: DockviewReadyEvent) => {
    addEventListener("beforeunload", () => unloading.current?.());
    // pop-out windows left from before a reload have no page driving them any more: close them first.
    // Then the screens, so saved pop-outs open on a screen that's there.
    void closeAllPopoutWindows([]).then(getScreens).then((screens) => {
      const w = ws.getState();
      quiet.current = true;
      const msg = restore(e.api, w, screens);
      w.dockApi.current = e.api;
      // for tests driving the app (development builds only)
      if (import.meta.env.DEV) (window as unknown as { __wbDock?: DockviewApi }).__wbDock = e.api;
      if (msg) w.setStatus({ text: msg, kind: "info" });
      setApi(e.api);
      // pop-outs open asynchronously; after that a closing window is the user's doing
      setTimeout(() => { quiet.current = false; }, 1500);
    });
  }, [ws]);

  return (
    <main className="panes wb-dock-host">
      <DockviewReact className="wb-dock" theme={themeDark} components={COMPONENTS} defaultTabComponent={Tab} rightHeaderActionsComponent={GroupActions}
        onReady={onReady} disableFloatingGroups popoutUrl="/popout.html"
        // pointer events, not HTML5 drag-and-drop: Tauri's file-drop handler swallows HTML5 drags in WebView2,
        // and the pointer stays heard outside the window, so a tab let go there can pop out (dragOut.ts)
        dndStrategy="pointer" />
      {api && popouts.map((w, i) => <PopoutChrome key={i} win={w} api={api} />)}
    </main>
  );
});
