// Map: the map's own bar (map picker, breadcrumb, Panes, Layers, Ranges, Links, Export), its panes,
// the editor overlays and the map's time bar. A second Map panel shows one of the map's extra panes
// (side by side, stacked, grid are docking now: DOCKING.md §9); overlay and inset stay inside the first.
import { placeLabel, spaceGroups, type Cursor, type NoteRecord, type Vault } from "@worldbuilder/core";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlignMenu, LAYOUTS, MAIN, OverlayBlend, PaneHeader, type PaneInfo, type PaneLayout, type PaneState, compareDates, othersOf, parentPaneOf, withLayout } from "../../MapPanes.tsx";
import { LinksPanel, RangesPanel } from "../../LayersPanel.tsx";
import { MapLayers } from "../../MapLayers.tsx";
import { clickPlace } from "../ask.tsx";
import { RelationsLayer, RelationsPanel } from "../../relations/RelationsLayer.tsx";
import { EnvironmentControl, EnvironmentLayer } from "../../geography/EnvironmentLayer.tsx";
import { LanguagesControl, LanguagesLayer } from "../../language/LanguagesLayer.tsx";
import { labelNames, LANGUAGES_LAYER, type LanguagesLayerState } from "../../language/layerState.ts";
import { HinterlandOverlay } from "../../calc/HinterlandOverlay.tsx";
import { InlinePlayback } from "../../battle/InlinePlayback.tsx";
import { type LayerState, type MapTarget, MapView } from "../../MapView.tsx";
import { MapEditor, type Tool } from "../../MapEditor.tsx";
import { SKETCH_ACTIVE } from "../../editor/sketches.ts";
import { Ico } from "../../FilterBar.tsx";
import { FilterButton } from "../../FilterButton.tsx";
import { PanelDate } from "../../TimeBar.tsx";
import { rangeColor } from "../../LayersPanel.tsx";
import { paneIdOf } from "../dock.ts";
import type { PanelProps } from "../panels.ts";
import { rewrite } from "../../editor/checks.ts";
import { loadLayers, store } from "../prefs.ts";
import { useWs } from "../store.ts";

/** One of the map's extra panes: in its own Map panel (`docked`), or drawn over the main map (overlay, inset). */
/** Place names in the language the Languages options ask for; undefined: the notes' titles. */
function useLabels(vault: Vault, version: number, s: LanguagesLayerState): ((n: NoteRecord, t: Cursor) => string) | undefined {
  const { names, fit } = s;
  return useMemo(() => (names === "title" ? undefined : (n: NoteRecord, t: Cursor) => placeLabel(vault, n, t, labelNames({ ...LANGUAGES_LAYER, names, fit }))), [vault, version, names, fit]);   // eslint-disable-line react-hooks/exhaustive-deps
}

const ExtraPane = memo(function ExtraPane({ ps, docked }: { ps: PaneState; docked?: boolean }) {
  const { mapKeys, activeFeature, allMaps, closePane, diff, diffs, editCursor, editMode, editPin, extras, filter, firstMapOf, flash, floating, focus, focusPane, focusedId, footprint, ghost, goSpace, highlight, hinterland, historyCount, info, inspect, layers, layout, link, links, locked, mapCursor, mapHandle, mapInfo, match, onMove, onPlace, openMapMenu, placeOnce, setPlacing, openBattle, openNote, paneHandles, paneInfos, paneStatus, panes, previewing, ranges, regionIssues, relLayer, envLayer, setEnvLayer, langLayer, setLangLayer, renameNote, reveal, rewriteAt, run, selected, setActiveFeature, setChecksOpen, setEditMode, setEditPin, setFootprint, setHinterland, setInspect, setMapCursor, setMapHandle, setNewNote, setPaneHandle, setPanes, setSelected, setStatus, setSync, setTool, setToolMode, setWindowDays, shapeList, showMismatch, sketchSel, space, spaces, sync, target, title, tool, updatePane, vault, version, windowDays } = useWs();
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
  // the Relations layer draws typed links itself, so the Links layer leaves them out
  const labelOf = useLabels(vault, version, langLayer);
  const showField = (attr: string) => setEnvLayer({ ...envLayer, on: true, only: null, theme: { kind: "attr", attr } });
  const plainLinks = useMemo(() => (relLayer.on ? { ...links, properties: false } : links), [links, relLayer.on]);
    const x = paneInfos.find((y) => y.id === ps.id);
    if (!x) return null;
    const lyr = layersOf(x);
    const toolP = ps.locked ? noTool : tool;
    const editCur = ps.own ? ps.at : editCursor;
    const isFocused = focusedId === ps.id;
    const style = layout === "overlay" ? (panes.blend === "swipe" ? { clipPath: `inset(0 0 0 ${panes.swipe * 100}%)` } : { opacity: panes.opacity }) : undefined;
    return (
      <div key={ps.id} className={"pane pane-extra" + (floating ? ` pane-${layout} corner-${panes.insetCorner}` : "") + (isFocused && !docked ? " focused" : "")} style={style}
        onPointerDownCapture={() => { if (!floating) focusPane(ps.id); }} data-testid="pane" data-pane={ps.id}>
        {layout !== "overlay" && (
          <PaneHeader vault={vault} pane={ps} maps={allMaps} spaces={spaces} mainCursor={mapCursor} editCursor={editCursor} editMode={editMode} title={x.title}
            focused={isFocused} compact={layout === "inset"} onChange={updatePane} onClose={docked ? undefined : layout === "inset" ? () => setPanes(withLayout(vault, panes, "single", { space, mapPath: mapInfo?.path })) : () => closePane(ps.id)}>
            {layout !== "inset" && alignFor(x)}
            {layout !== "inset" && ps.own && x.space === space && (
              <label className="opt" title="Hatch the area that changed hands between the main date and this pane's date" data-testid="pane-diff">
                <input type="checkbox" checked={panes.diff} onChange={(e) => setPanes({ ...panes, diff: e.target.checked })} /> Show changes{diff && diffs.length ? ` (${diffs.length})` : ""}
              </label>
            )}
          </PaneHeader>
        )}
        <div className="map-pane">
          <MapView labelOf={labelOf} vault={vault} version={version} target={targetOf(x)} selected={selected} match={match} filterMode={filter.mode} layers={lyr} links={plainLinks} focus={null}
            cursor={x.cursor} windowDays={windowDays} onSelect={openNote} onMove={onMove} onCreateAt={openMapMenu}
            onDrill={(sp) => updatePane({ ...ps, space: sp, mapPath: firstMapOf(sp) })} onPlace={onPlace}
            onReady={(h) => setPaneHandle(ps.id, h)} canMove={editMode && !previewing && !ps.locked} toolActive={toolP.kind !== "none"} markersInert={toolP.kind === "inspect"} />
          <MapEditor keys={mapKeys} sketch={sketchSel} vault={vault} version={version} handle={paneHandles.get(ps.id) ?? null} space={x.space} info={x.info} cursor={x.cursor} match={match} filterMode={filter.mode}
            layers={lyr} selected={selected} onSelect={(pth) => (pth ? openNote(pth) : setSelected(null))} run={run} tool={toolP} setTool={ps.locked ? () => {} : setToolMode}
            viewOnly={previewing} inspectOnly={previewing} editMode={editMode && !ps.locked} onEditMode={previewing || ps.locked ? undefined : setEditMode}
            editCursor={editCur} editPinned={editPin !== null || ps.own} onPinEdit={ps.own ? undefined : (on) => setEditPin(on && mapCursor !== null ? Math.floor(mapCursor) : null)}
            locked={locked} ghost={ghost} active={activeFeature && (activeFeature === SKETCH_ACTIVE || vault.get(activeFeature)) ? activeFeature : null} onActive={setActiveFeature}
            pin={inspect} highlight={highlight} onShowField={showField} onInspect={(q) => setInspect(q ? { space: x.space, ...q } : null)}
            ranges={ranges.filter((r) => vault.get(r)).map((path, i) => ({ path, color: rangeColor(i) }))}
            onRename={renameNote} onStatus={paneStatus} onPlaceOnce={(what, at) => placeOnce(x.space, what, at)} onPlace={previewing ? undefined : () => setPlacing(clickPlace())} onChecks={() => setChecksOpen(true)} checks={regionIssues.length + historyCount + shapeList.length}
            paneId={ps.id} focused={isFocused && !floating} paneLocked={ps.locked} others={othersOf(vault, paneInfos, ps.id)} />
          {envLayer.on && !floating && <EnvironmentLayer vault={vault} version={version} handle={paneHandles.get(ps.id) ?? null} space={x.space} cursor={x.cursor} state={envLayer} onChange={setEnvLayer} />}
          {langLayer.on && !floating && <LanguagesLayer vault={vault} version={version} handle={paneHandles.get(ps.id) ?? null} space={x.space} cursor={x.cursor} state={langLayer} onChange={setLangLayer} onOpenPane={() => reveal("languages", { focus: true })} />}
          {relLayer.on && !floating && <RelationsLayer vault={vault} version={version} handle={paneHandles.get(ps.id) ?? null} space={x.space} cursor={x.cursor} state={relLayer} selected={selected} match={match}
            onSelect={openNote} run={previewing || ps.locked ? undefined : run} onPlace={onPlace} toolActive={editMode || toolP.kind !== "none"} />}
        </div>
      </div>
    );
  
});

/** A second (third…) Map panel: one docked extra pane, titled by its map. */
function MapPanePanel({ paneId, setTitle }: { paneId: string; setTitle: (t: string) => void }) {
  const ps = useWs((w) => w.panes.panes.find((x) => x.id === paneId));
  const title = useWs((w) => w.paneInfos.find((x) => x.id === paneId)?.title);
  const shown = useWs((w) => w.extras.some((x) => x.id === paneId));
  useEffect(() => { setTitle("Map: " + (title ?? "…")); }, [title, setTitle]);
  if (!ps || !shown) return <div className="center muted">This map pane follows the main Map panel: open it to see this one.</div>;
  return (
    <div className="map-col">
      <div className="panes-area layout-single docked" data-testid="panes-area"><ExtraPane ps={ps} docked /></div>
    </div>
  );
}

/** The map's own bar (UX review §1.1): what only the map uses, so it's in the Map panel, not the top bar. */
const MapBar = memo(function MapBar() {
  const { allMaps, battle, chain, goMap, goSpace, layers, layout, links, mapCursor, mapInfo, panes, ranges, relLayer, envLayer, setEnvLayer, langLayer, setLangLayer, setEnvironmentEditor, previewing, setExportOpen, setLayers, setLinks, setRelLayer, setPanes, setRanges, setWhere, space, spaces, typeCounts, vault, version } = useWs();
  // what doesn't fit on one row waits under More
  const items = useRef<HTMLDivElement>(null);
  const [open, setOpenRaw] = useState(() => store.get("wb.mapBarOpen", false));
  const setOpen = (x: boolean) => { setOpenRaw(x); store.set("wb.mapBarOpen", x); };
  const [over, setOver] = useState(false);
  const measure = useRef(() => {});
  measure.current = () => {
    const el = items.current;
    if (!el) return;
    const kids = [...el.children] as HTMLElement[], top = kids[0].offsetTop;
    const below = kids.map((k) => k.offsetTop > top + 16);
    // the hidden rows can't be reached with Tab either
    kids.forEach((k, i) => { k.inert = !open && below[i]; });
    setOver(below.some(Boolean));
  };
  useLayoutEffect(() => measure.current());
  useEffect(() => {
    const ro = new ResizeObserver(() => measure.current());
    ro.observe(items.current!);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={"map-bar" + (open ? " open" : "")} data-testid="map-bar">
      <div className="map-bar-items" ref={items}>
      <label className="space-select"><span className="lbl">Map</span>
        <select value={mapInfo ? mapInfo.path : "space:" + space} aria-label="Map"
          onChange={(e) => { const v = e.target.value; if (v.startsWith("space:")) setWhere({ space: v.slice(6) }); else goMap(v); }}>
          {spaceGroups(vault, spaces).map(({ space: s, label }) => {
            const maps = allMaps.filter((m) => m.space === s);
            return (
              <optgroup key={s} label={label}>
                {maps.map((m) => <option key={m.path} value={m.path}>{m.title}</option>)}
                {!maps.length && <option value={"space:" + s}>{s} (no map note)</option>}
              </optgroup>
            );
          })}
        </select>
      </label>
      <FilterButton />
      <MapLayers vault={vault} types={typeCounts} layers={layers} onChange={setLayers} on={[links.on, relLayer.on, envLayer.on, langLayer.on, ranges.some((r) => vault.get(r))].filter(Boolean).length} overlays={<>
        <LinksPanel links={links} onChange={setLinks} />
        <RelationsPanel vault={vault} version={version} cursor={mapCursor} state={relLayer} onChange={setRelLayer} />
        <EnvironmentControl vault={vault} version={version} state={envLayer} onChange={setEnvLayer} onEdit={previewing ? undefined : () => setEnvironmentEditor(true)} />
        <LanguagesControl vault={vault} version={version} cursor={mapCursor} state={langLayer} onChange={setLangLayer} />
        <RangesPanel vault={vault} version={version} ranges={ranges} onChange={setRanges} /></>} />
      {(chain.length > 1 || vault.childSpaces(space).length > 0) && <nav className="crumbs" aria-label="Map breadcrumb">
        {chain.length > 1 && chain.map((s, i) => {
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
      </nav>}
      <div className="spacer" />
      <label className="chip panes-control" title="Show several maps at once: side by side, stacked or a grid open more Map panels; an overlay or an inset draws inside this one"><Ico i="◫" l="Panes" />
        <select value={layout} aria-label="Panes layout" data-testid="panes-layout" onChange={(e) => {
          const v = e.target.value, main = { space, mapPath: mapInfo?.path };
          if (v === "compare") setPanes(compareDates(vault, panes, main, vault.present() ?? mapCursor));
          else setPanes(withLayout(vault, panes, v as PaneLayout, main));
        }}>
          {LAYOUTS.map(([k, label, t]) => <option key={k} value={k} title={t}>{label}</option>)}
          <option value="compare" title="This map twice, linked: the main date and another date, with what changed hands hatched">Compare dates…</option>
        </select>
      </label>
      {mapInfo && !battle && <button className="chip" onClick={() => setExportOpen(true)} title="Save this map as SVG or PNG, for the GM or for players" data-testid="export-map"><Ico i="⤓" l="Export map" /></button>}
      </div>
      {(over || open) && <button className={"chip map-bar-more" + (open ? " active" : "")} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="map-bar-more"
        title={open ? "Back to one row" : "Show the controls that don't fit on this row"}>{open ? "Less ▴" : "More ▾"}</button>}
    </div>
  );
});

/** How many times the app starts with the hint written out; after that it's behind a ?. */
const HINT_STARTS = 4;
const starts = store.get("wb.starts", 0) + 1;
store.set("wb.starts", starts);

/** What the mouse and the keys do on the map: written out the first few times, then behind a ?. */
function MapHint() {
  const setShortcuts = useWs((w) => w.setShortcuts);
  const [open, setOpenRaw] = useState(() => store.get<boolean | null>("wb.mapHint", null) ?? starts <= HINT_STARTS);
  const setOpen = (on: boolean) => { setOpenRaw(on); store.set("wb.mapHint", on ? null : false); };
  return (
    <div className={"map-hint" + (open ? "" : " closed")} data-testid="map-hint">
      {open && <span>E to edit and move places · I to inspect a point · Drag to pan · Right-click for what you can do there · Double-click a ringed place to open its map · Drag a note from the list to place it · <button className="linkish" onClick={() => setShortcuts(true)}>All the keys</button></span>}
      <button className="icon" aria-expanded={open} aria-label={open ? "Hide this hint" : "What you can do on the map"} title={open ? "Hide this hint" : "What you can do on the map"} onClick={() => setOpen(!open)}>{open ? "×" : "?"}</button>
    </div>
  );
}

export const MapPanel = memo(function MapPanel({ id, setTitle }: PanelProps) {
  const paneId = paneIdOf(id);
  return paneId ? <MapPanePanel paneId={paneId} setTitle={setTitle} /> : <MainMap />;
});

/** The first Map panel: the main map, with an overlay or inset pane over it. */
const MainMap = memo(function MainMap() {
  const { dateNote, setDateNote, mapKeys, activeFeature, allMaps, closePane, diff, diffs, editCursor, editMode, editPin, extras, filter, firstMapOf, flash, floating, focus, focusPane, focusedId, footprint, ghost, goSpace, highlight, hinterland, historyCount, info, inspect, layers, layout, link, links, locked, mapCursor, mapHandle, mapInfo, match, onMove, onPlace, openMapMenu, placeOnce, setPlacing, openBattle, openNote, paneHandles, paneInfos, paneStatus, panes, previewing, ranges, regionIssues, relLayer, envLayer, setEnvLayer, langLayer, setLangLayer, renameNote, reveal, rewriteAt, run, selected, setActiveFeature, setChecksOpen, setEditMode, setEditPin, setFootprint, setHinterland, setInspect, setMapCursor, setMapHandle, setNewNote, setPaneHandle, setPanes, setSelected, setStatus, setTool, setToolMode, shapeList, showMismatch, sketchSel, space, spaces, target, title, tool, updatePane, vault, version, windowDays } = useWs();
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
  // the Relations layer draws typed links itself, so the Links layer leaves them out
  const labelOf = useLabels(vault, version, langLayer);
  const showField = (attr: string) => setEnvLayer({ ...envLayer, on: true, only: null, theme: { kind: "attr", attr } });
  const plainLinks = useMemo(() => (relLayer.on ? { ...links, properties: false } : links), [links, relLayer.on]);
  return (
    <div className="map-col with-bar">
      <MapBar />
      <div className={`panes-area layout-${floating ? layout : "single"}` + (floating ? " has-float" : extras.length ? " has-docked" : "")} data-testid="panes-area">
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
        <MapView labelOf={labelOf} vault={vault} version={version} target={target} selected={selected} match={match} filterMode={filter.mode} layers={layers} links={plainLinks} focus={focus}
          cursor={mapCursor} windowDays={windowDays}
          onSelect={openNote} onMove={onMove} onCreateAt={openMapMenu} onDrill={goSpace} onPlace={onPlace}
          onReady={setMapHandle} canMove={editMode && !previewing && !(panes.mainLocked && extras.length > 0)} toolActive={!panes.mainLocked && tool.kind !== "none"} markersInert={!panes.mainLocked && tool.kind === "inspect"} />
        <MapEditor keys={mapKeys} sketch={sketchSel} vault={vault} version={version} handle={mapHandle} space={space} info={mapInfo} cursor={mapCursor} match={match} filterMode={filter.mode}
          layers={layers} selected={selected} onSelect={(p) => (p ? openNote(p) : setSelected(null))} run={run} tool={panes.mainLocked && extras.length ? noTool : tool} setTool={setToolMode} viewOnly={previewing} inspectOnly={previewing}
          paneId={MAIN} focused={focusedId === MAIN} paneLocked={panes.mainLocked && extras.length > 0} others={othersOf(vault, paneInfos, MAIN)}
          editMode={editMode} onEditMode={previewing ? undefined : setEditMode} editCursor={editCursor} editPinned={editPin !== null}
          onPinEdit={(on) => setEditPin(on && mapCursor !== null ? Math.floor(mapCursor) : null)} locked={locked} ghost={ghost}
          active={activeFeature && (activeFeature === SKETCH_ACTIVE || vault.get(activeFeature)) ? activeFeature : null} onActive={setActiveFeature}
          pin={inspect} highlight={highlight} onShowField={showField} onInspect={(x) => setInspect(x ? { space, ...x } : null)}
          ranges={ranges.filter((r) => vault.get(r)).map((path, i) => ({ path, color: rangeColor(i) }))}
          onRename={renameNote} onPlaceOnce={(what, at) => placeOnce(space, what, at)} onPlace={previewing ? undefined : () => setPlacing(clickPlace())} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onChecks={() => setChecksOpen(true)} checks={regionIssues.length + historyCount + shapeList.length} flash={flash}
          extraTools={!previewing && <button className={hinterland.on ? "on" : ""} aria-pressed={hinterland.on} data-testid="tool-hinterland"
            title="Hinterland: the farmland, pasture and woodland a settlement needs, as rings on the map; click anywhere to try a town there"
            onClick={() => setHinterland({ ...hinterland, on: !hinterland.on, probe: null, fit: hinterland.on ? undefined : Date.now() })}>🌾<span className="lbl"> Hinterland</span></button>} />
        {envLayer.on && <EnvironmentLayer vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} state={envLayer} onChange={setEnvLayer} />}
        {langLayer.on && <LanguagesLayer vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} state={langLayer} onChange={setLangLayer} onOpenPane={() => reveal("languages", { focus: true })} />}
        {relLayer.on && <RelationsLayer vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} state={relLayer} selected={selected} match={match}
          onSelect={openNote} run={previewing ? undefined : run} onPlace={onPlace} toolActive={editMode || tool.kind !== "none"} />}
        <InlinePlayback vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} player={previewing} onOpenBattle={openBattle} />
        {!previewing && <HinterlandOverlay vault={vault} version={version} handle={mapHandle} space={space} cursor={mapCursor} selected={selected} state={hinterland} onState={setHinterland}
          toolActive={editMode || tool.kind !== "none"} onSelect={openNote} onNewNote={(r) => setNewNote(r)} onOpenCalc={(pth) => { openNote(pth); reveal("calculators", { focus: true }); }} />}
        {tool.kind === "none" && extras.length === 0 && <MapHint />}
        {dateNote && dateNote.at === mapCursor && <div className="map-moved" role="status" data-testid="date-note">{dateNote.text} <button onClick={() => { setMapCursor(dateNote.to); setDateNote(null); }}>{dateNote.label}</button><button className="icon" title="Dismiss" onClick={() => setDateNote(null)}>×</button></div>}
        {floating && extras[0] && <ExtraPane ps={extras[0]} />}
      </div>
      </div>
      </div>
      <PanelDate of="map" />
    </div>
  );
});
