/** The Languages layer's atlas options (LANGUAGES.md §12.3–12.6): what to compare, the lines and arcs, and whose place names are shown. */
import { useState } from "react";
import { languageIndex, plainChange, themeChoices, themeKey, themeLabel, type AtlasTheme, type Cursor, type ThemeChoices, type Vault } from "@worldbuilder/core";
import type { LanguagesLayerState } from "./layerState.ts";

type Kind = AtlasTheme["kind"];
const KINDS: { id: Kind; label: string; has: (c: ThemeChoices) => boolean }[] = [
  { id: "word", label: "the word for…", has: (c) => c.words.length > 0 },
  { id: "sound", label: "a sound", has: (c) => c.sounds.length > 0 },
  { id: "grammar", label: "grammar", has: (c) => c.grammar.length > 0 },
  { id: "change", label: "a sound change", has: (c) => c.changes.length > 0 },
  { id: "follow", label: "who follows…", has: (c) => c.langs.length > 1 },
];

/** The first thing there is to show of a kind. */
const first = (vault: Vault, k: Kind, c: ThemeChoices): AtlasTheme =>
  k === "word" ? { kind: k, of: ["water", "stone", "bread"].find((m) => c.words.includes(m)) ?? c.words[0] } : k === "sound" ? { kind: k, of: c.sounds[0] } : k === "grammar" ? { kind: k, of: c.grammar[0].of } : k === "change" ? { kind: k, ...pick(c.changes[0]) } : { kind: k, of: c.langs.find((l) => vault.get(l)?.data.status === "living") ?? c.langs[0] };
const pick = (x: { lang: string; of: string }) => ({ lang: x.lang, of: x.of });

export function AtlasOptions({ vault, state, cursor, set }: { vault: Vault; state: LanguagesLayerState; cursor: Cursor; set: (x: Partial<LanguagesLayerState>) => void }) {
  const c = themeChoices(vault, cursor), theme = vault.player && state.theme?.kind !== "follow" ? null : state.theme, title = (p: string) => vault.get(p)?.title ?? p;
  const show = (t: AtlasTheme | null) => set({ theme: t, only: null, ...(t && { on: true }) });
  const kept = !!theme && state.lines.some((x) => themeKey(x) === themeKey(theme));
  return (
    <>
      <hr />
      <label className="pick-row">Compare <select value={theme?.kind ?? ""} aria-label="Compare languages by" data-testid="atlas-kind" onChange={(e) => show(e.target.value ? first(vault, e.target.value as Kind, c) : null)}>
        <option value="">nothing</option>
        {KINDS.filter((k) => k.has(c) || (theme?.kind === k.id && !vault.player)).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
      </select></label>
      {theme && <div className="pick-row">
        {theme.kind === "word" ? <WordBox value={theme.of} words={c.words} onPick={(of) => show({ kind: "word", of })} />
          : theme.kind === "change" ? <select value={themeKey(theme)} aria-label="Which change" data-testid="atlas-of" onChange={(e) => { const x = c.changes.find((y) => themeKey({ kind: "change", ...pick(y) }) === e.target.value); if (x) show({ kind: "change", ...pick(x) }); }}>
            {!c.changes.some((y) => themeKey({ kind: "change", ...pick(y) }) === themeKey(theme)) && <option value={themeKey(theme)}>{themeLabel(vault, theme)}: gone</option>}
            {[...new Set(c.changes.map((x) => x.lang))].map((l) => <optgroup key={l} label={title(l)}>{c.changes.filter((x) => x.lang === l).map((x) => <option key={x.of} value={themeKey({ kind: "change", ...pick(x) })}>{plainChange(x.of)}{x.at === null ? "" : ` (${vault.calendars.format(x.at, "year")})`}</option>)}</optgroup>)}
          </select>
          : <select value={theme.of} aria-label="Which one" data-testid="atlas-of" onChange={(e) => show({ kind: theme.kind, of: e.target.value } as AtlasTheme)}>
            {(theme.kind === "sound" ? c.sounds.map((s) => [s, `/${s}/`]) : theme.kind === "grammar" ? c.grammar.map((g) => [g.of, g.label]) : c.langs.map((l) => [l, title(l)])).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>}
        <button disabled={kept} title="Keep a line where this changes, and compare something else over it. Where several lines run together the divide is a deep one." data-testid="atlas-keep" onClick={() => set({ lines: [...state.lines, theme], on: true })}>{kept ? "Line kept" : "Keep as line"}</button>
      </div>}
      {state.lines.map((x) => <div key={themeKey(x)} className="pick-row" data-testid="atlas-line">Line: {themeLabel(vault, x)}<button className="icon" aria-label={`Remove the line for ${themeLabel(vault, x)}`} title="Remove" onClick={() => set({ lines: state.lines.filter((y) => y !== x) })}>×</button></div>)}
      <label className="pick-row">Arrows <select value={state.arcs} aria-label="Arrows between languages" data-testid="atlas-arcs" onChange={(e) => set({ arcs: e.target.value as LanguagesLayerState["arcs"], ...(e.target.value !== "none" && { on: true }) })}>
        <option value="none">none</option><option value="family">where each came from</option><option value="borrowing">who borrowed from whom</option>
      </select></label>
      <hr />
      <label className="pick-row">Place names <select value={state.names} aria-label="Place names" data-testid="atlas-names" onChange={(e) => set({ names: e.target.value })}>
        <option value="title">as their notes are called</option><option value="local">as said there at the time</option>
        <optgroup label="In one language">{[...languageIndex(vault).byPath.values()].map((l) => <option key={l.note.path} value={l.note.path}>in {l.note.title}</option>)}</optgroup>
      </select></label>
      {state.names !== "title" && state.names !== "local" && <label className="pick-row" title="Places it has no name of its own for are said with the sounds it has"><input type="checkbox" checked={state.fit} data-testid="atlas-fit" onChange={(e) => set({ fit: e.target.checked })} /> Fit the others to its sounds</label>}
    </>
  );
}

function WordBox({ value, words, onPick }: { value: string; words: string[]; onPick: (w: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const put = (x: string) => { const w = x.trim().toLowerCase(); if (w && w !== value) onPick(w); };
  return <>
    <input list="atlas-words" value={draft ?? value} aria-label="Meaning" spellCheck={false} data-testid="atlas-word" onFocus={(e) => e.target.select()}
      onChange={(e) => { setDraft(e.target.value); if (words.includes(e.target.value)) put(e.target.value); }} onBlur={() => { if (draft !== null) put(draft); setDraft(null); }} onKeyDown={(e) => { if (e.key === "Enter") put(e.currentTarget.value); }} />
    <datalist id="atlas-words">{words.map((w) => <option key={w} value={w} />)}</datalist>
  </>;
}
