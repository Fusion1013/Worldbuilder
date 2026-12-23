// Locality: what is at a point picked with the Inspect tool.
import { memo } from "react";
import { ENVIRONMENT_PATH, STARTER_ENVIRONMENT } from "@worldbuilder/core";
import { LocalityPanel } from "../../LocalityPanel.tsx";
import { AreaPanel } from "../../geography/Inspect.tsx";
import { fromLL } from "../../mapcoords.ts";
import { useWs } from "../store.ts";

export const LocalityPanelHost = memo(function LocalityPanelHost() {
  const { addClause, create, info, inspect, mapCursor, mapHandle, mapInfo, openNote, pickWhere, previewing, ranges, run, selected, setHighlight, setInspect, setMapCursor, setNewNote, setPickWhere, setRanges, setStatus, setTool, space, vault, version } = useWs();
  if (!inspect) return <aside className="note-panel"><div className="empty">Pick a point on the map with the Inspect tool (I).</div></aside>;
  const open = (path: string) => { setInspect(null); setHighlight(null); openNote(path); };
  if (inspect.area) return <AreaPanel vault={vault} version={version} space={inspect.space} area={inspect.area} cursor={mapCursor} onOpen={open} onBack={() => { setInspect(null); setHighlight(null); }} />;
  return (
    <LocalityPanel compare={inspect.compare} map={mapInfo?.space === inspect.space ? mapInfo : vault.maps(inspect.space).find((m) => m.grid !== "none") ?? vault.maps(inspect.space)[0]} run={previewing ? undefined : run} vault={vault} version={version} space={inspect.space} at={inspect.at} note={inspect.note} cursor={mapCursor} root={info.root}
    grid={mapInfo?.space === inspect.space ? { kind: mapInfo.grid, size: mapInfo.gridSize } : undefined}
    radius={(() => { const m = mapHandle?.map; if (!m || !(m as any)._mapPane) return 50; const b = m.getBounds(); return Math.max(1e-6, Math.abs(fromLL(b.getSouthEast())[0] - fromLL(b.getNorthWest())[0]) * 0.05); })()}
    backTitle={selected ? vault.get(selected)?.title : undefined} onBack={() => { setInspect(null); setHighlight(null); }}
    onOpen={(path) => { setInspect(null); setHighlight(null); openNote(path); }} onHighlight={setHighlight} onCursor={setMapCursor}
    onNewNoteHere={previewing ? undefined : (sp, x, y) => setNewNote({ space: sp, x, y, describe: true })}
    onSetupEnvironment={previewing ? undefined : () => void run("Set up the environment vocabulary", [{ kind: "create", path: ENVIRONMENT_PATH, text: STARTER_ENVIRONMENT }])}
    onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })}
    ranges={ranges} onRanges={setRanges} pick={previewing ? null : pickWhere} onAddClause={(pth, k, c) => void addClause(pth, k, c)}
    onCancelPick={() => { const back = pickWhere?.path; setPickWhere(null); setTool({ kind: "none" }); if (back) openNote(back); }} />
  );
});
