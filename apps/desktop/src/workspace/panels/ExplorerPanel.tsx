// Explorer: search, folders, drag to the map.
import { memo } from "react";
import { Explorer } from "../../Explorer.tsx";
import { useWs } from "../store.ts";

export const ExplorerPanel = memo(function ExplorerPanel() {
  const { editLanguage, filter, match, openNote, reveal, searchNonce, selected, setFilter, setNewNote, vault, version } = useWs();
  return (
    <Explorer vault={vault} version={version} selected={selected} onOpen={openNote} onOpenText={(p) => { openNote(p); reveal("text", { focus: true }); }} onNewNote={() => setNewNote({})}
      match={match} onFilterMap={(q) => setFilter({ ...filter, advanced: q })} searchNonce={searchNonce} onOpenWord={editLanguage} />
  );
});
