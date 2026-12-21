// The top bar, the filter bar and the banners: not dockable, so they are always there.
import { memo } from "react";
import { FilterBar } from "../../FilterBar.tsx";
import { HistoryMenu } from "../../HistoryMenu.tsx";
import { LAYOUTS, type PaneLayout, compareDates, withLayout } from "../../MapPanes.tsx";
import { LayersPanel, LinksPanel, RangesPanel } from "../../LayersPanel.tsx";
import { PlayersMenu } from "../../player/gm.tsx";
import { Timeline } from "../../Timeline.tsx";
import { isTauri } from "../../platform.ts";
import { useWs } from "../store.ts";

export const TopBar = memo(function TopBar() {
  const { allMaps, battle, chain, compare, configErrors, currentView, drift, filter, gm, gmVersion, goMap, goSpace, hinterland, info, layers, layout, lensLbl, link, links, mapCursor, mapInfo, mapsShown, onOpenVault, panes, placedHere, players, previewing, pv, queryError, ranges, redo, selected, setAssets, setCalendarEditor, setExportOpen, setFilter, setLayers, setLinks, setPanes, setPlayers, setRanges, setSchemaEditor, setSentView, setStatus, setSwitcher, setViewMode, setWhere, space, spaces, switcher, timeErrors, title, typeCounts, undo, vault, version, viewMode } = useWs();
  return (
    <>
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
    </>
  );
});
