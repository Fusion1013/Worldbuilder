/** 🎲 A name that fits the language spoken there (LANGUAGES.md §13.1), for any field that names a note. */
import { useMemo, useRef, useState } from "react";
import { languageIndex, languagesAt, languagesOf, linkedNote, makeNames, namingLanguages, styleFor, takenNames, type Cursor, type NamingLanguage, type Vault } from "@worldbuilder/core";
import { store } from "../workspace/prefs.ts";

export interface DicePlace { space: string; x: number; y: number }

/** Where the note will be, or what it says of itself: its home or region. */
function local(vault: Vault, cursor: Cursor, place?: DicePlace, note?: string | null, props?: Record<string, unknown>): { list: NamingLanguage[]; why: "here" | "near" | null; } {
  if (place) { const list = languagesAt(vault, { space: place.space, at: [place.x, place.y], t: cursor }); if (list.length) return { list, why: "here" }; }
  const n = note ? vault.get(note) : undefined, own = n ? languagesOf(vault, n, cursor) : [];
  if (own.length) return { list: own, why: "here" };
  for (const k of ["home", "region", "faction"]) { const p = linkedNote(vault, props?.[k]), list = p ? languagesOf(vault, vault.get(p)!, cursor) : []; if (list.length) return { list, why: "near" }; }
  return { list: [], why: null };
}

export function NameDice({ vault, version, cursor, type, place, note, props, onName, compact }: {
  vault: Vault; version: number; cursor: Cursor; type: string; place?: DicePlace; /** The note being named again. */ note?: string | null; props?: Record<string, unknown>;
  onName: (name: string) => void; /** Only the button and the language. */ compact?: boolean;
}) {
  const all = useMemo(() => namingLanguages(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const here = useMemo(() => local(vault, cursor, place, note, props), [vault, version, cursor, place?.space, place?.x, place?.y, note]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [chosen, setChosen] = useState<string | null>(null), [meaning, setMeaning] = useState<string | null>(null);
  const seed = useRef(Math.floor(Math.random() * 1e9));
  if (!all.length) return null;
  const title = (p: string) => vault.get(p)?.title ?? p, known = (p: string | null) => all.some((x) => x.lang === p);
  const last = store.get<string | null>("wb.nameLanguage", null);
  const lang = known(chosen) ? chosen! : here.list[0]?.lang ?? (known(last) ? last! : all[0].lang), sounds = all.find((x) => x.lang === lang)?.sounds ?? here.list.find((x) => x.lang === lang)!.sounds;
  const at = here.list.find((x) => x.lang === lang);
  const roll = () => {
    const style = styleFor(vault, sounds, type), [m] = style ? makeNames(sounds, style, { count: 1, seed: seed.current++, taken: takenNames(vault) }) : [];
    if (!m) { setMeaning(`${title(lang)}'s rules left no name to make`); return; }
    onName(m.name);
    setMeaning(m.meaning ?? null);
  };
  return (
    <span className="name-dice" data-testid="name-dice">
      <button type="button" onClick={roll} title={`Make a name in ${title(lang)}`} aria-label={`Make a name in ${title(lang)}`} data-testid="name-dice-roll">🎲</button>
      <select value={lang} aria-label="Language of the name" title="Language of the name" onChange={(e) => { setChosen(e.target.value); store.set("wb.nameLanguage", e.target.value); setMeaning(null); }} data-testid="name-dice-language">
        {here.list.length > 0 && <optgroup label={here.why === "here" ? "Spoken there" : "Spoken nearby"}>{here.list.map((x) => <option key={x.lang} value={x.lang}>{title(x.lang)}{x.share ? ` · ${Math.round(x.share)}%` : ""}</option>)}</optgroup>}
        <optgroup label={here.list.length ? "Other languages" : "Languages"}>{all.filter((x) => !here.list.some((h) => h.lang === x.lang)).map((x) => <option key={x.lang} value={x.lang}>{title(x.lang)}</option>)}</optgroup>
      </select>
      {!compact && <span className="muted small" aria-live="polite">{meaning ?? (at ? (at.share ? `${Math.round(at.share)}% ${here.why === "near" ? "there" : "here"} speak it` : `also used ${here.why === "near" ? "there" : "here"}`) : here.list.length ? "not spoken there" : languageIndex(vault).byPath.has(lang) && place ? "no language with sounds is spoken there" : "")}</span>}
    </span>
  );
}
