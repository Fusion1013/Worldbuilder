// Edit history: the session's undo steps, as a panel (the History ▾ menu shows the same list).
import { memo } from "react";
import { HistoryList } from "../../HistoryMenu.tsx";
import { useWs } from "../store.ts";

export const HistoryPanel = memo(function HistoryPanel() {
  const { setStatus, vault, version } = useWs();
  return (
    <div className="history-panel" role="listbox" aria-label="Edit history" data-testid="history-panel">
      {!vault.history().undo.length && !vault.history().redo.length && <div className="empty">Nothing done yet in this session. Each edit shows here; click one to go back to it.</div>}
      <HistoryList vault={vault} version={version} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
    </div>
  );
});
