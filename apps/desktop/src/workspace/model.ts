import { type EnvironmentIssue, describePlace, environmentChecks, placeVars, ruleErrors } from "@worldbuilder/core";
import { ENVIRONMENT_LAYER, type EnvironmentLayerState } from "../geography/layerState.ts";
import type { WorldSection } from "../WorldWindow.tsx";
import type { Inspected } from "../editor/tool.ts";
// The workspace's state, derived values and commands (DOCKING.md §5.1). One owner, the Workspace component,
// calls this hook; each render's result is published to the workspace store, where panels read it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPortal, isScript, languagesIn, planeSpaceErrors, portalEndsOn, type Place, type Cursor, type Mismatch, type Mutation, type Pt, type Shape, type ShapeIssue, Vault, compileQuery, fillTemplate, folderFor, followAnchors, newTypeMutations, linkTarget, movedPath, moveFolder, moveNotes, newNoteText, renamedPath, splitNote, type NoteMove, type Move, parseBox, relationProblems } from "@worldbuilder/core";
import { flushSync } from "react-dom";
import { DEFAULT_TEXT_PREFS, movePlace, type TextPrefs } from "../write/TextView.tsx";
import { flushEdits } from "../write/useNoteEditor.ts";
import { EMPTY_FILTER, type FilterState, buildQuery } from "../FilterBar.tsx";
import { type EditorView } from "@codemirror/view";
import { HINTERLAND_DEFAULT, type HinterlandState } from "../calc/HinterlandOverlay.tsx";
import { type LayerState, type LinkSettings, type MapTarget } from "../MapView.tsx";
import { MAIN, NO_PANES, type PaneInfo, type PaneLayout, type PaneState, type PanesState, defaultPane, extentMutation, paneBus, useFootprint, usePaneLinks, withLayout } from "../MapPanes.tsx";
import { type MapHandle, fromLL, toLL } from "../mapcoords.ts";
import { type NewNoteRequest } from "../NewNoteDialog.tsx";
import { type PlayerViewState } from "../player/channel.ts";
import { type PlayersState, lensLabel, usePlayerLink, usePreviewVault } from "../player/gm.tsx";
import { type Clock, type OwnDate, type SyncGroup, timeKeys, useTime } from "./time.ts";
import { type Tool } from "../MapEditor.tsx";
import { type VaultInfo } from "../platform.ts";
import { openProblems } from "../RegionChecks.tsx";
import { mapStartCursor } from "../timeui.ts";
import { rewrite, shapeIssues } from "../editor/checks.ts";
import { useTabs } from "../write/tabs.tsx";
import { useVaultVersion } from "../util.ts";
import type { DockviewApi } from "dockview-react";
import { missingRequest } from "../workbench/WantedTab.tsx";
import { isDockedLayout, newInstance, rememberPlace, reveal as revealIn } from "./dock.ts";
import { kindOf, sameArrangement, type ClosedPlaces } from "./layouts.ts";
import { useLayouts } from "./useLayouts.ts";
import { useHistoryEdits, type Picking } from "../history/edits.ts";
import { imageSize, layersKey, loadLayers, MAP_BOUNDS, newMapSpace, store, DEFAULT_LINKS, RELATIONS_LAYER } from "./prefs.ts";
import { winOff, winOn } from "./windows.ts";
import type { RelationsLayerState } from "../relations/layerState.ts";
import { LANGUAGES_LAYER, type LanguagesLayerState } from "../language/layerState.ts";

/** Something to say in a corner of the window (toasts.ts); `undo`: the edit it is about. */
export type Status = { text: string; kind: "info" | "error"; undo?: string } | null;
/** The dock as the workspace sees it: the panels whose tabs are in front, the focused one, and its arrangement (`arrangementKey`, for the asterisk). */
/** What the dock publishes: panel ids in front, open, and focused, and the arrangement's key. */
export interface DockState { visible: string[]; open: string[]; active: string | null; key: string }
/** Panels that take the keyboard themselves: the map's shortcuts stay quiet while one is focused (§5.5). */
const KEYBOARD_PANELS = ["text", "timeline", "table", "graph", "calculators", "battle", "workbench", "almanac", "languages", "language"];

export interface WorkspaceProps {
  vault: Vault; info: VaultInfo; version: number; loadInfo: string;
  setStatus: (s: Status) => void; onOpenVault: () => void;
}

export function useWorkspaceModel({ vault: gm, info, version: gmVersion, loadInfo, setStatus, onOpenVault }: WorkspaceProps) {
  // ---- players: "preview as player" swaps in a vault built with the secrets removed
  const [players, setPlayersRaw] = useState<PlayersState>(() => ({ lens: {}, follow: true, controls: false, ...store.get(`wb.players:${info.root}`, {}), preview: false }));
  const viewNow = useRef<PlayerViewState | null>(null);
  // on hold, players keep the view of this moment
  const setPlayers = (x: PlayersState) => { if (players.follow && !x.follow) setSentView(viewNow.current); setPlayersRaw(x); store.set(`wb.players:${info.root}`, { lens: x.lens, follow: x.follow, controls: x.controls }); };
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
  const mapInfo = useMemo(() => (where.mapPath ? allMaps.find((m) => m.path === where.mapPath) : undefined) ?? allMaps.find((m) => m.space === where.space)
    // the space went with it (making the map was undone): back to the world's own
    ?? (where.mapPath && !vault.spaces().includes(where.space) ? allMaps.find((m) => m.space === vault.defaultSpace) : undefined),
    [vault, allMaps, where.mapPath, where.space]);
  // a map note whose space was edited moves the view with it
  const space = mapInfo?.space ?? where.space;
  const target = useMemo<MapTarget>(() => ({ space, info: mapInfo }), [space, mapInfo]);
  const mapKey = mapInfo?.path ?? "space:" + space;
  /** The `mapKey` a place to go would have. */
  const keyOf = (w: { space: string; mapPath?: string }) => w.mapPath ?? firstMapOf(w.space) ?? "space:" + w.space;
  const goSpace = useCallback((s: string) => setWhere({ space: s, mapPath: firstMapOf(s) }), [firstMapOf]);
  /** Open a board note in a Graph panel: the one already showing it, or a new one (RELATIONS.md §5). */
  const openBoard = useCallback((path: string) => {
    const api = dockApi.current;
    if (!api) return;
    const open = api.panels.find((x) => kindOf(x.id) === "graph" && (x.params as { board?: unknown } | undefined)?.board === path);
    if (open) { open.api.setActive(); return; }
    newInstance(api, "graph", closedPlaces.current, { params: { board: path } }).api.setActive();
  }, []);
  /** "Show relations": a Graph panel around one note (RELATIONS.md §8.4). The one that shows it, or a new one. */
  const openAround = useCallback((path: string) => {
    const api = dockApi.current, n = vault.get(path);
    if (!api || !n) return;
    const center = `[[${vault.resolve(n.title) === path ? n.title : path.replace(/\.md$/i, "")}]]`;
    const open = api.panels.find((x) => { const q = x.params as { board?: unknown; local?: { center?: string } } | undefined; return kindOf(x.id) === "graph" && !q?.board && q?.local?.center === center; });
    if (open) { open.api.setActive(); return; }
    newInstance(api, "graph", closedPlaces.current, { params: { local: { center, hops: 2, past: true, mentions: false, card: "auto" } } }).api.setActive();
  }, [vault]);
  const goMap = useCallback((path: string) => { const m = vault.maps().find((x) => x.path === path); if (m) setWhere({ space: m.space, mapPath: m.path }); }, [vault]);

  // ---- time: one cursor per sync group, plus a private one for a bar set to "None"
  // ---- the dock (DOCKING.md §5): the panels in front, the focused one, Reveal and the layouts
  const dockApi = useRef<DockviewApi | null>(null);
  const closedPlaces = useRef<ClosedPlaces>({});
  const [dock, setDockRaw] = useState<DockState>({ visible: [], open: [], active: null, key: "" });
  const setDock = useCallback((d: DockState) => setDockRaw((o) => (o.active === d.active && o.key === d.key && o.visible.join() === d.visible.join() && o.open.join() === d.open.join() ? o : d)), []);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  /** Some panel of this kind is in front. */
  const shown = (kind: string) => dock.visible.some((id) => kindOf(id) === kind);
  /** Bring a panel to the front, opening it where it was if it's closed (§5.4). The Text panel brings its Outline if open. */
  const reveal = useCallback((kind: string, opts?: { focus?: boolean }) => {
    const api = dockApi.current;
    if (!api) return;
    if (kind === "text" && api.getPanel("outline")) revealIn(api, "outline", closedPlaces.current);
    revealIn(api, kind, closedPlaces.current, opts);
  }, []);
  // named layouts (§7): the built-ins, the user's own, and the one this vault chose last
  const sayLayout = useCallback((text: string, kind: "info" | "error" = "info") => setStatus({ text, kind }), [setStatus]);
  const layouts = useLayouts(info.root, dockApi, closedPlaces, sayLayout);
  const { library, chosen, setChosen, applyWorkspace, applyLayout, saveLayout, updateLayout, renameLayout, deleteLayout, exportLayout, importLayout } = layouts;
  /** The current arrangement differs from the layout last chosen: its name says "(changed)". */
  const layoutModified = !!chosen && !!dock.key && !sameArrangement(dock.key, chosen.key);
  // the last of Map and Timeline to be focused: what Ctrl+Shift+E goes back to, and what the player window shows
  const lastMain = useRef<"map" | "timeline">("map");
  const activeKind = dock.active ? kindOf(dock.active) : null;
  if (activeKind === "map" || activeKind === "timeline") lastMain.current = activeKind;
  else if (!shown(lastMain.current) && shown(lastMain.current === "map" ? "timeline" : "map")) lastMain.current = lastMain.current === "map" ? "timeline" : "map";
  // a saved board stays what players see until a map or timeline is focused, or its panel is gone
  const lastBoard = useRef<string | null>(null);
  if (activeKind === "graph") {
    const board = (dockApi.current?.getPanel(dock.active!)?.params as { board?: unknown } | undefined)?.board;
    lastBoard.current = typeof board === "string" ? board : null;
  } else if (activeKind === "map" || activeKind === "timeline" || !shown("graph")) lastBoard.current = null;
  const textShown = shown("text");
  /** The map's keys (E, I, tools) are off while a panel that types is focused. */
  const mapKeys = !KEYBOARD_PANELS.includes(activeKind ?? "");
  const [textPrefs, setTextPrefsRaw] = useState<TextPrefs>(() => ({ ...DEFAULT_TEXT_PREFS, ...store.get(`wb.text:${info.root}`, {}) }));
  const setTextPrefs = (x: TextPrefs) => { setTextPrefsRaw(x); store.set(`wb.text:${info.root}`, x); };
  const initialCursor = (): Cursor => mapStartCursor(vault, mapInfo?.date) ?? vault.present() ?? null;
  const savedSync = useRef(store.get<{ map: SyncGroup; timeline: SyncGroup }>(`wb.sync:${info.root}`, { map: "main", timeline: "main" })).current;
  const [cursors, setCursors] = useState<{ main: Cursor; map: Cursor; timeline: Cursor }>(() => {
    const saved = store.get<{ main: Cursor; map: Cursor; timeline: Cursor } | null>(`wb.time:${info.root}`, null);
    // both had their own date, which left the window's with nothing to show: the Timeline's is the window's now
    if (saved && savedSync.map === "none" && savedSync.timeline === "none") return { ...saved, main: saved.timeline };
    if (saved) return saved;
    const c = initialCursor();
    return { main: c, map: c, timeline: c };
  });
  const [sync, setSync] = useState<{ map: SyncGroup; timeline: SyncGroup }>(() => (savedSync.map === "none" ? { map: "none", timeline: "main" } : savedSync));
  const [windowDays, setWindowDays] = useState<number | null>(() => { const w = store.get<number | null | "all">(`wb.window:${info.root}`, null); return w === "all" ? Infinity : w; });
  useEffect(() => { const t = setTimeout(() => store.set(`wb.time:${info.root}`, cursors), 400); return () => clearTimeout(t); }, [cursors, info.root]);
  useEffect(() => store.set(`wb.sync:${info.root}`, sync), [sync, info.root]);
  useEffect(() => store.set(`wb.window:${info.root}`, windowDays === Infinity ? "all" : windowDays), [windowDays, info.root]);
  const mapCursor = sync.map === "main" ? cursors.main : cursors.map;
  const timelineCursor = sync.timeline === "main" ? cursors.main : cursors.timeline;
  const setMapCursor = useCallback((t: Cursor) => setCursors((c) => (sync.map === "main" ? { ...c, main: t } : { ...c, map: t })), [sync.map]);
  const setTimelineCursor = useCallback((t: Cursor) => setCursors((c) => (sync.timeline === "main" ? { ...c, main: t } : { ...c, timeline: t })), [sync.timeline]);
  const ownDate: OwnDate = sync.map === "none" ? "map" : sync.timeline === "none" ? "timeline" : "none";
  /** Give a panel a date of its own, starting from the one it shows now; or have them all follow the window's. */
  const setOwnDate = (of: OwnDate) => {
    if (of !== "none") setCursors((c) => ({ ...c, [of]: of === "map" ? mapCursor : timelineCursor }));
    setSync({ map: of === "map" ? "none" : "main", timeline: of === "timeline" ? "none" : "main" });
  };
  const time = useTime(vault, version, cursors, setCursors);
  const [timeBar, setTimeBarRaw] = useState(() => store.get("wb.timeBar", true));
  const setTimeBar = (on: boolean) => { setTimeBarRaw(on); store.set("wb.timeBar", on); };
  /** The clock the keys move: the Timeline's while it has the keyboard, else the map's. */
  const clock: Clock = activeKind === "timeline" ? (ownDate === "timeline" ? "timeline" : "main") : ownDate === "map" ? "map" : "main";
  /** The date was changed by something other than the time bar: what happened, and the way back. Shown while the map is at `at`. */
  const [dateNote, setDateNote] = useState<{ at: Cursor; text: string; to: Cursor; label: string } | null>(null);
  const dateText = (c: Cursor) => (c === null ? "all time" : vault.calendars.format(Math.floor(c)));
  /** The map being gone to (for a battle, or back from one) that shouldn't bring its own date. */
  const keepDate = useRef<string | null>(null);
  // a map note with a `date` opens at that date
  const lastMap = useRef(mapKey);
  useEffect(() => {
    if (lastMap.current === mapKey) return;
    lastMap.current = mapKey;
    const keep = keepDate.current === mapKey;
    keepDate.current = null;
    const c = mapStartCursor(vault, mapInfo?.date);
    if (c === undefined || keep || c === mapCursor) return;
    setMapCursor(c);
    setDateNote({ at: c, text: `Now showing ${dateText(c)}, the date of this map.`, to: mapCursor, label: `Back to ${dateText(mapCursor)}` });
  }, [mapKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  const [selected, setSelected] = useState<string | null>(null);
  /** The notes opened lately, the latest first, for the quick switcher. */
  const recentNotes = useCallback(() => store.get<string[]>(`wb.recent:${info.root}`, []), [info.root]);
  useEffect(() => { if (selected) store.set(`wb.recent:${info.root}`, [selected, ...recentNotes().filter((p) => p !== selected)].slice(0, 30)); }, [selected, info.root, recentNotes]);
  const [filter, setFilter] = useState<FilterState>(() => ({ ...EMPTY_FILTER, ...store.get(`wb.filter:${info.root}`, {}) }));
  useEffect(() => store.set(`wb.filter:${info.root}`, filter), [filter, info.root]);
  const [links, setLinks] = useState<LinkSettings>(() => ({ ...DEFAULT_LINKS, ...store.get(`wb.links:${info.root}`, {}) }));
  useEffect(() => store.set(`wb.links:${info.root}`, links), [links, info.root]);
  const [relLayer, setRelLayer] = useState<RelationsLayerState>(() => ({ ...RELATIONS_LAYER, ...store.get(`wb.relations:${info.root}`, {}) }));
  useEffect(() => store.set(`wb.relations:${info.root}`, relLayer), [relLayer, info.root]);
  const [langLayer, setLangLayer] = useState<LanguagesLayerState>(() => ({ ...LANGUAGES_LAYER, ...store.get(`wb.languages:${info.root}`, {}) }));
  // the Environment layer: the map coloured by biome, height…
  const [envLayer, setEnvLayer] = useState<EnvironmentLayerState>(() => ({ ...ENVIRONMENT_LAYER, ...store.get(`wb.environment:${info.root}`, {}) }));
  useEffect(() => store.set(`wb.environment:${info.root}`, envLayer), [envLayer, info.root]);
  useEffect(() => store.set(`wb.languages:${info.root}`, langLayer), [langLayer, info.root]);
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
  const setLayers = (l: LayerState) => { setLayersState(l); store.set(layersKey(info.root, mapKey), { hidden: [...l.hidden], opacity: l.opacity, order: l.order, labels: l.labels, openOnly: l.openOnly, portalLinks: l.portalLinks, noBleed: l.noBleed }); };

  const [focus, setFocus] = useState<{ path: string; nonce: number; at?: Place } | null>(null);
  /** "Show on timeline": the note the timeline should bring into view. */
  const [tlFocus, setTlFocus] = useState<{ path: string; nonce: number } | null>(null);
  // the hinterland on the map (POPULATION.md §5): its settings are kept per world, its on/off and probe are not
  const [hinterland, setHinterlandRaw] = useState<HinterlandState>(() => ({ ...HINTERLAND_DEFAULT, ...store.get(`wb.hinterland:${info.root}`, {}), on: false, probe: null, fit: undefined }));
  const setHinterland = useCallback((h: HinterlandState) => { setHinterlandRaw(h); const { on, probe, fit, ...prefs } = h; void on; void probe; void fit; store.set(`wb.hinterland:${info.root}`, prefs); }, [info.root]);
  const [newNote, setNewNote] = useState<NewNoteRequest | null>(null);
  /** A fresh dialog for each request, so one made right after another (Create notes) starts clean. */
  const newNoteKey = useMemo(() => Math.random(), [newNote]);
  const [switcher, setSwitcher] = useState(false);
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  /** World settings: the section it is open at, and the type to show there. */
  const [worldAt, setWorldAt] = useState<{ at: WorldSection; type?: string } | null>(null);
  const openWorld = useCallback((at: WorldSection, type?: string) => setWorldAt({ at, type }), []);
  const [canvasImport, setCanvasImport] = useState(false);
  const [gedcomImport, setGedcomImport] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const [mapHandle, setMapHandle] = useState<MapHandle | null>(null);
  /** The battle panel's own map, so the Map panel keeps its map while a battle is open beside it. */
  const [battleHandle, setBattleHandle] = useState<MapHandle | null>(null);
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
  // with docking: when the Text panel comes to the front with no map beside it
  useEffect(() => {
    if (!textShown) return;
    if (!shown("map")) setEditMode(false);
    if (!selected) { const last = store.get<string | null>(`wb.textNote:${info.root}`, null); if (last && vault.get(last)) setSelected(last); }
  }, [textShown]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (textShown && selected) store.set(`wb.textNote:${info.root}`, selected); }, [textShown, selected, info.root]);
  // nothing can be edited while previewing: only the inspector stays
  useEffect(() => { if (previewing) { setEditModeRaw(false); setTool((t) => (t.kind === "inspect" ? t : { kind: "none" })); } }, [previewing]);
  /** The Workbench at one of its tabs. The map's Checks open its Problems. */
  const showWorkbench = useCallback((tab: string, more: object = {}, beside?: "inspector") => {
    const api = dockApi.current;
    if (!api) return;
    // from the map it opens beside it, so a problem and its place can be seen together
    if (beside && !api.getPanel("workbench") && !closedPlaces.current.workbench && api.getPanel(beside)) closedPlaces.current.workbench = { tabWith: beside };
    reveal("workbench", { focus: true });
    const w = api.getPanel("workbench");
    w?.api.updateParameters({ ...w.params, workbench: { ...(w.params?.workbench as object | undefined), ...more, tab } });
  }, [reveal]);
  const openChecks = useCallback(() => showWorkbench("problems", {}, "inspector"), [showWorkbench]);
  /** The Problems tab at the world's dates. */
  const [checkDates, setCheckDates] = useState<{ nonce: number } | null>(null);
  const openDateChecks = useCallback(() => { setCheckDates({ nonce: Date.now() }); openChecks(); }, [openChecks]);
  const [exportOpen, setExportOpen] = useState(false);
  // the battle view: a history note's scenario on its map; where to go back to afterwards
  const [battle, setBattle] = useState<{ path: string; atWorld?: number; ret: { space: string; mapPath?: string; day: Cursor }; nonce: number } | null>(null);
  const openBattle = useCallback((path: string, atWorld?: number) => {
    const n = vault.get(path);
    if (!n) return;
    const sp = vault.scenarioFor(n)?.space;
    setBattle((b) => ({ path, atWorld, ret: b?.ret ?? { ...where, day: mapCursor }, nonce: Date.now() }));
    // the battle's own clock sets the date from here
    if (sp && vault.spaceDef(sp)) { const mapPath = firstMapOf(sp); keepDate.current = keyOf({ space: sp, mapPath }); setWhere({ space: sp, mapPath }); }
    setSelected(path);
    if (!battle) setStatus({ text: `The date follows the battle. Closing it goes back to ${dateText(mapCursor)}.`, kind: "info" });
  }, [vault, where, firstMapOf, mapCursor, battle]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the Battle layout (UX review 2 §9.3): the battle has the window to itself, and the panels it covers come
  // back as they were. It is how a battle opens until the user says otherwise.
  const [battleAlone, setBattleAloneRaw] = useState(false);
  const showBattle = (alone: boolean) => {
    const p = dockApi.current?.getPanel("battle");
    if (!p || p.group.api.location.type !== "grid") return;
    if (alone) p.api.maximize(); else if (p.api.isMaximized()) p.api.exitMaximized();
  };
  const setBattleAlone = (on: boolean) => { store.set("wb.battleAlone", on); showBattle(on); };
  useEffect(() => {
    const api = dockApi.current;
    if (!api) return;
    const d = api.onDidMaximizedGroupChange(() => setBattleAloneRaw(!!api.getPanel("battle")?.api.isMaximized()));
    return () => d.dispose();
  }, [!!battle]);   // eslint-disable-line react-hooks/exhaustive-deps
  /** Close it and go back to the map and date from before; `worldEnd` is the day the battle was at, offered as the way there. */
  const closeBattle = useCallback((worldEnd?: number) => {
    if (!battle) return;
    const { day, ...to } = battle.ret, end = worldEnd === undefined ? undefined : Math.floor(worldEnd);
    keepDate.current = keyOf(to);
    setWhere(to);
    setMapCursor(day);
    setDateNote(end === undefined || end === day ? null : { at: day, text: `Back at ${dateText(day)}, as before the battle.`, to: end, label: `Go to ${dateText(end)}` });
    setBattle(null);
    setStatus(null);
  }, [battle, setMapCursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (battle && !vault.get(battle.path)) closeBattle(); }, [vault, version, battle]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the battle's playhead and the map's view, for a player window that follows this one
  const [battleT, setBattleT] = useState(0);
  const battleTRef = useRef({ t: 0, timer: 0 as unknown as ReturnType<typeof setTimeout> | 0 });
  const onBattleT = useCallback((t: number) => {
    const r = battleTRef.current; r.t = t;
    if (!r.timer) r.timer = setTimeout(() => { r.timer = 0; setBattleT(r.t); }, 100);
  }, []);
  const [viewport, setViewport] = useState<{ center: [number, number]; zoom: number } | null>(null);
  useEffect(() => {
    const h = battle ? battleHandle : mapHandle;
    if (!h) return;
    const m = h.map;
    const f = () => { if (!(m as any)._mapPane) return; const c = fromLL(m.getCenter()); setViewport({ center: [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100], zoom: m.getZoom() }); };
    m.on("moveend", f); f();
    return () => { m.off("moveend", f); };
  }, [mapHandle, battleHandle, !!battle]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the map to reopen at: not a battle's map while the battle view has it
  useEffect(() => { if (!battle) store.set(`wb.map:${info.root}`, where); }, [where, info.root, battle]);
  // a tool on a note that went away, or on another map, ends
  useEffect(() => {
    if ((tool.kind === "edit-shape" || tool.kind === "draw") && tool.path && !vault.get(tool.path)) setTool({ kind: editMode ? "select" : "none" });
  }, [vault, version, tool, editMode]);
  useEffect(() => { setTool({ kind: editMode ? "select" : "none" }); }, [mapKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the inspector: a pinned point, and the zone a hovered value comes from
  const [inspect, setInspect] = useState<({ space: string } & Inspected) | null>(null);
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
  /** For changes that may come several in a row before a render (panels closing together). */
  const updatePanes = useCallback((f: (x: PanesState) => PanesState) => setPanesRaw((o) => { const n = f(o); store.set(`wb.panes:${info.root}`, n); return n; }), [info.root]);
  const [paneHandles, setPaneHandles] = useState<Map<string, MapHandle>>(() => new Map());
  const setPaneHandle = useCallback((id: string, h: MapHandle | null) => setPaneHandles((m) => {
    if ((m.get(id) ?? null) === h) return m;
    const n = new Map(m);
    if (h) n.set(id, h); else n.delete(id);
    return n;
  }), []);
  const [footprint, setFootprint] = useState<{ child: string; parentPane: string } | null>(null);
  // worked out once editing and playing pause: it goes over the whole map
  const [environmentIssues, setEnvironmentIssues] = useState<EnvironmentIssue[]>([]), environmentDay = mapCursor === null ? null : Math.floor(mapCursor);
  useEffect(() => { const h = window.setTimeout(() => setEnvironmentIssues(environmentChecks(vault, space, environmentDay)), 1200); return () => window.clearTimeout(h); }, [vault, version, space, environmentDay]);
  const historyIssues = useMemo(() => vault.historyChecks(), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const problems = useMemo(() => openProblems(vault, info.root, space, { shapes: shapeList, regions: regionIssues, environment: environmentIssues, world: [...historyIssues, ...relationProblems(vault)] }), [vault, version, info.root, space, dismissTick, environmentIssues, shapeList, regionIssues]);   // eslint-disable-line react-hooks/exhaustive-deps
  const compiledTl = useMemo(() => (timelineCursor === mapCursor ? compiled : compileQuery(query, vault.queryContext(timelineCursor))), [compiled, query, vault, version, timelineCursor, mapCursor]);
  const matchTl = compiledTl.ok && !compiledTl.empty ? compiledTl.test : null;
  const queryError = compiled.ok ? null : `Filter not applied: ${compiled.error}`;
  const shownNow = useMemo(() => vault.placedAt(space, mapCursor), [vault, version, space, mapCursor]);
  const shownCount = useMemo(() => shownNow.filter(({ n }) => !layers.hidden.has(n.type) && (!match || match(n))).length, [shownNow, layers, match]);
  /** How many places there now aren't drawn, and what hides them. */
  const hiddenBy = useMemo(() => {
    const byLayer = shownNow.filter(({ n }) => layers.hidden.has(n.type)).length;
    const byFilter = filter.mode === "hide" && match ? shownNow.filter(({ n }) => !layers.hidden.has(n.type) && !match(n)).length : 0;
    return { count: byLayer + byFilter, by: [byFilter && "the filter", byLayer && "the layers"].filter(Boolean).join(" and ") };
  }, [shownNow, layers, match, filter.mode]);
  const allTypes = useMemo(() => [...new Set([...vault.schemas.types(), ...[...vault.notes.values()].map((n) => n.type)])].sort(), [vault, version]);

  const run = useCallback(async (label: string, ms: Mutation[]) => {
    const r = await vault.apply(label, ms);
    if (!r.ok) setStatus({ text: r.error, kind: "error" });
    else if (r.entry.changes.length) {
      // notes dated relative to one that got another date can come along
      const dated = [...new Set(ms.flatMap((m) => (m.kind === "setProperty" && /^fc-(date|start|end)$/.test(m.key) ? [m.path] : [])))];
      const late = dated.length ? followAnchors(vault, dated).notes.length : 0, what = `Also move ${late === 1 ? "the note" : `${late} notes`} dated relative to ${dated.length === 1 ? "it" : "them"}`;
      setStatus({ text: label, kind: "info", undo: label, ...(late && { actions: [{ label: what, run: () => void runRef.current(what.replace("Also move", "Move"), followAnchors(vault, dated).mutations) }] }) });
    }
    return r.ok;
  }, [vault, setStatus]);
  const runRef = useRef(run);
  runRef.current = run;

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

  // keyboard: time, while the map or the Timeline has it and no drawing tool wants the keys (a dot is part of a length)
  const timeRef = useRef({ on: false, clock, time });
  timeRef.current = { on: (activeKind === "map" || activeKind === "timeline" || !activeKind) && ["none", "select", "inspect"].includes(tool.kind), clock, time };
  useEffect(() => {
    const k = timeKeys(() => timeRef.current);
    winOn("keydown", k.down); winOn("keyup", k.up); winOn("pointerdown", k.press, true);
    return () => { winOff("keydown", k.down); winOff("keyup", k.up); winOff("pointerdown", k.press, true); };
  }, []);

  // keyboard: undo/redo, quick switcher, search, links
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t instanceof Element && !!t.closest(".cm-editor, input, textarea, select, [contenteditable=true]");
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "o") { e.preventDefault(); setPalette(false); setSwitcher(true); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === "p") { e.preventDefault(); setSwitcher(false); setPalette(true); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "f") { e.preventDefault(); setSearchNonce(Date.now()); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "e") { e.preventDefault(); reveal(dockRef.current.active === "text" ? lastMain.current : "text", { focus: true }); return; }
      if (typing) return;
      if (!(e.ctrlKey || e.metaKey) && !e.altKey && e.key === "?") { e.preventDefault(); setShortcuts(true); return; }
      if (!(e.ctrlKey || e.metaKey) && !e.altKey && k === "l") { setLinks((l) => ({ ...l, on: !l.on })); return; }
      if (!(e.ctrlKey || e.metaKey)) return;
      if (k === "z" && !e.shiftKey) { e.preventDefault(); void undo(); }
      else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); void redo(); }
    };
    winOn("keydown", onKey);
    return () => winOff("keydown", onKey);
  }, [undo, redo, reveal]);

  const openNote = useCallback((path: string) => {
    setSelected(path);
    const n = vault.get(path);
    // writing with no map in front, the minimap's Follow decides whether the map goes to the note
    if (textShown && !shown("map") && !textPrefs.follow) return;
    // a portal seen from its other side: stay there
    if (n && isPortal(vault, n) && portalEndsOn(vault, space, mapCursor).some((x) => x.n === n)) return;
    if (n && vault.placeOn(n, space, mapCursor)?.echo) return;   // it shows through on this map too
    if (n?.place && n.place.space !== space) goSpace(n.place.space);
  }, [vault, space, goSpace, textShown, dock.visible, textPrefs.follow, mapCursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  /** Make the note a broken link asks for: its name, and the type and folder the notes that link to it suggest. */
  const createMissing = useCallback((target: string) => setNewNote(missingRequest(vault, target)), [vault]);
  /** "Show on map": the map a note is on (or the place given, such as a portal's other end), with it in the middle. */
  const showOnMap = useCallback((path: string, at?: Place) => {
    const n = vault.get(path), to = at ?? (n && (vault.placeOn(n, space, mapCursor) ?? vault.time.placeAt(n, mapCursor)));
    if (!to) { openNote(path); setFocus({ path, nonce: Date.now() }); return; }
    setSelected(path);
    if (to.space !== space) goSpace(to.space);
    setFocus({ path, at: to, nonce: Date.now() });
  }, [vault, space, goSpace, openNote, mapCursor]);

  /** Where the Text view should go once it shows this note: a line of its body. */
  const [jump, setJump] = useState<{ path: string; line: number } | null>(null);
  /** Open a note in the Text view, at a line of its body if one is given. */
  const openAt = useCallback((path: string, line?: number) => {
    reveal("text", { focus: true });
    openNote(path);
    setJump(line ? { path, line } : null);
  }, [reveal, openNote]);

  /** Show a settlement's hinterland rings on the map (from the calculator or the note panel). */
  const showRings = useCallback((path: string) => {
    reveal("map");
    setSelected(path);
    const n = vault.get(path);
    if (n?.place && n.place.space !== space) goSpace(n.place.space);
    setHinterland({ ...hinterland, on: true, probe: null, fit: Date.now() });
  }, [vault, space, goSpace, hinterland, setHinterland, reveal]);

  // ---- the Text view's minimap: what's being written, and the editor to write links into
  const [writing, setWriting] = useState<{ text: string; link: string | null; line: number }>({ text: "", link: null, line: 1 });
  // open-note tabs and focus mode (TEXT-EDITOR.md §8.9, §8.10)
  const tabs = useTabs(vault, info.root, selected, (pth) => (pth ? openNote(pth) : setSelected(null)), textShown);
  const [focusMode, setFocusMode] = useState(false);
  useEffect(() => { if (!textShown) setFocusMode(false); }, [textShown]);
  // focus mode maximizes the Text panel; the CSS hides the bars
  useEffect(() => {
    const p = dockApi.current?.getPanel("text");
    if (!p) return;
    if (focusMode) p.api.maximize(); else if (p.api.isMaximized()) p.api.exitMaximized();
  }, [focusMode]);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  useEffect(() => {
    if (!textShown) return;
    // capture: Alt+← is CodeMirror's own "word left" on Windows
    const onKey = (e: KeyboardEvent) => {
      const a = dockRef.current.active && kindOf(dockRef.current.active);
      if (a && a !== "text" && KEYBOARD_PANELS.includes(a)) return;   // the timeline, a table… has the keyboard
      const t = tabsRef.current;
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); e.stopPropagation(); t.go(e.key === "ArrowLeft" ? -1 : 1); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "w" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); if (t.tabs.length) t.close(t.active); return; }
      if (e.ctrlKey && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) { e.preventDefault(); e.stopPropagation(); t.cycle(e.key === "PageUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1); return; }
      if (e.key === "F11") { e.preventDefault(); setFocusMode((f) => !f); return; }
      if (e.key === "Escape" && focusModeRef.current && !document.querySelector(".cm-tooltip-autocomplete, .modal, .dialog")) setFocusMode(false);
    };
    winOn("keydown", onKey, true);
    return () => winOff("keydown", onKey, true);
  }, [textShown]);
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
  const onMove = useCallback(async (path: string, x: number, y: number, key: string) => {
    const label = `Move ${title(path)}${key !== "coords" ? ` (${key})` : ""}`, n = vault.get(path), was = n?.data[key];
    const from = Array.isArray(was) && typeof was[0] === "number" && typeof was[1] === "number" ? was : null;
    const units = vault.spaceDef(n?.place?.space ?? vault.defaultSpace).units ?? "units";
    const ok = await run(label, [{ kind: "setProperty", path, key, value: [x, y] }]);
    if (ok) {
      const d = from ? Math.hypot(x - from[0], y - from[1]) : 0;
      setSelected(path);   // attention stays on what moved
      setStatus({ text: `Moved ${title(path)}${d ? ` ${d >= 10 ? Math.round(d) : Math.round(d * 10) / 10} ${units}` : ""}`, kind: "info", undo: label });
    }
    return ok;
  }, [run, vault]);   // eslint-disable-line react-hooks/exhaustive-deps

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
  const create = async (path: string, name: string, type: string, req: NewNoteRequest = newNote!, newType = false) => {
    const props: Record<string, unknown> = { type, ...req.props };
    if (vault.schemas.isA(type, "map")) {
      // a map is its own space with a frame for its image; it isn't a pin where the click was
      if (typeof props.space !== "string") props.space = newMapSpace(vault, name);
      if (props.bounds === undefined) props.bounds = MAP_BOUNDS;
    } else if (req.x !== undefined) { if (req.space !== vault.defaultSpace) props.space = req.space; props.coords = [req.x, req.y]; }
    // what the place is like: {{biome}}, {{nearest}}… and {{describe}}, without what only the GM knows
    const spot = req.x !== undefined && req.y !== undefined && !vault.schemas.isA(type, "map") ? vault.locality(req.space ?? vault.defaultSpace, [req.x, req.y], mapCursor) : null;
    const hereVars: Record<string, string> = spot ? { ...Object.fromEntries([...vault.environment.attributes.keys(), "landmass", "nearest", "direction-from-nearest", "distance", "coast-distance", "region", "season", "weather", "life", "surface"].map((k) => [k, ""])), ...placeVars(vault, spot), describe: describePlace(vault, spot) } : {};
    let body = `# ${name}\n${req.describe && spot && hereVars.describe ? `\n${hereVars.describe}\n` : ""}`;
    const tpl = vault.schemas.resolve(type)?.template;
    // the note's own date if it has one (a new session), else the time cursor
    const own = req.props?.["fc-date"];
    const ownDay = typeof own === "string" ? vault.calendars.parse(own) : undefined;
    const worldDate = ownDay && !("error" in ownDay) ? vault.calendars.format(ownDay.from, ownDay.precision) : mapCursor === null ? "" : vault.calendars.format(Math.floor(mapCursor));
    if (tpl) {
      const tp = vault.resolve(tpl.replace(/\.md$/i, "")) ?? vault.resolve(tpl);
      const tn = tp ? vault.get(tp) : undefined;
      if (tn) body = fillTemplate(tn.text, { title: name, date: new Date().toISOString().slice(0, 10), "world-date": worldDate, space: req.space ?? "", x: String(req.x ?? ""), y: String(req.y ?? ""), ...hereVars });
      else setStatus({ text: `The ${type} template "${tpl}" wasn't found; created a plain note`, kind: "error" });
    }
    setNewNote(null);
    if (req.stay) lastLinkType.current = type;
    const ok = await run(`Create ${name}`, [...(newType ? newTypeMutations(vault, type) : []), { kind: "create", path, text: newNoteText(props, body) }]);
    if (ok && !req.stay) setSelected(path);
    req.onDone?.();
    return ok;
  };
  /** The type last used for a note made from a link in the Text view. */
  const lastLinkType = useRef<string | null>(null);
  /** Open the language editor on a language. */
  const editLanguage = useCallback((path: string, word?: string) => {
    reveal("language", { focus: true });
    const p = dockApi.current?.getPanel("language");
    const script = vault.get(path) && isScript(vault, vault.get(path)!) ? path : undefined, was = p?.params?.editor as { language?: string } | undefined;
    if (script) { const by = languagesIn(vault, script); p?.api.updateParameters({ ...p.params, editor: { ...was, ...(by.length && !by.includes(was?.language ?? "") && { language: by[0] }), tab: "writing", script } }); return; }
    p?.api.updateParameters({ ...p.params, editor: { ...(p.params?.editor as object | undefined), language: path, ...(word && { tab: "lexicon", word }) } });
  }, [reveal, vault]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** New note for a link written in the Text view: the type last used there, else the commonest in the note's folder. */
  const createLinked = (name: string, done: () => void) => {
    const here = selected ? vault.get(selected) : undefined;
    const count = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const type = lastLinkType.current ?? (here ? count([...vault.notes.values()].filter((n) => n.folder === here.folder && n.path !== here.path).map((n) => n.type)) : undefined) ?? "note";
    const near = here ? [here.path] : [], hidden = !!here && vault.isSecret(here);
    setNewNote({ name, type, folder: folderFor(vault, type, near, hidden), folderFor: (t, secret) => folderFor(vault, t, near, secret || hidden), linked: name, stay: true, onDone: done });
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
    const path = `${folder ? folder + "/" : ""}${name}.md`;
    // session notes are written: open it where that is done
    void create(path, name, "session", { props }).then((ok) => { if (ok) openAt(path); });
  };

  /** Open the timeline (keeping the map beside it in Both) at a note, and flash it. */
  const showOnTimeline = (path: string) => {
    reveal("timeline");
    openNote(path);
    setTlFocus({ path, nonce: Date.now() });
  };

  /** Delete notes: no question first, but the message has an Undo. */
  const trash = async (which: string | string[]) => {
    const paths = [which].flat().filter((p) => vault.get(p));
    if (!paths.length) return;
    const what = paths.length === 1 ? title(paths[0]) : `${paths.length} notes`, label = `Delete ${what}`;
    const linking = new Set(paths.flatMap((p) => vault.backlinks(p).map((n) => n.path)).filter((p) => !paths.includes(p))).size;
    if (!(await run(label, paths.map((path) => ({ kind: "trash", path }))))) return;
    setSelected((x) => (x && paths.includes(x) ? null : x));
    setStatus({ text: `Deleted ${what}${linking ? `. ${linking} note${linking === 1 ? " links" : "s link"} to ${paths.length === 1 ? "it" : "them"}` : ""}`, kind: "info", undo: label });
  };
  /** A copy of a note beside it, without its place on the map, its other names and its battle: those belong to the first. */
  const duplicate = async (path: string) => {
    const n = vault.get(path);
    if (!n) return;
    const taken = new Set([...vault.notes.keys()].map((x) => x.toLowerCase())), base = n.title.replace(/ \d+$/, "");
    let k = 2;
    while (taken.has(renamedPath(path, `${base} ${k}`).toLowerCase())) k++;
    const name = `${base} ${k}`, to = renamedPath(path, name), own = /^(coords|shape|path|aliases|scenario)(@|$)/;
    const lead = `# ${n.title}`, body = splitNote(n.text).body.split("\n").map((l) => (l.trimEnd() === lead ? `# ${name}` : l)).join("\n");
    const label = `Duplicate ${n.title}`;
    if (!(await run(label, [{ kind: "create", path: to, text: newNoteText(Object.fromEntries(Object.entries(n.data).filter(([x]) => !own.test(x))), body) }]))) return;
    setSelected(to);
    setStatus({ text: `Made ${name}, a copy of ${n.title}${Object.keys(n.data).some((x) => /^(coords|shape|path)(@|$)/.test(x)) ? ". It isn't on the map yet" : ""}`, kind: "info", undo: label });
  };
  const copyText = async (text: string, said = text) => {
    try { await navigator.clipboard.writeText(text); setStatus({ text: `Copied ${said}`, kind: "info" }); }
    catch { setStatus({ text: `Couldn't copy ${said}`, kind: "error" }); }
  };
  const copyLink = (paths: string[]) => void copyText(paths.map((p) => `[[${linkTarget(vault, p)}]]`).join(", "));
  /** A new note in a folder, of the type most notes there have. */
  const newNoteIn = (folder: string) => {
    const m = new Map<string, number>();
    for (const n of vault.notes.values()) if (n.folder === folder) m.set(n.type, (m.get(n.type) ?? 0) + 1);
    setNewNote({ folder, type: [...m].sort((a, b) => b[1] - a[1])[0]?.[0] });
  };
  // ---- putting notes on the map: the map's own menu, and "+ Place" (UX review 2 §5.5)
  const [mapMenu, setMapMenu] = useState<{ space: string; x: number; y: number; at: { x: number; y: number }; doc: Document } | null>(null);
  const openMapMenu = (sp: string, x: number, y: number, e: MouseEvent) => setMapMenu({ space: sp, x, y, at: { x: e.clientX, y: e.clientY }, doc: (e.target as Node | null)?.ownerDocument ?? document });
  /** Choosing the note: for a point on the map, or for the next click there. */
  const [placing, setPlacing] = useState<{ at: { x: number; y: number } | null; doc: Document; to?: { space: string; x: number; y: number } } | null>(null);
  /** The next click on the map puts this note there, or makes one of this name. */
  const startPlacing = (what: string | { name: string }) => {
    const path = typeof what === "string" ? what : undefined;
    if (path) setSelected(path);
    reveal("map", { focus: true });
    setToolMode({ kind: "place", type: (path && vault.get(path)?.type) || "place", once: path ? { path } : { name: (what as { name: string }).name } });
  };
  const placeOnce = (sp: string, what: { path?: string; name?: string }, at: Pt) => {
    if (picking) { const { done } = picking; setPicking(null); setToolMode({ kind: "none" }); done({ space: sp, x: at[0], y: at[1] }); return; }
    setToolMode({ kind: "none" });
    if (what.path) onPlace(what.path, sp, at[0], at[1]);
    else setNewNote({ space: sp, x: at[0], y: at[1], name: what.name || undefined });
  };
  /** Notes that are being given a property together; `key`: which one, when it's known. */
  /** Keep notes from players, or let them see them again: their own `secret` property. */
  const hideNotes = (paths: string[], on: boolean) => {
    const what = paths.length === 1 ? title(paths[0]) : `${paths.length} notes`;
    void run(on ? `Hide ${what} from players` : `Show ${what} to players`, paths.map((path): Mutation => (on ? { kind: "setProperty", path, key: "secret", value: true } : { kind: "deleteProperty", path, key: "secret" })));
  };
  const [timelineView, setTimelineViewRaw] = useState<"lanes" | "chronicle">(() => store.get(`wb.timeline.as:${info.root}`, "lanes"));
  const setTimelineView = (v: "lanes" | "chronicle") => { setTimelineViewRaw(v); store.set(`wb.timeline.as:${info.root}`, v); };
  const historyEdits = useHistoryEdits({ vault, info, run, setStatus, setNewNote, selected, title, openWorld, openNote, openAt, showOnMap, reveal, trash, openDateChecks, setSetting: (paths: string[]) => setSetting({ paths }), setToolMode, setPicking: (x) => setPicking(x),
    previewSession: (session: string) => setPlayers({ ...players, preview: true, lens: { ...players.lens, session } }) });
  /** A place being picked on the map for a form that waits for it. */
  const [picking, setPicking] = useState<Picking | null>(null);
  // the tool was put away (Escape, another tool): nothing was picked
  useEffect(() => { if (picking && tool.kind !== "place") { setPicking(null); picking.done(null); } }, [tool.kind]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [setting, setSetting] = useState<{ paths: string[]; key?: string } | null>(null);

  // ---- renaming and moving notes: links to them follow, and so does everything here that shows them
  const relocate = useCallback(async (plan: () => (NoteMove & { moves: Move[]; label: string }) | string): Promise<boolean> => {
    if (previewing) return false;
    const fail = (text: string) => { setStatus({ text, kind: "error" }); return false; };
    if (!(await flushEdits())) return fail("Nothing was renamed or moved: some text couldn't be saved first. Choose which version of it to keep.");
    const r = plan();
    if (typeof r === "string") return fail(r);
    if (!r.moves.length) return true;
    const label = r.label, one = r.moves.length === 1;
    const a = await vault.apply(label, r.mutations, { ...r.moves[0], ...(!one && { also: r.moves.slice(1) }) });
    if (!a.ok) return fail(a.error);
    const players = r.secrecy === "hidden" ? `. Players can't see ${one ? "it" : "them"} there` : r.secrecy === "shown" ? `. ${one ? "It" : "Some"} left a secret folder, so players can see ${one ? "it" : "them"} now` : "";
    setStatus({ text: `${label}${r.linked ? `: links updated in ${r.linked} file${r.linked === 1 ? "" : "s"}` : ""}${players}`, kind: "info", undo: label });
    return true;
  }, [vault, previewing, setStatus]);
  const renameNote = useCallback((path: string, name: string) => {
    if (!name.trim()) { setStatus({ text: "Give it a name.", kind: "error" }); return Promise.resolve(false); }
    // a slash would make it a move
    if (/[\\/]/.test(name)) { setStatus({ text: "Names can't contain \\ / : * ? \" < > | # ^ [ ]", kind: "error" }); return Promise.resolve(false); }
    return relocate(() => {
      const moves = [{ from: path, to: renamedPath(path, name) }].filter((m) => m.from !== m.to), r = moveNotes(vault, moves);
      return typeof r === "string" ? r : { ...r, moves, label: `Rename ${vault.get(path)?.title ?? path} to ${name.trim()}` };
    });
  }, [relocate, vault, setStatus]);
  /** Move notes to a folder ("" is the top one), in one step. */
  const moveNotesTo = useCallback((paths: string[], folder: string) => relocate(() => {
    const moves = paths.map((from) => ({ from, to: movedPath(from, folder) })).filter((m) => m.from !== m.to), r = moveNotes(vault, moves);
    return typeof r === "string" ? r : { ...r, moves, label: `Move ${moves.length === 1 ? vault.get(moves[0].from)?.title : `${moves.length} notes`} to ${folder || "the top folder"}` };
  }), [relocate, vault]);
  /** Give a folder another path: its notes move, and links to them follow. */
  const renameFolder = useCallback((from: string, to: string) => relocate(() => {
    const r = moveFolder(vault, from, to);
    return typeof r === "string" ? r : { ...r, label: `Rename the folder ${from.split("/").pop()} to ${to.split("/").pop()}` };
  }), [relocate, vault]);
  const follow = (moves: Move[]) => {
    const to = new Map(moves.map((m) => [m.from, m.to]));
    if (ranges.some((r) => to.has(r))) setRanges(ranges.map((r) => to.get(r) ?? r));
    for (const m of moves) followOne(m.from, m.to);
  };
  const followOne = (from: string, to: string) => {
    const f = <T,>(x: T): T | string => (x === from ? to : x), title = (x: string) => x.split("/").pop()!.replace(/\.md$/i, "");
    const shownLayers = store.get<unknown>(layersKey(info.root, from), null);
    if (shownLayers) store.set(layersKey(info.root, to), shownLayers);
    if (lastMap.current === from) lastMap.current = to;   // the same map: its date isn't applied again
    store.set(`wb.recent:${info.root}`, recentNotes().map((x) => (x === from ? to : x)));
    movePlace(from, to);
    tabs.moved(from, to);
    setSelected((x) => f(x));
    setWhere((x) => (x.mapPath === from ? { ...x, mapPath: to } : x));
    updatePanes((o) => (o.panes.some((x) => x.mapPath === from) ? { ...o, panes: o.panes.map((x) => (x.mapPath === from ? { ...x, mapPath: to } : x)) } : o));
    setBattle((b) => b && { ...b, path: f(b.path), ret: { ...b.ret, mapPath: f(b.ret.mapPath) } });
    setTool((t) => ("path" in t && t.path === from ? { ...t, path: to } as Tool : t));
    setActiveFeature((x) => f(x));
    setLocked((x) => (x.has(from) ? new Set([...x].map(f)) : x));
    setGhost((x) => x && { ...x, path: f(x.path) });
    setPickWhere((x) => x && { ...x, path: f(x.path) });
    // panels opened on the note: a locked Inspector, a board, a language, relations around it
    const names = new Map([[from, to], [`[[${title(from)}]]`, `[[${title(to)}]]`], [`[[${from.replace(/\.md$/i, "")}]]`, `[[${to.replace(/\.md$/i, "")}]]`]]);
    const deep = (v: unknown): unknown => typeof v === "string" ? names.get(v) ?? v : Array.isArray(v) ? v.map(deep)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v;
    for (const p of dockApi.current?.panels ?? []) {
      const next = deep(p.params ?? {});
      if (JSON.stringify(next) !== JSON.stringify(p.params ?? {})) p.api.updateParameters(next as Record<string, unknown>);
    }
  };
  const followRef = useRef(follow);
  followRef.current = follow;
  // in one render with the vault's change, so nothing sees the note as gone in between
  useEffect(() => gm.subscribe((c) => { const m = c.moved; if (m) flushSync(() => followRef.current([{ from: m.from, to: m.to }, ...(m.also ?? [])])); }), [gm]);

  const lensLbl = useMemo(() => lensLabel(gm, players.lens), [gm, gmVersion, players.lens]);   // eslint-disable-line react-hooks/exhaustive-deps
  const currentView: PlayerViewState = {
    mode: battle ? "battle" : lastBoard.current ? "board" : lastMain.current === "timeline" ? "timeline" : "map", space, mapPath: mapInfo?.path, center: viewport?.center, zoom: viewport?.zoom,
    cursor: !lastBoard.current && lastMain.current === "timeline" ? timelineCursor : mapCursor, battle: battle ? { path: battle.path, T: battleT } : undefined, controls: players.controls, lensLabel: lensLbl,
    board: lastBoard.current ?? undefined,
  };
  viewNow.current = currentView;
  const [sentView, setSentView] = useState<PlayerViewState | null>(null);
  useEffect(() => { if (!players.follow) setSentView(currentView); }, [players.follow]);   // eslint-disable-line react-hooks/exhaustive-deps
  const link = usePlayerLink(gm, gmVersion, players.lens, players.follow ? currentView : { ...(sentView ?? currentView), controls: players.controls, lensLabel: lensLbl });

  const connected = link.connected;
  const holdRef = useRef(() => {});
  holdRef.current = () => { if (connected) setPlayers({ ...players, follow: !players.follow }); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (connected && (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "h" && !e.repeat) { e.preventDefault(); holdRef.current(); } };
    winOn("keydown", onKey);
    return () => winOff("keydown", onKey);
  }, [connected]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- panes: what each one shows, the links between them, and the focused one (the tools' UI is there)
  const mapsShown = shown("map");
  // the panes besides the main map: while the main Map panel is open, even behind another tab
  const extras = dock.open.includes("map") ? panes.panes : [];
  const layout: PaneLayout = extras.length ? panes.layout : "single";
  const floating = layout === "overlay" || layout === "inset";
  /** Side by side, stacked and grid are docking now (§9): each extra pane is a Map panel of its own, `map:<pane id>`. */
  const docked = extras.length > 0 && !floating;
  /** Window ▸ New panel ▸ Map: another docked Map, on the main map's parent map or the same one. */
  const newMapPanel = () => {
    const main = { space, mapPath: mapInfo?.path };
    if (panes.layout === "single" || panes.layout === "overlay" || panes.layout === "inset" || !panes.panes.length) {
      setPanes(withLayout(vault, panes, "side", main));
      return;
    }
    const p = defaultPane(vault, main, panes.panes.length);
    setPanes({ ...panes, panes: [...panes.panes, p], focused: p.id });
    if (panes.panes.length + 2 > 4) setStatus({ text: `${panes.panes.length + 2} maps are open; each one draws on every change, so many can be slow.`, kind: "info" });
  };
  /** Map panels from a restored or applied layout with no pane of their own get one (the main map's parent map, or the same map). */
  const adoptPanes = (ids: string[]) => updatePanes((o) => {
    const main = { space, mapPath: mapInfo?.path };
    const add = ids.filter((id) => !o.panes.some((y) => y.id === id)).map((id, i) => ({ ...defaultPane(vault, main, o.panes.length + i), id }));
    return add.length ? { ...o, layout: isDockedLayout(o.layout) ? o.layout : "side", panes: [...o.panes, ...add] } : o;
  });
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
  const closePane = (id: string) => updatePanes((o) => {
    const rest = o.panes.filter((y) => y.id !== id);
    return { ...o, panes: rest, layout: rest.length ? o.layout : "single", focused: rest.some((y) => y.id === o.focused) ? o.focused : MAIN };
  });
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

  // ---- context-sensitive panels (§4.3): the rules that used to swap the right column now reveal
  const inspecting = !!inspect && tool.kind === "inspect" && paneInfos.some((x) => x.space === inspect.space);
  const context = inspecting ? "locality" : editMode && !previewing && (editPanel === "features" || !selected) ? "features" : textShown ? "outline" : "inspector";
  const prevContext = useRef(context);
  const bringIn = (kind: "features" | "locality") => {
    if (dockApi.current && !dockApi.current.getPanel(kind)) broughtIn.current.add(kind);
    reveal(kind);
  };
  useEffect(() => {
    const prev = prevContext.current;
    prevContext.current = context;
    const api = dockApi.current;
    if (prev === context || !api) return;
    if (context === "locality" || context === "features") bringIn(context);
    else if (context === "outline") { if (api.getPanel("outline")) reveal("outline"); }
    // back from a tool or edit mode: the Inspector, if the panel it was showing is in front
    else if (shown(prev) || prev === "outline") reveal("inspector");
  }, [context]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Map features and Locality come with their tool: opened by it, they go when it's put away (one the user opened stays)
  const broughtIn = useRef(new Set<string>());
  useEffect(() => {
    const api = dockApi.current;
    if (!api) return;
    for (const [kind, on] of [["features", editMode && !previewing], ["locality", inspecting]] as const) {
      if (on || !broughtIn.current.delete(kind)) continue;
      const p = api.getPanel(kind);
      if (p && p.group.panels.length > 1) { rememberPlace(p, closedPlaces.current); p.api.close(); }
    }
  }, [editMode, previewing, inspecting]);
  // choosing a layout while editing or inspecting: the tool's panel is still needed
  useEffect(() => { if (context === "features" || context === "locality") bringIn(context); }, [chosen]);   // eslint-disable-line react-hooks/exhaustive-deps
  // selecting a note reveals the Inspector when nothing shows the note
  useEffect(() => {
    if (selected && context === "inspector" && !battle && !shown("inspector") && !shown("outline")) reveal("inspector");
  }, [selected]);   // eslint-disable-line react-hooks/exhaustive-deps
  // a battle opens as a panel beside the map, and closing it (or its tab) goes back
  useEffect(() => {
    const api = dockApi.current;
    if (!api) return;
    if (battle) { reveal("battle", { focus: true }); if (store.get("wb.battleAlone", true)) showBattle(true); }
    else { const p = api.getPanel("battle"); if (p) { showBattle(false); p.api.close(); reveal("map"); } }
  }, [battle?.path, battle?.nonce]);   // eslint-disable-line react-hooks/exhaustive-deps

  const timeErrors = vault.timeErrors();
  const drift = vault.calendarDrift();
  const chain = vault.spaceChain(space);
  const ext = vault.lastExternalChange;
  const configErrors = [...vault.config.errors.map((e) => (e.startsWith("config.yaml") ? e : `config.yaml: ${e}`)), ...vault.relationErrors(), ...(previewing ? [] : ruleErrors(vault)), ...(previewing ? [] : planeSpaceErrors(vault))];

  return {
    checkDates, openDateChecks, historyIssues, historyEdits, picking, timelineView, setTimelineView,
    palette, setPalette, shortcuts, setShortcuts, time, ownDate, setOwnDate, timeBar, setTimeBar, clock, dateNote, setDateNote, hiddenBy, recentNotes, createMissing, broughtIn, updateLayout, envLayer, setEnvLayer, langLayer, setLangLayer, editLanguage, jump, setJump, openAt, openAround, gedcomImport, setGedcomImport, openBoard, gm, info, gmVersion, loadInfo, setStatus, onOpenVault, players, setPlayersRaw, setPlayers, pv, pvVersion, vault, version, previewing, spaces, allMaps, firstMapOf, where, setWhere, mapInfo, space, target, mapKey, goSpace, goMap, textPrefs, setTextPrefsRaw, setTextPrefs, initialCursor, cursors, setCursors, sync, setSync, windowDays, setWindowDays, mapCursor, timelineCursor, setMapCursor, setTimelineCursor, lastMap, dockApi, closedPlaces, dock, setDock, dockRef, shown, reveal, chosen, setChosen, library, layoutModified, applyWorkspace, applyLayout, saveLayout, renameLayout, deleteLayout, exportLayout, importLayout, lastMain, textShown, mapKeys, inspecting, context, battleHandle, setBattleHandle, selected, setSelected, filter, setFilter, links, setLinks, relLayer, setRelLayer, placedHere, shapedHere, typeCounts, layers, setLayersState, setLayers, focus, setFocus, showOnMap, tlFocus, setTlFocus, hinterland, setHinterlandRaw, setHinterland, newNote, setNewNote, newNoteKey, switcher, setSwitcher, worldAt, setWorldAt, openWorld, canvasImport, setCanvasImport, searchNonce, setSearchNonce, mapHandle, setMapHandle, tool, setTool, editMode, setEditModeRaw, editPin, setEditPin, locked, setLocked, ghost, setGhost, editPanel, setEditPanel, activeFeature, setActiveFeature, sketchSel, setSketchSel, setEditMode, editCursor, openChecks, showWorkbench, exportOpen, setExportOpen, battle, setBattle, openBattle, closeBattle, battleT, setBattleT, battleTRef, onBattleT, viewport, setViewport, inspect, setInspect, highlight, setHighlight, setToolMode, ranges, setRangesRaw, setRanges, pickWhere, setPickWhere, startPick, addClause, query, compiled, match, regionIssues, dismissTick, setDismissTick, shapeList, setShapeList, flash, setFlash, panes, setPanesRaw, setPanes, paneHandles, setPaneHandles, setPaneHandle, footprint, setFootprint, problems, compiledTl, matchTl, queryError, shownNow, shownCount, allTypes, run, undo, redo, openNote, showRings, writing, setWriting, tabs, focusMode, setFocusMode, tabsRef, focusModeRef, editorRef, insertLink, title, onMove, onPlace, onSaveBody, create, lastLinkType, createLinked, setPropertyOf, newFeature, newSession, showOnTimeline, trash, duplicate, copyText, copyLink, newNoteIn, hideNotes, setting, setSetting, mapMenu, setMapMenu, openMapMenu, battleAlone, setBattleAlone, placing, setPlacing, startPlacing, placeOnce, renameNote, moveNotesTo, renameFolder, lensLbl, currentView, sentView, setSentView, link, mapsShown, extras, layout, floating, paneInfos, allHandles, focusedId, focusInfo, focusPane, updatePane, closePane, docked, newMapPanel, adoptPanes, compare, diff, diffs, paneStatus, rewriteAt, showMismatch, timeErrors, drift, chain, ext, configErrors,
  };
}

export type Ws = ReturnType<typeof useWorkspaceModel>;
