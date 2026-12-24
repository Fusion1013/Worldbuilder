// The messages of toasts.ts, in the bottom right corner of the window the user is working in.
import { memo, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useWs } from "./store.ts";
import { dismissToast, TOAST_ASK_MS, TOAST_MS, useToasts, type Toast } from "./toasts.ts";

export const Toasts = memo(function Toasts() {
  const list = useToasts();
  const docs = new Map<Document, Toast[]>();
  for (const t of list) { const d = t.doc.defaultView ? t.doc : document; docs.set(d, [...(docs.get(d) ?? []), t]); }
  if (!docs.size) docs.set(document, []);   // the live region is there before the first message, so it is read out
  return <>{[...docs].map(([doc, ts], i) => createPortal(
    <div className="toasts" role="status" aria-live="polite" data-testid="toasts">{ts.map((t) => <OneToast key={t.id} t={t} />)}</div>, doc.body, "toasts" + i))}</>;
});

function OneToast({ t }: { t: Toast }) {
  const { undo, vault, version } = useWs((w) => ({ undo: w.undo, vault: w.vault, version: w.version }));
  void version;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || t.kind === "error") return;
    const id = setTimeout(() => dismissToast(t.id), t.actions?.length ? TOAST_ASK_MS : TOAST_MS);
    return () => clearTimeout(id);
  }, [held, t.id, t.kind, t.actions]);
  return (
    <div className={"toast " + t.kind} role={t.kind === "error" ? "alert" : undefined} data-testid="toast" data-kind={t.kind}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span>{t.text}</span>
      {t.actions?.map((a) => <button key={a.label} onClick={() => { dismissToast(t.id); a.run(); }} data-testid="toast-action">{a.label}</button>)}
      {t.undo && vault.undoLabel() === t.undo && <button onClick={() => { dismissToast(t.id); void undo(); }} data-testid="toast-undo">Undo</button>}
      <button className="icon" title="Dismiss" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>×</button>
    </div>
  );
}
