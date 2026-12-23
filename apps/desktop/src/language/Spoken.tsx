/** What is spoken at one place: the Languages section of Locality, and the editor for a place's `languages`. */
import { useEffect, useState } from "react";
import { languageIndex, parseSpeech, SPEECH_ROLES, splitEntry, type LanguageProfile, type SpeechRole, type SpeechSource, type Spoken, type Vault } from "@worldbuilder/core";
import { asLink, linkName, LinkPicker } from "../PropertyInputs.tsx";
import { ROLE_LABELS } from "./layerState.ts";

/** Who speaks what at a point, with where each line comes from. */
export function SpokenHere({ vault, profile, link, onHighlight, onOpen }: {
  vault: Vault; profile: LanguageProfile; link: (path: string) => React.ReactNode; onHighlight: (path: string | null) => void; onOpen: (path: string) => void;
}) {
  const { byPath } = languageIndex(vault);
  const title = (p: string) => vault.get(p)?.title ?? p;
  const from = (s: SpeechSource) => (s.kind === "place" ? title(s.note) : s.kind === "shape" ? "its drawn area" : s.kind === "official" ? `official ${s.clause}` : s.clause!);
  const line = (s: Spoken) => (
    <div key={s.lang + s.role} className="loc-found" data-testid="loc-language">
      <span><span className="lg-swatch" style={{ background: byPath.get(s.lang)?.color }} />{link(s.lang)}</span>
      <span className="muted">{s.share !== undefined && `${Math.round(s.weight)}%`}{s.role === "vernacular" && " vernacular"}</span>
      <span className="loc-src hl" title={`From ${title(s.source.note)} › ${s.source.key}${s.source.clause ? `: ${s.source.clause}` : ""}`}
        onMouseEnter={() => onHighlight(s.source.note)} onMouseLeave={() => onHighlight(null)} onClick={() => onOpen(s.source.note)}>ⓘ {from(s.source)}</span>
    </div>
  );
  return (
    <>
      {profile.native.length > 0 && (
        <>
          <div className="lg-bar" aria-hidden="true">{profile.native.map((s) => <span key={s.lang} style={{ width: `${s.weight}%`, background: byPath.get(s.lang)?.color }} />)}</div>
          {profile.native.map(line)}
          {profile.other >= 1 && <div className="muted small">Other or unknown: {Math.round(profile.other)}%</div>}
        </>
      )}
      {profile.roles.map((r) => <div key={r.role} className="loc-group"><div className="loc-group-name">{ROLE_LABELS[r.role]}</div>{r.spoken.map(line)}</div>)}
      {!profile.native.length && !profile.roles.length && <div className="muted">No language says it's spoken here. A language's <code>spoken-in</code> (a where-query) does, and so does a place's <code>languages</code>.</div>}
    </>
  );
}

const joinEntry = (link: string, share: string, roles: SpeechRole[]) => [link, share, roles.join(" ")].filter(Boolean).join(" ");

/** A place's `languages`: each with its share and what it is used for. */
export function SpokenInput({ vault, from, k, value, target, disabled, onSet, onDelete, onOpen }: {
  vault: Vault; from: string; k: string; value: unknown; target?: string[]; disabled?: boolean; onSet: (v: unknown) => void; onDelete: () => void; onOpen?: (path: string) => void;
}) {
  const list = (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(String);
  const put = (i: number, x: string | null) => { const next = list.flatMap((y, j) => (j === i ? (x === null ? [] : [x]) : [y])); if (next.length) onSet(next); else onDelete(); };
  return (
    <div className="lg-input">
      {list.map((raw, i) => {
        const e = splitEntry(raw), p = vault.resolve(linkName(raw)), n = p ? vault.get(p) : undefined, name = linkName(raw);
        const words = (e?.words ?? "").split(/[\s,]+/).filter(Boolean), roles = words.map((w) => w.toLowerCase()).filter((w): w is SpeechRole => (SPEECH_ROLES as readonly string[]).includes(w));
        const share = words.filter((w) => !roles.includes(w.toLowerCase() as SpeechRole)).join(" ");
        return (
          <div key={i} className={"lg-entry" + (n ? "" : " unresolved")} data-testid="place-language">
            <span className="lg-swatch" style={{ background: p ? languageIndex(vault).byPath.get(p)?.color : undefined }} />
            {n && onOpen ? <button className="chip-open" onClick={() => onOpen(n.path)} title={`Open ${n.title}`}>{name}</button> : <span title="No note with this name">{name}</span>}
            <ShareInput value={share} disabled={disabled || !e} label={`Share of ${name}`} bad={parseSpeech(vault, share).unknown.length > 0} onCommit={(s) => put(i, joinEntry(e!.link, s, roles))} />
            {roles.map((r) => <span key={r} className="link-chip">{r}{!disabled && <button className="x" aria-label={`${name} is not ${r}`} title="Remove" onClick={() => put(i, joinEntry(e!.link, share, roles.filter((x) => x !== r)))}>×</button>}</span>)}
            {!disabled && e && <select value="" aria-label={`Add what ${name} is used for`} title="What it is used for; native when nothing is said" onChange={(ev) => ev.target.value && put(i, joinEntry(e.link, share, [...roles, ev.target.value as SpeechRole]))}>
              <option value="">{roles.length ? "+" : "native"}</option>
              {SPEECH_ROLES.filter((r) => !roles.includes(r)).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>}
            {!disabled && <button className="icon" title={`Remove ${name}`} aria-label={`Remove ${name}`} onClick={() => put(i, null)}>×</button>}
          </div>
        );
      })}
      {!disabled && <LinkPicker vault={vault} from={from} target={target ?? ["language"]} value="" placeholder="add a language…" label={`Add to ${k}`} keepOnPick
        onPick={(t) => { const l = asLink(t); if (l && !list.some((x) => linkName(x).toLowerCase() === linkName(l).toLowerCase())) onSet([...list, l]); }} />}
    </div>
  );
}

function ShareInput({ value, disabled, label, bad, onCommit }: { value: string; disabled?: boolean; label: string; bad: boolean; onCommit: (s: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  // "70" means 70%
  const commit = () => { const t = draft.trim(), s = /^\d+(\.\d+)?$/.test(t) ? t + "%" : t; if (s !== value) onCommit(s); setDraft(s); };
  return <input className={"lg-share" + (bad ? " bad" : "")} value={draft} disabled={disabled} placeholder="share" aria-label={label} title="A percentage, or a word such as majority or minority" spellCheck={false}
    onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setDraft(value); }} />;
}
