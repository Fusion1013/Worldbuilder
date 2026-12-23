/** What was spoken at a place over time, how to say something there, what the place is called, and the editor for a place's `names`. */
import { useMemo, useState } from "react";
import { languageHistory, languageIndex, placeNames, sayHere, splitEntry, themeChoices, type Cursor, type LanguageProfile, type NameLine, type Pt, type Vault } from "@worldbuilder/core";
import { asLink, linkName, LinkPicker } from "../PropertyInputs.tsx";
import { TextField } from "./fields.tsx";
import { ROLE_LABELS } from "./layerState.ts";

export function PlaceLanguages({ vault, version, space, at, note, cursor, profile, onCursor }: {
  vault: Vault; version: number; space: string; at: Pt; note?: string; cursor: Cursor; profile: LanguageProfile; onCursor: (t: Cursor) => void;
}) {
  const { byPath } = languageIndex(vault), title = (p: string) => vault.get(p)?.title ?? p, year = (d: number) => vault.calendars.format(d, "year");
  const eras = useMemo(() => languageHistory(vault, space, at, note), [vault, version, space, at[0], at[1], note]);   // eslint-disable-line react-hooks/exhaustive-deps
  const n = note ? vault.get(note) : undefined, names = n && vault.schemas.isA(n.type, "place") ? placeNames(vault, n, cursor) : null;
  const span = eras.length ? Math.max(1, eras.at(-1)!.to - eras[0].from) : 1;
  const words = useMemo(() => themeChoices(vault, null).words, [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [meaning, setMeaning] = useState("");
  const said = meaning.trim() ? sayHere(vault, profile, meaning, cursor) : [];
  const name = (x: NameLine) => <>{x.name}{x.lang && <span className="muted"> {title(x.lang)}</span>}</>;
  return (
    <>
      {eras.length > 1 && <div className="loc-group"><div className="loc-group-name">Over time</div>
        <div className="lg-strip" data-testid="language-history">{eras.map((e) => {
          let up = 0;
          const what = [e.native.map((s) => `${title(s.lang)} ${Math.round(s.weight)}%`).join(", "), ...e.roles.map((r) => `${ROLE_LABELS[r.role].toLowerCase()}: ${r.spoken.map((s) => title(s.lang)).join(", ")}`)].filter(Boolean).join("; ") || "nothing known";
          return <button key={e.from} className={cursor !== null && cursor >= e.from && cursor < e.to ? "on" : ""} style={{ flexGrow: Math.max((e.to - e.from) / span, 0.02) }} title={`${year(e.from)} to ${year(e.to)}: ${what}`} aria-label={`From ${year(e.from)}: ${what}`} onClick={() => onCursor(e.from)}>
            {e.native.map((s) => { const y = up; up += s.weight; return <span key={s.lang} style={{ bottom: `${y}%`, height: `${s.weight}%`, background: byPath.get(s.lang)?.color }} />; })}
          </button>;
        })}</div>
        <div className="lg-strip-ends muted small"><span>{year(eras[0].from)}</span><span>{year(eras.at(-1)!.to)}</span></div>
      </div>}
      {words.length > 0 && profile.native.length + profile.roles.length > 0 && <div className="loc-group"><div className="loc-group-name">How to say it here</div>
        <input list="lg-say-words" value={meaning} placeholder="bread, stone…" aria-label="A meaning to say here" spellCheck={false} data-testid="say-here" onChange={(e) => setMeaning(e.target.value)} />
        <datalist id="lg-say-words">{words.map((w) => <option key={w} value={w} />)}</datalist>
        {said.map((x) => <div key={x.lang} className="loc-found" data-testid="said-here"><span><span className="lg-swatch" style={{ background: byPath.get(x.lang)?.color }} />{title(x.lang)}</span><span>{x.words.length ? x.words.slice(0, 3).map((w) => w.form).join(", ") : <span className="muted">no word known</span>}</span></div>)}
      </div>}
      {names && (names.past.length > 1 || names.others.length > 0 || names.meaning) && <div className="loc-group" data-testid="place-names"><div className="loc-group-name">Its name</div>
        {names.meaning && <div className="muted small">Means “{names.meaning}”</div>}
        {names.past.length > 1 && names.past.map((x) => <div key={x.from} className="loc-found"><span>{name(x)}</span><span className="muted">from {year(x.from!)}</span></div>)}
        {names.others.map((x) => <div key={x.lang} className="loc-found"><span>{name(x)}</span></div>)}
      </div>}
    </>
  );
}

/** A place's `names`: what speakers of other languages call it. */
export function NamesInput({ vault, from, k, value, target, disabled, onSet, onDelete, onOpen }: {
  vault: Vault; from: string; k: string; value: unknown; target?: string[]; disabled?: boolean; onSet: (v: unknown) => void; onDelete: () => void; onOpen?: (path: string) => void;
}) {
  const list = (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(String);
  const put = (i: number, x: string | null) => { const next = list.flatMap((y, j) => (j === i ? (x === null ? [] : [x]) : [y])); if (next.length) onSet(next); else onDelete(); };
  return (
    <div className="lg-input">
      {list.map((raw, i) => {
        const e = splitEntry(raw), p = e ? vault.resolve(linkName(raw)) : undefined, name = e ? linkName(raw) : raw;
        return (
          <div key={i} className={"lg-entry" + (p ? "" : " unresolved")} data-testid="place-name">
            <span className="lg-swatch" style={{ background: p ? languageIndex(vault).byPath.get(p)?.color : undefined }} />
            {p && onOpen ? <button className="chip-open" onClick={() => onOpen(p)} title={`Open ${name}`}>{name}</button> : <span title="No language with this name">{name}</span>}
            {e && (disabled ? <span>{e.words}</span> : <TextField className="lg-name" label={`Its name in ${name}`} placeholder="its name" value={e.words} onSave={(v) => put(i, [e.link, v.trim()].filter(Boolean).join(" "))} />)}
            {!disabled && <button className="icon" title={`Remove the ${name} name`} aria-label={`Remove the ${name} name`} onClick={() => put(i, null)}>×</button>}
          </div>
        );
      })}
      {!disabled && <LinkPicker vault={vault} from={from} target={target ?? ["language"]} value="" placeholder="add a language…" label={`Add to ${k}`} keepOnPick
        onPick={(t) => { const l = asLink(t); if (l && !list.some((x) => linkName(x).toLowerCase() === linkName(l).toLowerCase())) onSet([...list, l]); }} />}
    </div>
  );
}
