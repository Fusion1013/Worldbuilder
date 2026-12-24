// The card of a note on the timeline (HISTORY-UX.md §1.7): what the bar can't say, at once and in full.
import { useLayoutEffect, useRef, useState } from "react";
import { spanLength, splitNote, type HistoryIssue, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { spanLabel } from "../timeui.ts";

const names = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === "string" && x.trim() ? [/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/.exec(x)?.[1] ?? x] : []));

/** The first words of the text, without its title, headings, callouts and markup. */
export function firstLine(n: NoteRecord): string {
  const line = splitNote(n.text).body.split("\n").map((l) => l.trim()).find((l) => l && !/^(#|>|!\[|```|---|\||%%|<)/.test(l)) ?? "";
  const plain = line.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]|^[-+] /g, "");
  return plain.length > 160 ? plain.slice(0, 157).trimEnd() + "…" : plain;
}

export function HistoryCard({ vault, note, issues, at, box, parts, onEnter, onLeave, onChecks }: {
  vault: Vault; note: NoteRecord; issues?: HistoryIssue[]; at: { x: number; y: number; top: number }; box: HTMLElement | null; parts?: number;
  onEnter: () => void; onLeave: () => void; onChecks?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!, w = box?.clientWidth ?? 800, h = box?.clientHeight ?? 600;
    // under the note, or over it where there is no room
    setPos({ left: Math.max(4, Math.min(at.x + 8, w - el.offsetWidth - 4)), top: at.y + el.offsetHeight + 6 > h && at.top - el.offsetHeight - 4 > 0 ? at.top - el.offsetHeight - 4 : Math.min(at.y + 4, Math.max(0, h - el.offsetHeight - 4)) });
  }, [at, box, note]);
  const t = vault.time.noteTime(note), cals = vault.calendars, coarse = t.start && t.start.precision !== "day" && !t.end && t.history;
  const others = cals.list.filter((c) => c !== t.calendar && t.start);
  const long = t.start && t.end ? spanLength(cals, t.from, t.to, t.calendar) : "";
  const at2 = names(note.data.at), who = names(note.data.participants), of = names(note.data["part-of"]), text = firstLine(note);
  return (
    <div ref={ref} className="tl-card" data-testid="tl-card" style={{ left: pos?.left ?? at.x, top: pos?.top ?? at.y, visibility: pos ? "visible" : "hidden" }} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="tl-card-head"><span className="dot" style={{ background: colorOf(vault, note.type) }} /><b>{note.title}</b><span className="muted">{vault.schemas.resolve(note.type)?.name ?? note.type}</span></div>
      <div>{coarse ? "Sometime in " : ""}{spanLabel(vault, note)}{long && <span className="muted"> · {long}</span>}</div>
      {others.map((c) => <div key={c.id} className="muted small">{c.name}: {cals.format(t.start!.from, t.start!.precision, c)}{t.end ? ` – ${cals.format(t.end.from, t.end.precision, c)}` : ""}</div>)}
      {at2.length > 0 && <div><span className="muted">At</span> {at2.join(", ")}</div>}
      {who.length > 0 && <div><span className="muted">With</span> {who.slice(0, 6).join(", ")}{who.length > 6 ? ` and ${who.length - 6} more` : ""}</div>}
      {of.length > 0 && <div><span className="muted">Part of</span> {of.join(", ")}</div>}
      {!!parts && <div className="muted">{parts} part{parts === 1 ? "" : "s"}</div>}
      {text && <div className="tl-card-text">{text}</div>}
      {issues?.map((i, k) => <div key={k} className="tl-card-issue">⚠ {i.text}</div>)}
      {issues && onChecks && <button className="linkish" onClick={onChecks}>Show in Checks</button>}
    </div>
  );
}
