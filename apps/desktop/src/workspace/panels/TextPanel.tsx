// Text: the selected note's source and preview, with its own note tabs.
import { memo, useEffect } from "react";
import { EditorView } from "@codemirror/view";
import { ReadNote } from "../../player/ReadNote.tsx";
import { TabStrip } from "../../write/tabs.tsx";
import { TextView } from "../../write/TextView.tsx";
import { lensLabel } from "../../player/gm.tsx";
import { useWs } from "../store.ts";

export const TextPanel = memo(function TextPanel() {
  const { createLinked, editorRef, focus, focusMode, info, jump, lensLbl, mapCursor, onSaveBody, openNote, players, previewing, renameNote, reveal, selected, setFocus, showOnMap, setFocusMode, setJump, setNewNote, setStatus, setSwitcher, setTextPrefs, setWriting, space, tabs, textPrefs, trash, vault, version } = useWs();
  // a mention clicked in the Workbench: go to its line, once the editor has the note
  useEffect(() => {
    if (!jump || jump.path !== selected || previewing) return;
    const id = setTimeout(() => {
      const v = editorRef.current;
      setJump(null);
      if (!v) return;
      const at = v.state.doc.line(Math.min(jump.line, v.state.doc.lines)).from;
      v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
      if (v.dom.offsetParent !== null) { v.focus(); return; }
      // only the preview shows: scroll that
      const block = [...(v.dom.closest(".text-view")?.querySelectorAll<HTMLElement>("[data-line]") ?? [])].find((x) => { const [a, b] = x.dataset.line!.split("-").map(Number); return jump.line >= a && jump.line <= b; });
      // not scrollIntoView, which would scroll the whole window too
      let pane = block?.parentElement;
      while (pane && !(pane.scrollHeight > pane.clientHeight && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
      if (block && pane) pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientHeight / 3;
    }, 0);
    return () => clearTimeout(id);
  }, [jump, selected, previewing]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    previewing
    ? <div className="text-view read">{selected ? <ReadNote vault={vault} path={selected} cursor={mapCursor} onOpen={openNote} /> : <div className="tv-empty"><p>Pick a note in the list.</p></div>}</div>
    : <TextView vault={vault} version={version} path={selected} onOpen={openNote} onSaveBody={onSaveBody} onNewNote={() => setNewNote({})} onGoTo={() => setSwitcher(true)}
        onShowOnMap={(pth) => { reveal("map", { focus: true }); showOnMap(pth); }}
        onTrash={trash} onRename={renameNote} prefs={textPrefs} onPrefs={setTextPrefs} onCreateNote={createLinked} onWriting={setWriting} mapSpace={space}
        lens={players.lens} lensLabel={lensLbl} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onOpenTab={tabs.openTab}
        focus={focusMode} onFocus={setFocusMode}
        tabStrip={tabs.tabs.length > 0 && <TabStrip vault={vault} tabs={tabs.tabs} active={tabs.active} onPick={tabs.activate} onClose={tabs.close} onPin={tabs.pin} onBack={() => tabs.go(-1)} onForward={() => tabs.go(1)} />}
        onEditor={(v) => { editorRef.current = v; }} worldDate={mapCursor === null ? null : vault.calendars.format(Math.floor(mapCursor))} />
  );
});
