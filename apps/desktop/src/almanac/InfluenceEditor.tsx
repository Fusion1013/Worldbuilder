/** Influences (ALMANAC.md §4.6): what the sky does to the world, kept in `_worldbuilder/sky.yaml`. */
import { useEffect, useRef, useDeferredValue, useMemo, useState } from "react";
import { compileWhen, influencedNotes, influenceErrors, influenceMutations, nextWhen, SKY_PATH, whenChoices, type Influence, type Mutation, type Vault } from "@worldbuilder/core";

interface Props {
  vault: Vault;
  version: number;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onClose: () => void;
  onStatus: (text: string, kind?: "error") => void;
  /** The unsaved state, for the window around it: it asks before closing. */
  onDraft: (d: InfluenceDraft | null) => void;
}

export interface InfluenceDraft { dirty: boolean; canSave: boolean; save: () => Promise<boolean> }

export function InfluenceEditor({ vault, version, run, onClose, onStatus, onDraft }: Props) {
  const saved = vault.sky.influences;
  const [draft, setDraft] = useState<Influence[]>(saved);
  const [of, setOf] = useState(saved);
  // the file changed, here or outside: start again from what it says now
  if (of !== saved) { setOf(saved); setDraft(saved); }
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const unread = vault.sky.errors.some((e) => e.startsWith("sky.yaml can't be read") || e.startsWith("sky.yaml should"));
  const missing = draft.some((i) => !i.name.trim() || !i.when.trim());
  const choices = useMemo(() => whenChoices(vault), [vault, version]);
  const set = (k: number, patch: Partial<Influence>) => setDraft((d) => d.map((x, i) => (i === k ? { ...x, ...patch } : x)));
  const save = async () => { const ok = await run("Edit influences", influenceMutations(vault, draft)); if (ok) onStatus(`Saved ${SKY_PATH}`); return ok; };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => onDraft({ dirty, canSave: !missing && !unread, save: () => saveRef.current() }), [dirty, missing, unread, onDraft]);
  useEffect(() => () => onDraft(null), [onDraft]);

  return (
    <>
      <div className="muted">What the sky does to the world, in words. The Almanac shows them on their days, and the filter <code>influenced</code> finds the notes they reach. Players only get those you mark.</div>
      {vault.sky.errors.map((e) => <div key={e} className="banner error slim">{e}</div>)}
      <datalist id="influence-when">{choices.map((c) => <option key={c.src} value={c.src}>{c.label}</option>)}</datalist>
      <div className="inf-list">
        {draft.map((x, k) => <InfluenceRow key={x.at ?? `new${k}`} vault={vault} version={version} x={x} onSet={(p) => set(k, p)} onRemove={() => setDraft((d) => d.filter((_, i) => i !== k))} />)}
        {!draft.length && <div className="empty">No influences yet.</div>}
      </div>
      <div><button disabled={unread} onClick={() => setDraft((d) => [...d, { name: "New influence", when: choices.find((c) => c.group === "Moons")?.src ?? choices[0]?.src ?? "", effect: "" }])}>+ Influence</button></div>
      <div className="modal-buttons">
        {missing && <span className="query-error" role="alert">Each influence needs a name and a condition</span>}
        {dirty && <button onClick={() => setDraft(saved)}>Revert</button>}
        <button onClick={onClose}>Close</button>
        <button className="primary" disabled={!dirty || missing || unread} onClick={() => void save()}>Save</button>
      </div>
    </>
  );
}

function InfluenceRow({ vault, version, x, onSet, onRemove }: { vault: Vault; version: number; x: Influence; onSet: (p: Partial<Influence>) => void; onRemove: () => void }) {
  const when = useDeferredValue(x.when), on = useDeferredValue(x.on);
  const present = vault.present();
  const errors = useMemo(() => influenceErrors(vault, { ...x, when, on }), [vault, version, when, on]);
  const next = useMemo(() => { const q = compileWhen(when, vault); return q.ok && present !== null ? nextWhen(q, present) : undefined; }, [vault, version, when, present]);
  const notes = useMemo(() => influencedNotes(vault, { ...x, on }, present), [vault, version, on, present]);
  return (
    <div className="inf-row" data-testid="influence-row">
      <div className="cal-row">
        <input value={x.name} aria-label="Influence name" onChange={(e) => onSet({ name: e.target.value })} />
        <label title="Only for sorting: the strongest is listed first">strength <input className="num" type="number" aria-label={`${x.name} strength`} value={x.strength ?? ""} onChange={(e) => onSet({ strength: e.target.value === "" ? undefined : Number(e.target.value) })} /></label>
        <label title="Players get it too, with links to notes they don't know taken out. It is still left out if its condition or filter names something hidden."><input type="checkbox" checked={!!x.known} onChange={(e) => onSet({ known: e.target.checked || undefined })} /> players may see it</label>
        <button className="icon" title="Remove influence" aria-label={`Remove ${x.name}`} onClick={onRemove}>×</button>
      </div>
      <label>when <input value={x.when} list="influence-when" spellCheck={false} aria-label={`${x.name} when`} aria-invalid={!!errors.when} className={errors.when ? "bad" : ""} placeholder="phase = full" onChange={(e) => onSet({ when: e.target.value })} /></label>
      <div className="inf-note">{errors.when ? <span className="query-error" role="alert">{errors.when}</span> : next !== undefined && <span className="muted">{next ? `next on ${vault.calendars.format(next.from)}` : "never happens again"}</span>}</div>
      <label>on <input value={x.on ?? ""} spellCheck={false} aria-label={`${x.name} on`} aria-invalid={!!errors.on} className={errors.on ? "bad" : ""} placeholder="the world at large, or a filter like type = deity" onChange={(e) => onSet({ on: e.target.value || undefined })} /></label>
      <div className="inf-note">{errors.on ? <span className="query-error" role="alert">{errors.on}</span> : on?.trim() ? <span className="muted" title={notes.slice(0, 30).map((n) => n.title).join("\n")}>{notes.length} note{notes.length === 1 ? "" : "s"}</span> : null}</div>
      <label>effect <textarea rows={2} value={x.effect} aria-label={`${x.name} effect`} onChange={(e) => onSet({ effect: e.target.value })} /></label>
    </div>
  );
}
