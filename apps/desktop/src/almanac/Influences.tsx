/** Influences as shown on a day (Almanac) and on a note. */
import { useMemo } from "react";
import { activeInfluences, influencedNotes, influencesOn, nextWhen, type Cursor, type Influence, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { worldRange } from "../timeui.ts";

/** An effect is plain words; links in it open their note. */
function Effect({ vault, text, onOpen }: { vault: Vault; text: string; onOpen: (path: string) => void }) {
  return <>{text.split(/(\[\[[^\]\n]+\]\])/).map((s, i) => {
    const m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(s);
    if (!m) return s;
    const label = m[2] ?? m[1], p = vault.resolve(m[1].split("#")[0].trim());
    return p ? <button key={i} className="linkish" onClick={() => onOpen(p)}>{label}</button> : label;
  })}</>;
}

export function DayInfluences({ vault, version, day, onOpen }: { vault: Vault; version: number; day: number; onOpen: (path: string) => void }) {
  const list = useMemo(() => activeInfluences(vault, day).map((i) => ({ i, notes: influencedNotes(vault, i, day) })), [vault, version, day]);
  if (!list.length) return null;
  return (
    <div className="inf-day" data-testid="almanac-influences">
      <h4>Influences</h4>
      {list.map(({ i, notes }) => (
        <div key={i.at}>
          <b>{i.name}</b>{i.effect && <>: <Effect vault={vault} text={i.effect} onOpen={onOpen} /></>}
          {notes.length > 0 && (
            <details>
              <summary>{notes.length} note{notes.length === 1 ? "" : "s"}</summary>
              <ul>{notes.slice(0, 100).map((n) => <li key={n.path}><button className="linkish" onClick={() => onOpen(n.path)}><span className="dot" style={{ background: colorOf(vault, n.type) }} />{n.title}</button></li>)}{notes.length > 100 && <li className="muted">and {notes.length - 100} more; filter by <code>influenced</code></li>}</ul>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

/** Without `onJump` (players) it says only what holds now, not when the next time is. */
export function NoteInfluences({ vault, version, note, cursor, onOpen, onJump }: { vault: Vault; version: number; note: NoteRecord; cursor: Cursor; onOpen: (path: string) => void; onJump?: (day: number) => void }) {
  const day = cursor === null ? null : Math.floor(cursor);
  const from = day ?? Math.floor(vault.present() ?? worldRange(vault)[0]);
  const list = useMemo(() => influencesOn(vault, note, day).map((x) => ({ ...x, next: !onJump || x.active || !x.when.ok ? null : nextWhen(x.when, from) })), [vault, version, note, day, from, !onJump]);
  if (!list.length) return null;
  const line = (i: Influence, active: boolean, next: { from: number } | null) => (
    <div key={i.at} className="time-row">
      <b>{i.name}</b>
      {active ? <> · <span className="inf-now">now</span></> : !onJump ? null : next ? <> · <button className="linkish" title="Move the time cursor there" onClick={() => onJump(next.from)}>next on {vault.calendars.format(next.from)}</button></> : <span className="muted"> · not again</span>}
      {i.effect && <div><Effect vault={vault} text={i.effect} onOpen={onOpen} /></div>}
    </div>
  );
  return <section className="note-influences" data-testid="note-influences"><h3>Influences</h3>{list.map((x) => line(x.influence, x.active, x.next))}</section>;
}
