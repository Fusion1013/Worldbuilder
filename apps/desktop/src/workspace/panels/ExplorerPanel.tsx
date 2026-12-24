// Explorer: search, folders, rename, drag to a folder or the map.
import { memo } from "react";
import { Explorer } from "../../Explorer.tsx";
import { useWs } from "../store.ts";

export const ExplorerPanel = memo(function ExplorerPanel() {
  const { editLanguage, filter, info, match, moveNoteTo, openNote, previewing, renameNote, reveal, searchNonce, selected, setFilter, setNewNote, trash, vault, version } = useWs();
  return (
    <Explorer key={info.root} root={info.root} vault={vault} version={version} selected={selected} onOpen={openNote} onOpenText={(p) => { openNote(p); reveal("text", { focus: true }); }} onNewNote={() => setNewNote({})}
      match={match} onFilterMap={(q) => setFilter({ ...filter, advanced: q })} searchNonce={searchNonce} onOpenWord={editLanguage}
      onRename={previewing ? undefined : renameNote} onMove={previewing ? undefined : moveNoteTo} onTrash={previewing ? undefined : trash} />
  );
});
