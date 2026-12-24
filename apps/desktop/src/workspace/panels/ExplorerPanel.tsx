// Explorer: search, folders, rename, drag to a folder or the map.
import { memo } from "react";
import { Explorer } from "../../Explorer.tsx";
import { useWs } from "../store.ts";

export const ExplorerPanel = memo(function ExplorerPanel() {
  const { copyLink, duplicate, editLanguage, filter, hideNotes, info, match, moveNotesTo, newNoteIn, openNote, previewing, renameFolder, renameNote, setSetting, showOnMap, startPlacing, reveal, searchNonce, selected, setFilter, setNewNote, trash, vault, version } = useWs();
  return (
    <Explorer key={info.root} root={info.root} vault={vault} version={version} selected={selected} onOpen={openNote} onOpenText={(p) => { openNote(p); reveal("text", { focus: true }); }} onNewNote={() => setNewNote({})}
      match={match} onFilterMap={(q) => setFilter({ ...filter, advanced: q })} searchNonce={searchNonce} onOpenWord={editLanguage}
      onRename={previewing ? undefined : renameNote} onMove={previewing ? undefined : moveNotesTo} onTrash={previewing ? undefined : trash}
      onShowOnMap={(p) => { reveal("map"); showOnMap(p); }} onCopyLink={copyLink}
      edit={previewing ? undefined : { newNoteIn, renameFolder, duplicate, place: startPlacing, setProperty: (paths) => setSetting({ paths }), hide: hideNotes }} />
  );
});
