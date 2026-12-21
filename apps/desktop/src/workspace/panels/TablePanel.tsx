// Table: notes of one type as a table.
import { memo } from "react";
import { TableView } from "../../TableView.tsx";
import { TimeBar } from "../../TimeBar.tsx";
import { store } from "../prefs.ts";
import { useWs } from "../store.ts";

export const TablePanel = memo(function TablePanel() {
  const { info, mapCursor, match, openNote, run, selected, setMapCursor, setSync, setWindowDays, sync, vault, version, windowDays } = useWs();
  return (
    <div className="map-col">
      <TableView vault={vault} version={version} cursor={mapCursor} match={match} selected={selected} onSelect={openNote} run={run}
            initial={store.get(`wb.table:${info.root}`, {})} onPrefs={(x) => store.set(`wb.table:${info.root}`, x)} />
      <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
        windowDays={windowDays} onWindow={setWindowDays} what="map" />
    </div>
  );
});
