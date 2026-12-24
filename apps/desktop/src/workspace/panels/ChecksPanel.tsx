// The Workbench's Problems tab: region, shape, environment, date and relation checks. Still a panel for layouts saved with one.
import { memo } from "react";
import { RegionChecks } from "../../RegionChecks.tsx";
import { useWs } from "../store.ts";

export const ChecksPanel = memo(function ChecksPanel() {
  const { checkDates, info, mapCursor, openNote, reveal, run, shown, setDismissTick, setFlash, setFocus, shapeList, space, vault, version } = useWs();
  return (
    <RegionChecks vault={vault} version={version} cursor={mapCursor} run={run} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }}
      root={info.root} onDismissed={() => setDismissTick((k) => k + 1)} space={space} shapes={shapeList} dates={checkDates}
      onShow={(at, area) => { if (!shown("map")) reveal("map"); setFlash({ space, at, area, nonce: Date.now() }); }} />
  );
});
