import { useEffect, useRef, useState } from "react";
import type { Vault } from "@worldbuilder/core";

/**
 * The edit history panel (MAP-EDITOR.md §8.9): the session's undo steps by label, newest first, and
 * the steps that can be redone. Clicking a step undoes (or redoes) back to it. It is a view of the
 * vault's undo stack, not a new mechanism.
 */
export function HistoryMenu({ vault, version, onStatus, onPanel }: { vault: Vault; version: number; onStatus: (text: string, kind?: "error") => void; onPanel?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", off);
    return () => window.removeEventListener("mousedown", off);
  }, [open]);
  const h = vault.history();
  return (
    <div className="history-menu" ref={ref}>
      <button className={open ? "on" : ""} aria-expanded={open} data-testid="history" disabled={!h.undo.length && !h.redo.length}
        title="Edit history: every step of this session; click one to go back to it" onClick={() => setOpen(!open)}>Edit history ▾</button>
      {open && (
        <div className="history-pop" role="listbox" aria-label="Edit history" data-testid="history-list">
          <HistoryList vault={vault} version={version} onStatus={onStatus} />
          {onPanel && <button className="history-row" data-testid="history-as-panel" onClick={() => { setOpen(false); onPanel(); }} title="Keep the history open beside the map">⧉ Open as a panel</button>}
        </div>
      )}
    </div>
  );
}

/** The steps themselves: in the History ▾ menu, and in the Edit history panel. */
export function HistoryList({ vault, version, onStatus }: { vault: Vault; version: number; onStatus: (text: string, kind?: "error") => void }) {
  const [busy, setBusy] = useState(false);
  void version;
  const h = vault.history();
  const undone = h.undo.length;

  /** Undo or redo until `k` steps are done (k = the number of undo steps to keep). */
  const goTo = async (k: number) => {
    setBusy(true);
    try {
      let n = 0;
      while (vault.history().undo.length > k) { const r = await vault.undo(); if (!r.ok) { onStatus(r.error, "error"); return; } n++; }
      while (vault.history().undo.length < k) { const r = await vault.redo(); if (!r.ok) { onStatus(r.error, "error"); return; } n--; }
      if (n) onStatus(n > 0 ? `Undid ${n} step${n === 1 ? "" : "s"}` : `Redid ${-n} step${n === -1 ? "" : "s"}`);
    } finally { setBusy(false); }
  };

  return (
        <>
          {h.redo.length > 0 && <div className="history-head">Undone (click to redo up to it)</div>}
          {[...h.redo].reverse().map((e, i) => ({ e, k: undone + h.redo.length - i })).map(({ e, k }) => (
            <button key={"r" + k} className="history-row undone" disabled={busy} data-testid="history-redo" onClick={() => void goTo(k)} title={`Redo up to here (${e.files} file${e.files === 1 ? "" : "s"})`}>{e.label}</button>
          ))}
          <div className="history-head">Done (click to undo back to it)</div>
          {[...h.undo].map((e, i) => ({ e, k: i + 1 })).reverse().map(({ e, k }) => (
            <button key={"u" + k} className={"history-row" + (k === undone ? " current" : "")} disabled={busy || k === undone} data-testid="history-step"
              onClick={() => void goTo(k)} title={k === undone ? "The latest step" : `Undo the ${undone - k} step${undone - k === 1 ? "" : "s"} after this one`}>{e.label}<span className="muted">{e.files} file{e.files === 1 ? "" : "s"}</span></button>
          ))}
          <button className="history-row" disabled={busy || !undone} data-testid="history-start" onClick={() => void goTo(0)} title="Undo every step of this session">⟲ The start of the session</button>
        </>
  );
}
