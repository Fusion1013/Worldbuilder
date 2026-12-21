// Text: the selected note's source and preview, with its own note tabs.
import { memo } from "react";
import { ReadNote } from "../../player/ReadNote.tsx";
import { TabStrip } from "../../write/tabs.tsx";
import { TextView } from "../../write/TextView.tsx";
import { lensLabel } from "../../player/gm.tsx";
import { useWs } from "../store.ts";

export const TextPanel = memo(function TextPanel() {
  const { createLinked, editorRef, focus, focusMode, info, lastOther, lensLbl, mapCursor, onSaveBody, openNote, players, previewing, selected, setFocus, setFocusMode, setNewNote, setStatus, setSwitcher, setTextPrefs, setViewMode, setWriting, space, tabs, textPrefs, trash, vault, version } = useWs();
  return (
    previewing
    ? <div className="text-view read">{selected ? <ReadNote vault={vault} path={selected} cursor={mapCursor} onOpen={openNote} /> : <div className="tv-empty"><p>Pick a note in the list.</p></div>}</div>
    : <TextView vault={vault} version={version} path={selected} onOpen={openNote} onSaveBody={onSaveBody} onNewNote={() => setNewNote({})} onGoTo={() => setSwitcher(true)}
        onShowOnMap={(pth) => { setViewMode(lastOther.current === "split" ? "split" : "map"); openNote(pth); setFocus({ path: pth, nonce: Date.now() }); }}
        onTrash={trash} prefs={textPrefs} onPrefs={setTextPrefs} onCreateNote={createLinked} onWriting={setWriting} mapSpace={space}
        lens={players.lens} lensLabel={lensLbl} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onOpenTab={tabs.openTab}
        focus={focusMode} onFocus={setFocusMode}
        tabStrip={tabs.tabs.length > 0 && <TabStrip vault={vault} tabs={tabs.tabs} active={tabs.active} onPick={tabs.activate} onClose={tabs.close} onPin={tabs.pin} onBack={() => tabs.go(-1)} onForward={() => tabs.go(1)} />}
        onEditor={(v) => { editorRef.current = v; }} worldDate={mapCursor === null ? null : vault.calendars.format(Math.floor(mapCursor))} />
  );
});
