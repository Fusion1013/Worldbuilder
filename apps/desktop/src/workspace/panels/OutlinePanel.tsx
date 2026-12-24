// Outline: the Text view's sidebar (sections, properties, minimap).
import { memo } from "react";
import { Minimap } from "../../write/Minimap.tsx";
import { NotePanel } from "../../NotePanel.tsx";
import { WriteSidebar } from "../../write/WriteSidebar.tsx";
import { useWs } from "../store.ts";

export const OutlinePanel = memo(function OutlinePanel() {
  const { createMissing, allMaps, editorRef, filter, goMap, goSpace, info, insertLink, layers, mapCursor, mapInfo, match, onSaveBody, openBattle, openNote, players, previewing, ranges, reveal, run, selected, setFocus, showOnMap, setMapCursor, setPlayers, setPropertyOf, setRanges, setStatus, setTextPrefs, setToolMode, setWhere, showOnTimeline, showRings, space, spaces, tabs, textPrefs, title, tool, trash, vault, version, windowDays, writing } = useWs();
  return (
    previewing
    ? <aside className="note-panel"><div className="empty">Previewing what players see. Nothing can be edited while previewing.</div></aside>
    : <WriteSidebar vault={vault} version={version} path={selected} cursor={mapCursor} run={run} mapSpace={space} onOpen={openNote} onCreateLinked={createMissing}
        onSetProperty={(p, k, v) => void setPropertyOf(p, k, v)} onDeleteProperty={(p, k) => void run(`Remove ${k} from ${title(p)}`, [{ kind: "deleteProperty", path: p, key: k }])}
        ranges={ranges} onRanges={setRanges}
        text={selected ? writing.text : undefined} line={writing.line} editor={() => editorRef.current}
        folds={textPrefs.folds} onFolds={(f) => setTextPrefs({ ...textPrefs, folds: f })}
        sections={selected && <NotePanel sectionsOnly vault={vault} version={version} path={selected} onOpen={openNote} cursor={mapCursor} onCursor={setMapCursor} run={run} onShowOnTimeline={showOnTimeline}
          mapSpace={space} tool={tool} onTool={setToolMode} ranges={ranges} onRanges={setRanges}
          onShowOnMap={(pth, at) => { reveal("map", { focus: true }); showOnMap(pth, at); }}
          onOpenSpace={(sp) => { reveal("map", { focus: true }); goSpace(sp); }} onOpenMap={(m) => { reveal("map", { focus: true }); goMap(m); }}
          onSetProperty={(pth, k, v) => void setPropertyOf(pth, k, v)}
          onDeleteProperty={(pth, k) => void run(`Remove ${k} from ${title(pth)}`, [{ kind: "deleteProperty", path: pth, key: k }])}
          onSaveBody={onSaveBody} onTrash={trash} onOpenBattle={openBattle}
          onPreviewAt={(sp) => setPlayers({ ...players, preview: true, lens: { ...players.lens, session: sp } })}
          onOpenCalc={(pth) => { openNote(pth); reveal("calculators", { focus: true }); }} onShowRings={showRings} />}
        minimap={<Minimap vault={vault} version={version} space={space} info={mapInfo} maps={allMaps} spaces={spaces}
          onMap={(v) => { if (v.startsWith("space:")) setWhere({ space: v.slice(6) }); else goMap(v); }} onDrill={goSpace}
          cursor={mapCursor} onCursor={setMapCursor} windowDays={windowDays} layers={layers} match={match} filterMode={filter.mode}
          path={selected} text={selected ? writing.text : null} pulse={writing.link} onOpen={openNote} onInsertLink={insertLink} onOpenTab={tabs.openTab}
          onExpand={() => { reveal("map", { focus: true }); if (selected) setFocus({ path: selected, nonce: Date.now() }); }}
          run={run} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })}
          follow={textPrefs.follow} onFollow={(f) => {
            setTextPrefs({ ...textPrefs, follow: f });
            const n = f && selected ? vault.get(selected) : undefined;   // turning it on goes to the note's map
            if (n?.place && n.place.space !== space && !vault.placeOn(n, space, mapCursor)?.echo) goSpace(n.place.space);
          }}
          height={textPrefs.miniHeight} onHeight={(h) => setTextPrefs({ ...textPrefs, miniHeight: h })}
          open={textPrefs.miniOpen} onToggle={(o) => setTextPrefs({ ...textPrefs, miniOpen: o })} />} />
  );
});
