// Table: notes of one type as a table. Each Table panel remembers its own type and columns
// (DOCKING.md §4.1): the first under `wb.table:<root>` as before, the others with the layout.
import { memo } from "react";
import { TableView } from "../../TableView.tsx";
import { TimeBar } from "../../TimeBar.tsx";
import type { PanelProps } from "../panels.ts";
import { store } from "../prefs.ts";
import { useWs } from "../store.ts";

type TablePrefs = { type?: string; hidden?: string[] };

export const TablePanel = memo(function TablePanel({ id, params, setParams, setTitle }: PanelProps) {
  const { info, mapCursor, match, openNote, run, selected, setMapCursor, setSync, setWindowDays, sync, vault, version, windowDays } = useWs();
  const first = id === "table";
  const initial: TablePrefs = first ? store.get(`wb.table:${info.root}`, {}) : ((params.table as TablePrefs | undefined) ?? {});
  const onPrefs = (x: { type: string; hidden: string[] }) => {
    if (first) store.set(`wb.table:${info.root}`, x);
    else setParams({ ...params, table: x });
    setTitle(x.type ? `Table: ${x.type}` : "Table");
  };
  return (
    <div className="map-col">
      <TableView key={id} vault={vault} version={version} cursor={mapCursor} match={match} selected={selected} onSelect={openNote} run={run} initial={initial} onPrefs={onPrefs} />
      <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
        windowDays={windowDays} onWindow={setWindowDays} what="map" />
    </div>
  );
});
