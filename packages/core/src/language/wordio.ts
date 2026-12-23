/** Words in and out (LANGUAGES.md §9.2, §15): one line each, spreadsheets, a readable dictionary, and `wb-lexicon` blocks in notes. */
import { entryAt } from "./evolve.ts";
import { setProperty } from "../frontmatter.ts";
import { csvCell } from "./csv.ts";
import type { Mutation } from "../mutations.ts";
import type { Cursor } from "../time.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { guessFields } from "./concepts.ts";
import { cleanIpa } from "./ipa.ts";
import { languageSounds } from "./data.ts";
import { heardKey } from "./inline.ts";
import { languageIndex, linkedNote } from "./languages.ts";
import { byForm, etymologyText, fieldsOf, findWord, refWord, fold, lexicon, parseEtymology, partOfSpeech, PARTS_OF_SPEECH, plainGloss, saidOf, searchWords, wordAt, type Entry, type Sense, type Word } from "./lexicon.ts";

/** A word read from text, before it has an id. */
export interface Draft extends Omit<Entry, "id" | "etymon"> { etymology?: string }

const clean = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").trim();
const FIELD = /\s*\[([^\]]+)\]|\s*#([\p{L}\p{N}_/-]+)/gu;
/** "bread [food]; loaf" as senses. */
function senses(text: string): Sense[] {
  return text.split(/\s*;\s*/).flatMap((part) => {
    const fields: string[] = [];
    let gloss = part.replace(FIELD, (_, a?: string, b?: string) => { fields.push(...(a ?? b!).split(",").map((x) => x.trim().replace(/_/g, " ")).filter(Boolean)); return ""; }).trim(), definition: string | undefined;
    if (!gloss && !fields.length) return [];
    // a long one says its meaning first, then explains it
    const cut = gloss.length > 48 ? /^(.{2,48}?)(?:[.:]\s+|\s+[–—]\s+)(.+)$/.exec(gloss) : null;
    if (cut) { gloss = cut[1]; definition = cut[2]; }
    const f = fields.length ? fields : guessFields(gloss);
    return [{ gloss, ...(definition && { definition }), ...(f.length && { fields: f }) }];
  });
}

/**
 * One word as a line: `hlaf n. bread; loaf`, `láfa /ˈlaːfa/ n. sea [sea] < Proto-Erathic lapa @0710`,
 * or as lists in notes have it, `- Nahr - Ocean`. A text says why it isn't one.
 */
export function parseWordLine(line: string, pos?: string): Draft | string {
  let t = clean(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")), ipa: string | undefined, attested: string | undefined, etymology: string | undefined;
  if (!t) return "The line is empty";
  t = t.replace(/\s\/([^/]+)\/(?=\s|$)/, (_, x: string) => { ipa = cleanIpa(x.trim().replace(/(^|[.\s])'/g, "$1ˈ")); return ""; });
  t = t.replace(/\s+@\s*([^\s<]+)\s*(?=<|$)/, (_, x: string) => { attested = x; return " "; }).trim();
  t = t.replace(/\s*(?:<|←)\s*(.+)$/, (_, x: string) => { etymology = /^(loan|calque|from|coined|unknown|sound|inherited)\b/i.test(x) || /\+/.test(x) ? x.trim() : `from ${x.trim()}`; return ""; });
  const sep = /^(.*?\S)\s*(?:\t|\s[-–—=]\s|=|:\s)\s*(.*)$/.exec(t);
  let forms: string, rest: string;
  if (sep) [, forms, rest] = sep;
  else { const m = /^("([^"]+)"|\S+)\s*(.*)$/.exec(t)!; forms = m[2] ?? m[1]; rest = m[3]; }
  // the part of speech stands after the word or before its meaning: "n.", "(noun)", "n"
  const take = (s: string, end: boolean) => { const m = (end ? /^(.*\S)\s+\(?([\p{L}]+)\.?\)?$/u : /^\(?([\p{L}]+)(\.|\))?\s*(.*)$/u).exec(s); if (!m) return s; const code = partOfSpeech(end ? m[2] : m[1]); const sure = end ? /[.)]$/.test(s) : !!m[2] || (!sep && !!m[3] && m[1] !== "a" && m[1].length < 5); if (!code || !sure) return s; pos = code; return end ? m[1] : m[3]; };
  forms = take(forms, true);
  rest = take(rest.trim(), false);
  const all = forms.split(/\s*[,/]\s*/).map((x) => x.trim().normalize("NFC")).filter(Boolean);
  if (!all.length || !/[\p{L}\p{N}]/u.test(all[0])) return "There is no word on the line";
  const [form, ...variants] = all;
  if (!pos && form.length > 1 && /^-|-$/.test(form)) pos = "aff";
  return { form, ...(variants.length && { variants }), ...(ipa && { ipa }), ...(pos && { pos }), senses: senses(rest), ...(etymology && { etymology }), ...(attested && { attested }) };
}

export interface LineRead { line: number; text: string; draft?: Draft; problem?: string }
/** A list of words. Headings such as "Nouns" say what the words under them are. With `loose`, other text is passed over. */
export function parseWordList(text: string, loose = false): LineRead[] {
  let pos: string | undefined, code = false;
  return text.split(/\r?\n/).flatMap((l, i): LineRead[] => {
    if (/^\s*(```|~~~)/.test(l)) { code = !code; return []; }
    const h = /^#+\s+(.*?)\s*$/.exec(l);
    if (h) { pos = partOfSpeech(h[1]); return []; }
    if (code || !l.trim() || /^\s*(?:\/\/|\||>)/.test(l)) return [];
    // in a note only `- word - meaning` is a word; the rest is prose
    if (loose && !/^\s*[-*+]\s+\S.*?(\s[-–—=]\s|:\s)\s*\S/.test(l)) return [];
    const d = parseWordLine(l, pos);
    if (loose && typeof d !== "string" && (d.form.split(/\s+/).length > (/^[^:]*\s[-–—=]\s/.test(l.replace(/^\s*[-*+]\s/, "")) ? 3 : 1) || !d.senses.length)) return [];
    // `Chto? - "What?"` is a word; a whole question is an example
    if (loose && typeof d !== "string" && /[?!.]$/.test(d.form)) { if (/\s/.test(d.form)) return []; d.form = d.form.replace(/[?!.]+$/, ""); }
    if (loose && typeof d !== "string") for (const s of d.senses) s.gloss = s.gloss.replace(/^["“](.*?)[?!.]?["”]$/, "$1");
    return [typeof d === "string" ? { line: i, text: l, problem: d } : { line: i, text: l, draft: d }];
  });
}

// ---------------------------------------------------------------- spreadsheets

export const COLUMNS = { form: "word", variants: "other spellings", ipa: "sounds", pos: "part of speech", class: "class", gloss: "meaning", definition: "explanation", fields: "about", register: "register", etymology: "origin", attested: "first used", obsolete: "last used", tags: "tags", notes: "notes", secret: "secret", id: "id" } as const;
export type Column = keyof typeof COLUMNS;
const HEADS: Record<Column, string[]> = {
  form: ["form", "word", "headword", "lemma", "lexeme", "conword", "entry", "local word", "native"], variants: ["variants", "variant", "spellings", "alternative"], ipa: ["ipa", "pronunciation", "sounds", "phonetic", "phonemic"], pos: ["pos", "part of speech", "speech", "type", "category", "wordclass"], class: ["class", "inflection", "declension", "conjugation"],
  gloss: ["gloss", "meaning", "english", "translation", "local language", "sense", "means"], definition: ["definition", "explanation", "description"], fields: ["fields", "field", "about", "semantic field", "topic", "domain"], register: ["register", "usage"], etymology: ["etymology", "origin", "from", "source"],
  attested: ["attested", "first used", "since", "date"], obsolete: ["obsolete", "last used", "until"], tags: ["tags", "tag"], notes: ["notes", "note", "comment", "comments"], secret: ["secret"], id: ["id"],
};

/** The rows of a CSV or TSV: the separator is the one its first line uses most. */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, ""), first = src.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, ""), sep = ["\t", ";", ","].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const end = () => { row.push(cell); cell = ""; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === sep) end();
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; end(); rows.push(row); row = []; }
    else cell += c;
  }
  if (cell || row.length) { end(); rows.push(row); }
  // a cell that would run as a formula is written '-werd
  return rows.map((r) => r.map((x) => x.trim().replace(/^'(?=[=+\-@])/, ""))).filter((r) => r.some(Boolean));
}
/** What each column is, by its heading. Without a heading that names a word, the first two are the word and its meaning. */
export function guessColumns(rows: string[][]): { columns: (Column | "")[]; head: boolean } {
  const used = new Set<Column>(), head = (rows[0] ?? []).map((h) => { const t = fold(h).replace(/[_-]/g, " "), k = (Object.keys(HEADS) as Column[]).find((c) => !used.has(c) && (HEADS[c].includes(t) || COLUMNS[c] === t)); if (k) used.add(k); return k ?? ""; });
  if (used.has("form")) return { columns: head, head: true };
  // "Aldic, English": a heading with the meaning in it, so the word is the first other column
  if (used.has("gloss")) { const i = head.indexOf(""); if (i >= 0) return { columns: head.map((x, j) => (j === i ? "form" : x)), head: true }; }
  return { columns: (rows[0] ?? []).map((_, i) => (i === 0 ? "form" : i === 1 ? "gloss" : "")), head: false };
}
const several = (s: string) => s.split(/\s*[;,]\s*/).filter(Boolean);
export function readTable(rows: string[][], columns: (Column | "")[], head: boolean): LineRead[] {
  return rows.slice(head ? 1 : 0).map((r, i) => {
    const at = (c: Column) => { const k = columns.indexOf(c); return (k >= 0 && r[k]?.trim()) || undefined; }, line = i + (head ? 1 : 0), text = r.join(", "), form = at("form")?.normalize("NFC");
    if (!form) return { line, text, problem: "There is no word in the row" };
    const glosses = at("gloss")?.split(/\s*;\s*/).filter(Boolean) ?? [], per = at("fields")?.split(/\s*;\s*/) ?? [], defs = at("definition"), reg = at("register");
    const said = glosses.length || defs ? (glosses.length ? glosses : [""]).map((gloss, k): Sense => { const f = per.length ? (per.length === glosses.length ? several(per[k]) : per.flatMap(several)) : guessFields(gloss); return { gloss, ...(k === 0 && defs && { definition: defs }), ...(f.length && { fields: f }), ...(reg && { register: reg }) }; }) : [];
    const pos = at("pos"), v = at("variants"), tags = at("tags"), ipa = at("ipa");
    return { line, text, draft: { form, senses: said, ...(v && { variants: several(v) }), ...(ipa && { ipa: cleanIpa(ipa.replace(/^[/[]|[/\]]$/g, "")) }), ...(pos && { pos: partOfSpeech(pos) ?? pos }), ...Object.fromEntries((["class", "attested", "obsolete", "notes", "etymology"] as const).flatMap((k) => (at(k) ? [[k, at(k)]] : []))), ...(tags && { tags: several(tags) }), ...(/^(true|yes|1|x|secret)$/i.test(at("secret") ?? "") && { secret: true }) } as Draft };
  });
}

/** A draft as an entry of this language. */
export function entryOf(vault: Vault, lang: VaultPath, d: Draft, id: string): Entry {
  const { etymology, ...rest } = d, etymon = etymology ? parseEtymology(vault, lang, etymology) : undefined;
  return { id, ...rest, ...(etymon && { etymon }) };
}
export interface ImportPlan { add: Entry[]; update: Entry[]; same: number }
/**
 * What bringing these in would do. A word that is there with the same spelling and a meaning in common is
 * filled in where it said nothing; nothing it says already is changed.
 */
export function planImport(vault: Vault, lang: VaultPath, drafts: Draft[], id: () => string): ImportPlan {
  const plan: ImportPlan = { add: [], update: [], same: 0 }, by = new Map<string, Entry[]>();
  const put = (e: Entry) => { const k = fold(e.form), l = by.get(k); if (l) l.push(e); else by.set(k, [e]); };
  for (const w of lexicon(vault, lang)) put(w.entry);
  for (const d of drafts) {
    const e = entryOf(vault, lang, d, id()), mine = new Set(e.senses.flatMap((s) => plainGloss(s.gloss)));
    const like = (by.get(fold(e.form)) ?? []).filter((x) => x.form.normalize("NFC") === e.form && (!x.pos || !e.pos || x.pos === e.pos));
    const had = like.find((x) => !mine.size || !x.senses.some((s) => s.gloss) || x.senses.some((s) => plainGloss(s.gloss).some((g) => mine.has(g))));
    if (!had) { plan.add.push(e); put(e); continue; }
    const known = new Set(had.senses.flatMap((s) => plainGloss(s.gloss))), more = e.senses.filter((s) => s.gloss && !plainGloss(s.gloss).some((g) => known.has(g)));
    const next: Entry = { ...e, ...had, senses: [...had.senses.filter((s) => s.gloss || s.definition), ...more] };
    if (JSON.stringify(sorted(next)) === JSON.stringify(sorted(had))) { plan.same++; continue; }
    const l = by.get(fold(e.form))!;
    l[l.indexOf(had)] = next;
    // a word twice in the list: the second fills in the first
    for (const k of ["add", "update"] as const) { const i = plan[k].indexOf(had); if (i >= 0) { plan[k][i] = next; break; } else if (k === "update") plan.update.push(next); }
  }
  return plan;
}
const sorted = (o: object) => Object.entries(o).sort((a, b) => a[0].localeCompare(b[0]));

/** Every word as a spreadsheet; reading it back gives the same words. */
export function lexiconCsv(vault: Vault, words: Word[]): string {
  const cols: Column[] = ["form", "variants", "ipa", "pos", "class", "gloss", "definition", "fields", "register", "etymology", "attested", "obsolete", "tags", "notes", "secret"];
  const row = ({ entry: e, lang: l }: Word): Record<Column, string> => {
    const f = e.senses.map((s) => (s.fields ?? []).join(", "));
    return { id: e.id, form: e.form, variants: (e.variants ?? []).join("; "), ipa: e.ipa ?? "", pos: e.pos ?? "", class: e.class ?? "", gloss: e.senses.map((s) => s.gloss.replace(/;/g, ",")).join("; "), definition: e.senses.map((s) => s.definition).filter(Boolean).join(" "), fields: f.some(Boolean) ? (f.every((x) => x === f[0]) ? f[0] : f.join("; ")) : "", register: e.senses.find((s) => s.register)?.register ?? "", etymology: etymologyText(vault, e.etymon, l), attested: e.attested ?? "", obsolete: e.obsolete ?? "", tags: (e.tags ?? []).join("; "), notes: e.notes ?? "", secret: e.secret ? "yes" : "" };
  };
  return [cols.map((c) => COLUMNS[c]).join(","), ...words.map((w) => { const r = row(w); return cols.map((c) => csvCell(r[c])).join(","); })].join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- blocks in notes

export const BLOCK_COLUMNS = ["form", "ipa", "pos", "gloss", "definition", "fields", "etymology", "attested"] as const;
export type BlockColumn = (typeof BLOCK_COLUMNS)[number];
export interface LexiconBlock { lang: VaultPath; words: Word[]; more: number; columns: BlockColumn[] }
/**
 * What a `wb-lexicon` block shows: `lang`, `filter` (as in the lexicon's search), `columns`, `sort`, `limit`, `at`, and `only: heard`.
 * For players, without secret words and those they can't know yet. A text says what is wrong.
 */
export function lexiconBlock(vault: Vault, note: VaultPath | undefined, code: string, o: { at?: Cursor; players?: { cutoff: number | null; heard?: ReadonlyMap<string, unknown> }; /** Words players have come across, for `only: heard`. */ heard?: () => ReadonlyMap<string, unknown> } = {}): LexiconBlock | string {
  const said: Record<string, string> = {};
  for (const l of code.split(/\r?\n/)) { const m = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(l); if (m) said[m[1].toLowerCase()] = m[2].replace(/^"(.*)"$/, "$1"); else if (l.trim()) return `This line can't be read: ${l.trim()}`; }
  const langs = languageIndex(vault).byPath, name = said.lang?.replace(/^\[\[|(\|.*)?\]\]$/g, "").trim(), lang = name ? linkedNote(vault, `[[${name}]]`) : note;
  if (!lang || !langs.has(lang)) return name ? `There is no language ${name}` : "Say which language: lang: Aldic";
  const parsed = said.at ? vault.calendars.parse(said.at) : undefined;
  if (parsed && "error" in parsed) return `${said.at} isn't a date`;
  const columns = (said.columns ?? "form, ipa, pos, gloss").replace(/^\[|\]$/g, "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean), odd = columns.find((c) => !(BLOCK_COLUMNS as readonly string[]).includes(c));
  if (odd) return `There is no column ${odd}: use ${BLOCK_COLUMNS.join(", ")}`;
  const t = parsed ? parsed.from : o.at ?? null;
  // what players see is as of what they know, also how a word sounds
  const then = t ?? o.players?.cutoff ?? null;
  let words = lexicon(vault, lang).filter((w) => wordAt(vault, w.entry, t) === "used");
  if (then !== null) words = words.map((w) => { const entry = entryAt(vault, lang, w, then); return entry === w.entry ? w : { ...w, entry }; });
  if (o.players) words = words.filter((w) => (!w.entry.secret || o.players!.heard?.has(heardKey(lang, w.entry.id))) && (o.players!.cutoff === null || wordAt(vault, w.entry, o.players!.cutoff) !== "later"));
  if (said.only !== undefined) {
    if (said.only.toLowerCase() !== "heard") return `only: ${said.only} isn't known; it can be heard: the words players have come across`;
    const heard = o.players?.heard ?? o.heard?.() ?? new Map();
    words = words.filter((w) => heard.has(heardKey(lang, w.entry.id)));
  }
  if (said.filter) words = searchWords(vault, words, said.filter);
  const sort = said.sort?.toLowerCase() ?? "form", key = (w: Word) => (sort === "gloss" ? w.entry.senses[0]?.gloss ?? "" : sort === "field" || sort === "fields" ? fieldsOf(w.entry)[0] ?? "~" : "");
  words = [...words].sort((a, b) => byForm.compare(key(a), key(b)) || byForm.compare(a.entry.form, b.entry.form));
  const limit = Math.max(1, Math.floor(Number(said.limit)) || 500);
  return { lang, words: words.slice(0, limit), more: Math.max(0, words.length - limit), columns: columns as BlockColumn[] };
}
export const COLUMN_NAMES: Record<BlockColumn, string> = { form: "Word", ipa: "Said", pos: "", gloss: "Meaning", definition: "Explanation", fields: "About", etymology: "Origin", attested: "First used" };
/** One cell of a word table, as plain text. */
export function wordCell(vault: Vault, lang: VaultPath, w: Word, c: BlockColumn): string {
  const e = w.entry;
  switch (c) {
    case "form": return [e.form, ...(e.variants ?? [])].join(", ");
    case "ipa": { const s = saidOf(languageSounds(vault, lang), e); return s ? `/${s.ipa}/` : ""; }
    case "pos": return e.pos ? (e.pos in PARTS_OF_SPEECH ? `${e.pos}.` : e.pos) : "";
    case "gloss": return e.senses.map((s) => s.gloss).filter(Boolean).join("; ");
    case "definition": return e.senses.map((s) => s.definition).filter(Boolean).join(" ");
    case "fields": return fieldsOf(e).join(", ");
    case "etymology": return etymologyText(vault, e.etymon, w.lang);
    case "attested": return e.attested ?? "";
  }
}
/** Does its origin name a word or language that `hidden` says players don't know? */
export const originTells = (vault: Vault, e: Entry, hidden: (lang: VaultPath) => boolean) => (e.etymon?.from ?? []).some((r) => { const w = r.lang ? refWord(vault, r, "") : r.id ? findWord(vault, r.id) : undefined, l = w?.lang ?? linkedNote(vault, r.lang); return !!w?.entry.secret || (l ? hidden(l) : !!r.lang); }) || !!e.etymon?.by || !!e.etymon?.text;

const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*\r?\n\s*/g, " ");
/** A block as a Markdown table, for the players' copy, which has no language files. */
export function blockTable(vault: Vault, b: LexiconBlock, hidden: (lang: VaultPath) => boolean): string {
  if (!b.words.length) return "";
  const cell = (w: Word, c: BlockColumn) => (c === "etymology" && originTells(vault, w.entry, hidden) ? "" : wordCell(vault, b.lang, w, c));
  return [`| ${b.columns.map((c) => COLUMN_NAMES[c] || " ").join(" | ")} |`, `|${b.columns.map(() => " --- |").join("")}`, ...b.words.map((w) => `| ${b.columns.map((c) => mdCell(cell(w, c))).join(" | ")} |`)].join("\n");
}

// ---------------------------------------------------------------- a dictionary to read

/** The words as a dictionary in Markdown, by first letter, with an index from the meanings. */
export function dictionaryText(vault: Vault, lang: VaultPath, words: Word[], o: { secrets: boolean; hidden: (lang: VaultPath) => boolean }): string {
  const list = [...words].filter((w) => o.secrets || !w.entry.secret).sort((a, b) => byForm.compare(a.entry.form.replace(/^-/, ""), b.entry.form.replace(/^-/, ""))), out: string[] = [];
  const letter = (s: string) => (/\p{L}/u.exec(s)?.[0] ?? "#").normalize("NFD")[0].toLocaleUpperCase();
  const md = (s: string) => s.replace(/([*_`[\]<>|\\])/g, "\\$1").replace(/\s*\r?\n\s*/g, " ");
  let at = "";
  for (const w of list) {
    const e = w.entry, l = letter(e.form), origin = o.secrets || !originTells(vault, e, o.hidden) ? etymologyText(vault, e.etymon, w.lang) : "", ss = e.senses.filter((s) => s.gloss || s.definition);
    if (l !== at) out.push(`## ${(at = l)}`, "");
    const meaning = ss.map((s, i) => `${ss.length > 1 ? `${i + 1}. ` : ""}${[s.register && `(${md(s.register)})`, md(s.gloss)].filter(Boolean).join(" ")}${s.definition ? `${s.gloss ? ": " : ""}${md(s.definition)}` : ""}`).join(" ");
    out.push([`**${md(wordCell(vault, lang, w, "form"))}**`, md(wordCell(vault, lang, w, "ipa")), e.pos && `*${md(wordCell(vault, lang, w, "pos"))}*`, meaning, origin && `← ${md(origin)}`, o.secrets && e.secret && "(secret)"].filter(Boolean).join(" "), "");
  }
  const back = new Map<string, string[]>();
  for (const w of list) for (const s of w.entry.senses) for (const g of new Set(s.gloss.replace(/\([^)]*\)/g, "").split(/[,;]/).map((x) => x.trim()).filter(Boolean))) back.set(g, [...new Set([...(back.get(g) ?? []), w.entry.form])]);
  if (back.size) out.push("## From the meaning", "", ...[...back].sort((a, b) => byForm.compare(a[0].replace(/^(to|a|an|the) /, ""), b[0].replace(/^(to|a|an|the) /, ""))).map(([g, f]) => `- ${md(g)}: **${f.map(md).join("**, **")}**`), "");
  return out.join("\n");
}
export const DICTIONARY_OF = "dictionary-of";
/** The dictionary as a note beside the language. One made before is written anew; another note is never touched. */
export function dictionaryMutations(vault: Vault, lang: VaultPath, o: { secrets: boolean; hidden: (lang: VaultPath) => boolean }): { path: VaultPath; ms: Mutation[] } {
  const n = vault.get(lang)!, dir = n.folder ? n.folder + "/" : "", base = `${n.title} dictionary${o.secrets ? " (GM)" : ""}`;
  let path = `${dir}${base}.md`;
  for (let i = 2; vault.get(path) && linkedNote(vault, vault.get(path)!.data[DICTIONARY_OF]) !== lang; i++) path = `${dir}${base} ${i}.md`;
  let text = "---\n---\n";
  for (const [k, v] of Object.entries({ [DICTIONARY_OF]: `[[${n.title}]]`, secret: o.secrets || vault.isSecret(n) || undefined })) if (v !== undefined) text = setProperty(text, k, v);
  const words = lexicon(vault, lang), had = vault.get(path)?.text ?? null;
  text += `# ${base}\n\n*Made from the lexicon of [[${n.title}]]. It is written anew each time, so change the words there.*\n\n${dictionaryText(vault, lang, words, o)}`;
  return { path, ms: [had === null ? { kind: "create", path, text } : { kind: "setText", path, text, baseText: had }] };
}
