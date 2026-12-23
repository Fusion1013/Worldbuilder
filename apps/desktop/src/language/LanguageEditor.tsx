/** The language editor (LANGUAGES.md §5): what a language sounds like, how it is written, its grammar, its words, how they changed, what it is related to and what its names are. */
import { useMemo } from "react";
import {
  familyTree, languageDataMutations, languageFile, languageIndex, languageSounds, parentsOf,
  type Cursor, type LangSection, type LanguageData, type LanguageSounds, type Mutation, type Phonology, type Vault,
} from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import { EvolutionTab } from "./tabs/EvolutionTab.tsx";
import { GrammarTab } from "./tabs/GrammarTab.tsx";
import { LexiconTab } from "./tabs/LexiconTab.tsx";
import { NamesTab } from "./tabs/NamesTab.tsx";
import { OverviewTab } from "./tabs/OverviewTab.tsx";
import { RelationsTab } from "./tabs/RelationsTab.tsx";
import { SoundsTab } from "./tabs/SoundsTab.tsx";
import { WritingTab } from "./tabs/WritingTab.tsx";

export const TABS = { overview: "Overview", sounds: "Sounds", writing: "Writing", grammar: "Grammar", lexicon: "Lexicon", evolution: "Evolution", relations: "Relations", names: "Names" } as const;
export type LangTab = keyof typeof TABS;
export interface LanguageEditorPrefs { language?: string; tab?: LangTab; /** The word open in the lexicon. */ word?: string; /** The script open under Writing. */ script?: string }

export interface TabProps {
  vault: Vault; version: number; cursor: Cursor; path: string; title: string; sounds: LanguageSounds;
  /** Change parts of the language's file, as one undo step. */
  save: (label: string, change: LanguageData, also?: Mutation[]) => Promise<boolean>;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onOpen: (path: string) => void; onNew: (r: NewNoteRequest) => void; onTab: (t: LangTab) => void;
  /** The word open in the lexicon; one of another language opens that language. */
  word?: string; onWord: (id: string | undefined, lang?: string) => void;
  /** The script open under Writing; none shows the spelling. */
  script?: string; onScript: (script: string | undefined) => void;
}
export const EMPTY: Phonology = { inventory: [], classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" };

export function LanguageEditor({ vault, version, cursor, selected, prefs, onPrefs, run, onOpen, onNew, onError }: {
  vault: Vault; version: number; cursor: Cursor; selected: string | null; prefs: LanguageEditorPrefs; onPrefs: (p: LanguageEditorPrefs) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>; onOpen: (path: string) => void; onNew: (r: NewNoteRequest) => void; onError: (text: string) => void;
}) {
  const { byPath, familyColors } = languageIndex(vault);
  const path = [prefs.language, selected, [...byPath.keys()][0]].find((p) => p && byPath.has(p)), tab = prefs.tab ?? "overview";
  const sounds = useMemo(() => (path ? languageSounds(vault, path) : null), [vault, version, path]);
  if (!path || !sounds) return <div className="workbench"><div className="empty pad">No languages yet. Make one in the Languages panel, then give it sounds here.</div></div>;
  const info = byPath.get(path)!, title = info.note.title, file = languageFile(vault, path);
  const save = async (label: string, change: LanguageData, also: Mutation[] = []) => {
    const ms = languageDataMutations(vault, path, change);
    if (typeof ms === "string") { onError(`${title} can't be changed: ${ms}`); return false; }
    return run(`${label} (${title})`, [...ms, ...also]);
  };
  const Tab = { overview: OverviewTab, sounds: SoundsTab, writing: WritingTab, grammar: GrammarTab, lexicon: LexiconTab, evolution: EvolutionTab, relations: RelationsTab, names: NamesTab }[tab];
  return (
    <div className="workbench language-editor" data-testid="language-editor">
      <header>
        <span className="lg-swatch" style={{ background: info.color }} />
        <select value={path} aria-label="Language" onChange={(e) => onPrefs({ ...prefs, language: e.target.value, word: undefined, script: prefs.script && "*" })} data-testid="le-language">
          {[...familyColors.keys()].map((f) => <optgroup key={f} label={vault.get(f)?.title ?? f}>{familyTree(vault, f).map(({ info: l, depth }) => <option key={l.note.path} value={l.note.path}>{"\u2003".repeat(depth)}{l.note.title}</option>)}</optgroup>)}
        </select>
        <div className="seg" role="tablist" aria-label="Parts of the language">{(Object.keys(TABS) as LangTab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => onPrefs({ ...prefs, language: path, tab: t })} data-testid={`le-tab-${t}`}>{TABS[t]}</button>)}</div>
        <span className="spacer" />
        <button onClick={() => onOpen(path)}>Open note</button>
      </header>
      {file.errors.map((e) => <div key={e} className="banner error">{e}{file.raw ? "" : ". Nothing here is saved until that is put right."}</div>)}
      <div className="wk-body" key={path}><Tab {...{ vault, version, cursor, path, title, sounds, save, run, onOpen, onNew }} word={prefs.word} script={prefs.script} onScript={(script) => onPrefs({ ...prefs, language: path, tab: "writing", script })} onWord={(word, lang) => onPrefs({ ...prefs, language: lang ?? path, tab: "lexicon", word })} onTab={(t) => onPrefs({ ...prefs, language: path, tab: t })} /></div>
    </div>
  );
}

/** Says that a part is another language's, and offers a copy to change. */
export function Inherited({ p, part, what }: { p: TabProps; part: LangSection; what: string }) {
  const from = p.sounds.from[part];
  if (!from || from === p.path) return null;
  const dialect = parentsOf(p.vault, p.vault.get(p.path)!).includes(from) && "dialect-of" in p.vault.get(p.path)!.data;
  return <div className="banner info" data-testid="le-inherited"><span>{p.title} has the {what} of <button className="linkish" onClick={() => p.onOpen(from)}>{p.vault.get(from)?.title}</button>{dialect ? ", which it is a dialect of" : ", which it comes from"}.</span><button onClick={() => void p.save(`Own ${what}`, { [part]: p.sounds[part] })} data-testid={`le-own-${part}`}>Make its own copy to change</button></div>;
}
export const isOwn = (p: TabProps, part: LangSection) => !p.sounds.from[part] || p.sounds.from[part] === p.path;
