// Unsaved changes in a dialog: leaving it, or what is being edited, asks first.
import { useEffect, useRef, useState } from "react";
import { useEscape } from "./util.ts";

/**
 * `guard(go)` runs `go` at once when nothing is unsaved, else asks: save, discard or keep editing.
 * Escape goes through it too. `save` resolves false when it couldn't: then nothing is left.
 */
export function useUnsaved({ dirty, canSave = true, what, save, onClose }: {
  dirty: boolean; canSave?: boolean;
  /** What has the changes: "the city type". */
  what: string;
  save: () => Promise<boolean>; onClose: () => void;
}) {
  const [next, setNext] = useState<{ go: () => void } | null>(null);
  const guard = (go: () => void) => { if (dirty) setNext({ go }); else go(); };
  useEscape(() => { if (next) setNext(null); else guard(onClose); });
  const prompt = next && (
    <UnsavedPrompt what={what} canSave={canSave} onKeep={() => setNext(null)}
      onDiscard={() => { setNext(null); next.go(); }}
      onSave={async () => { const ok = await save(); setNext(null); if (ok) next.go(); }} />
  );
  /** For the dialog's backdrop: a click outside only closes it when there is nothing to lose. */
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget && !dirty) onClose(); };
  return { guard, prompt, outside };
}

function UnsavedPrompt({ what, canSave, onSave, onDiscard, onKeep }: { what: string; canSave: boolean; onSave: () => Promise<void>; onDiscard: () => void; onKeep: () => void }) {
  const first = useRef<HTMLButtonElement>(null), [busy, setBusy] = useState(false);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="modal-backdrop" data-testid="unsaved-prompt">
      <div className="modal" role="alertdialog" aria-label="Unsaved changes">
        <h3>Save your changes to {what}?</h3>
        {!canSave && <div className="muted">They can't be saved yet: something in them needs fixing first.</div>}
        <div className="modal-buttons">
          <button ref={canSave ? undefined : first} onClick={onKeep}>Keep editing</button>
          <button className="danger" onClick={onDiscard}>Discard</button>
          <button ref={canSave ? first : undefined} className="primary" disabled={!canSave || busy} onClick={() => { setBusy(true); void onSave(); }}>Save</button>
        </div>
      </div>
    </div>
  );
}
