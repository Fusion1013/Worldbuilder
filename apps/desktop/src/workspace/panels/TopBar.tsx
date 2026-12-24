// The top bar and the banners: not dockable, so they are always there. Only what is
// global is here (UX review §1.1); the map's own controls are in the Map panel's bar.
import { memo } from "react";
import { HistoryMenu } from "../../HistoryMenu.tsx";
import { LiveBadge, PlayersMenu } from "../../player/gm.tsx";
import { isTauri } from "../../platform.ts";
import { useWorkspaceStore, useWs } from "../store.ts";
import { MenuButton } from "../Menu.tsx";
import { layoutMenu, pickLayoutFile, windowMenu, worldMenu } from "../menus.ts";
import { chosenName } from "../layouts.ts";

export const TopBar = memo(function TopBar() {
  const { battleAlone, chosen, configErrors, currentView, drift, gm, gmVersion, info, layout, layoutModified, lensLbl, link, onOpenVault, openNote, players, previewing, pv, redo, reveal, openWorld, setPalette, setPlayers, setSentView, setStatus, setSwitcher, timeErrors, title, undo, vault, version } = useWs();
  const snapshot = useWorkspaceStore().getState;
  return (
    <>
      <header className="toolbar">
        <strong className="vault-name" title={info.root}>{info.name}</strong>
        <div className="spacer" />
        <button onClick={() => setSwitcher(true)} title="Go to a note (Ctrl+O)">Go to…</button>
        <button onClick={() => setPalette(true)} title="Everything the app can do, by name (Ctrl+P)" data-testid="open-palette">Commands</button>
        <MenuButton label="World ▾" title="This world's settings: type schemas, marker icons, calendars" testid="world-menu" items={() => worldMenu(snapshot())} />
        <MenuButton label="Window ▾" title="Open or bring forward any panel" testid="window-menu" items={() => windowMenu(snapshot())} />
        <MenuButton label={<><span aria-hidden>▦</span> Layout: {battleAlone ? "Battle" : chosenName(chosen)}{layoutModified && !battleAlone ? <span className="muted"> (changed)</span> : null} ▾</>} title={"Layouts: the arrangement of the panels" + (layoutModified ? ". Changed since it was chosen: the menu can save the changes or go back." : "")} testid="layout-menu"
          items={() => layoutMenu(snapshot(), () => pickLayoutFile(snapshot()))} />
        {link.connected && <LiveBadge showing={link.showing} held={!players.follow} onHold={() => setPlayers({ ...players, follow: !players.follow })} />}
        <PlayersMenu gm={gm} version={gmVersion} state={players} onChange={setPlayers} connected={link.connected} onOpen={openNote} onSendView={() => setSentView(currentView)}
          onClosePlayer={link.close} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
        <button onClick={undo} disabled={!vault.canUndo()} title={vault.canUndo() ? `Undo: ${vault.undoLabel()} (Ctrl+Z)` : "Nothing to undo"}>Undo</button>
        <button onClick={redo} disabled={!vault.canRedo()} title={vault.canRedo() ? `Redo: ${vault.redoLabel()} (Ctrl+Shift+Z)` : "Nothing to redo"}>Redo</button>
        <HistoryMenu vault={vault} version={version} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onPanel={() => reveal("history", { focus: true })} />
        {isTauri() && <button onClick={onOpenVault}>Open vault…</button>}
      </header>
      {players.preview && <div className="banner preview slim" data-testid="preview-banner">
        Previewing what players see: {lensLbl}{pv ? "" : " (building…)"}. Nothing can be edited while previewing.
        <button onClick={() => setPlayers({ ...players, preview: false })}>Stop preview</button>
      </div>}
      {configErrors.length > 0 && <div className="banner warn slim">World settings: {configErrors.join("; ")}</div>}
      {timeErrors.length > 0 && <div className="banner warn slim">Time settings: {timeErrors.join("; ")}</div>}
      {drift.length > 0 && <div className="banner warn slim">Calendarium's {drift.map((d) => d.name).join(", ")} changed since it was imported. <button onClick={() => openWorld("calendars")}>Review in Calendars</button></div>}
    </>
  );
});
