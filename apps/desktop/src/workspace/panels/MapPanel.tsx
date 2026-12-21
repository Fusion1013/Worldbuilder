// Map: the map bar's panes, the editor overlays and the map's time bar.
import { memo, useMemo, useRef } from "react";
import { AlignMenu, MAIN, OverlayBlend, PaneHeader, type PaneInfo, type PaneState, othersOf, parentPaneOf, withLayout } from "../../MapPanes.tsx";
import { HinterlandOverlay } from "../../calc/HinterlandOverlay.tsx";
import { InlinePlayback } from "../../battle/InlinePlayback.tsx";
import { type LayerState, type MapTarget, MapView } from "../../MapView.tsx";
import { MapEditor, type Tool } from "../../MapEditor.tsx";
import { SKETCH_ACTIVE } from "../../editor/sketches.ts";
import { TimeBar } from "../../TimeBar.tsx";
import { rangeColor } from "../../LayersPanel.tsx";
import { rewrite } from "../../editor/checks.ts";
import { loadLayers } from "../prefs.ts";
import { useWs } from "../store.ts";

export const MapPanel = memo(function MapPanel() {
  const { mapKeys, activeFeature, allMaps, closePane, diff, diffs, editCursor, editMode, editPin, extras, filter, firstMapOf, flash, floating, focus, focusPane, focusedId, footprint, ghost, goSpace, highlight, hinterland, historyCount, info, inspect, layers, layout, link, links, locked, mapCursor, mapHandle, mapInfo, match, onMove, onPlace, openBattle, openNote, paneHandles, paneInfos, paneStatus, panes, previewing, ranges, regionIssues, reveal, rewriteAt, run, selected, setActiveFeature, setChecksOpen, setEditMode, setEditPin, setFootprint, setHinterland, setInspect, setMapCursor, setMapHandle, setNewNote, setPaneHandle, setPanes, setSelected, setStatus, setSync, setTool, setToolMode, setWindowDays, shapeList, showMismatch, sketchSel, space, spaces, status, sync, target, title, tool, updatePane, vault, version, windowDays } = useWs();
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
          <MapEditor keys={mapKeys} sketch={sketchSel} vault={vault} version={version} handle={paneHandles.get(ps.id) ?? null} space={x.space} info={x.info} cursor={x.cursor} match={match} filterMode={filter.mode}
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
  return (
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
        <MapEditor keys={mapKeys} sketch={sketchSel} vault={vault} version={version} handle={mapHandle} space={space} info={mapInfo} cursor={mapCursor} match={match} filterMode={filter.mode}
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
          toolActive={editMode || tool.kind !== "none"} onSelect={openNote} onNewNote={(r) => setNewNote(r)} onOpenCalc={(pth) => { openNote(pth); reveal("calculators", { focus: true }); }} />}
        <div className="map-hint" hidden={tool.kind !== "none" || extras.length > 0}>E to edit · I to inspect a point · Drag to move · Right-click to add · Double-click a ringed place to open its map · Drag a note from the list to place it · Ctrl+Alt+drag moves a map-art layer (with Shift: the map's image; from a corner: scales it)</div>
        {floating && extras[0] && renderExtra(extras[0])}
      </div>
      </div>
      {!floating && extras.map(renderExtra)}
      </div>
      <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
        windowDays={windowDays} onWindow={setWindowDays} what="map" />
    </div>
  );
});
