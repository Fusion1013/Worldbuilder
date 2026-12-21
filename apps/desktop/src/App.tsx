import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { compileQuery, ENVIRONMENT_PATH, fillTemplate, linkTarget, newNoteText, parseBox, STARTER_ENVIRONMENT, Vault, type Cursor, type MapInfo, type Mismatch, type Mutation, type Pt, type Shape, type ShapeIssue } from "@worldbuilder/core";
import { rewrite, shapeIssues } from "./editor/checks.ts";
import {
  AlignMenu, compareDates, extentMutation, LAYOUTS, MAIN, NO_PANES, OverlayBlend, PaneHeader, othersOf, paneBus, parentPaneOf, useFootprint, usePaneLinks, withLayout,
  type PaneInfo, type PaneLayout, type PaneState, type PanesState,
} from "./MapPanes.tsx";
import { Explorer } from "./Explorer.tsx";
import { MapView, type LayerState, type LinkSettings, type MapTarget } from "./MapView.tsx";
import { NotePanel } from "./NotePanel.tsx";
import { NewNoteDialog, type NewNoteRequest } from "./NewNoteDialog.tsx";
import { FilterBar, buildQuery, EMPTY_FILTER, type FilterState } from "./FilterBar.tsx";
import { LayersPanel, LinksPanel, rangeColor, RangesPanel } from "./LayersPanel.tsx";
import { QuickSwitcher } from "./QuickSwitcher.tsx";
import { SchemaEditor } from "./SchemaEditor.tsx";
import { AssetManager } from "./AssetManager.tsx";
import { TimeBar, type SyncGroup } from "./TimeBar.tsx";
import { Timeline } from "./Timeline.tsx";
import { CalendarEditor } from "./CalendarEditor.tsx";
import { HistoryMenu } from "./HistoryMenu.tsx";
import { SKETCH_ACTIVE } from "./editor/sketches.ts";
import { MapEditor, type Tool } from "./MapEditor.tsx";
import { FeaturesPanel } from "./editor/FeaturesPanel.tsx";
import { issueId, loadDismissed, RegionChecks } from "./RegionChecks.tsx";
import { BattleView } from "./battle/BattleView.tsx";
import { InlinePlayback } from "./battle/InlinePlayback.tsx";
import { fromLL, toLL, type MapHandle } from "./mapcoords.ts";
import { lensLabel, PlayersMenu, usePlayerLink, usePreviewVault, type PlayersState } from "./player/gm.tsx";
import type { PlayerViewState } from "./player/channel.ts";
import { ReadNote } from "./player/ReadNote.tsx";
import { TableView } from "./TableView.tsx";
import { GraphView } from "./GraphView.tsx";
import { CalculatorsView } from "./calc/CalculatorsView.tsx";
import { HinterlandOverlay, HINTERLAND_DEFAULT, type HinterlandState } from "./calc/HinterlandOverlay.tsx";
import { ExportDialog } from "./ExportDialog.tsx";
import { DEFAULT_TEXT_PREFS, TextView, type TextPrefs } from "./write/TextView.tsx";
import { Minimap } from "./write/Minimap.tsx";
import { TabStrip, useTabs } from "./write/tabs.tsx";
import type { EditorView } from "@codemirror/view";
import { WriteSidebar } from "./write/WriteSidebar.tsx";
import { LocalityPanel } from "./LocalityPanel.tsx";
import { mapStartCursor } from "./timeui.ts";
import { isTauri, openVault, type VaultInfo } from "./platform.ts";
import { useVaultVersion } from "./util.ts";

type Status = { text: string; kind: "info" | "error" } | null;
type ViewMode = "map" | "timeline" | "split" | "table" | "graph" | "text" | "calc";

export function App() {
  const [vault, setVault] = useState<Vault | null>(null);
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [phase, setPhase] = useState<"starting" | "welcome" | "loading" | "ready">("starting");
  const [loadInfo, setLoadInfo] = useState("");
  const [status, setStatus] = useState<Status>(null);
  const version = useVaultVersion(vault);

  const open = useCallback(async (pick: boolean) => {
    try {
      const o = await openVault({ pick });
      if (!o) { setPhase((p) => (p === "starting" ? "welcome" : p)); return; }
      setPhase("loading");
      const v = new Vault(o.fs);
      const r = await v.load();
      v.watch();
      setVault((old) => { old?.close(); return v; });
      setInfo(o.info);
      setLoadInfo(`${r.notes} notes indexed in ${Math.round(r.ms)} ms`);
      setPhase("ready");
      if (import.meta.env.DEV) (window as any).__wb = { vault: v };
    } catch (e) {
      setStatus({ text: "Couldn't open the vault: " + (e instanceof Error ? e.message : String(e)), kind: "error" });
      setPhase("welcome");
    }
  }, []);

  useEffect(() => { void open(false); }, [open]);

  if (phase === "starting" || phase === "loading") return <div className="center muted">{phase === "loading" ? "Indexing vault…" : ""}</div>;
  if (phase === "welcome" || !vault || !info) {
    return (
      <div className="center welcome">
        <h1>Worldbuilder</h1>
        <p>Open an Obsidian vault, or any folder of Markdown notes. Notes stay as plain files: you can keep editing them in Obsidian.</p>
        <button className="primary" onClick={() => open(true)}>Open vault folder…</button>
        {status && <div className={"banner " + status.kind}>{status.text}</div>}
      </div>
    );
  }
  return <Workspace key={info.root} vault={vault} info={info} version={version} loadInfo={loadInfo} status={status} setStatus={setStatus} onOpenVault={() => open(true)} />;
}

interface WorkspaceProps {
  vault: Vault; info: VaultInfo; version: number; loadInfo: string;
  status: Status; setStatus: (s: Status) => void; onOpenVault: () => void;
}

const DEFAULT_LINKS: LinkSettings = { on: false, mode: "selected", hops: 2, body: true, properties: true, embeds: false };
const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or disabled */ } },
};
const layersKey = (root: string, map: string) => `wb.layers:${root}:${map}`;
function loadLayers(root: string, map: string, info?: MapInfo, types: string[] = []): LayerState {
  const raw = store.get<{ hidden: string[]; opacity: Record<string, number>; order: string[]; labels: boolean } | null>(layersKey(root, map), null);
  if (raw) return { hidden: new Set(raw.hidden), opacity: raw.opacity ?? {}, order: raw.order ?? [], labels: raw.labels ?? true };
  // a map note's `layers` list names the types shown at first; "labels" switches names on
  const listed = info?.layers;
  return {
    hidden: new Set(listed ? types.filter((t) => !listed.includes(t)) : []),
    opacity: {}, order: [], labels: listed ? listed.includes("labels") || !listed.length : true,
  };
}

function Workspace({ vault: gm, info, version: gmVersion, loadInfo, status, setStatus, onOpenVault }: WorkspaceProps) {
  // ---- players: "preview as player" swaps in a vault built with the secrets removed
  const [players, setPlayersRaw] = useState<PlayersState>(() => ({ lens: {}, follow: true, controls: false, ...store.get(`wb.players:${info.root}`, {}), preview: false }));
  const setPlayers = (x: PlayersState) => { setPlayersRaw(x); store.set(`wb.players:${info.root}`, { lens: x.lens, follow: x.follow, controls: x.controls }); };
  const pv = usePreviewVault(gm, gmVersion, players.preview ? players.lens : null);
  const pvVersion = useVaultVersion(pv);
  const vault = pv ?? gm;
  const version = pv ? pvVersion : gmVersion;
  const previewing = !!pv;


  // parents before children: world, varn, drowned-lantern
  const spaces = useMemo(() => vault.spaces().sort((a, b) => vault.spaceChain(a).join("\u0000").localeCompare(vault.spaceChain(b).join("\u0000"))), [vault, version]);
  const allMaps = useMemo(() => vault.maps(), [vault, version]);
  const firstMapOf = useCallback((space: string) => vault.maps(space)[0]?.path, [vault]);

  // which map: a map note, or a space without one
  const [where, setWhere] = useState<{ space: string; mapPath?: string }>(() => {
    const saved = store.get<{ space: string; mapPath?: string } | null>(`wb.map:${info.root}`, null);
    if (saved && (saved.mapPath ? vault.get(saved.mapPath) : true)) return saved;
    const s = vault.placed(vault.defaultSpace).length ? vault.defaultSpace : vault.spaces().find((x) => vault.placed(x).length) ?? vault.defaultSpace;
    return { space: s, mapPath: vault.maps(s)[0]?.path };
  });
  // the chosen map note; if it's gone (deleted, renamed) or none was chosen, the space's first map
  const mapInfo = useMemo(() => (where.mapPath ? allMaps.find((m) => m.path === where.mapPath) : undefined) ?? allMaps.find((m) => m.space === where.space),
    [allMaps, where.mapPath, where.space]);
  // a map note whose space was edited moves the view with it
  const space = mapInfo?.space ?? where.space;
  const target = useMemo<MapTarget>(() => ({ space, info: mapInfo }), [space, mapInfo]);
  const mapKey = mapInfo?.path ?? "space:" + space;
  const goSpace = useCallback((s: string) => setWhere({ space: s, mapPath: firstMapOf(s) }), [firstMapOf]);
  const goMap = useCallback((path: string) => { const m = vault.maps().find((x) => x.path === path); if (m) setWhere({ space: m.space, mapPath: m.path }); }, [vault]);

  // ---- time: one cursor per sync group, plus a private one for a bar set to "None"
  const [viewMode, setViewMode] = useState<ViewMode>(() => store.get(`wb.view:${info.root}`, "map"));
  useEffect(() => store.set(`wb.view:${info.root}`, viewMode), [viewMode, info.root]);
  // the last view that isn't the Text view: Ctrl+Shift+E goes back to it, and the player window keeps showing it
  const lastOther = useRef<Exclude<ViewMode, "text">>(viewMode === "text" ? "map" : viewMode);
  if (viewMode !== "text") lastOther.current = viewMode;
  const [textPrefs, setTextPrefsRaw] = useState<TextPrefs>(() => ({ ...DEFAULT_TEXT_PREFS, ...store.get(`wb.text:${info.root}`, {}) }));
  const setTextPrefs = (x: TextPrefs) => { setTextPrefsRaw(x); store.set(`wb.text:${info.root}`, x); };
  const initialCursor = (): Cursor => mapStartCursor(vault, mapInfo?.date) ?? vault.present() ?? null;
  const [cursors, setCursors] = useState<{ main: Cursor; map: Cursor; timeline: Cursor }>(() => {
    const saved = store.get<{ main: Cursor; map: Cursor; timeline: Cursor } | null>(`wb.time:${info.root}`, null);
    if (saved) return saved;
    const c = initialCursor();
    return { main: c, map: c, timeline: c };
  });
  const [sync, setSync] = useState<{ map: SyncGroup; timeline: SyncGroup }>(() => store.get(`wb.sync:${info.root}`, { map: "main", timeline: "main" }));
  const [windowDays, setWindowDays] = useState<number | null>(() => { const w = store.get<number | null | "all">(`wb.window:${info.root}`, null); return w === "all" ? Infinity : w; });
  useEffect(() => { const t = setTimeout(() => store.set(`wb.time:${info.root}`, cursors), 400); return () => clearTimeout(t); }, [cursors, info.root]);
  useEffect(() => store.set(`wb.sync:${info.root}`, sync), [sync, info.root]);
  useEffect(() => store.set(`wb.window:${info.root}`, windowDays === Infinity ? "all" : windowDays), [windowDays, info.root]);
  const mapCursor = sync.map === "main" ? cursors.main : cursors.map;
  const timelineCursor = sync.timeline === "main" ? cursors.main : cursors.timeline;
  const setMapCursor = useCallback((t: Cursor) => setCursors((c) => (sync.map === "main" ? { ...c, main: t } : { ...c, map: t })), [sync.map]);
  const setTimelineCursor = useCallback((t: Cursor) => setCursors((c) => (sync.timeline === "main" ? { ...c, main: t } : { ...c, timeline: t })), [sync.timeline]);
  // a map note with a `date` opens at that date
  const lastMap = useRef(mapKey);
  useEffect(() => {
    if (lastMap.current === mapKey) return;
    lastMap.current = mapKey;
    const c = mapStartCursor(vault, mapInfo?.date);
    if (c !== undefined) setMapCursor(c);
  }, [mapKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterState>(() => ({ ...EMPTY_FILTER, ...store.get(`wb.filter:${info.root}`, {}) }));
  useEffect(() => store.set(`wb.filter:${info.root}`, filter), [filter, info.root]);
  const [links, setLinks] = useState<LinkSettings>(() => ({ ...DEFAULT_LINKS, ...store.get(`wb.links:${info.root}`, {}) }));
  useEffect(() => store.set(`wb.links:${info.root}`, links), [links, info.root]);
  const placedHere = useMemo(() => vault.placed(space), [vault, version, space]);
  // zones, regions and other notes drawn only as shapes have layers too
  const shapedHere = useMemo(() => vault.shapesIn(space, null).map((x) => x.n).filter((n) => !n.place), [vault, version, space]);
  const typeCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of placedHere) m.set(n.type, (m.get(n.type) ?? 0) + 1);
    for (const n of shapedHere) m.set(n.type, (m.get(n.type) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [placedHere, shapedHere]);
  const [layers, setLayersState] = useState<LayerState>(() => loadLayers(info.root, mapKey, mapInfo, typeCounts.map(([t]) => t)));
  useEffect(() => { setLayersState(loadLayers(info.root, mapKey, mapInfo, typeCounts.map(([t]) => t))); }, [mapKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const setLayers = (l: LayerState) => { setLayersState(l); store.set(layersKey(info.root, mapKey), { hidden: [...l.hidden], opacity: l.opacity, order: l.order, labels: l.labels }); };

  const [focus, setFocus] = useState<{ path: string; nonce: number } | null>(null);
  /** "Show on timeline": the note the timeline should bring into view. */
  const [tlFocus, setTlFocus] = useState<{ path: string; nonce: number } | null>(null);
  // the hinterland on the map (POPULATION.md §5): its settings are kept per world, its on/off and probe are not
  const [hinterland, setHinterlandRaw] = useState<HinterlandState>(() => ({ ...HINTERLAND_DEFAULT, ...store.get(`wb.hinterland:${info.root}`, {}), on: false, probe: null, fit: undefined }));
  const setHinterland = useCallback((h: HinterlandState) => { setHinterlandRaw(h); const { on, probe, fit, ...prefs } = h; void on; void probe; void fit; store.set(`wb.hinterland:${info.root}`, prefs); }, [info.root]);
  const [newNote, setNewNote] = useState<NewNoteRequest | null>(null);
  /** A fresh dialog for each request, so one made right after another (Create notes) starts clean. */
  const newNoteKey = useMemo(() => Math.random(), [newNote]);
  const [switcher, setSwitcher] = useState(false);
  const [schemaEditor, setSchemaEditor] = useState<string | null>(null);
  const [assets, setAssets] = useState(false);
  const [calendarEditor, setCalendarEditor] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const [mapHandle, setMapHandle] = useState<MapHandle | null>(null);
  const [tool, setTool] = useState<Tool>({ kind: "none" });
  // edit mode (MAP-EDITOR.md §5): the tool rail, the Features panel, and a date edits apply to
  const [editMode, setEditModeRaw] = useState(false);
  const [editPin, setEditPin] = useState<number | null>(null);
  const [locked, setLocked] = useState<Set<string>>(new Set());
  const [ghost, setGhost] = useState<{ path: string; at: number } | null>(null);
  const [editPanel, setEditPanel] = useState<"features" | "note">("features");
  /** The feature the paint tools paint into (MAP-EDITOR.md §5.2). */
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  /** The selected sketch (MAP-EDITOR.md §8.6), outlined on the map. */
  const [sketchSel, setSketchSel] = useState<string | null>(null);
  const setEditMode = useCallback((on: boolean) => {
    setEditModeRaw(on);
    setTool(on ? { kind: "select" } : { kind: "none" });
    setEditPanel("features");
    if (!on) { setEditPin(null); setGhost(null); }
  }, []);
  const editCursor: Cursor = editPin ?? mapCursor;
  // the Text view (TEXT-EDITOR.md §4.1): edit mode and the inspector end; with nothing selected it reopens the last note written in
  useEffect(() => {
    if (viewMode !== "text") return;
    setEditMode(false);
    if (!selected) { const last = store.get<string | null>(`wb.textNote:${info.root}`, null); if (last && vault.get(last)) setSelected(last); }
  }, [viewMode]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (viewMode === "text" && selected) store.set(`wb.textNote:${info.root}`, selected); }, [viewMode, selected, info.root]);
  // nothing can be edited while previewing: only the inspector stays
  useEffect(() => { if (previewing) { setEditModeRaw(false); setTool((t) => (t.kind === "inspect" ? t : { kind: "none" })); } }, [previewing]);
  const [checksOpen, setChecksOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // the battle view: a history note's scenario on its map; where to go back to afterwards
  const [battle, setBattle] = useState<{ path: string; atWorld?: number; ret: { space: string; mapPath?: string }; nonce: number } | null>(null);
  const openBattle = useCallback((path: string, atWorld?: number) => {
    const n = vault.get(path);
    if (!n) return;
    const sp = vault.scenarioFor(n)?.space;
    setBattle((b) => ({ path, atWorld, ret: b?.ret ?? where, nonce: Date.now() }));
    if (sp && vault.spaceDef(sp)) setWhere({ space: sp, mapPath: firstMapOf(sp) });
    setSelected(path);
  }, [vault, where, firstMapOf]);
  const closeBattle = useCallback((worldEnd?: number) => {
    if (!battle) return;
    setWhere(battle.ret);
    if (worldEnd !== undefined) setMapCursor(Math.floor(worldEnd));
    setBattle(null);
  }, [battle, setMapCursor]);
  useEffect(() => { if (battle && !vault.get(battle.path)) setBattle(null); }, [vault, version, battle]);
  // the battle's playhead and the map's view, for a player window that follows this one
  const [battleT, setBattleT] = useState(0);
  const battleTRef = useRef({ t: 0, timer: 0 as unknown as ReturnType<typeof setTimeout> | 0 });
  const onBattleT = useCallback((t: number) => {
    const r = battleTRef.current; r.t = t;
    if (!r.timer) r.timer = setTimeout(() => { r.timer = 0; setBattleT(r.t); }, 100);
  }, []);
  const [viewport, setViewport] = useState<{ center: [number, number]; zoom: number } | null>(null);
  useEffect(() => {
    if (!mapHandle) return;
    const m = mapHandle.map;
    const f = () => { if (!(m as any)._mapPane) return; const c = fromLL(m.getCenter()); setViewport({ center: [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100], zoom: m.getZoom() }); };
    m.on("moveend", f); f();
    return () => { m.off("moveend", f); };
  }, [mapHandle]);
  // the map to reopen at: not a battle's map while the battle view has it
  useEffect(() => { if (!battle) store.set(`wb.map:${info.root}`, where); }, [where, info.root, battle]);
  // a tool on a note that went away, or on another map, ends
  useEffect(() => {
    if ((tool.kind === "edit-shape" || tool.kind === "draw") && tool.path && !vault.get(tool.path)) setTool({ kind: editMode ? "select" : "none" });
  }, [vault, version, tool, editMode]);
  useEffect(() => { setTool({ kind: editMode ? "select" : "none" }); }, [mapKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the inspector: a pinned point, and the zone a hovered value comes from
  const [inspect, setInspect] = useState<{ space: string; at: Pt; note?: string } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  useEffect(() => { if (tool.kind !== "inspect") { setInspect(null); setHighlight(null); setPickWhere(null); } }, [tool.kind]);
  // outside edit mode, a tool that ends goes back to browsing; inside it, to Select
  const setToolMode = useCallback((t: Tool) => setTool(editMode && t.kind === "none" ? { kind: "select" } : t), [editMode]);
  useEffect(() => { setInspect(null); }, [mapKey]);
  // range layers (kept per world), and a where field waiting for a clause picked on the map
  const [ranges, setRangesRaw] = useState<string[]>(() => store.get(`wb.ranges:${info.root}`, []));
  const setRanges = (r: string[]) => { setRangesRaw(r); store.set(`wb.ranges:${info.root}`, r); };
  const [pickWhere, setPickWhere] = useState<{ path: string; key: string } | null>(null);
  const startPick = (path: string, key: string) => {
    setTool({ kind: "inspect" });
    setPickWhere({ path, key });
    setStatus({ text: `Click the map where ${title(path)} is found: the inspector builds a clause for ${key} from what's there.`, kind: "info" });
  };
  const addClause = async (path: string, key: string, clause: string) => {
    const n = vault.get(path);
    if (!n) return;
    const cur = n.data[key];
    const list = (Array.isArray(cur) ? cur : cur === undefined || cur === null || cur === "" ? [] : [cur]).filter((x): x is string => typeof x === "string");
    const value = list.length === 0 ? clause : [...list, clause];
    if (await run(`Add a clause to ${key} of ${n.title}`, [{ kind: "setProperty", path, key, value }])) {
      setPickWhere(null); setTool({ kind: "none" }); openNote(path);
      setStatus({ text: `Added "${clause}" to ${key}`, kind: "info" });
    }
  };

  // the combined filter for this map
  const query = useMemo(() => buildQuery(filter, mapInfo?.defaultFilter), [filter, mapInfo?.defaultFilter]);
  // filters see properties at the cursor: recompile when it moves (cheap)
  const compiled = useMemo(() => compileQuery(query, vault.queryContext(mapCursor)), [query, vault, version, mapCursor]);
  const match = compiled.ok && !compiled.empty ? compiled.test : null;
  const regionIssues = useMemo(() => vault.regionChecks(mapCursor), [vault, version, mapCursor]);
  const [dismissTick, setDismissTick] = useState(0);
  // shape checks (MAP-EDITOR.md §8.8): computed after the render, cached per feature and pair
  const [shapeList, setShapeList] = useState<ShapeIssue[]>([]);
  useEffect(() => {
    const id = setTimeout(() => { try { setShapeList(shapeIssues(vault, space, mapCursor)); } catch (e) { console.warn("shape checks failed", e); } }, 150);
    return () => clearTimeout(id);
  }, [vault, version, space, mapCursor]);
  const [flash, setFlash] = useState<{ space: string; at: Pt; area?: Pt[][][]; nonce: number } | null>(null);
  // ---- multi-map mode (MAP-EDITOR.md §4): the panes besides the main one, kept per vault
  const [panes, setPanesRaw] = useState<PanesState>(() => {
    const saved = store.get<Partial<PanesState>>(`wb.panes:${info.root}`, {});
    const ps = (saved.panes ?? []).map((x) => (x.mapPath && !vault.get(x.mapPath) ? { ...x, mapPath: vault.maps(x.space)[0]?.path } : x));
    return { ...NO_PANES, ...saved, panes: ps };
  });
  const setPanes = useCallback((x: PanesState) => { setPanesRaw(x); store.set(`wb.panes:${info.root}`, x); }, [info.root]);
  const [paneHandles, setPaneHandles] = useState<Map<string, MapHandle>>(() => new Map());
  const setPaneHandle = useCallback((id: string, h: MapHandle | null) => setPaneHandles((m) => {
    if ((m.get(id) ?? null) === h) return m;
    const n = new Map(m);
    if (h) n.set(id, h); else n.delete(id);
    return n;
  }), []);
  const [footprint, setFootprint] = useState<{ child: string; parentPane: string } | null>(null);
  const historyCount = useMemo(() => { const d = loadDismissed(info.root); return vault.historyChecks().filter((i) => !d.has(issueId(i))).length; }, [vault, version, info.root, dismissTick]);
  const compiledTl = useMemo(() => (timelineCursor === mapCursor ? compiled : compileQuery(query, vault.queryContext(timelineCursor))), [compiled, query, vault, version, timelineCursor, mapCursor]);
  const matchTl = compiledTl.ok && !compiledTl.empty ? compiledTl.test : null;
  const queryError = compiled.ok ? null : `Filter not applied: ${compiled.error}`;
  const shownNow = useMemo(() => vault.placedAt(space, mapCursor), [vault, version, space, mapCursor]);
  const shownCount = useMemo(() => shownNow.filter(({ n }) => !layers.hidden.has(n.type) && (!match || match(n))).length, [shownNow, layers, match]);
  const allTypes = useMemo(() => [...new Set([...vault.schemas.types(), ...[...vault.notes.values()].map((n) => n.type)])].sort(), [vault, version]);

  const run = useCallback(async (label: string, ms: Mutation[]) => {
    const r = await vault.apply(label, ms);
    if (!r.ok) setStatus({ text: r.error, kind: "error" });
    else if (r.entry.changes.length) setStatus({ text: label, kind: "info" });
    return r.ok;
  }, [vault, setStatus]);

  const undo = useCallback(async () => {
    const label = vault.undoLabel();
    if (!label) return;
    const r = await vault.undo();
    setStatus(r.ok ? { text: `Undid: ${label}`, kind: "info" } : { text: r.error, kind: "error" });
  }, [vault, setStatus]);
  const redo = useCallback(async () => {
    const label = vault.redoLabel();
    if (!label) return;
    const r = await vault.redo();
    setStatus(r.ok ? { text: `Redid: ${label}`, kind: "info" } : { text: r.error, kind: "error" });
  }, [vault, setStatus]);

  // keyboard: undo/redo, quick switcher, search, links
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t instanceof Element && !!t.closest(".cm-editor, input, textarea, select, [contenteditable=true]");
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "o") { e.preventDefault(); setSwitcher(true); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "f") { e.preventDefault(); setSearchNonce(Date.now()); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "e") { e.preventDefault(); setViewMode((v) => (v === "text" ? lastOther.current : "text")); return; }
      if (typing) return;
      if (!(e.ctrlKey || e.metaKey) && !e.altKey && k === "l") { setLinks((l) => ({ ...l, on: !l.on })); return; }
      if (!(e.ctrlKey || e.metaKey)) return;
      if (k === "z" && !e.shiftKey) { e.preventDefault(); void undo(); }
      else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); void redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const openNote = useCallback((path: string) => {
    setSelected(path);
    const n = vault.get(path);
    // in the Text view, the minimap's Follow decides whether the map goes to the note
    if (viewMode === "text" && !textPrefs.follow) return;
    if (n?.place && n.place.space !== space) goSpace(n.place.space);
  }, [vault, space, goSpace, viewMode, textPrefs.follow]);

  /** Show a settlement's hinterland rings on the map (from the calculator or the note panel). */
  const showRings = useCallback((path: string) => {
    setViewMode(lastOther.current === "split" ? "split" : "map");
    setSelected(path);
    const n = vault.get(path);
    if (n?.place && n.place.space !== space) goSpace(n.place.space);
    setHinterland({ ...hinterland, on: true, probe: null, fit: Date.now() });
  }, [vault, space, goSpace, hinterland, setHinterland]);

  // ---- the Text view's minimap: what's being written, and the editor to write links into
  const [writing, setWriting] = useState<{ text: string; link: string | null; line: number }>({ text: "", link: null, line: 1 });
  // open-note tabs and focus mode (TEXT-EDITOR.md §8.9, §8.10)
  const tabs = useTabs(vault, info.root, selected, (pth) => (pth ? openNote(pth) : setSelected(null)), viewMode === "text");
  const [focusMode, setFocusMode] = useState(false);
  useEffect(() => { if (viewMode !== "text") setFocusMode(false); }, [viewMode]);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  useEffect(() => {
    if (viewMode !== "text") return;
    // capture: Alt+← is CodeMirror's own "word left" on Windows
    const onKey = (e: KeyboardEvent) => {
      const t = tabsRef.current;
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); e.stopPropagation(); t.go(e.key === "ArrowLeft" ? -1 : 1); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "w" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); if (t.tabs.length) t.close(t.active); return; }
      if (e.ctrlKey && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) { e.preventDefault(); e.stopPropagation(); t.cycle(e.key === "PageUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1); return; }
      if (e.key === "F11") { e.preventDefault(); setFocusMode((f) => !f); return; }
      if (e.key === "Escape" && focusModeRef.current && !document.querySelector(".cm-tooltip-autocomplete, .modal, .dialog")) setFocusMode(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [viewMode]);
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const editorRef = useRef<EditorView | null>(null);
  const insertLink = useCallback((path: string, at?: { x: number; y: number }) => {
    const v = editorRef.current;
    if (!v) return;
    const pos = at ? v.posAtCoords(at) ?? v.state.selection.main.head : v.state.selection.main.head;
    const text = `[[${linkTarget(vault, path)}]]`;
    v.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, scrollIntoView: true, userEvent: "input.link" });
    v.focus();
  }, [vault]);

  const title = (path: string) => vault.get(path)?.title ?? path;
  const onMove = useCallback((path: string, x: number, y: number, key: string) =>
    run(`Move ${title(path)}${key !== "coords" ? ` (${key})` : ""}`, [{ kind: "setProperty", path, key, value: [x, y] }]), [run]);   // eslint-disable-line react-hooks/exhaustive-deps

  const onPlace = useCallback((path: string, sp: string, x: number, y: number) => {
    const n = vault.get(path);
    if (!n) return;
    const ms: Mutation[] = [];
    if ((n.place?.space ?? null) !== sp || (n.data.space === undefined && sp !== vault.defaultSpace)) ms.push({ kind: "setProperty", path, key: "space", value: sp });
    ms.push({ kind: "setProperty", path, key: "coords", value: [x, y] });
    if (n.data["map-hidden"] === true) ms.push({ kind: "deleteProperty", path, key: "map-hidden" });
    void run(`${n.place ? "Move" : "Place"} ${n.title} on the map`, ms).then((ok) => ok && setSelected(path));
  }, [vault, run]);

  const onSaveBody = useCallback(async (path: string, text: string, base: string) => {
    const r = await vault.apply(`Edit text of ${title(path)}`, [{ kind: "setBody", path, body: text, baseBody: base }]);
    if (r.ok) return "ok" as const;
    if (/changed elsewhere/.test(r.error)) return "conflict" as const;
    setStatus({ text: r.error, kind: "error" });
    return "error" as const;
  }, [vault, setStatus]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** New note: the type's template (if any) plus type, space, coords and any dates from the timeline. */
  const create = async (path: string, name: string, type: string, req: NewNoteRequest = newNote!) => {
    const props: Record<string, unknown> = { type, ...req.props };
    if (vault.schemas.isA(type, "map")) {
      // a map is its own space with a frame for its image; it isn't a pin where the click was
      if (typeof props.space !== "string") props.space = newMapSpace(vault, name);
      if (props.bounds === undefined) props.bounds = MAP_BOUNDS;
    } else if (req.x !== undefined) { if (req.space !== vault.defaultSpace) props.space = req.space; props.coords = [req.x, req.y]; }
    let body = `# ${name}\n`;
    const tpl = vault.schemas.resolve(type)?.template;
    // the note's own date if it has one (a new session), else the time cursor
    const own = req.props?.["fc-date"];
    const ownDay = typeof own === "string" ? vault.calendars.parse(own) : undefined;
    const worldDate = ownDay && !("error" in ownDay) ? vault.calendars.format(ownDay.from, ownDay.precision) : mapCursor === null ? "" : vault.calendars.format(Math.floor(mapCursor));
    if (tpl) {
      const tp = vault.resolve(tpl.replace(/\.md$/i, "")) ?? vault.resolve(tpl);
      const tn = tp ? vault.get(tp) : undefined;
      if (tn) body = fillTemplate(tn.text, { title: name, date: new Date().toISOString().slice(0, 10), "world-date": worldDate, space: req.space ?? "", x: String(req.x ?? ""), y: String(req.y ?? "") });
      else setStatus({ text: `The ${type} template "${tpl}" wasn't found; created a plain note`, kind: "error" });
    }
    setNewNote(null);
    if (req.stay) lastLinkType.current = type;
    const ok = await run(`Create ${name}`, [{ kind: "create", path, text: newNoteText(props, body) }]);
    if (ok && !req.stay) setSelected(path);
    req.onDone?.();
  };
  /** The type last used for a note made from a link in the Text view. */
  const lastLinkType = useRef<string | null>(null);
  /** New note for a link written in the Text view: the type last used there, else the commonest in the note's folder. */
  const createLinked = (name: string, done: () => void) => {
    const here = selected ? vault.get(selected) : undefined;
    const count = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const type = lastLinkType.current ?? (here ? count([...vault.notes.values()].filter((n) => n.folder === here.folder && n.path !== here.path).map((n) => n.type)) : undefined) ?? "note";
    // the folder most notes of that type live in
    const folder = count([...vault.notes.values()].filter((n) => n.type === type && !n.path.startsWith(vault.templatesFolder + "/")).map((n) => n.folder)) ?? "";
    setNewNote({ name, type, folder, stay: true, onDone: done });
  };

  /**
   * Set a property from the note panel. Choosing a map's image also frames it at the picture's
   * size in pixels when the map has no usable bounds yet (or still the new-map default).
   */
  const setPropertyOf = async (path: string, key: string, value: unknown) => {
    const ms: Mutation[] = [{ kind: "setProperty", path, key, value }];
    const n = vault.get(path);
    if (n && key === "image" && typeof value === "string" && vault.schemas.isA(n.type, "map")) {
      const b = parseBox(n.data.bounds);
      const img = vault.resolveAsset(value);
      if (img && (!b || JSON.stringify(b) === JSON.stringify(MAP_BOUNDS))) {
        const size = await imageSize(vault.assetUrl(img));
        if (size) ms.push({ kind: "setProperty", path, key: "bounds", value: [[0, 0], [size.w, size.h]] });
      }
    }
    await run(`Set ${key} of ${title(path)}`, ms);
  };

  /** A new feature from the Features panel: a note of the type on this map, then the pen on it. */
  const newFeature = async (type: string, name: string): Promise<boolean> => {
    // next to other notes of the type on this map, but never into a secret folder by accident
    const like = [...vault.notes.values()].find((n) => n.type === type && !vault.isSecret(n) && (typeof n.data.space === "string" ? n.data.space : vault.defaultSpace) === space);
    const folder = like ? (like.path.includes("/") ? like.path.slice(0, like.path.lastIndexOf("/")) : "") : "Places";
    const path = `${folder ? folder + "/" : ""}${name}.md`;
    if ([...vault.notes.keys()].some((k) => k.toLowerCase() === path.toLowerCase())) { setStatus({ text: `There's already a note ${path}`, kind: "error" }); return false; }
    await create(path, name, type, { props: space !== vault.defaultSpace ? { space } : {} });
    if (!vault.get(path)) return false;
    const line = vault.schemas.isA(type, "river") || vault.schemas.isA(type, "route");
    // paint it next: the brush for an area, the line brush for a river or road (the pen is P)
    setActiveFeature(path);
    setSelected(path);
    setTool({ kind: line ? "line-brush" : "brush" });
    setStatus({ text: `Created ${path}. ${line ? "Draw its course with the line brush" : "Paint it with the brush, or press G to fill an area"} (P for the pen).`, kind: "info" });
    return true;
  };

  /** The next session note: numbered, played today, starting where the last one ended in-world. */
  const newSession = () => {
    const list = vault.time.sessions(vault.notes.values());
    const num = Math.max(0, ...list.map((n) => (typeof n.data.session === "number" ? n.data.session : 0))) + 1;
    const last = vault.time.lastSession(vault.notes.values());
    const props: Record<string, unknown> = { session: num, "played-on": new Date().toISOString().slice(0, 10) };
    if (last) props["fc-date"] = vault.calendars.fc(last.day, "day", vault.time.noteTime(last.note).calendar);
    const folder = list.at(-1)?.folder ?? "Sessions";
    let name = `Session ${num}`;
    while (vault.get(`${folder ? folder + "/" : ""}${name}.md`)) name += " (new)";
    void create(`${folder ? folder + "/" : ""}${name}.md`, name, "session", { props });
  };

  /** Open the timeline (keeping the map beside it in Both) at a note, and flash it. */
  const showOnTimeline = (path: string) => {
    const was = viewMode === "text" ? lastOther.current : viewMode;
    setViewMode(was === "split" ? "split" : "timeline");
    openNote(path);
    setTlFocus({ path, nonce: Date.now() });
  };

  const trash = async (path: string) => {
    if (!confirm(`Move "${title(path)}" to the vault's .trash folder? You can undo this.`)) return;
    if (await run(`Delete ${title(path)}`, [{ kind: "trash", path }])) setSelected(null);
  };

  const lensLbl = useMemo(() => lensLabel(gm, players.lens), [gm, gmVersion, players.lens]);   // eslint-disable-line react-hooks/exhaustive-deps
  const currentView: PlayerViewState = {
    mode: battle ? "battle" : (viewMode === "text" ? lastOther.current : viewMode) === "timeline" ? "timeline" : "map", space, mapPath: mapInfo?.path, center: viewport?.center, zoom: viewport?.zoom,
    cursor: (viewMode === "text" ? lastOther.current : viewMode) === "timeline" ? timelineCursor : mapCursor, battle: battle ? { path: battle.path, T: battleT } : undefined, controls: players.controls, lensLabel: lensLbl,
  };
  const [sentView, setSentView] = useState<PlayerViewState | null>(null);
  useEffect(() => { if (!players.follow) setSentView(currentView); }, [players.follow]);   // eslint-disable-line react-hooks/exhaustive-deps
  const link = usePlayerLink(gm, gmVersion, players.lens, players.follow ? currentView : { ...(sentView ?? currentView), controls: players.controls, lensLabel: lensLbl });

  // ---- panes: what each one shows, the links between them, and the focused one (the tools' UI is there)
  const mapsShown = !battle && (viewMode === "map" || viewMode === "split");
  const extras = mapsShown ? panes.panes : [];
  const layout: PaneLayout = extras.length ? panes.layout : "single";
  const floating = layout === "overlay" || layout === "inset";
  const paneInfos = useMemo<PaneInfo[]>(() => [
    { id: MAIN, space, title: mapInfo?.title ?? space, linked: panes.mainLinked, cursor: mapCursor, locked: panes.mainLocked, info: mapInfo },
    ...extras.map((ps) => {
      const pi = (ps.mapPath ? allMaps.find((m) => m.path === ps.mapPath) : undefined) ?? allMaps.find((m) => m.space === ps.space);
      return { id: ps.id, space: pi?.space ?? ps.space, title: pi?.title ?? ps.space, linked: ps.linked, cursor: ps.own ? ps.at : mapCursor, locked: ps.locked, info: pi, zoomOffset: layout === "inset" ? -3 : 0 };
    }),
  ], [space, mapInfo, panes.mainLinked, panes.mainLocked, mapCursor, extras, allMaps, layout]);   // eslint-disable-line react-hooks/exhaustive-deps
  const allHandles = useMemo(() => { const m = new Map(paneHandles); if (mapHandle) m.set(MAIN, mapHandle); return m; }, [paneHandles, mapHandle]);
  const focusedId = paneInfos.some((x) => x.id === panes.focused) && !(floating && panes.focused !== MAIN) ? panes.focused : MAIN;
  const focusInfo = paneInfos.find((x) => x.id === focusedId)!;
  const focusPane = (id: string) => { if (panes.focused !== id) setPanes({ ...panes, focused: id }); };
  const updatePane = (x: PaneState) => setPanes({ ...panes, panes: panes.panes.map((y) => (y.id === x.id ? x : y)) });
  const closePane = (id: string) => { const rest = panes.panes.filter((y) => y.id !== id); setPanes({ ...panes, panes: rest, layout: rest.length ? panes.layout : "single", focused: MAIN }); };
  const compare = extras[0];
  const diff = panes.diff && compare && compare.own && paneInfos[1]?.space === space ? { space, t1: mapCursor, t2: compare.at } : null;
  const diffs = usePaneLinks(vault, version, paneInfos, allHandles, { selected, diff });
  useFootprint(vault, version, footprint && paneInfos.some((x) => x.id === footprint.parentPane) ? footprint : null, allHandles, (sp, ext) => {
    const m = extentMutation(vault, sp, ext);
    if (typeof m === "string") setStatus({ text: m, kind: "error" });
    else void run(`Move the footprint of ${sp}`, [m]);
  });
  useEffect(() => { if (!extras.length) { paneBus.ask(null); paneBus.mark([]); setFootprint(null); } }, [extras.length]);
  const paneStatus = (text: string, kind?: "error") => setStatus({ text, kind: kind ?? "info" });
  const rewriteAt = (cur: Cursor) => (path: string, sh: Shape) => { const n = vault.get(path); const ns = n ? vault.shapeAt(n, cur) : undefined; return ns ? rewrite(vault, ns, sh) : null; };
  const showMismatch = (m: Mismatch, parentId: string) => {
    paneBus.mark([{ space: vault.spaceDef(paneInfos.find((x) => x.id === parentId)?.space ?? space).name, pt: m.parent, label: "!", color: "#ff7b72" }]);
    const h = allHandles.get(parentId);
    if (h) h.map.setView(toLL(m.parent[0], m.parent[1]), Math.max(h.map.getZoom(), 2), { animate: false });
    setTimeout(() => paneBus.mark([]), 5000);
  };
  const alignFor = (me: PaneInfo) => {
    const parent = parentPaneOf(vault, paneInfos, me);
    if (!parent || previewing) return null;
    const on = footprint?.child === me.space && footprint.parentPane === parent.id;
    return <AlignMenu vault={vault} version={version} me={me} parent={parent} cursor={me.cursor} run={run} status={paneStatus}
      footprint={on} onFootprint={(x) => setFootprint(x ? { child: me.space, parentPane: parent.id } : null)} onShow={(m) => showMismatch(m, parent.id)} rewrite={rewriteAt(me.cursor)} />;
  };
  // each extra pane's map target and layers keep their identity between renders
  const targets = useRef(new Map<string, MapTarget>());
  const targetOf = (x: PaneInfo): MapTarget => {
    const t = targets.current.get(x.id);
    if (t && t.space === x.space && t.info === x.info) return t;
    const n = { space: x.space, info: x.info };
    targets.current.set(x.id, n);
    return n;
  };
  const paneLayers = useRef(new Map<string, LayerState>());
  const layersOf = (x: PaneInfo): LayerState => {
    if (x.info?.path === mapInfo?.path && x.space === space) return layers;
    const k = x.info?.path ?? "space:" + x.space;
    if (!paneLayers.current.has(k)) paneLayers.current.set(k, loadLayers(info.root, k, x.info, []));
    return paneLayers.current.get(k)!;
  };
  const noTool = useMemo<Tool>(() => ({ kind: "none" }), []);
  const renderExtra = (ps: PaneState) => {
    const x = paneInfos.find((y) => y.id === ps.id);
    if (!x) return null;
    const lyr = layersOf(x);
    const toolP = ps.locked ? noTool : tool;
    const editCur = ps.own ? ps.at : editCursor;
    const isFocused = focusedId === ps.id;
    const style = layout === "overlay" ? (panes.blend === "swipe" ? { clipPath: `inset(0 0 0 ${panes.swipe * 100}%)` } : { opacity: panes.opacity }) : undefined;
    return (
      <div key={ps.id} className={"pane pane-extra" + (floating ? ` pane-${layout} corner-${panes.insetCorner}` : "") + (isFocused ? " focused" : "")} style={style}
        onPointerDownCapture={() => { if (!floating) focusPane(ps.id); }} data-testid="pane" data-pane={ps.id}>
        {layout !== "overlay" && (
          <PaneHeader vault={vault} pane={ps} maps={allMaps} spaces={spaces} mainCursor={mapCursor} editCursor={editCursor} editMode={editMode} title={x.title}
            focused={isFocused} compact={layout === "inset"} onChange={updatePane} onClose={layout === "inset" ? () => setPanes(withLayout(vault, panes, "single", { space, mapPath: mapInfo?.path })) : () => closePane(ps.id)}>
            {layout !== "inset" && alignFor(x)}
            {layout !== "inset" && ps.own && x.space === space && (
              <label className="opt" title="Hatch the area that changed hands between the main date and this pane's date" data-testid="pane-diff">
                <input type="checkbox" checked={panes.diff} onChange={(e) => setPanes({ ...panes, diff: e.target.checked })} /> Show changes{diff && diffs.length ? ` (${diffs.length})` : ""}
              </label>
            )}
          </PaneHeader>
        )}
        <div className="map-pane">
          <MapView vault={vault} version={version} target={targetOf(x)} selected={selected} match={match} filterMode={filter.mode} layers={lyr} links={links} focus={null}
            cursor={x.cursor} windowDays={windowDays} onSelect={openNote} onMove={onMove} onCreateAt={(sp, cx, cy) => setNewNote({ space: sp, x: cx, y: cy })}
            onDrill={(sp) => updatePane({ ...ps, space: sp, mapPath: firstMapOf(sp) })} onPlace={onPlace}
            onReady={(h) => setPaneHandle(ps.id, h)} toolActive={toolP.kind !== "none"} markersInert={toolP.kind === "inspect"} />
          <MapEditor sketch={sketchSel} vault={vault} version={version} handle={paneHandles.get(ps.id) ?? null} space={x.space} info={x.info} cursor={x.cursor} match={match} filterMode={filter.mode}
            layers={lyr} selected={selected} onSelect={(pth) => (pth ? openNote(pth) : setSelected(null))} run={run} tool={toolP} setTool={ps.locked ? () => {} : setToolMode}
            viewOnly={previewing} inspectOnly={previewing} editMode={editMode && !ps.locked} onEditMode={previewing || ps.locked ? undefined : setEditMode}
            editCursor={editCur} editPinned={editPin !== null || ps.own} onPinEdit={ps.own ? undefined : (on) => setEditPin(on && mapCursor !== null ? Math.floor(mapCursor) : null)}
            locked={locked} ghost={ghost} active={activeFeature && (activeFeature === SKETCH_ACTIVE || vault.get(activeFeature)) ? activeFeature : null} onActive={setActiveFeature}
            pin={inspect} highlight={highlight} onInspect={(q) => setInspect(q ? { space: x.space, ...q } : null)}
            ranges={ranges.filter((r) => vault.get(r)).map((path, i) => ({ path, color: rangeColor(i) }))}
            onStatus={paneStatus} onChecks={() => setChecksOpen(true)} checks={regionIssues.length + historyCount + shapeList.length}
            paneId={ps.id} focused={isFocused && !floating} paneLocked={ps.locked} others={othersOf(vault, paneInfos, ps.id)} />
        </div>
      </div>
    );
  };

  const timeErrors = vault.timeErrors();
  const drift = vault.calendarDrift();
  const chain = vault.spaceChain(space);
  const ext = vault.lastExternalChange;
  const configErrors = vault.config.errors;

  return (
    <div className={"app" + (focusMode && viewMode === "text" ? " focus-mode" : "")}>
      <header className="toolbar">
        <strong className="vault-name" title={info.root}>{info.name}</strong>
        <label className="space-select">Map
          <select value={mapInfo ? mapInfo.path : "space:" + space} aria-label="Map"
            onChange={(e) => { const v = e.target.value; if (v.startsWith("space:")) setWhere({ space: v.slice(6) }); else goMap(v); }}>
            {spaces.map((s) => {
              const maps = allMaps.filter((m) => m.space === s);
              const units = vault.spaceDef(s).units;
              return (
                <optgroup key={s} label={`${s}${units ? ` (${units})` : ""}`}>
                  {maps.map((m) => <option key={m.path} value={m.path}>{m.title}</option>)}
                  {!maps.length && <option value={"space:" + s}>{s} (no map note)</option>}
                </optgroup>
              );
            })}
          </select>
        </label>
        <nav className="crumbs" aria-label="Map breadcrumb">
          {chain.map((s, i) => {
            const last = i === chain.length - 1;
            const label = last ? (mapInfo?.title ?? s) : (vault.maps(s)[0]?.title ?? s);
            return (
              <span key={s}>
                {i > 0 && <span className="sep">›</span>}
                {last ? <b>{label}</b> : <button className="crumb" onClick={() => goSpace(s)} title={`Up to ${label}`}>{label}</button>}
              </span>
            );
          })}
          {vault.childSpaces(space).length > 0 && (
            <select className="drill" value="" aria-label="Open a map inside this one" onChange={(e) => e.target.value && goSpace(e.target.value)}>
              <option value="">↓ Inside…</option>
              {vault.childSpaces(space).map((c) => <option key={c.name} value={c.name}>{vault.maps(c.name)[0]?.title ?? c.name}</option>)}
            </select>
          )}
        </nav>
        <div className="spacer" />
        <button onClick={() => setSwitcher(true)} title="Quick switcher (Ctrl+O)">Go to…</button>
        <button onClick={() => setSchemaEditor(selected ? vault.get(selected)?.type ?? "" : "")} title="Type schemas">Types</button>
        <button onClick={() => setAssets(true)} title="Marker icons for this world">Icons</button>
        <button onClick={() => setCalendarEditor(true)} title="Calendars of this world">Calendars</button>
        <div className="seg" role="group" aria-label="View">
          <button className={viewMode === "map" ? "on" : ""} onClick={() => setViewMode("map")}>Map</button>
          <button className={viewMode === "timeline" ? "on" : ""} onClick={() => setViewMode("timeline")}>Timeline</button>
          <button className={viewMode === "split" ? "on" : ""} onClick={() => setViewMode("split")} title="Map above, timeline below">Both</button>
          <button className={viewMode === "table" ? "on" : ""} onClick={() => setViewMode("table")} title="Notes of one type as a table" data-testid="view-table">Table</button>
          <button className={viewMode === "graph" ? "on" : ""} onClick={() => setViewMode("graph")} title="How notes link to each other" data-testid="view-graph">Graph</button>
          <button className={viewMode === "calc" ? "on" : ""} onClick={() => setViewMode("calc")} title="Calculators: population, farmland and hinterland" data-testid="view-calc">Calc</button>
          <button className={viewMode === "text" ? "on" : ""} onClick={() => setViewMode("text")} title="Write the selected note: source and preview side by side (Ctrl+Shift+E)" data-testid="view-text">Text</button>
        </div>
        <PlayersMenu gm={gm} version={gmVersion} state={players} onChange={setPlayers} connected={link.connected} onSendView={() => setSentView(currentView)}
          onClosePlayer={link.close} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
        <button onClick={undo} disabled={!vault.canUndo()} title={vault.canUndo() ? `Undo: ${vault.undoLabel()} (Ctrl+Z)` : "Nothing to undo"}>Undo</button>
        <button onClick={redo} disabled={!vault.canRedo()} title={vault.canRedo() ? `Redo: ${vault.redoLabel()} (Ctrl+Shift+Z)` : "Nothing to redo"}>Redo</button>
        <HistoryMenu vault={vault} version={version} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
        {isTauri() && <button onClick={onOpenVault}>Open vault…</button>}
      </header>
      <div className="toolbar second">
        <FilterBar vault={vault} version={version} pool={placedHere} filter={filter} onChange={setFilter} mapDefault={mapInfo?.defaultFilter} error={queryError} />
        <div className="spacer" />
        {mapsShown && (
          <label className="chip panes-control" title="Show several maps at once: side by side, stacked, a grid, an overlay or an inset">Panes
            <select value={layout} aria-label="Panes layout" data-testid="panes-layout" onChange={(e) => {
              const v = e.target.value, main = { space, mapPath: mapInfo?.path };
              if (v === "compare") setPanes(compareDates(vault, panes, main, vault.present() ?? mapCursor));
              else setPanes(withLayout(vault, panes, v as PaneLayout, main));
            }}>
              {LAYOUTS.map(([k, label, t]) => <option key={k} value={k} title={t}>{label}</option>)}
              <option value="compare" title="This map twice, linked: the main date and another date, with what changed hands hatched">Compare dates…</option>
            </select>
          </label>
        )}
        <LayersPanel vault={vault} types={typeCounts} layers={layers} onChange={setLayers} />
        <RangesPanel vault={vault} version={version} ranges={ranges} onChange={setRanges} />
        <LinksPanel links={links} onChange={setLinks} />
        {mapInfo && !battle && <button className="chip" onClick={() => setExportOpen(true)} title="Save this map as SVG or PNG, for the GM or for players" data-testid="export-map">Export map</button>}
      </div>
      {players.preview && <div className="banner preview slim" data-testid="preview-banner">
        Previewing what players see: {lensLbl}{pv ? "" : " (building…)"}. Nothing can be edited while previewing.
        <button onClick={() => setPlayers({ ...players, preview: false })}>Stop preview</button>
      </div>}
      {configErrors.length > 0 && <div className="banner warn slim">_worldbuilder/config.yaml: {configErrors.join("; ")}</div>}
      {timeErrors.length > 0 && <div className="banner warn slim">Time settings: {timeErrors.join("; ")}</div>}
      {drift.length > 0 && <div className="banner warn slim">Calendarium's {drift.map((d) => d.name).join(", ")} changed since it was imported. <button onClick={() => setCalendarEditor(true)}>Review in Calendars</button></div>}
      <main className="panes">
        <Explorer vault={vault} version={version} selected={selected} onOpen={openNote} onOpenText={(p) => { openNote(p); setViewMode("text"); }} onNewNote={() => setNewNote({})}
          match={match} onFilterMap={(q) => setFilter({ ...filter, advanced: q })} searchNonce={searchNonce} />
        {battle ? (
          <BattleView key={battle.path + battle.nonce} vault={vault} version={version} path={battle.path} handle={mapHandle} run={run} atWorld={battle.atWorld}
            map={<MapView vault={vault} version={version} target={target} selected={selected} match={match} filterMode={filter.mode} layers={layers} links={links} focus={focus}
              cursor={mapCursor} windowDays={windowDays} onSelect={setSelected} onMove={onMove} onCreateAt={() => {}} onDrill={goSpace} onPlace={onPlace}
              onReady={setMapHandle} toolActive />}
            overlay={<MapEditor sketch={sketchSel} vault={vault} version={version} handle={mapHandle} space={space} info={mapInfo} cursor={mapCursor} match={match} filterMode={filter.mode}
              layers={layers} selected={selected} onSelect={setSelected} run={run} tool={{ kind: "none" }} setTool={() => {}} viewOnly
              onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onChecks={() => setChecksOpen(true)} checks={0} />}
            onClose={closeBattle} onOpen={(p) => { closeBattle(); openNote(p); }} onOpenBattle={openBattle}
            onWorldTime={setMapCursor} onT={onBattleT} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })}
            onSpace={(sp) => setWhere({ space: sp, mapPath: firstMapOf(sp) })} />
        ) : <>
        <div className={"center-pane view-" + viewMode}>
          {viewMode === "text" && (previewing
            ? <div className="text-view read">{selected ? <ReadNote vault={vault} path={selected} cursor={mapCursor} onOpen={openNote} /> : <div className="tv-empty"><p>Pick a note in the list.</p></div>}</div>
            : <TextView vault={vault} version={version} path={selected} onOpen={openNote} onSaveBody={onSaveBody} onNewNote={() => setNewNote({})} onGoTo={() => setSwitcher(true)}
                onShowOnMap={(pth) => { setViewMode(lastOther.current === "split" ? "split" : "map"); openNote(pth); setFocus({ path: pth, nonce: Date.now() }); }}
                onTrash={trash} prefs={textPrefs} onPrefs={setTextPrefs} onCreateNote={createLinked} onWriting={setWriting} mapSpace={space}
                lens={players.lens} lensLabel={lensLbl} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onOpenTab={tabs.openTab}
                focus={focusMode} onFocus={setFocusMode}
                tabStrip={tabs.tabs.length > 0 && <TabStrip vault={vault} tabs={tabs.tabs} active={tabs.active} onPick={tabs.activate} onClose={tabs.close} onPin={tabs.pin} onBack={() => tabs.go(-1)} onForward={() => tabs.go(1)} />}
                onEditor={(v) => { editorRef.current = v; }} worldDate={mapCursor === null ? null : vault.calendars.format(Math.floor(mapCursor))} />)}
          {viewMode === "calc" && (
            <div className="map-col">
              {previewing
                ? <div className="center muted" data-testid="calc-gm-only">Calculators are for the GM: players don't see them.</div>
                : <CalculatorsView vault={vault} version={version} cursor={mapCursor} selected={selected} onSelect={openNote} run={run} onShowRings={showRings} onNewNote={(r) => setNewNote(r)} onStatus={(text) => setStatus({ text, kind: "info" })} onCursor={setMapCursor} />}
              <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
                windowDays={windowDays} onWindow={setWindowDays} what="map" />
            </div>
          )}
          {(viewMode === "table" || viewMode === "graph") && (
            <div className="map-col">
              {viewMode === "table"
                ? <TableView vault={vault} version={version} cursor={mapCursor} match={match} selected={selected} onSelect={openNote} run={run}
                    initial={store.get(`wb.table:${info.root}`, {})} onPrefs={(x) => store.set(`wb.table:${info.root}`, x)} />
                : <GraphView vault={vault} version={version} cursor={mapCursor} match={match} selected={selected} onSelect={openNote} />}
              <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
                windowDays={windowDays} onWindow={setWindowDays} what="map" />
            </div>
          )}
          {(viewMode === "map" || viewMode === "split") && (
            <div className="map-col">
              <div className={`panes-area layout-${layout}` + (floating ? " has-float" : "")} data-testid="panes-area">
              <div className={"pane pane-main" + (extras.length && focusedId === MAIN ? " focused" : "")} onPointerDownCapture={() => focusPane(MAIN)}>
              {extras.length > 0 && (
                <div className={"pane-header main" + (focusedId === MAIN ? " focused" : "")} data-testid="pane-header-main">
                  <b className="pane-title">{mapInfo?.title ?? space}</b><span className="muted">main</span>
                  <button className={"icon" + (panes.mainLinked ? " on" : "")} aria-pressed={panes.mainLinked} onClick={() => setPanes({ ...panes, mainLinked: !panes.mainLinked })} title="Linked: pans and zooms with the other linked panes" data-testid="pane-link-main">🔗</button>
                  <button className={"icon" + (panes.mainLocked ? " on" : "")} aria-pressed={panes.mainLocked} onClick={() => setPanes({ ...panes, mainLocked: !panes.mainLocked })} title="Lock: a reference that tools ignore" data-testid="pane-lock-main">🔒</button>
                  {alignFor(paneInfos[0])}
                  {layout === "overlay" && <><span className="muted">over it:</span>
                    <PaneHeader vault={vault} pane={extras[0]} maps={allMaps} spaces={spaces} mainCursor={mapCursor} editCursor={editCursor} editMode={editMode} title={paneInfos[1]?.title ?? ""}
                      focused={false} compact onChange={updatePane} onClose={() => setPanes(withLayout(vault, panes, "single", { space, mapPath: mapInfo?.path }))} />
                    <OverlayBlend state={panes} onChange={setPanes} />
                    {paneInfos[1] && alignFor(paneInfos[1])}</>}
                </div>
              )}
              <div className="map-pane">
                <MapView vault={vault} version={version} target={target} selected={selected} match={match} filterMode={filter.mode} layers={layers} links={links} focus={focus}
                  cursor={mapCursor} windowDays={windowDays}
                  onSelect={openNote} onMove={onMove} onCreateAt={(s, x, y) => setNewNote({ space: s, x, y })} onDrill={goSpace} onPlace={onPlace}
                  onReady={setMapHandle} toolActive={!panes.mainLocked && tool.kind !== "none"} markersInert={!panes.mainLocked && tool.kind === "inspect"} />
                <MapEditor sketch={sketchSel} vault={vault} version={version} handle={mapHandle} space={space} info={mapInfo} cursor={mapCursor} match={match} filterMode={filter.mode}
                  layers={layers} selected={selected} onSelect={(p) => (p ? openNote(p) : setSelected(null))} run={run} tool={panes.mainLocked && extras.length ? noTool : tool} setTool={setToolMode} viewOnly={previewing} inspectOnly={previewing}
                  paneId={MAIN} focused={focusedId === MAIN} paneLocked={panes.mainLocked && extras.length > 0} others={othersOf(vault, paneInfos, MAIN)}
                  editMode={editMode} onEditMode={previewing ? undefined : setEditMode} editCursor={editCursor} editPinned={editPin !== null}
                  onPinEdit={(on) => setEditPin(on && mapCursor !== null ? Math.floor(mapCursor) : null)} locked={locked} ghost={ghost}
                  active={activeFeature && (activeFeature === SKETCH_ACTIVE || vault.get(activeFeature)) ? activeFeature : null} onActive={setActiveFeature}
                  pin={inspect} highlight={highlight} onInspect={(x) => setInspect(x ? { space, ...x } : null)}
                  ranges={ranges.filter((r) => vault.get(r)).map((path, i) => ({ path, color: rangeColor(i) }))}
                  onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onChecks={() => setChecksOpen(true)} checks={regionIssues.length + historyCount + shapeList.length} flash={flash}
                  extraTools={!previewing && <button className={hinterland.on ? "on" : ""} aria-pressed={hinterland.on} data-testid="tool-hinterland"
                    title="Hinterland: the farmland, pasture and woodland a settlement needs, as rings on the map; click anywhere to try a town there"
                    onClick={() => setHinterland({ ...hinterland, on: !hinterland.on, probe: null, fit: hinterland.on ? undefined : Date.now() })}>🌾 Hinterland</button>} />
                <InlinePlayback vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} player={previewing} onOpenBattle={openBattle} />
                {!previewing && <HinterlandOverlay vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} selected={selected} state={hinterland} onState={setHinterland}
                  toolActive={editMode || tool.kind !== "none"} onSelect={openNote} onNewNote={(r) => setNewNote(r)} onOpenCalc={(pth) => { openNote(pth); setViewMode("calc"); }} />}
                <div className="map-hint" hidden={tool.kind !== "none" || extras.length > 0}>E to edit · I to inspect a point · Drag to move · Right-click to add · Double-click a ringed place to open its map · Drag a note from the list to place it · Ctrl+Alt+drag moves a map-art layer (with Shift: the map's image; from a corner: scales it)</div>
                {floating && extras[0] && renderExtra(extras[0])}
              </div>
              </div>
              {!floating && extras.map(renderExtra)}
              </div>
              <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
                windowDays={windowDays} onWindow={setWindowDays} what="map" />
            </div>
          )}
          {(viewMode === "timeline" || viewMode === "split") && (
            <div className="timeline-col">
              <Timeline vault={vault} version={version} cursor={timelineCursor} onCursor={setTimelineCursor} match={matchTl} selected={selected} onSelect={openNote}
                run={run} onNewSession={newSession} storeKey={info.root} focus={tlFocus}
                onCreate={(type, fcDate, fcEnd) => setNewNote({ type, folder: "History", props: { "fc-date": fcDate, ...(fcEnd ? { "fc-end": fcEnd } : {}) }, what: fcEnd ? `from ${fcDate} to ${fcEnd}` : `on ${fcDate}` })} />
              {(viewMode === "timeline" || sync.timeline === "none") && (
                <TimeBar vault={vault} version={version} cursor={timelineCursor} onChange={setTimelineCursor} sync={sync.timeline} onSync={(g) => setSync({ ...sync, timeline: g })}
                  windowDays={windowDays} onWindow={setWindowDays} what="timeline" />
              )}
            </div>
          )}
        </div>
        {viewMode === "text"
          ? previewing
            ? <aside className="note-panel"><div className="empty">Previewing what players see. Nothing can be edited while previewing.</div></aside>
            : <WriteSidebar vault={vault} version={version} path={selected} cursor={mapCursor} run={run} mapSpace={space} onOpen={openNote}
                onSetProperty={(p, k, v) => void setPropertyOf(p, k, v)} onDeleteProperty={(p, k) => void run(`Remove ${k} from ${title(p)}`, [{ kind: "deleteProperty", path: p, key: k }])}
                ranges={ranges} onRanges={setRanges}
                text={selected ? writing.text : undefined} line={writing.line} editor={() => editorRef.current}
                folds={textPrefs.folds} onFolds={(f) => setTextPrefs({ ...textPrefs, folds: f })}
                sections={selected && <NotePanel sectionsOnly vault={vault} version={version} path={selected} onOpen={openNote} cursor={mapCursor} onCursor={setMapCursor} run={run} onShowOnTimeline={showOnTimeline}
                  mapSpace={space} tool={tool} onTool={setToolMode} ranges={ranges} onRanges={setRanges}
                  onShowOnMap={(pth) => { setViewMode(lastOther.current === "split" ? "split" : "map"); openNote(pth); setFocus({ path: pth, nonce: Date.now() }); }}
                  onOpenSpace={(sp) => { setViewMode(lastOther.current === "split" ? "split" : "map"); goSpace(sp); }} onOpenMap={(m) => { setViewMode(lastOther.current === "split" ? "split" : "map"); goMap(m); }}
                  onSetProperty={(pth, k, v) => void setPropertyOf(pth, k, v)}
                  onDeleteProperty={(pth, k) => void run(`Remove ${k} from ${title(pth)}`, [{ kind: "deleteProperty", path: pth, key: k }])}
                  onSaveBody={onSaveBody} onTrash={trash} onOpenBattle={openBattle}
                  onPreviewAt={(sp) => setPlayers({ ...players, preview: true, lens: { ...players.lens, session: sp } })}
                  onOpenCalc={(pth) => { openNote(pth); setViewMode("calc"); }} onShowRings={showRings} />}
                minimap={<Minimap vault={vault} version={version} space={space} info={mapInfo} maps={allMaps} spaces={spaces}
                  onMap={(v) => { if (v.startsWith("space:")) setWhere({ space: v.slice(6) }); else goMap(v); }} onDrill={goSpace}
                  cursor={mapCursor} onCursor={setMapCursor} windowDays={windowDays} layers={layers} match={match} filterMode={filter.mode}
                  path={selected} text={selected ? writing.text : null} pulse={writing.link} onOpen={openNote} onInsertLink={insertLink} onOpenTab={tabs.openTab}
                  onExpand={() => { setViewMode(lastOther.current === "split" ? "split" : "map"); if (selected) setFocus({ path: selected, nonce: Date.now() }); }}
                  run={run} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })}
                  follow={textPrefs.follow} onFollow={(f) => {
                    setTextPrefs({ ...textPrefs, follow: f });
                    const n = f && selected ? vault.get(selected) : undefined;   // turning it on goes to the note's map
                    if (n?.place && n.place.space !== space) goSpace(n.place.space);
                  }}
                  height={textPrefs.miniHeight} onHeight={(h) => setTextPrefs({ ...textPrefs, miniHeight: h })}
                  open={textPrefs.miniOpen} onToggle={(o) => setTextPrefs({ ...textPrefs, miniOpen: o })} />} />
          : inspect && tool.kind === "inspect" && paneInfos.some((x) => x.space === inspect.space)
          ? <LocalityPanel vault={vault} version={version} space={inspect.space} at={inspect.at} note={inspect.note} cursor={mapCursor} root={info.root}
              grid={mapInfo ? { kind: mapInfo.grid, size: mapInfo.gridSize } : undefined}
              radius={(() => { const m = mapHandle?.map; if (!m || !(m as any)._mapPane) return 50; const b = m.getBounds(); return Math.max(1e-6, Math.abs(fromLL(b.getSouthEast())[0] - fromLL(b.getNorthWest())[0]) * 0.05); })()}
              backTitle={selected ? vault.get(selected)?.title : undefined} onBack={() => { setInspect(null); setHighlight(null); }}
              onOpen={(path) => { setInspect(null); setHighlight(null); openNote(path); }} onHighlight={setHighlight} onCursor={setMapCursor}
              onNewNoteHere={previewing ? undefined : (sp, x, y) => setNewNote({ space: sp, x, y })}
              onSetupEnvironment={previewing ? undefined : () => void run("Set up the environment vocabulary", [{ kind: "create", path: ENVIRONMENT_PATH, text: STARTER_ENVIRONMENT }])}
              onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })}
              ranges={ranges} onRanges={setRanges} pick={previewing ? null : pickWhere} onAddClause={(pth, k, c) => void addClause(pth, k, c)}
              onCancelPick={() => { const back = pickWhere?.path; setPickWhere(null); setTool({ kind: "none" }); if (back) openNote(back); }} />
          : editMode && !previewing && (editPanel === "features" || !selected)
          ? <FeaturesPanel vault={vault} version={version} space={focusInfo.space} cursor={focusInfo.cursor} editCursor={focusInfo.id !== MAIN && extras.find((x) => x.id === focusInfo.id)?.own ? focusInfo.cursor : editCursor} selected={selected}
              onSelect={(p) => (p ? openNote(p) : setSelected(null))} onShow={(p) => setFocus({ path: p, nonce: Date.now() })}
              onOpenNote={(p) => { openNote(p); setEditPanel("note"); }} layers={layers} onLayers={setLayers} locked={locked} onLocked={setLocked}
              tool={tool} onTool={setTool} run={run} onNew={newFeature} onEditDate={(d) => setEditPin(d)} onGhost={setGhost}
              active={activeFeature && (activeFeature === SKETCH_ACTIVE || vault.get(activeFeature)) ? activeFeature : null} onActive={setActiveFeature}
              mapPath={focusInfo.info?.path} sketch={sketchSel} onSketch={setSketchSel}
              onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
          : selected && previewing
          ? <ReadNote vault={vault} path={selected} cursor={mapCursor} onOpen={openNote} onClose={() => setSelected(null)} />
          : selected
          ? <NotePanel vault={vault} version={version} path={selected} onBack={editMode ? () => setEditPanel("features") : undefined} onOpen={openNote} cursor={mapCursor} onCursor={setMapCursor} run={run}
              mapSpace={space} tool={tool} onTool={setToolMode} ranges={ranges} onRanges={setRanges} onPickWhere={(k) => startPick(selected, k)}
              onShowOnMap={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }}
              onShowOnTimeline={showOnTimeline} onOpenSpace={goSpace} onOpenMap={goMap}
              onSetProperty={(p, k, v) => void setPropertyOf(p, k, v)}
              onDeleteProperty={(p, k) => void run(`Remove ${k} from ${title(p)}`, [{ kind: "deleteProperty", path: p, key: k }])}
              onSaveBody={onSaveBody} onTrash={trash} onOpenBattle={openBattle}
              onPreviewAt={(sp) => setPlayers({ ...players, preview: true, lens: { ...players.lens, session: sp } })}
              onOpenCalc={(pth) => { openNote(pth); setViewMode("calc"); }} onShowRings={showRings} />
          : <aside className="note-panel"><div className="empty">Pick a note in the list or on the map.</div></aside>}
        </>}
      </main>
      <footer className="status-bar">
        <span data-testid="shown-count">{vault.notes.size} notes · {shownCount} of {placedHere.length} places shown</span>
        <span className="muted">{loadInfo}</span>
        {ext && <span className="muted" data-testid="last-external">Updated from disk: {ext.paths.map((p) => p.split("/").pop()).join(", ")} at {new Date(ext.at).toLocaleTimeString()}</span>}
        <div className="spacer" />
        {status && <span className={"status " + status.kind} role="status">{status.text}</span>}
      </footer>
      {newNote && <NewNoteDialog key={newNoteKey} request={newNote} types={allTypes} exists={(p) => [...vault.notes.keys()].some((k) => k.toLowerCase() === p.toLowerCase())}
        templateFor={(t) => vault.schemas.resolve(t)?.template} isMap={(t) => vault.schemas.isA(t, "map")} onCreate={create} onCancel={() => { const done = newNote.onDone; setNewNote(null); done?.(); }} />}
      {switcher && <QuickSwitcher vault={vault} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setSwitcher(false)} />}
      {schemaEditor !== null && <SchemaEditor vault={vault} version={version} run={run} onClose={() => setSchemaEditor(null)} initial={schemaEditor || undefined} />}
      {exportOpen && mapInfo && <ExportDialog vault={gm} version={gmVersion} map={mapInfo} cursor={mapCursor} lens={players.lens}
        view={mapHandle && (mapHandle.map as any)._mapPane ? (() => { const b = mapHandle.map.getBounds(); const a = fromLL(b.getNorthWest()), c = fromLL(b.getSouthEast()); return [a, c] as [[number, number], [number, number]]; })() : null}
        onClose={() => setExportOpen(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {checksOpen && <RegionChecks vault={vault} version={version} cursor={mapCursor} run={run} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setChecksOpen(false)}
        root={info.root} onDismissed={() => setDismissTick((k) => k + 1)} space={space} shapes={shapeList}
        onShow={(at, area) => { setChecksOpen(false); setFlash({ space, at, area, nonce: Date.now() }); }} />}
      {calendarEditor && <CalendarEditor vault={vault} version={version} run={run} onClose={() => setCalendarEditor(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {assets && <AssetManager vault={vault} version={version} onClose={() => setAssets(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
    </div>
  );
}

/** The frame a new map note starts with, until its image gives it a size. */
const MAP_BOUNDS = [[0, 0], [1000, 1000]];

/** A space name for a new map, from its title, not used by the config or another map. */
function newMapSpace(vault: Vault, title: string): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "map";
  const taken = new Set([...Object.keys(vault.config.spaces), ...vault.maps().map((m) => m.space), vault.defaultSpace]);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  return name;
}

/** An image's size in pixels, or null if it can't be loaded. */
function imageSize(url: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve(im.naturalWidth && im.naturalHeight ? { w: im.naturalWidth, h: im.naturalHeight } : null);
    im.onerror = () => resolve(null);
    im.src = url;
  });
}
