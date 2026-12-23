/**
 * Scripts (LANGUAGES.md §7.2): the letters of a writing system, drawn in `<note>.glyphs.json`, and texts
 * written with them. A letter says what it writes; the longest that fits is used, so `th`, a syllable or
 * a sign for a whole word are letters like any other.
 */
import type { Mutation } from "../mutations.ts";
import { STARTER_SCHEMAS, TYPES_FOLDER } from "../schema.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { xmlText } from "../xml.ts";
import { languageSounds, writeJson } from "./data.ts";
import { glossLine, type GlossToken } from "./gloss.ts";
import { languageIndex, linkedNote } from "./languages.ts";
import { lexicon, saidOf } from "./lexicon.ts";
import { mainSpelling, readSpelling, spell } from "./orthography.ts";
import { strokePath, type P2, type Stroke } from "./outline.ts";

/** Letters are drawn on a sheet 1000 high; they stand on the line at 800. */
export const GLYPH_TOP = 100, GLYPH_LINE = 800, GLYPH_SHEET = 1000;
export const DIRECTIONS = { ltr: "left to right", rtl: "right to left", ttb: "top to bottom", boustrophedon: "there and back" } as const;
export type Direction = keyof typeof DIRECTIONS;
export const PLACES_IN_WORD = { start: "at the start of a word", middle: "inside a word", end: "at the end of a word", alone: "on its own" } as const;
export type PlaceInWord = keyof typeof PLACES_IN_WORD;
export interface Glyph { name: string; /** What it stands for, in the spelling: `a`, `th`, `ka`. */ writes: string[]; width: number; strokes?: Stroke[]; /** A filled shape, as an SVG path. */ fill?: string; /** Only used there; elsewhere another letter that writes the same is. */ where?: PlaceInWord; /** A mark on the letter before it. */ over?: true }
export interface GlyphSet { /** How thick the pen is. */ pen: number; /** Between words. */ space: number; glyphs: Glyph[] }
export const EMPTY_GLYPHS: GlyphSet = { pen: 70, space: 400, glyphs: [] };
export const GLYPHS = "glyphs";

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, or: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : or);

/** `100,800 100,100` is a line; `~` in front bends it, `z` after it closes it. */
export const writeStroke = (s: Stroke): string => `${s.smooth ? "~ " : ""}${s.points.map((p) => p.map(Math.round).join(",")).join(" ")}${s.closed ? " z" : ""}`;
export function readStroke(text: string): Stroke | undefined {
  const t = text.trim(), points = [...t.matchAll(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/g)].map((m): P2 => [Number(m[1]), Number(m[2])]);
  return points.length && /^~?[\s\d.,-]*z?$/.test(t) ? { points, ...(t.startsWith("~") && { smooth: true as const }), ...(t.endsWith("z") && { closed: true as const }) } : undefined;
}
const PATH = /^[MLHVCSQTAZmlhvcsqtaz\d\s.,eE+-]*$/;

export interface ParsedGlyphs { set: GlyphSet; /** Null when the file can't be edited safely. */ raw: Raw | null; errors: string[] }
export function parseGlyphs(text: string | null): ParsedGlyphs {
  if (!text?.trim()) return { set: EMPTY_GLYPHS, raw: {}, errors: [] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { set: EMPTY_GLYPHS, raw: null, errors: [`the file can't be read: ${e instanceof Error ? e.message : String(e)}`] }; }
  if (!isObj(raw)) return { set: EMPTY_GLYPHS, raw: null, errors: ["the file should hold one { … }"] };
  if (typeof raw.format === "number" && raw.format > 1) return { set: EMPTY_GLYPHS, raw: null, errors: ["the file was made by a newer version of Worldbuilder"] };
  const errors: string[] = [], seen = new Set<string>(), glyphs = (Array.isArray(raw.glyphs) ? raw.glyphs : []).flatMap((x): Glyph[] => {
    if (!isObj(x) || typeof x.name !== "string" || !x.name.trim()) { errors.push("a letter without a name was left out"); return []; }
    const name = x.name.trim().replace(/\s+/g, "-");
    if (seen.has(name)) { errors.push(`there are two letters ${name}; only the first is read`); return []; }
    seen.add(name);
    const strokes = (Array.isArray(x.strokes) ? x.strokes : []).flatMap((s) => { const r = typeof s === "string" ? readStroke(s) : undefined; if (!r) errors.push(`a line of ${name} can't be read`); return r ?? []; }), fill = typeof x.fill === "string" && x.fill.trim() ? x.fill : undefined;
    if (fill && !PATH.test(fill)) errors.push(`the shape of ${name} can't be read`);
    return [{ name, writes: (Array.isArray(x.writes) ? x.writes : typeof x.writes === "string" ? [x.writes] : []).filter((w): w is string => typeof w === "string" && w !== "").map((w) => w.normalize("NFC")), width: num(x.width, 600, 0, 4000), ...(strokes.length && { strokes }), ...(fill && PATH.test(fill) && { fill }), ...(typeof x.where === "string" && x.where in PLACES_IN_WORD && { where: x.where as PlaceInWord }), ...(x.over === true && { over: true as const }) }];
  });
  return { set: { pen: num(raw.pen, EMPTY_GLYPHS.pen, 5, 300), space: num(raw.space, EMPTY_GLYPHS.space, 0, 2000), glyphs }, raw, errors };
}

const isGlyphFile = (p: VaultPath) => /\.glyphs\.json$/i.test(p);
const cache = new WeakMap<Vault, Map<VaultPath, { text: string; parsed: ParsedGlyphs }>>();
/** The letters of a script, and the file they are in. */
export function scriptFile(vault: Vault, script: VaultPath): { path?: VaultPath } & ParsedGlyphs {
  const v = vault.get(script)?.data[GLYPHS], said = typeof v === "string" && v.trim() ? v : undefined, path = said ? vault.resolveAsset(said) : undefined;
  if (!path || !isGlyphFile(path)) return { set: EMPTY_GLYPHS, raw: said ? null : {}, errors: said ? [path ? `${said} isn't a .glyphs.json file` : `there is no file ${said}`] : [] };
  const text = vault.fileText(path) ?? "";
  let m = cache.get(vault);
  if (!m) cache.set(vault, (m = new Map()));
  const c = m.get(path);
  if (c?.text === text) return { path, ...c.parsed };
  const parsed = parseGlyphs(text);
  m.set(path, { text, parsed });
  return { path, ...parsed };
}
/** Change a script's letters, making the file and its link when there is none. A text is why it can't. */
export function scriptMutations(vault: Vault, script: VaultPath, change: Partial<GlyphSet>): Mutation[] | string {
  const n = vault.get(script);
  if (!n) return "the note is gone";
  const f = scriptFile(vault, script);
  if (!f.raw) return f.errors[0] ?? "the file can't be read";
  const set = { ...f.set, ...change }, was = new Map((Array.isArray(f.raw.glyphs) ? f.raw.glyphs : []).flatMap((x) => (isObj(x) && typeof x.name === "string" ? [[x.name, x] as const] : [])));
  const glyphs = set.glyphs.map((g) => ({ ...was.get(g.name), name: g.name, writes: g.writes, width: Math.round(g.width), strokes: g.strokes?.length ? g.strokes.map(writeStroke) : undefined, fill: g.fill, where: g.where, over: g.over }));
  const text = writeJson({ format: 1, script: n.title, ...f.raw, pen: set.pen, space: set.space, glyphs }) + "\n";
  if (f.path) return [{ kind: "setText", path: f.path, text, baseText: vault.fileText(f.path) }];
  const base = script.replace(/\.md$/i, ""), free = (i: number): VaultPath => { const p = `${base}${i ? `-${i + 1}` : ""}.glyphs.json`; return vault.fileText(p) === null ? p : free(i + 1); }, path = free(0), name = path.split("/").pop()!;
  return [{ kind: "setText", path, text, baseText: null }, { kind: "setProperty", path: script, key: GLYPHS, value: `[[${vault.resolveAsset(name) ? path : name}]]` }];
}

// ---------------------------------------------------------------- which script

export const isScript = (vault: Vault, n: NoteRecord) => vault.schemas.isA(n.type, "script");
export const scriptsOf = (vault: Vault): NoteRecord[] => [...vault.notes.values()].filter((n) => isScript(vault, n)).sort((a, b) => a.title.localeCompare(b.title));
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
/** The scripts a language is written in at a date. */
export function languageScripts(vault: Vault, lang: VaultPath, t: number | null = null): VaultPath[] {
  const n = vault.get(lang);
  return n ? asList(vault.time.valueAt(n, "scripts", t)).flatMap((x) => { const p = linkedNote(vault, x), s = p && vault.get(p); return s && isScript(vault, s) ? [p] : []; }) : [];
}
/** The languages written in a script, now or once. */
export const languagesIn = (vault: Vault, script: VaultPath): VaultPath[] => [...languageIndex(vault).byPath].filter(([, { note }]) => Object.entries(note.data).some(([k, v]) => /^scripts(@|$)/.test(k) && asList(v).some((x) => linkedNote(vault, x) === script))).map(([p]) => p);
/** The script a text is in: its own, if it says one with letters. */
export function scriptOfText(vault: Vault, n: NoteRecord | undefined): VaultPath | undefined {
  const p = n && linkedNote(vault, n.data.script), s = p ? vault.get(p) : undefined;
  return s && isScript(vault, s) && scriptFile(vault, p!).set.glyphs.length ? p : undefined;
}
/** The first of a language's scripts that has letters. */
export const drawnScript = (vault: Vault, lang: VaultPath, t: number | null = null): VaultPath | undefined => languageScripts(vault, lang, t).find((p) => scriptFile(vault, p).set.glyphs.length > 0);
export const directionOf = (vault: Vault, script: VaultPath): Direction => { const d = vault.get(script)?.data.direction; return typeof d === "string" && d in DIRECTIONS ? (d as Direction) : "ltr"; };

// ---------------------------------------------------------------- writing

/** One letter of a written word, or text there is no letter for. */
export type ScriptPiece = { glyph: Glyph; text?: undefined } | { glyph?: undefined; text: string };
export interface Written { words: ScriptPiece[][]; /** What there is no letter for. */ missing: string[] }
const low = (s: string) => s.normalize("NFC").toLowerCase();
const finders = new WeakMap<GlyphSet, { by: Map<string, Glyph[]>; longest: number }>();
function finder(set: GlyphSet) {
  let f = finders.get(set);
  if (!f) { f = { by: new Map(), longest: 1 }; for (const g of set.glyphs) for (const w of g.writes) { const k = low(w), l = f.by.get(k); if (l) l.push(g); else f.by.set(k, [g]); f.longest = Math.max(f.longest, [...k].length); } finders.set(set, f); }
  return f;
}
/** One word in letters. */
export function writeWord(set: GlyphSet, word: string): ScriptPiece[] {
  const { by, longest } = finder(set), cs = [...low(word)], out: ScriptPiece[] = [];
  if (word === "…") return [{ text: word }];
  for (let i = 0; i < cs.length; ) {
    let took = 0;
    for (let n = Math.min(longest, cs.length - i); n > 0 && !took; n--) {
      // á is written as a when it has no letter of its own
      const s = cs.slice(i, i + n).join(""), all = by.get(s) ?? (n === 1 ? by.get(s.normalize("NFD").replace(/\p{M}/gu, "")) : undefined);
      if (!all) continue;
      const first = i === 0, last = i + n === cs.length, at: PlaceInWord = first && last ? "alone" : first ? "start" : last ? "end" : "middle";
      out.push({ glyph: all.find((g) => g.where === at) ?? all.find((g) => !g.where) ?? all[0] });
      took = n;
    }
    // punctuation without a sign of its own isn't written
    if (!took && !/^[\p{P}\p{M}]$/u.test(cs[i])) { const last = out[out.length - 1]; if (last?.text !== undefined) last.text += cs[i]; else out.push({ text: cs[i] }); }
    i += took || 1;
  }
  return out;
}
/** Words in letters. A letter that writes a space stands between them. */
export function writeText(set: GlyphSet, words: string[]): Written {
  const out = words.map((w) => writeWord(set, w)).filter((w) => w.length), gap = finder(set).by.get(" ")?.[0];
  return { words: gap ? out.map((w, i) => (i < out.length - 1 ? [...w, { glyph: gap }] : w)) : out, missing: [...new Set(out.flatMap((w) => w.flatMap((p) => (p.text !== undefined ? [...p.text] : []))))] };
}
/** How the words of a language go into a script: by the spelling made for it, from their sounds; else letter by letter from how they are written. */
function speller(vault: Vault, lang: VaultPath, script: VaultPath): (written: string, tok?: GlossToken) => string {
  const s = languageSounds(vault, lang), ph = s.phonology, o = s.orthographies.find((x) => x.script && linkedNote(vault, x.script.includes("[[") ? x.script : `[[${x.script}]]`) === script);
  if (!ph || !o) return (w) => w;
  const main = mainSpelling(ph, s.orthographies);
  return (w, tok) => {
    const e = tok?.pick && !tok.pick.cells.length && low(tok.pick.word.entry.form) === low(w) ? saidOf(s, tok.pick.word.entry)?.word : undefined, word = e ?? readSpelling(ph, main, w.replace(/[^\p{L}\p{M}\p{N}'’ʼ-]/gu, ""))?.word;
    return word ? spell(ph, o, word) : w;
  };
}
/** A text of a language in a script. */
export function writeIn(vault: Vault, lang: VaultPath | undefined, script: VaultPath, text: string, t: number | null = null): Written {
  const set = scriptFile(vault, script).set, words = (s: string) => s.split(/\s+/).filter(Boolean);
  if (!lang) return writeText(set, words(text));
  return writeTokens(vault, lang, script, glossLine(vault, lang, text, undefined, t));
}
/** The same for a sentence already read word by word. `hide`: words shown as "…". */
export function writeTokens(vault: Vault, lang: VaultPath, script: VaultPath, tokens: GlossToken[], hide: (t: GlossToken) => boolean = () => false): Written {
  const to = speller(vault, lang, script);
  // what stands around a word stays with it, for scripts with signs for that
  return writeText(scriptFile(vault, script).set, tokens.flatMap((t) => (hide(t) ? ["…"] : `${t.before.trim()}${t.text.split(/\s+/).map((w) => to(w, t)).join(" ")}${t.after.trim()}`.split(/\s+/)).filter(Boolean)));
}
/** What the words of a language need that a script has no letter for, the most needed first. */
export function lettersMissing(vault: Vault, lang: VaultPath, script: VaultPath): { text: string; count: number }[] {
  const set = scriptFile(vault, script).set, to = speller(vault, lang, script), n = new Map<string, number>();
  for (const w of lexicon(vault, lang)) if (w.entry.pos !== "aff") for (const part of w.entry.form.split(/\s+/)) for (const p of writeWord(set, to(part))) if (p.text !== undefined) for (const c of p.text) if (/[\p{L}\p{N}]/u.test(c)) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

// ---------------------------------------------------------------- on the page

export interface Placed { x: number; y: number; piece: ScriptPiece; /** Mirrored, on a line that runs back. */ flip?: boolean; w: number }
export interface Page { w: number; h: number; items: Placed[]; lines: number }
const advance = (set: GlyphSet, p: ScriptPiece, k: number) => (p.glyph ? p.glyph.width * k : [...p.text!].length * 550 * k);
/** Put words in lines. `length` is how long a line may be: across, or down for a script that goes down. */
export function layoutScript(set: GlyphSet, words: ScriptPiece[][], o: { size: number; length?: number; direction?: Direction; gap?: number }): Page {
  const k = o.size / GLYPH_SHEET, dir = o.direction ?? "ltr", down = dir === "ttb", high = o.size * (o.gap ?? 1.25), items: Placed[] = [], step = (p: ScriptPiece) => (p.glyph?.over ? 0 : down ? o.size * 0.92 : advance(set, p, k)), space = down ? o.size * 0.4 : set.space * k;
  const lines: { word: ScriptPiece[]; at: number }[][] = [[]], long = [0];
  for (const word of words) {
    const w = word.reduce((a, p) => a + step(p), 0), i = lines.length - 1, at = lines[i].length ? long[i] + space : 0;
    if (lines[i].length && o.length && at + w > o.length) { lines.push([{ word, at: 0 }]); long.push(w); } else { lines[i].push({ word, at }); long[i] = at + w; }
  }
  const across = Math.max(0, ...long), wide = down ? lines.length * high : across, tall = down ? across : (lines.length - 1) * high + o.size;
  lines.forEach((line, i) => {
    const back = dir === "rtl" || (dir === "boustrophedon" && i % 2 === 1), edge = dir === "rtl" || dir === "boustrophedon" ? Math.max(across, o.length && lines.length > 1 ? 0 : across) : across;
    for (const { word, at } of line) {
      let pos = at, last: { x: number; w: number } | undefined;
      for (const piece of word) {
        const w = advance(set, piece, k), n = step(piece);
        let x = down ? wide - (i + 1) * high + (high - w) / 2 : back ? edge - pos - w : pos;
        // a mark sits in the middle of the letter it belongs to
        if (piece.glyph?.over && last) x = last.x + (last.w - w) / 2; else last = { x, w };
        items.push({ x, y: down ? (piece.glyph?.over ? pos - o.size * 0.92 : pos) : i * high, piece, w, ...(dir === "boustrophedon" && back && { flip: true }) });
        pos += n;
      }
    }
  });
  return { w: wide, h: down ? tall + (tall ? o.size * 0.08 : 0) : tall, items, lines: words.length ? lines.length : 0 };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
/** One letter as SVG, on a sheet `width` by 1000. */
export function glyphSvg(g: Glyph, pen: number): string {
  const lines = (g.strokes ?? []).map(strokePath).join("");
  return `${g.fill ? `<path d="${g.fill}" fill="currentColor"/>` : ""}${lines ? `<path d="${lines}" fill="none" stroke="currentColor" stroke-width="${pen}" stroke-linecap="round" stroke-linejoin="round"/>` : ""}`;
}
/** Placed letters as SVG elements, in the colour of what is around them. */
export function pageSvg(set: GlyphSet, page: Page, size: number): string {
  const k = size / GLYPH_SHEET;
  return page.items.map(({ x, y, piece, flip, w }) => (piece.glyph
    ? `<g transform="translate(${r2(flip ? x + w : x)} ${r2(y)}) scale(${flip ? "-" : ""}${r2(k * 1000) / 1000} ${r2(k * 1000) / 1000})">${glyphSvg(piece.glyph, set.pen)}</g>`
    : `<text x="${r2(x)}" y="${r2(y + size * 0.8)}" font-size="${r2(size * 0.75)}" fill="currentColor" opacity="0.6">${xmlText(piece.text!)}</text>`)).join("");
}

// ---------------------------------------------------------------- blocks in notes

export interface ScriptBlock { script: VaultPath; lang?: VaultPath; set: GlyphSet; written: Written; direction: Direction; size: number; /** The words in letters one can read. */ text?: string }
const blockLines = (code: string): Record<string, string> => { const said: Record<string, string> = {}, rest: string[] = []; for (const l of code.split(/\r?\n/)) { const m = /^\s*(script|lang|text|letters|size|at)\s*:\s*(.*?)\s*$/i.exec(l); if (m) said[m[1].toLowerCase()] = m[2].replace(/^"(.*)"$/, "$1"); else if (l.trim()) rest.push(l.trim()); } if (rest.length) said.text = [said.text, ...rest].filter(Boolean).join(" "); return said; };
/** A `wb-script` block: `script`, `lang`, and the words; or `letters` by name, as players get them. */
export function scriptBlock(vault: Vault, note: VaultPath | undefined, code: string, hide?: (lang: VaultPath, t: GlossToken) => boolean): ScriptBlock | string {
  const said = blockLines(code), name = (s: string | undefined) => s?.replace(/^\[\[|(\|.*)?\]\]$/g, "").trim(), n = note ? vault.get(note) : undefined, langs = languageIndex(vault).byPath;
  const lang = said.lang ? linkedNote(vault, `[[${name(said.lang)}]]`) : n && langs.has(n.path) ? n.path : linkedNote(vault, n?.data.lang);
  if (said.lang && (!lang || !langs.has(lang))) return `There is no language ${name(said.lang)}`;
  const d = said.at ? vault.calendars.parse(said.at) : undefined, t = d && !("error" in d) ? d.from : null;
  const script = said.script ? linkedNote(vault, `[[${name(said.script)}]]`) : n && isScript(vault, n) ? n.path : scriptOfText(vault, n) ?? (lang && drawnScript(vault, lang, t));
  if (!script || !isScript(vault, vault.get(script)!)) return said.script ? `There is no script ${name(said.script)}` : "Say which script: script: Aldic runes";
  const set = scriptFile(vault, script).set;
  if (!set.glyphs.length) return `${vault.get(script)!.title} has no letters yet`;
  const base = { script, set, direction: directionOf(vault, script), size: Math.max(12, Math.min(200, Number(said.size) || 34)), ...(lang && { lang }) };
  if (said.letters !== undefined) return { ...base, written: readLetters(set, said.letters) };
  if (!said.text) return "Write the words on a line of their own";
  const tokens = lang ? glossLine(vault, lang, said.text, undefined, t) : undefined;
  return { ...base, text: said.text, written: tokens ? writeTokens(vault, lang!, script, tokens, hide && ((x) => hide(lang!, x))) : writeIn(vault, undefined, script, said.text, t) };
}
/** Words as the names of their letters, `a b / c`, for the players' copy, which has no language files. */
const letterNames = (w: Written): string => w.words.map((x) => x.map((p) => (p.glyph ? p.glyph.name : `?${p.text}`)).join(" ")).join(" / ");
const readLetters = (set: GlyphSet, text: string): Written => { const by = new Map(set.glyphs.map((g) => [g.name, g])), words = text.split(/\s+\/\s+/).map((w) => w.split(/\s+/).filter(Boolean).map((x): ScriptPiece => { const g = by.get(x); return g ? { glyph: g } : { text: x.replace(/^\?(?=.)/, "") }; })).filter((w) => w.length); return { words, missing: [] }; };
/** Words in a script, as a block players can see. */
export const lettersBlock = (vault: Vault, script: VaultPath, w: Written, size = 0): string => `\`\`\`wb-script\nscript: [[${vault.get(script)!.title}]]\n${size ? `size: ${size}\n` : ""}letters: ${letterNames(w)}\n\`\`\``;
/** The `wb-script` blocks of a note as players get them. */
export const redactScripts = (vault: Vault, note: VaultPath, body: string, hidden: (p: VaultPath) => boolean, no: (lang: VaultPath, t: GlossToken) => boolean): string => body.replace(/^([ \t]*)```wb-script[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm, (_all, _in: string, code: string) => { const b = scriptBlock(vault, note, code, no); return typeof b === "string" || hidden(b.script) || (b.lang && hidden(b.lang)) ? "" : lettersBlock(vault, b.script, b.written, b.size) + "\n"; });

// ---------------------------------------------------------------- making letters

/** The letters a language is written with, as a list to draw. Two that always write one sound go together: `th`. */
export function lettersOf(vault: Vault, lang: VaultPath): string[] {
  const s = languageSounds(vault, lang), ph = s.phonology, used = new Set<string>(), o = ph && mainSpelling(ph, s.orthographies);
  if (ph && o) for (const x of ph.inventory) { const w = low(spell(ph, o, [x.symbol])); if (w) used.add(w.normalize("NFD").replace(/\p{M}/gu, "") || w); }
  for (const w of lexicon(vault, lang)) for (const c of low(w.entry.form)) if (/\p{L}/u.test(c)) used.add(c.normalize("NFD").replace(/\p{M}/gu, "") || c);
  return [...used].sort((a, b) => a.localeCompare(b));
}
export const INVENTED = { angular: "cut in wood or stone", round: "written with a pen" } as const;
/** Letters made up from a few lines each, all different: a start to draw on from. */
export function inventGlyphs(letters: string[], style: keyof typeof INVENTED, rng: () => number): Glyph[] {
  const L = 130, R = 470, ys = [GLYPH_TOP, 275, 450, 625, GLYPH_LINE], pick = <T,>(xs: T[]): T => xs[Math.min(xs.length - 1, Math.floor(rng() * xs.length))], seen = new Set<string>();
  const angular = (): Stroke[] => {
    const two = rng() < 0.22, out: Stroke[] = [{ points: [[L, ys[4]], [L, ys[0]]] }], from = two ? [L, R] : [L];
    if (two) out.push({ points: [[R, ys[4]], [R, ys[0]]] });
    for (let i = rng() < 0.35 && !two ? 2 : 1, tries = 0; i > 0 && tries < 20; i--, tries++) { const x = pick(from), a = Math.floor(rng() * 5), slope = pick([-1, 1]), b = a + slope; if (b < 0 || b > 4) { i++; continue; } if (two) out.push({ points: [[L, ys[a]], [R, ys[b]]] }); else if (rng() < 0.4 && b + slope >= 0 && b + slope <= 4) out.push({ points: [[x, ys[a]], [R - 60, ys[b]], [x, ys[b + slope]]] }); else out.push({ points: [[x, ys[a]], [R - 60, ys[b]]] }); }
    return out;
  };
  const round = (): Stroke[] => {
    const xs = [100, 300, 500], n = 3 + Math.floor(rng() * 3), points: P2[] = [];
    for (let tries = 0; points.length < n && tries < 40; tries++) { const p: P2 = [pick(xs), pick([250, 440, 620, GLYPH_LINE])]; if (!points.some((q) => q[0] === p[0] && q[1] === p[1])) points.push(p); }
    const out: Stroke[] = [{ points, smooth: true }];
    if (rng() < 0.3) out.push({ points: [[pick(xs), GLYPH_TOP + 20]] }); else if (rng() < 0.35) { const x = pick(xs); out.push({ points: [[x, GLYPH_TOP], [x, 440]] }); }
    return out;
  };
  return letters.map((name) => {
    let strokes: Stroke[] = [];
    for (let i = 0; i < 60; i++) { strokes = style === "angular" ? angular() : round(); const key = strokes.map(writeStroke).sort().join("|"); if (!seen.has(key)) { seen.add(key); break; } }
    const right = Math.max(...strokes.flatMap((s) => s.points.map((p) => p[0])));
    return { name, writes: [name], width: right + (style === "angular" ? L : 110), strokes };
  });
}
/** A new script for a language, beside its note, with the type when the world has none. */
export function newScriptMutations(vault: Vault, lang: VaultPath, title: string, set: GlyphSet): { path: VaultPath; ms: Mutation[] } {
  const n = vault.get(lang)!, dir = n.folder ? n.folder + "/" : "", base = title.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || `${n.title} script`;
  let name = base;
  for (let i = 2; vault.get(`${dir}${name}.md`) || vault.resolve(name); i++) name = `${base} ${i}`;
  const file = `${name}.glyphs.json`, glyphs = set.glyphs.map((g) => ({ ...g, strokes: g.strokes?.map(writeStroke) }));
  return { path: `${dir}${name}.md`, ms: [
    ...(vault.schemas.has("script") ? [] : [{ kind: "create" as const, path: `${TYPES_FOLDER}/script.yaml`, text: STARTER_SCHEMAS.script }]),
    { kind: "create", path: `${dir}${file}`, text: writeJson({ format: 1, script: name, pen: set.pen, space: set.space, glyphs }) + "\n" },
    { kind: "create", path: `${dir}${name}.md`, text: `---\ntype: script\nkind: alphabet\ndirection: ltr\n${vault.isSecret(n) ? "secret: true\n" : ""}${GLYPHS}: "[[${file}]]"\n---\n# ${name}\n` },
    { kind: "setProperty", path: lang, key: "scripts", value: [...asList(n.data.scripts), `[[${name}]]`] },
  ] };
}
/** What is wrong with a script's letters, for its note's hints. */
export const scriptIssues = (vault: Vault, n: NoteRecord): { key: string; message: string }[] => (isScript(vault, n) && GLYPHS in n.data ? scriptFile(vault, n.path).errors.map((message) => ({ key: GLYPHS, message })) : []);
