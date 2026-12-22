// Checks: region, shape and history checks, as a panel (it was a dialog before Phase 11e).
import { memo } from "react";
import { RegionChecks } from "../../RegionChecks.tsx";
import { useWs } from "../store.ts";

export const ChecksPanel = memo(function ChecksPanel() {
  const { info, mapCursor, openNote, reveal, run, setChecksOpen, setDismissTick, setFlash, setFocus, shapeList, space, vault, version } = useWs();
  return (
    <RegionChecks panel onWorkbench={() => reveal("workbench", { focus: true })} vault={vault} version={version} cursor={mapCursor} run={run} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setChecksOpen(false)}
      root={info.root} onDismissed={() => setDismissTick((k) => k + 1)} space={space} shapes={shapeList}
      onShow={(at, area) => setFlash({ space, at, area, nonce: Date.now() })} />
  );
});
