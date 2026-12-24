// Calculators: population, farmland and hinterland (GM only).
import { memo } from "react";
import { CalculatorsView } from "../../calc/CalculatorsView.tsx";
import { PanelDate } from "../../TimeBar.tsx";
import { useWs } from "../store.ts";

export const CalculatorsPanel = memo(function CalculatorsPanel() {
  const { gm, info, mapCursor, openNote, players, previewing, run, selected, setMapCursor, setNewNote, setStatus, showRings, vault, version } = useWs();
  return (
    <div className="map-col">
      {previewing
        ? <div className="center muted" data-testid="calc-gm-only">Calculators are for the GM: players don't see them.</div>
        : <CalculatorsView vault={vault} version={version} cursor={mapCursor} selected={selected} onSelect={openNote} run={run} onShowRings={showRings} onNewNote={(r) => setNewNote(r)} onStatus={(text) => setStatus({ text, kind: "info" })} onCursor={setMapCursor} />}
      <PanelDate of="map" />
    </div>
  );
});
