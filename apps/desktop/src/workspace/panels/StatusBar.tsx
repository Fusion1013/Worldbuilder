// The status bar.
import { memo } from "react";
import { useWs } from "../store.ts";

export const StatusBar = memo(function StatusBar() {
  const { ext, loadInfo, placedHere, shownCount, status, vault } = useWs();
  return (
    <footer className="status-bar">
      <span data-testid="shown-count">{vault.notes.size} notes · {shownCount} of {placedHere.length} places shown</span>
      <span className="muted">{loadInfo}</span>
      {ext && <span className="muted" data-testid="last-external">Updated from disk: {ext.paths.map((p) => p.split("/").pop()).join(", ")} at {new Date(ext.at).toLocaleTimeString()}</span>}
      <div className="spacer" />
      {status && <span className={"status " + status.kind} role="status">{status.text}</span>}
    </footer>
  );
});
