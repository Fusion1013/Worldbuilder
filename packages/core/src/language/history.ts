/** What happened to a language and when, for the timeline (LANGUAGES.md §13.6). */
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { stageOf } from "./evolve.ts";
import { familyTree, languageIndex } from "./languages.ts";

export interface LanguageMark { day: number; kind: "split" | "change" | "value"; text: string; /** The language that begins there. */ to?: VaultPath }
/** Languages that begin from it, its sound changes, and what changed in its note, in order. */
export function languageMarks(vault: Vault, lang: VaultPath): LanguageMark[] {
  const { byPath } = languageIndex(vault), info = byPath.get(lang), out: LanguageMark[] = [];
  if (!info) return out;
  for (const [p, l] of byPath) if (l.parent === lang) { const t = vault.time.noteTime(l.note); if (t.start) out.push({ day: t.start.from, kind: "split", text: `${l.note.title} begins`, to: p }); }
  const s = stageOf(vault, lang), t = vault.time.noteTime(info.note);
  // changes without a date are only guessed at, so they get no mark
  for (const x of s?.steps ?? []) if (x.at !== null && !x.guessed) out.push({ day: x.at, kind: "change", text: `${x.rule.text.replace(/^\[[^\]]*\]\s*/, "").replace(/\s*\/\/.*$/, "")}, ${vault.calendars.format(x.at, "year")}` });
  for (const c of vault.time.changesOf(info.note)) if (!t.start || c.day > t.start.to) { const v = Array.isArray(c.value) ? c.value.join(", ") : String(c.value); out.push({ day: c.day, kind: "value", text: `${c.key.split("@")[0]} → ${v.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")}, ${vault.calendars.format(c.day, c.precision)}` }); }
  return out.sort((a, b) => a.day - b.day);
}
/** Every language, family by family and each under the one it comes from: its place in a chart. */
export function languageOrder(vault: Vault): { path: VaultPath; family: VaultPath; depth: number }[] {
  const { familyColors } = languageIndex(vault);
  return [...familyColors.keys()].flatMap((family) => familyTree(vault, family).map(({ info, depth }) => ({ path: info.note.path, family, depth })));
}
