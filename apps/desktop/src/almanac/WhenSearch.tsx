/** "When is the next…?" (ALMANAC.md §6.2): ready-made choices fill in a condition, which can also be typed. */
import { useDeferredValue, useMemo, useState } from "react";
import { compileWhen, nextWhen, SEARCH_YEARS, whenChoices, whenWithin, type Cursor, type Occurrence, type Vault } from "@worldbuilder/core";
import { worldRange } from "../timeui.ts";

interface Props {
  vault: Vault;
  version: number;
  /** The time cursor's day. */
  now: number | null;
  onGo: (t: Cursor) => void;
  /** Make a repeating event of the condition. */
  onSave: (src: string) => void;
}
/** The first answer and the five after it. */
const ANSWERS = 6;

export function WhenSearch({ vault, version, now, onGo, onSave }: Props) {
  const choices = useMemo(() => whenChoices(vault), [vault, version]), within = useMemo(() => whenWithin(vault), [vault, version]);
  const start = () => now ?? Math.floor(vault.present() ?? worldRange(vault)[0]);
  const [base, setBase] = useState(choices[0]?.src ?? "");
  const [inside, setInside] = useState("");
  // the answers count from the day the search was made, so they stay put while they are clicked
  const [from, setFrom] = useState(start);
  const [dir, setDir] = useState<1 | -1>(1);
  const text = !inside ? base : !base.trim() ? inside : `${/\bor\b/i.test(base) ? `(${base})` : base} and ${inside}`;
  const src = useDeferredValue(text.trim());
  const found = useMemo(() => {
    if (!src) return null;
    const q = compileWhen(src, vault);
    if (!q.ok) return { error: q.error };
    const list: Occurrence[] = [];
    let ended = false;
    for (let t = from; list.length < ANSWERS;) {
      const r = nextWhen(q, t, dir);
      if (!r) { ended = true; break; }
      list.push(r);
      t = dir > 0 ? r.to : r.from;
    }
    return { list, ended };
  }, [src, vault, version, from, dir]);

  const change = (f: () => void) => { f(); setFrom(start()); setDir(1); };
  const go = (d: 1 | -1) => { setFrom(start()); setDir(d); };
  const cals = vault.calendars, year = cals.default.meanYear;
  const label = (o: Occurrence) => (o.to > o.from ? `${cals.format(o.from)} – ${cals.format(o.to)}` : cals.format(o.from));
  const far = (o: Occurrence) => {
    const n = Math.abs(o.from - from), long = n >= year * 1.5 ? `, about ${(n / year).toFixed(n < year * 10 ? 1 : 0)} years` : "";
    return `${n.toLocaleString("en-US")} day${n === 1 ? "" : "s"}${long} ${dir > 0 ? "after" : "before"} ${cals.format(from)}`;
  };
  const groups = [...new Set(choices.map((c) => c.group))];

  return (
    <div className="al-search" data-testid="when-search">
      <div className="al-search-row">
        <select aria-label="What" value={choices.some((c) => c.src === base) ? base : ""} onChange={(e) => change(() => setBase(e.target.value))}>
          <option value="" disabled>Your own condition</option>
          {groups.map((g) => <optgroup key={g} label={g}>{choices.filter((c) => c.group === g).map((c) => <option key={c.src} value={c.src}>{c.label}</option>)}</optgroup>)}
        </select>
        in <select aria-label="In" value={inside} onChange={(e) => change(() => setInside(e.target.value))}>
          <option value="">any time of year</option>
          {within.map((c) => <option key={c.src} value={c.src}>{c.label}</option>)}
        </select>
        <input aria-label="Condition" spellCheck={false} value={text} placeholder="season = winter and eclipse = total-lunar" onChange={(e) => change(() => { setBase(e.target.value); setInside(""); })} />
        <button aria-pressed={dir < 0} className={dir < 0 ? "on" : ""} onClick={() => go(-1)}>Previous</button>
        <button aria-pressed={dir > 0} className={dir > 0 ? "on" : ""} onClick={() => go(1)}>Next</button>
      </div>
      {found && "error" in found && <div className="query-error" role="alert">{found.error}</div>}
      {found && "list" in found && (
        <>
          {found.list!.length > 0 && <ol>{found.list!.map((o, i) => <li key={o.from}><button className={"linkish" + (now !== null && now >= o.from && now <= o.to ? " on" : "")} onClick={() => onGo(o.from)}>{label(o)}</button>{i === 0 && <span className="muted"> {far(o)}</span>}</li>)}</ol>}
          {found.ended && <div className="muted">{found.list!.length ? "No more" : "None"} within {SEARCH_YEARS.toLocaleString("en-US")} years.</div>}
          <div><button className="linkish" onClick={() => onSave(text.trim())}>Make this a repeating event</button></div>
        </>
      )}
    </div>
  );
}
