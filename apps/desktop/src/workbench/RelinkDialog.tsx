/** Point every link to a missing note at one that exists (WORKBENCH.md §5.1): see each line first, then one undo step. */
import { useMemo, useState } from "react";
import { linkTarget, relinkPlan, type Mutation, type Vault, type Wanted } from "@worldbuilder/core";
import { LinkPicker } from "../PropertyInputs.tsx";
import { useEscape } from "../util.ts";

export function RelinkDialog({ vault, version, run, wanted, onClose }: { vault: Vault; version: number; run: (label: string, ms: Mutation[]) => Promise<boolean>; wanted: Wanted; onClose: () => void }) {
  useEscape(onClose);
  const [to, setTo] = useState<string | null>(wanted.near ?? null);
  const [typed, setTyped] = useState(wanted.near ? linkTarget(vault, wanted.near) : "");
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const plan = useMemo(() => (to && vault.get(to) ? relinkPlan(vault, wanted.key, to) : null), [vault, version, wanted.key, to]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = (p: string) => vault.get(p)?.title ?? p;
  const pick = (t: string) => { setTyped(t); setTo(t ? vault.resolveLoose(t) ?? null : null); setFailed(false); };
  const go = async () => { setBusy(true); const ok = await run(`Link ${wanted.name} to ${title(to!)}`, plan!.mutations); setBusy(false); if (ok) onClose(); else setFailed(true); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide wk-relink" role="dialog" aria-label={`Link ${wanted.name} to a note`} data-testid="relink">
        <h3>Link {wanted.name} to a note</h3>
        <LinkPicker vault={vault} from={wanted.mentions[0].path} value={typed} placeholder="Which note is it?" label="Note to link to" autoFocus={!to} onPick={pick} />
        {typed && !to && <div className="muted">There is no note called {typed}.</div>}
        {failed && <div className="banner error" role="alert">Nothing was changed: a note changed in the meantime or couldn't be saved.</div>}
        {plan && <>
          <p className="muted">These lines change. What they show when reading stays the same.</p>
          <ul className="wk-lines" data-testid="relink-lines">{plan.lines.map((l, i) => (
            <li key={i}><b>{title(l.path)}</b> <span className="muted">{l.property ?? `line ${l.line}`}</span><div className="wk-before">{l.before}</div><div className="wk-after">{l.after}</div></li>
          ))}</ul>
        </>}
        <div className="modal-buttons">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !plan?.mutations.length} onClick={() => void go()} data-testid="relink-go">{plan ? `Change ${plan.lines.length} line${plan.lines.length === 1 ? "" : "s"}` : "Change"}</button>
        </div>
      </div>
    </div>
  );
}
