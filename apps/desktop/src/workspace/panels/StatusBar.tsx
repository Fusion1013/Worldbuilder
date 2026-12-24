// The status bar.
import { memo } from "react";
import { useWs } from "../store.ts";

export const StatusBar = memo(function StatusBar() {
  const { ext, hiddenBy, loadInfo, mapCursor, mapInfo, setTimeBar, space, status, timeBar, vault } = useWs();
  return (
    <footer className="status-bar">
      <span title={loadInfo}>{vault.notes.size} notes</span>
      <span className="muted" data-testid="status-where">{mapInfo?.title ?? space} · <button className="linkish" aria-expanded={timeBar} title={timeBar ? "Hide the time bar" : "Show the time bar"} data-testid="status-date" onClick={() => setTimeBar(!timeBar)}>{mapCursor === null ? "all time" : vault.calendars.format(Math.floor(mapCursor))}</button></span>
      {hiddenBy.count > 0 && <span className="muted" data-testid="hidden-count">{hiddenBy.count} place{hiddenBy.count === 1 ? "" : "s"} hidden by {hiddenBy.by}</span>}
      {ext && <span className="muted" data-testid="last-external">Updated from disk: {ext.paths.map((p) => p.split("/").pop()).join(", ")} at {new Date(ext.at).toLocaleTimeString()}</span>}
      <div className="spacer" />
      {status && <span className={"status " + status.kind} role="status">{status.text}</span>}
    </footer>
  );
});
