/** Notes that are barely written, or say that they aren't done (WORKBENCH.md §5.2). */
import { useState } from "react";
import { expectedWords, expectedWordsMutations, notNeededMutations, type Unfinished } from "@worldbuilder/core";
import { typeColor } from "../util.ts";
import { More, PAGE, type WorkbenchPrefs, type WorkbenchProps } from "./WorkbenchView.tsx";

const REASONS: Record<string, string> = { words: "Short", placeholder: "Placeholder", tasks: "Open tasks", unlinked: "Nothing links here", todo: "To do", draft: "Draft" };
const label = (key: string) => REASONS[key] ?? key;

export function UnfinishedTab(p: WorkbenchProps & { list: Unfinished[]; set: (x: Partial<WorkbenchPrefs>) => void }) {
  const { list, prefs, set, vault } = p;
  const [limit, setLimit] = useState(PAGE);
  const hide = new Set(prefs.hide ?? []);
  const counts = new Map<string, number>();
  for (const u of list) for (const r of u.reasons) counts.set(r.key, (counts.get(r.key) ?? 0) + 1);
  const shown = hide.size ? list.map((u) => ({ ...u, reasons: u.reasons.filter((r) => !hide.has(r.key)) })).filter((u) => u.reasons.length) : list;
  const flip = (key: string) => { const n = new Set(hide); if (n.has(key)) n.delete(key); else n.add(key); set({ hide: [...n] }); };
  const chips = [...new Set([...counts.keys(), ...hide])];
  const rows = shown.slice(0, limit);
  const groups = new Map<string, Unfinished[]>();
  if (prefs.byType) for (const u of shown) groups.set(u.note.type, [...(groups.get(u.note.type) ?? []), u]);
  return (
    <>
      <p className="muted">{prefs.notNeeded ? "What you said these notes can go without. ↺ lists it again." : "Notes with little text, or that say they aren't done. The most linked come first. × means a note is fine as it is: that goes into the note, as not-needed."}</p>
      <div className="wk-chips">
        {chips.map((k) => <button key={k} className={hide.has(k) ? "" : "on"} aria-pressed={!hide.has(k)} onClick={() => flip(k)} data-testid={`wk-reason-${k}`}>{label(k)} ({counts.get(k) ?? 0})</button>)}
        <label className="chk"><input type="checkbox" checked={!!prefs.byType} onChange={(e) => set({ byType: e.target.checked })} data-testid="wk-by-type" /> Group by type</label>
        <label className="chk"><input type="checkbox" checked={!!prefs.unlinked} onChange={(e) => set({ unlinked: e.target.checked })} data-testid="wk-unlinked" /> Notes nothing links to</label>
      </div>
      {!shown.length && <div className="empty" data-testid="wk-empty">{list.length ? "Every reason that applies is switched off above." : prefs.notNeeded ? "Nothing is marked as not needed." : prefs.scoped && p.match ? "The notes that match the filter are all written." : "No short notes, to-dos or placeholders."}</div>}
      {prefs.byType
        ? [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([type, us]) => <TypeGroup key={type} {...p} type={type} list={us} />)
        : <>{rows.map((u) => <UnfinishedRow key={u.note.path} {...p} u={u} />)}<More total={shown.length} shown={limit} onMore={() => setLimit(limit + PAGE)} /></>}
      {!prefs.byType && !prefs.notNeeded && (counts.get("words") ?? 0) > 30 && !hide.has("words") && vault.schemas.byType.size > 0 && <p className="muted">Many short notes? Group by type to set how long each type's notes should be.</p>}
    </>
  );
}

function TypeGroup(p: WorkbenchProps & { type: string; list: Unfinished[] }) {
  const { vault, type, list } = p;
  const [limit, setLimit] = useState(PAGE);
  const words = expectedWords(vault, type);
  const [draft, setDraft] = useState<string | null>(null);
  const name = vault.schemas.resolve(type)?.name ?? type;
  const save = async () => {
    const k = Number(draft);
    if (draft === null || draft.trim() === "" || !Number.isFinite(k) || k < 0) { setDraft(null); return; }
    if (Math.round(k) !== words) await p.run(`Notes of type ${type} should have ${Math.round(k)} words`, expectedWordsMutations(vault, type, Math.round(k)));
    setDraft(null);
  };
  return (
    <section className="wk-group" data-testid="wk-group">
      <h4><span className="dot" style={{ background: vault.schemas.resolve(type)?.color ?? typeColor(type) }} /> {name} ({list.length})
        {vault.schemas.byType.has(type) && <label className="wk-words muted" title="Shorter notes of this type are listed. 0: their length doesn't matter. Kept in the type's settings">at least
          <input type="number" min={0} value={draft ?? words} onChange={(e) => setDraft(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") setDraft(null); }} aria-label={`Words a ${name} note should have`} data-testid={`wk-words-${type}`} /> words</label>}
      </h4>
      {list.slice(0, limit).map((u) => <UnfinishedRow key={u.note.path} {...p} u={u} />)}
      <More total={list.length} shown={limit} onMore={() => setLimit(limit + PAGE)} />
    </section>
  );
}

function UnfinishedRow({ u, vault, run, onOpen, onWrite, selected, prefs }: WorkbenchProps & { u: Unfinished }) {
  const { note } = u, back = !!prefs.notNeeded;
  // `not-needed: all` is taken back as a whole
  const all = back && [note.data["not-needed"]].flat().some((x) => typeof x === "string" && x.trim().toLowerCase() === "all");
  const mark = (key: string) => void run(back ? `List ${note.title} again` : `${note.title}: ${label(key).toLowerCase()} is fine`, notNeededMutations(note, [all ? "all" : key], !back));
  return (
    <div className={"wk-row" + (selected === note.path ? " on" : "")} data-testid="unfinished-row">
      <div className="wk-head">
        <button className="wk-main" onClick={() => onOpen(note.path)} title={note.path}>
          <span className="wk-title"><span className="dot" style={{ background: vault.schemas.resolve(note.type)?.color ?? typeColor(note.type) }} /> {note.title}</span>
          <span className="muted">{note.type} · {u.links === 0 ? "nothing links here" : u.links === 1 ? "1 note links here" : `${u.links} notes link here`}</span>
        </button>
        <div className="wk-actions"><button onClick={() => onWrite(note.path)} title="Open it in the Text view">Write</button></div>
      </div>
      <div className="wk-reasons">
        {u.reasons.map((r) => <span key={r.key} className="wk-reason"><span title={r.text}>{r.text}</span><button className="icon" onClick={() => mark(r.key)} title={back ? "List it again" : "Not needed: stop listing this note for it"} aria-label={`${back ? "Restore" : "Not needed"}: ${r.text}`}>{back ? "↺" : "×"}</button></span>)}
        {u.emptyHeadings.length > 0 && <span className="muted small" title={u.emptyHeadings.join("\n")}>{u.emptyHeadings.length} empty heading{u.emptyHeadings.length === 1 ? "" : "s"}</span>}
      </div>
    </div>
  );
}
