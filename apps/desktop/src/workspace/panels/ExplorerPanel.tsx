// Explorer: search, folders, drag to the map.
import { memo } from "react";
import { Explorer } from "../../Explorer.tsx";
import { useWs } from "../store.ts";

export const ExplorerPanel = memo(function ExplorerPanel() {
  const { filter, match, openNote, searchNonce, selected, setFilter, setNewNote, setViewMode, vault, version } = useWs();
  return (
    <Explorer vault={vault} version={version} selected={selected} onOpen={openNote} onOpenText={(p) => { openNote(p); setViewMode("text"); }} onNewNote={() => setNewNote({})}
      match={match} onFilterMap={(q) => setFilter({ ...filter, advanced: q })} searchNonce={searchNonce} />
  );
});
