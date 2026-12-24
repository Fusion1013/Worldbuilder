// The top bar, the filter bar and the banners: not dockable, so they are always there. Only what is
// global is here (UX review §1.1); the map's own controls are in the Map panel's bar.
import { memo, useRef } from "react";
import { FilterBar } from "../../FilterBar.tsx";
import { HistoryMenu } from "../../HistoryMenu.tsx";
import { LiveBadge, PlayersMenu } from "../../player/gm.tsx";
import { isTauri } from "../../platform.ts";
import { useWorkspaceStore, useWs } from "../store.ts";
import { MenuButton } from "../Menu.tsx";
import { layoutMenu, windowMenu } from "../menus.ts";
import { chosenName } from "../layouts.ts";

export const TopBar = memo(function TopBar() {
  const { chosen, configErrors, currentView, drift, filter, gm, gmVersion, importLayout, info, layout, layoutModified, lensLbl, link, mapInfo, onOpenVault, placedHere, players, previewing, pv, queryError, redo, reveal, selected, setAssets, setCalendarEditor, setEnvironmentEditor, setCanvasImport, setGedcomImport, setFilter, setPlayers, setSchemaEditor, setSentView, setStatus, setSwitcher, switcher, timeErrors, title, undo, vault, version } = useWs();
  const importRef = useRef<HTMLInputElement>(null);
  const snapshot = useWorkspaceStore().getState;
  return (
    <>
      <header className="toolbar">
        <strong className="vault-name" title={info.root}>{info.name}</strong>
        <div className="spacer" />
        <button onClick={() => setSwitcher(true)} title="Quick switcher (Ctrl+O)">Go to…</button>
        <MenuButton label="World ▾" title="This world's settings: type schemas, marker icons, calendars" testid="world-menu" items={() => [
          { label: "Types…", testid: "world-types", title: "Type schemas", onClick: () => setSchemaEditor(selected ? vault.get(selected)?.type ?? "" : "") },
          { label: "Icons…", testid: "world-icons", title: "Marker icons for this world", onClick: () => setAssets(true) },
          { label: "Calendars…", testid: "world-calendars", title: "Calendars of this world", onClick: () => setCalendarEditor(true) },
          { label: "Environment…", testid: "world-environment", title: previewing ? "Not while previewing as a player" : "Biomes, climates, heights: their values, the rules that work them out, and travel", disabled: previewing, onClick: () => setEnvironmentEditor(true) },
          { label: "Import a canvas…", testid: "world-canvas", title: previewing ? "Not while previewing as a player" : "Turn an Obsidian canvas of a family or of relations into notes", disabled: previewing, onClick: () => setCanvasImport(true) },
          { label: "Import a family tree…", testid: "world-gedcom", title: previewing ? "Not while previewing as a player" : "Read a GEDCOM file from a genealogy program", disabled: previewing, onClick: () => setGedcomImport(true) },
        ]} />
        <MenuButton label="Window ▾" title="Open or bring forward any panel" testid="window-menu" items={() => windowMenu(snapshot())} />
        <MenuButton label={<><span aria-hidden>▦</span> Layout: {chosenName(chosen)}{layoutModified ? <span className="muted"> (changed)</span> : null} ▾</>} title={"Layouts: the arrangement of the panels" + (layoutModified ? ". Changed since it was chosen: the menu can save the changes or go back." : "")} testid="layout-menu"
          items={() => layoutMenu(snapshot(), () => importRef.current?.click())} />
        <input ref={importRef} type="file" accept=".json,application/json" hidden data-testid="import-layout-file"
          onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void importLayout(f); }} />
        {link.connected && <LiveBadge showing={link.showing} held={!players.follow} onHold={() => setPlayers({ ...players, follow: !players.follow })} />}
        <PlayersMenu gm={gm} version={gmVersion} state={players} onChange={setPlayers} connected={link.connected} onSendView={() => setSentView(currentView)}
          onClosePlayer={link.close} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
        <button onClick={undo} disabled={!vault.canUndo()} title={vault.canUndo() ? `Undo: ${vault.undoLabel()} (Ctrl+Z)` : "Nothing to undo"}>Undo</button>
        <button onClick={redo} disabled={!vault.canRedo()} title={vault.canRedo() ? `Redo: ${vault.redoLabel()} (Ctrl+Shift+Z)` : "Nothing to redo"}>Redo</button>
        <HistoryMenu vault={vault} version={version} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onPanel={() => reveal("history", { focus: true })} />
        {isTauri() && <button onClick={onOpenVault}>Open vault…</button>}
      </header>
      <div className="toolbar second">
        <FilterBar vault={vault} version={version} pool={placedHere} filter={filter} onChange={setFilter} mapDefault={mapInfo?.defaultFilter} error={queryError} />
      </div>
      {players.preview && <div className="banner preview slim" data-testid="preview-banner">
        Previewing what players see: {lensLbl}{pv ? "" : " (building…)"}. Nothing can be edited while previewing.
        <button onClick={() => setPlayers({ ...players, preview: false })}>Stop preview</button>
      </div>}
      {configErrors.length > 0 && <div className="banner warn slim">World settings: {configErrors.join("; ")}</div>}
      {timeErrors.length > 0 && <div className="banner warn slim">Time settings: {timeErrors.join("; ")}</div>}
      {drift.length > 0 && <div className="banner warn slim">Calendarium's {drift.map((d) => d.name).join(", ")} changed since it was imported. <button onClick={() => setCalendarEditor(true)}>Review in Calendars</button></div>}
    </>
  );
});
