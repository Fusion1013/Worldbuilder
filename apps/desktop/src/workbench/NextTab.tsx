/** What to work on next: a few gaps as questions, answered on the card (WORKBENCH.md §5.5). */
import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import {
  ASK, askGap, cellKey, guessNote, HISTORY_KEY, ignoreLinkMutations, linkTarget, notNeededMutations, pickGaps, spokenName,
  type Gap, type Mutation, type NoteRecord, type Vault, type Wanted,
} from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { memberRequest } from "./CoverageTab.tsx";
import { FieldInput, inputFor, setMutations } from "./FieldsTab.tsx";
import { FoundValues } from "./Found.tsx";
import { RelinkDialog } from "./RelinkDialog.tsx";
import { wantedRequest } from "./WantedTab.tsx";
import type { WorkbenchPrefs, WorkbenchProps } from "./WorkbenchView.tsx";

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** What was asked, so the same questions are there after a visit to the Text view. Kept until the app closes or the day ends. */
interface Asked { day: string; count: number; shown: string[]; skip: Set<string> }
const asked = new WeakMap<Vault, Asked>();
const askedOf = (vault: Vault): Asked => {
  let a = asked.get(vault);
  if (!a || a.day !== today()) asked.set(vault, (a = { day: today(), count: ASK, shown: [], skip: new Set() }));
  return a;
};

/** `few`: this many and no more, without the introduction, as on the start page. */
export function NextTab(p: WorkbenchProps & { gaps: Gap[]; few?: number; set: (x: Partial<WorkbenchPrefs>) => void }) {
  const { gaps, vault, prefs } = p;
  const [, redraw] = useState(0);
  const [relink, setRelink] = useState<Wanted | null>(null);
  /** A question whose list is still being filled in: it stays until that's done, though it already has an answer. */
  const [held, setHeld] = useState<Gap | null>(null);
  const memory = askedOf(vault);
  const all = held && !gaps.some((g) => g.id === held.id) ? [...gaps, held] : gaps;
  const chosen = pickGaps(all, { day: memory.day, count: memory.count, shown: memory.shown, skip: memory.skip });
  memory.shown = chosen.map((g) => g.id);
  const picked = p.few ? chosen.slice(0, p.few) : chosen;

  /** After an answer by keyboard, go on in the question that takes its place. */
  const box = useRef<HTMLDivElement>(null);
  const go = useRef<{ at: number; id: string } | null>(null);
  useEffect(() => {
    const g = go.current;
    if (!g || picked[g.at]?.id === g.id) return;
    go.current = null;
    const card = box.current?.querySelectorAll<HTMLElement>(".wk-card")[Math.min(g.at, picked.length - 1)];
    (card?.querySelector<HTMLElement>(".wk-found button.primary, .wk-input input, .wk-input textarea, .wk-input select, .wk-actions button") ?? card)?.focus();
  });
  const another = (g: Gap) => {
    memory.skip.add(g.id);
    // once everything has been passed over, start again
    if (all.every((x) => memory.skip.has(x.id) || memory.shown.includes(x.id))) memory.skip = new Set([g.id]);
    redraw((k) => k + 1);
  };
  if (!picked.length) return <div className="empty" data-testid="wk-empty">{prefs.scoped && p.match ? "Nothing to ask about the notes that match the filter." : "Nothing to ask: no missing notes, no short ones many others link to, and no expected field is empty. Fields is where you say what's expected."}</div>;
  return (
    <div ref={box} data-testid="next">
      {!p.few && <p className="muted">A few things this world doesn't say yet. Tomorrow there are others.</p>}
      {picked.map((g, i) => <Card key={g.id} {...p} gap={g} onAnother={() => another(g)} onRelink={setRelink}
        onAnswered={() => { go.current = { at: i, id: g.id }; }} onHold={(on) => setHeld(on ? g : null)} />)}
      <div className="wk-actions">{!p.few && picked.length >= memory.count && all.length > picked.length && <button onClick={() => { memory.count += ASK; redraw((k) => k + 1); }} data-testid="next-more">More</button>}</div>
      {relink && <RelinkDialog vault={vault} version={p.version} run={p.run} wanted={relink} onClose={() => setRelink(null)} />}
    </div>
  );
}

type CardProps = WorkbenchProps & { gap: Gap; set: (x: Partial<WorkbenchPrefs>) => void; onAnother: () => void; onRelink: (w: Wanted) => void; onAnswered: () => void; onHold: (on: boolean) => void };

function Card({ gap: g, set: setPrefs, vault, version, run, onOpen, onWrite, onNewNote, onAnother, onRelink, onAnswered, onHold }: CardProps) {
  const note = g.about ? vault.get(g.about) : undefined;
  const text = useMemo(() => { const y = g.wanted ? guessNote(vault, g.wanted) : undefined; return askGap(vault, g, y?.sure ? y.type : undefined); }, [vault, version, g]);   // eslint-disable-line react-hooks/exhaustive-deps
  const input = note && g.field ? inputFor(vault, note, g.field.names) : null;
  const holding = useRef(false);
  const hold = (on: boolean) => { if (holding.current !== on) { holding.current = on; onHold(on); } };

  const set = (n: NoteRecord, v: unknown) => {
    const ms = setMutations(n, input!.key, v);
    if (!ms.length || JSON.stringify(n.data[input!.key]) === JSON.stringify(v)) return;
    if (input!.many) hold(true);
    void run(`Set ${input!.key} of ${n.title}`, ms);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLInputElement;
    if (e.key !== "Enter" || e.shiftKey || !t.matches(".wk-input input, .wk-input textarea, .wk-input select")) return;
    if (!input?.many) onAnswered();
    else if (!t.value.trim() && holding.current) { onAnswered(); hold(false); }   // Enter on the empty box: the list is done
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => { if (holding.current && document.hasFocus() && !e.currentTarget.contains(e.relatedTarget as Node | null)) hold(false); };

  const event = vault.schemas.has("event");
  const notNeeded = (): Mutation[] => {
    if (g.wanted) return ignoreLinkMutations(vault, g.wanted.target, true);
    const key = g.kind === "field" ? g.field!.names[0] : g.kind === "thin" ? "words" : g.kind === "coverage" ? cellKey(g.type!) : HISTORY_KEY;
    return notNeededMutations(note!, [key], true);
  };
  const meant = g.wanted ? `${g.wanted.name} needs no note` : `${note!.title} goes without ${g.kind === "field" ? g.field!.names.join(" or ") : g.kind === "thin" ? "more text" : g.kind === "coverage" ? cellKey(g.type!) : "more history"}`;
  const near = g.wanted?.near ? vault.get(g.wanted.near) : undefined;
  const first = g.wanted?.mentions[0];
  return (
    <div className="wk-card" tabIndex={-1} role="group" aria-label={text} onKeyDown={onKeyDown} onBlur={onBlur} data-kind={g.kind} data-testid="question">
      <h4>{text}</h4>
      {note
        ? <button className="linkish small" onClick={() => onOpen(note.path)} title={`Show ${note.path}`}><span className="dot" style={{ background: colorOf(vault, note.type) }} />{note.title}</button>
        : first && <button className="linkish small" onClick={() => (first.line ? onWrite(first.path, first.line) : onOpen(first.path))} title="Show where it's mentioned">In {vault.get(first.path)?.title}</button>}
      <span className="muted small">{note && g.kind !== "thin" && ` ${g.links === 0 ? "nothing links here" : g.links === 1 ? "1 note links here" : `${g.links} notes link here`}`}{g.wanted?.secretOnly && " · only in GM-only text"}</span>
      {note && g.field && <FoundValues vault={vault} note={note} names={g.field.names} onAccept={(plan) => { onAnswered(); void run(plan.label, plan.mutations); }} onLook={() => setPrefs({ tab: "text", textList: "facts", notNeeded: false })} />}
      {note && g.field && <FieldInput vault={vault} note={note} names={g.field.names} onOpen={onOpen} onSet={(v) => set(note, v)} />}
      {holding.current && <p className="muted small">Add more, or press Enter on the empty box to go on.</p>}
      <div className="wk-actions">
        {g.wanted && near && <button className="primary" onClick={() => onRelink(g.wanted!)}>Link to {linkTarget(vault, near.path)}…</button>}
        {g.wanted && <button className={near ? "" : "primary"} onClick={() => onNewNote(wantedRequest(vault, g.wanted!))} data-testid="next-create">Create…</button>}
        {g.kind === "thin" && <button className="primary" onClick={() => onWrite(note!.path)} data-testid="next-write">Write…</button>}
        {g.kind === "coverage" && <button className="primary" onClick={() => onNewNote(memberRequest(vault, g.type!, note!.path))} data-testid="next-create">Create…</button>}
        {g.kind === "history" && event && <button className="primary" onClick={() => onNewNote({ ...memberRequest(vault, "event", note!.path), what: `in ${spokenName(vault, note!)}, between ${g.years![0]} and ${g.years![1]}` })} data-testid="next-create">Create an event…</button>}
        <span className="spacer" />
        <button onClick={() => void run(meant, notNeeded())} disabled={!!g.wanted && vault.workbench.errors.length > 0} title={g.wanted ? "This name needs no note: leave it out of these lists" : "It's meant to be like this: that goes into the note, as not-needed"} data-testid="next-not-needed">Not needed</button>
        <button onClick={onAnother} title="Ask something else" data-testid="next-another">Another</button>
      </div>
    </div>
  );
}
