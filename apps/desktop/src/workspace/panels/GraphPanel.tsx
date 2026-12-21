// Graph: how notes link to each other.
import { memo } from "react";
import { GraphView } from "../../GraphView.tsx";
import { TimeBar } from "../../TimeBar.tsx";
import { useWs } from "../store.ts";

export const GraphPanel = memo(function GraphPanel() {
  const { mapCursor, match, openNote, selected, setMapCursor, setSync, setWindowDays, sync, vault, version, windowDays } = useWs();
  return (
    <div className="map-col">
      <GraphView vault={vault} version={version} cursor={mapCursor} match={match} selected={selected} onSelect={openNote} />
      <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
        windowDays={windowDays} onWindow={setWindowDays} what="map" />
    </div>
  );
});
