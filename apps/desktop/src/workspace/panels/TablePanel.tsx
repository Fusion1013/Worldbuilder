// Table: notes of one type as a table. Each Table panel remembers its own type and columns
// (DOCKING.md §4.1): the first under `wb.table:<root>` as before, the others with the layout.
import { memo } from "react";
import { TableView, type TablePrefs } from "../../TableView.tsx";
import { TimeBar } from "../../TimeBar.tsx";
import type { PanelProps } from "../panels.ts";
import { store } from "../prefs.ts";
import { useWs } from "../store.ts";

/** Vaults whose table has been open since the app started: it keeps its type from then on. */
const opened = new Set<string>();

export const TablePanel = memo(function TablePanel({ id, params, setParams, setTitle }: PanelProps) {
  const { info, mapCursor, match, openNote, run, selected, setMapCursor, setSync, setWindowDays, sync, vault, version, windowDays } = useWs();
  const first = id === "table";
  const saved: TablePrefs = first ? store.get(`wb.table:${info.root}`, {}) : ((params.table as TablePrefs | undefined) ?? {});
  // it starts with the selected note's type, else the one shown last
  const type = selected && (first ? !opened.has(info.root) : !saved.type) ? vault.get(selected)?.type : undefined;
  const initial = type ? { ...saved, type } : saved;
  const onPrefs = (x: { type: string; columns: Record<string, string[]> }) => {
    if (first) opened.add(info.root);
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
