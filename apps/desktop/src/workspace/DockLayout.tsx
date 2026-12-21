// The dock (DOCKING.md §5–§6, Phase 11b): dockview renders the panels of the registry, with the app's
// own tabs and menus. The layout is saved per vault, restored on start, and repaired when it can't be.
import { memo, useEffect, useMemo, useState, type FunctionComponent } from "react";
import { DockviewReact, themeDark, type DockviewApi, type DockviewReadyEvent, type IDockviewHeaderActionsProps, type IDockviewPanel, type IDockviewPanelHeaderProps, type IDockviewPanelProps } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { applyBuiltin, applyConstraints, ensureRequired, reveal, rememberPlace } from "./dock.ts";
import { arrangementKey, DEFAULT_LAYOUT, fromOldView, validateDock, type SavedDock } from "./layouts.ts";
import { MenuList } from "./Menu.tsx";
import { closePanel, tabMenu, toggleMaximize } from "./menus.ts";
import { PANELS } from "./panels.ts";
import { store } from "./prefs.ts";
import { useWorkspaceStore, useWs } from "./store.ts";
import type { Ws } from "./model.ts";

const KNOWN = new Set(Object.keys(PANELS));
const dockKey = (root: string) => `wb.dock:${root}`;

/** A panel's body: its component, or a placeholder for a GM-only panel while previewing. */
function PanelHost({ kind }: { kind: string }) {
  const previewing = useWs((w) => w.previewing);
  const k = PANELS[kind];
  const C = k.component;
  return (
    <div className="wb-dock-panel" data-wb-panel={kind}>
      {previewing && k.gmOnly && kind !== "calculators"
        ? <div className="center muted" data-testid="gm-only">{k.title} is for the GM: players don't see it.</div>
        : <C />}
    </div>
  );
}
const COMPONENTS: Record<string, FunctionComponent<IDockviewPanelProps>> = Object.fromEntries(
  Object.keys(PANELS).map((kind) => [kind, memo(function DockPanel() { return <PanelHost kind={kind} />; })]),
);

/** The app's own tab: icon, title, close; right-click for the tab menu, double-click to maximize. */
function Tab(props: IDockviewPanelHeaderProps) {
  const ws = useWorkspaceStore();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const kind = props.api.id;
  const panel = () => props.containerApi.getPanel(kind);
  const k = PANELS[kind];
  return (
    <div className="wb-tab" data-testid={"tab-" + kind} title={k?.title}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }); }}
      onDoubleClick={() => { const p = panel(); if (p) toggleMaximize(p); }}>
      <span className="wb-tab-icon" aria-hidden>{k?.icon}</span>
      <span className="wb-tab-title">{props.api.title ?? k?.title ?? kind}</span>
      {kind !== "explorer" && (
        <button className="wb-tab-close" title={kind === "battle" ? "Close the battle" : "Close (Ctrl+W)"} aria-label={"Close " + (k?.title ?? kind)} data-testid={"close-" + kind}
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); const p = panel(); if (p) closePanel(ws.getState(), p); }}>×</button>
      )}
      {menu && panel() && <MenuList items={tabMenu(ws.getState(), props.containerApi, panel()!)} at={menu} onClose={() => setMenu(null)} label={"Tab: " + (k?.title ?? kind)} />}
    </div>
  );
}

/** The ⋮ at the right of a group's tab strip: the same menu as right-clicking its active tab. */
function GroupActions(props: IDockviewHeaderActionsProps) {
  const ws = useWorkspaceStore();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const p = props.activePanel;
  if (!p) return null;
  return (
    <div className="wb-group-actions">
      <button className="icon" title="Panel menu" aria-label="Panel menu" data-testid={"group-menu-" + p.id}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 2 }); }}>⋮</button>
      {menu && <MenuList items={tabMenu(ws.getState(), props.containerApi, p)} at={menu} onClose={() => setMenu(null)} label="Panel menu" />}
    </div>
  );
}

/**
 * Put the vault's layout back (§7.5): the saved one if it reads and loads, else the built-in matching
 * the old View switch. Returns a message for the status bar when it had to fall back or repair.
 */
function restore(api: DockviewApi, ws: Ws): string | null {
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
        api.fromJSON(v.dock);
        ws.closedPlaces.current = saved.closed ?? {};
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

export const DockLayout = memo(function DockLayout() {
  const ws = useWorkspaceStore();
  const [api, setApi] = useState<DockviewApi | null>(null);

  // publish what's in front and focused; keep hidden Map and Text mounted; save the layout
  useEffect(() => {
    if (!api) return;
    const get = ws.getState;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      const w = get();
      const data: SavedDock = { version: 1, dock: api.toJSON(), closed: w.closedPlaces.current };
      store.set(dockKey(w.info.root), data);
    };
    const publish = () => queueMicrotask(() => {
      get().setDock({ visible: api.panels.filter((p) => p.api.isVisible).map((p) => p.id), active: api.activePanel?.id ?? null, key: arrangementKey(api.toJSON()) });
    });
    const prepare = (p: IDockviewPanel) => { if (PANELS[p.id]?.keepAlive && p.api.renderer !== "always") p.api.setRenderer("always"); };
    api.panels.forEach(prepare);
    applyConstraints(api);
    publish();
    const subs = [
      api.onDidAddPanel((p) => { prepare(p); applyConstraints(api); publish(); }),
      api.onDidRemovePanel((p) => { publish(); if (p.id === "battle" && get().battle) get().closeBattle(); }),
      api.onDidActivePanelChange(publish),
      api.onDidMovePanel(() => { applyConstraints(api); publish(); }),
      api.onDidLayoutChange(() => { publish(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 500); }),
    ];
    const flush = () => { clearTimeout(saveTimer); save(); };
    addEventListener("pagehide", flush);
    return () => { subs.forEach((s) => s.dispose()); removeEventListener("pagehide", flush); flush(); };
  }, [api, ws]);

  // keys (§5.5): Shift+Space maximizes the panel under the pointer, Ctrl+Tab cycles a group's tabs, Ctrl+W closes the focused one
  useEffect(() => {
    if (!api) return;
    let px = 0, py = 0;
    const move = (e: PointerEvent) => { px = e.clientX; py = e.clientY; };
    const key = (e: KeyboardEvent) => {
      const t = e.target as Element | null;
      const typing = t instanceof Element && !!t.closest(".cm-editor, input, textarea, select, [contenteditable=true]");
      if (e.code === "Space" && e.shiftKey && !e.ctrlKey && !e.altKey && !typing) {
        const kind = document.elementFromPoint(px, py)?.closest("[data-wb-panel]")?.getAttribute("data-wb-panel");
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
    addEventListener("pointermove", move, true);
    addEventListener("keydown", key);
    return () => { removeEventListener("pointermove", move, true); removeEventListener("keydown", key); };
  }, [api, ws]);

  const onReady = useMemo(() => (e: DockviewReadyEvent) => {
    const w = ws.getState();
    const msg = restore(e.api, w);
    w.dockApi.current = e.api;
    if (msg) w.setStatus({ text: msg, kind: "info" });
    setApi(e.api);
  }, [ws]);

  return (
    <main className="panes wb-dock-host">
      <DockviewReact className="wb-dock" theme={themeDark} components={COMPONENTS} defaultTabComponent={Tab} rightHeaderActionsComponent={GroupActions}
        onReady={onReady} disableFloatingGroups />
    </main>
  );
});
