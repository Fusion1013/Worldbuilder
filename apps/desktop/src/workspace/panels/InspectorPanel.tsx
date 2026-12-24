// Inspector: the selected note (read-only while previewing). Several may be open (DOCKING.md §4.1):
// each follows the selection unless it is locked to a note, which is saved with the layout.
import { memo, useEffect } from "react";
import { NotePanel } from "../../NotePanel.tsx";
import { ReadNote } from "../../player/ReadNote.tsx";
import { StartPage } from "../../StartPage.tsx";
import { newInstance } from "../dock.ts";
import type { PanelProps } from "../panels.ts";
import { useWs } from "../store.ts";

export const InspectorPanel = memo(function InspectorPanel({ id, params, setParams, setTitle }: PanelProps) {
  const { createMissing, closedPlaces, dockApi, editMode, openAround, openBoard, goMap, goSpace, mapCursor, openAt, editLanguage, openBattle, openNote, paneStatus, players, previewing, ranges, renameNote, reveal, run, selected, setEditPanel, showOnMap, setMapCursor, setPlayers, setPropertyOf, setRanges, setSelected, setToolMode, showOnTimeline, showRings, space, startPick, title, tool, trash, vault, version } = useWs();
  const lockedTo = typeof params.note === "string" ? params.note : null;
  const gone = !!lockedTo && !vault.get(lockedTo);
  const path = lockedTo ? (gone ? null : lockedTo) : selected;
  useEffect(() => { setTitle(lockedTo ? `Inspector: ${gone ? "gone" : title(lockedTo)}` : "Inspector"); }, [lockedTo, gone, version, setTitle]);   // eslint-disable-line react-hooks/exhaustive-deps
  const keepInNew = () => {
    const api = dockApi.current;
    if (!api || !path) return;
    const me = api.getPanel(id);
    newInstance(api, "inspector", closedPlaces.current, { near: me, params: { note: path } }).api.setActive();
  };
  const bar = (
    <div className={"inspector-bar" + (lockedTo ? " locked" : "")} data-testid="inspector-bar">
      {lockedTo
        ? <>
            <span className="muted">🔒 {gone ? "The note it was locked to is gone" : <>Locked to <b>{title(lockedTo)}</b></>}</span>
            <div className="spacer" />
            <button onClick={() => setParams({ ...params, note: undefined })} data-testid="inspector-unlock" title="Follow the selection again">Unlock</button>
          </>
        : <>
            <span className="muted">Follows the selection</span>
            <div className="spacer" />
            <button disabled={!path} onClick={() => path && setParams({ ...params, note: path })} data-testid="inspector-lock" title="Keep showing this note when the selection changes">🔒 Lock</button>
            <button disabled={!path} onClick={keepInNew} data-testid="inspector-keep" title="Open this note in another Inspector, locked to it, so this one goes on following the selection">⧉ Keep</button>
          </>}
    </div>
  );
  const body = path && previewing
    ? <ReadNote vault={vault} path={path} cursor={mapCursor} onOpen={openNote} onClose={() => (lockedTo ? setParams({ ...params, note: undefined }) : setSelected(null))} />
    : path
    ? <NotePanel vault={vault} version={version} path={path} onBack={editMode && !lockedTo ? () => setEditPanel("features") : undefined} onOpen={openNote} cursor={mapCursor} onCursor={setMapCursor} run={run}
        mapSpace={space} tool={tool} onTool={setToolMode} ranges={ranges} onRanges={setRanges} onPickWhere={(k) => startPick(path, k)}
        onShowOnMap={showOnMap}
        onShowOnTimeline={showOnTimeline} onOpenSpace={goSpace} onOpenMap={goMap} onOpenBoard={openBoard} onShowRelations={openAround}
        onSetProperty={(p, k, v) => void setPropertyOf(p, k, v)}
        onDeleteProperty={(p, k) => void run(`Remove ${k} from ${title(p)}`, [{ kind: "deleteProperty", path: p, key: k }])}
        onWrite={openAt} onStatus={paneStatus} onTrash={trash} onRename={renameNote} onCreateLinked={createMissing} onEditLanguage={editLanguage} onOpenBattle={openBattle}
        onPreviewAt={(sp) => setPlayers({ ...players, preview: true, lens: { ...players.lens, session: sp } })}
        onOpenCalc={(pth) => { openNote(pth); reveal("calculators", { focus: true }); }} onShowRings={showRings}
        onFromText={() => { reveal("workbench", { focus: true }); const w = dockApi.current?.getPanel("workbench"); if (w) w.api.updateParameters({ ...w.params, workbench: { ...(w.params?.workbench as object | undefined), tab: "text", textList: "facts", notNeeded: false, scoped: false } }); }} />
    : gone || previewing || players.preview ? <aside className="note-panel"><div className="empty">{gone ? "Unlock this Inspector to follow the selection again." : "Pick a note in the list or on the map."}</div></aside>
    : <StartPage />;
  return <div className="inspector-col">{(path || lockedTo) && bar}{body}</div>;
});
