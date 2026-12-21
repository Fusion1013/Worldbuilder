// Inspector: the selected note (read-only while previewing).
import { memo } from "react";
import { NotePanel } from "../../NotePanel.tsx";
import { ReadNote } from "../../player/ReadNote.tsx";
import { useWs } from "../store.ts";

export const InspectorPanel = memo(function InspectorPanel() {
  const { editMode, goMap, goSpace, mapCursor, onSaveBody, openBattle, openNote, players, previewing, ranges, reveal, run, selected, setEditPanel, setFocus, setMapCursor, setPlayers, setPropertyOf, setRanges, setSelected, setToolMode, showOnTimeline, showRings, space, startPick, title, tool, trash, vault, version } = useWs();
  return (
    selected && previewing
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
        onOpenCalc={(pth) => { openNote(pth); reveal("calculators", { focus: true }); }} onShowRings={showRings} />
    : <aside className="note-panel"><div className="empty">Pick a note in the list or on the map.</div></aside>
  );
});
