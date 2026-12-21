// Calculators: population, farmland and hinterland (GM only).
import { memo } from "react";
import { CalculatorsView } from "../../calc/CalculatorsView.tsx";
import { TimeBar } from "../../TimeBar.tsx";
import { useWs } from "../store.ts";

export const CalculatorsPanel = memo(function CalculatorsPanel() {
  const { gm, info, mapCursor, openNote, players, previewing, run, selected, setMapCursor, setNewNote, setStatus, setSync, setWindowDays, showRings, sync, vault, version, windowDays } = useWs();
  return (
    <div className="map-col">
      {previewing
        ? <div className="center muted" data-testid="calc-gm-only">Calculators are for the GM: players don't see them.</div>
        : <CalculatorsView vault={vault} version={version} cursor={mapCursor} selected={selected} onSelect={openNote} run={run} onShowRings={showRings} onNewNote={(r) => setNewNote(r)} onStatus={(text) => setStatus({ text, kind: "info" })} onCursor={setMapCursor} />}
      <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
        windowDays={windowDays} onWindow={setWindowDays} what="map" />
    </div>
  );
});
