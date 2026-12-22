// Almanac: a month in the world's own calendar, with its moons, seasons and what happens (ALMANAC.md §6.1).
import { memo } from "react";
import { AlmanacView, type AlmanacPrefs } from "../../almanac/AlmanacView.tsx";
import type { PanelProps } from "../panels.ts";
import { useWs } from "../store.ts";

export const AlmanacPanel = memo(function AlmanacPanel({ params, setParams }: PanelProps) {
  const w = useWs((w) => ({ vault: w.vault, version: w.version, cursor: w.mapCursor, onCursor: w.setMapCursor, match: w.match, selected: w.selected, onOpen: w.openNote, onNew: w.setNewNote }));
  return <AlmanacView {...w} prefs={(params.almanac as AlmanacPrefs | undefined) ?? {}} onPrefs={(x) => setParams({ ...params, almanac: x })} />;
});
