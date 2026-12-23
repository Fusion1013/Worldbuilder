/**
 * The map as a linguistic atlas (LANGUAGES.md §12.3–12.5): areas coloured by the word used there, by a
 * sound, by grammar, by a change that has happened or by who follows a language; the lines where any of
 * these change; arcs from a language to its daughters and from lender to borrower; how many people speak
 * what; and what was spoken at one place over time.
 */
import { inPoly, intersection, labelPoint, shapeArea, union, type Line, type MultiPoly, type Pt } from "../geometry.ts";
import { noteInputs, populationFor, populationKind } from "../population/model.ts";
import { regionSettlements } from "../population/region.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { soundsOf } from "./data.ts";
import { stageOf } from "./evolve.ts";
import { followWords, languageChart, languageContacts, likeness, meaningsIn, saidToFollow, wordsFor, type MeaningWord } from "./family.ts";
import { readGrammar, TYPOLOGY } from "./grammar.ts";
import { languageIndex, linkedNote, parentsOf } from "./languages.ts";
import { languageProfile, mayList, roleGroup, speechCells, speechFills, speechPoints, type LanguageProfile, type SpeechFill } from "./speech.ts";

// ---------------------------------------------------------------- what the colours say

export type AtlasTheme =
  /** The word for a meaning. */
  | { kind: "word"; of: string }
  /** Has it this sound? */
  | { kind: "sound"; of: string }
  /** A setting of how sentences go (`order`), or a category of the grammar (`+case`). */
  | { kind: "grammar"; of: string }
  /** Has this change happened? `of` is the change as written, in the language `lang`. */
  | { kind: "change"; of: string; lang: VaultPath }
  /** How well do people follow this language? */
  | { kind: "follow"; of: VaultPath };
export const themeKey = (t: AtlasTheme) => `${t.kind}|${t.of}|${t.kind === "change" ? t.lang : ""}`;

export interface AtlasValue {
  /** Areas with the same key are one. */
  key: string; label: string; color: string;
  /** Word maps: the oldest word it goes back to, and whether it came by borrowing. */
  root?: string; borrowed?: boolean;
  percent?: number;
}
const COLORS = ["#4c86c6", "#d1603d", "#5aa469", "#b07cc6", "#d6a531", "#3aa6a6", "#cf5c86", "#8c9a3f", "#7d8bd4", "#a9744f"];
/** Forms of one old word: near its colour, yet far enough apart to tell on a map. */
function variant(hex: string, i: number): string {
  if (!i) return hex;
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min || 1e-9;
  const [dh, dl] = [[14, 0.2], [-14, -0.18], [24, -0.08], [-22, 0.13], [6, 0.32]][(i - 1) % 5], l = Math.min(0.88, Math.max(0.2, (max + min) / 2 + dl)), s = d / (1 - Math.abs(max + min - 1) || 1);
  const h = ((max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + dh + 360) % 360, a = s * Math.min(l, 1 - l);
  return "#" + [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); }).join("");
}
const YES = "#4c9a68", NO = "#8a6d5b";
/** Red for nothing, green for everything. */
export const followColor = (p: number) => { const mix = (a: number, b: number, f: number) => Math.round(a + (b - a) * f).toString(16).padStart(2, "0"), at = (a: number[], b: number[], f: number) => `#${[0, 1, 2].map((i) => mix(a[i], b[i], f)).join("")}`, lo = [160, 62, 58], mid = [214, 168, 62], hi = [70, 158, 96]; return p < 50 ? at(lo, mid, p / 50) : at(mid, hi, (p - 50) / 50); };

/** Every language in the order of the tree, so colours stay put when the date moves. */
const inOrder = (vault: Vault) => languageChart(vault).rows.map((r) => r.lang.note.path);
const day = (vault: Vault, lang: VaultPath) => { const t = vault.time.noteTime(vault.get(lang)!); return t.start ? t.from : null; };

interface WordColors { version: number; roots: string[]; forms: Map<string, string[]> }
const colored = new WeakMap<Vault, Map<string, WordColors>>();
/** Every form a word has had, today's first, so that each keeps its colour whatever the date. */
function wordColors(vault: Vault, meaning: string): WordColors {
  const memo = colored.get(vault) ?? colored.set(vault, new Map()).get(vault)!, had = memo.get(meaning);
  if (had?.version === vault.version) return had;
  const out: WordColors = { version: vault.version, roots: [], forms: new Map() }, langs = inOrder(vault);
  const days = [...new Set(langs.flatMap((l) => [day(vault, l), ...(stageOf(vault, l)?.steps ?? []).map((s) => s.at)]))].filter((d): d is number => d !== null).sort((a, b) => b - a);
  for (const t of [null, ...days]) for (const l of langs) {
    const w = wordsFor(vault, l, meaning, t)[0];
    if (!w) continue;
    if (!out.roots.includes(w.root)) out.roots.push(w.root);
    const f = out.forms.get(w.root) ?? out.forms.set(w.root, []).get(w.root)!;
    if (!f.includes(w.form)) f.push(w.form);
  }
  if (memo.size > 40) memo.clear();
  memo.set(meaning, out);
  return out;
}

/** What each language has for a theme at a date; languages nothing is known of are left out. */
export function themeValues(vault: Vault, theme: AtlasTheme, t: Cursor): Map<VaultPath, AtlasValue> {
  const out = new Map<VaultPath, AtlasValue>(), langs = inOrder(vault);
  if (theme.kind === "word") {
    // colours by the oldest word; forms of one word get shades of it
    const { roots, forms } = wordColors(vault, theme.of);
    for (const l of langs) {
      const w = wordsFor(vault, l, theme.of, t)[0];
      if (!w) continue;
      const base = COLORS[Math.max(0, roots.indexOf(w.root)) % COLORS.length], i = Math.max(0, forms.get(w.root)?.indexOf(w.form) ?? 0);
      out.set(l, { key: `${w.root}|${w.form}`, label: w.form, color: variant(base, i), root: w.root, ...(w.borrowed && { borrowed: true }) });
    }
  } else if (theme.kind === "sound") {
    for (const l of langs) { const inv = soundsOf(vault, l).phonology?.inventory; if (inv?.length) { const has = inv.some((x) => x.symbol === theme.of); out.set(l, { key: has ? "yes" : "no", label: has ? `has /${theme.of}/` : `no /${theme.of}/`, color: has ? YES : NO }); } }
  } else if (theme.kind === "grammar") {
    const seen: string[] = [];
    for (const l of langs) {
      const g = readGrammar(vault, l);
      let label: string | undefined;
      if (theme.of.startsWith("+")) { if (g?.categories.length) { const c = g.categories.find((x) => x.id === theme.of.slice(1)); const now = c?.values.filter((v) => t === null || ((v.since === undefined || v.since <= t) && (v.until === undefined || t < v.until))) ?? []; label = now.length ? `${now.length}: ${now.map((v) => v.label).join(", ")}` : "none"; } }
      else { const v = g?.grammar.typology?.[theme.of]; if (v) label = theme.of === "order" ? v : TYPOLOGY[theme.of]?.options[v] ?? v; }
      if (label === undefined) continue;
      if (!seen.includes(label)) seen.push(label);
      out.set(l, { key: label, label, color: label === "none" ? NO : COLORS[seen.indexOf(label) % COLORS.length] });
    }
  } else if (theme.kind === "change") {
    for (const l of langs) if (stageOf(vault, l)) { const done = hasChanged(vault, l, theme.lang, theme.of, t); out.set(l, { key: done ? "yes" : "no", label: done ? "has happened" : "hasn't happened", color: done ? YES : NO }); }
  } else {
    for (const l of langs) {
      const p = l === theme.of ? 100 : saidToFollow(vault, l, theme.of, t) ?? likeness(vault, l, theme.of, t).follow;
      if (p !== undefined) out.set(l, { key: String(p), label: `${p}%: ${l === theme.of ? "their own" : followWords(p)}`, color: followColor(p), percent: p });
    }
  }
  return out;
}

/** Did a change of `at` reach this language: is `at` in its line, and did it happen before the line left it? */
function hasChanged(vault: Vault, lang: VaultPath, at: VaultPath, rule: string, t: Cursor): boolean {
  let cut = t;
  for (let l: VaultPath | undefined = lang, seen = new Set<VaultPath>(); l && !seen.has(l); ) {
    seen.add(l);
    const s = stageOf(vault, l);
    if (l === at) { const i = s?.evolution?.changes.findIndex((x) => x === rule) ?? -1, step = s?.steps.find((x) => x.rule.line === i); return !!step && (cut === null || step.at === null || step.at <= cut); }
    if (!s?.dialect) { const from = day(vault, l); if (from !== null) cut = cut === null ? from : Math.min(cut, from); }
    l = parentsOf(vault, vault.get(l)!)[0];
  }
  return false;
}

export interface ThemeChoices { words: string[]; sounds: string[]; grammar: { of: string; label: string }[]; changes: { lang: VaultPath; of: string; at: number | null }[]; langs: VaultPath[] }
/** What there is to show: meanings two languages or more have a word for, and so on. */
export function themeChoices(vault: Vault, t: Cursor = null): ThemeChoices {
  const n = new Map<string, number>(), sounds = new Map<string, number>(), grammar = new Map<string, string>(), changes: ThemeChoices["changes"] = [], langs = inOrder(vault);
  for (const l of langs) {
    for (const m of meaningsIn(vault, l, t)) n.set(m, (n.get(m) ?? 0) + 1);
    for (const p of soundsOf(vault, l).phonology?.inventory ?? []) sounds.set(p.symbol, (sounds.get(p.symbol) ?? 0) + 1);
    const g = readGrammar(vault, l);
    for (const k of Object.keys(g?.grammar.typology ?? {})) grammar.set(k, TYPOLOGY[k]?.label ?? k);
    for (const c of g?.categories ?? []) grammar.set("+" + c.id, c.label);
    const s = stageOf(vault, l);
    for (const x of s?.steps ?? []) { const of = s!.evolution?.changes[x.rule.line]; if (of) changes.push({ lang: l, of, at: x.at }); }
  }
  return { words: [...n].filter(([, k]) => k > 1).map(([m]) => m).sort((a, b) => a.localeCompare(b)), sounds: [...sounds.keys()].sort((a, b) => a.localeCompare(b)), grammar: [...grammar].map(([of, label]) => ({ of, label })), changes, langs };
}
/** A change without its date and remark. */
export const plainChange = (rule: string) => rule.replace(/^\[\s*[^\]]*\d[^\]]*\]\s*/, "").replace(/\s*\/\/.*$/, "");
export function themeLabel(vault: Vault, x: AtlasTheme): string {
  const title = (p: VaultPath) => vault.get(p)?.title ?? "a language that is gone";
  return x.kind === "word" ? `“${x.of}”` : x.kind === "sound" ? `the sound /${x.of}/` : x.kind === "grammar" ? (x.of.startsWith("+") ? x.of.slice(1) : TYPOLOGY[x.of]?.label ?? x.of) : x.kind === "change" ? `${plainChange(x.of)} (${title(x.lang)})` : `who follows ${title(x.of)}`;
}

// ---------------------------------------------------------------- areas

export interface AtlasArea { value?: AtlasValue; polys: MultiPoly; langs: VaultPath[] }
/** The areas of the commonest languages, joined where the theme says the same. Without a value: not known. */
export function atlasAreas(fills: SpeechFill[], values: Map<VaultPath, AtlasValue>): AtlasArea[] {
  const by = new Map<string, AtlasArea & { parts: MultiPoly[] }>();
  for (const f of fills) {
    const value = values.get(f.note), k = value ? `=${value.key}` : "", a = by.get(k) ?? by.set(k, { value, polys: [], langs: [], parts: [] }).get(k)!;
    a.parts.push(f.polys);
    if (!a.langs.includes(f.note)) a.langs.push(f.note);
  }
  return [...by.values()].map(({ parts, ...a }) => ({ ...a, polys: parts.length === 1 ? parts[0] : union(parts) }));
}

// ---------------------------------------------------------------- the lines between

export interface LanguageBorder { a: VaultPath; b: VaultPath; lines: Line[] }
const borders = new WeakMap<SpeechFill[], LanguageBorder[]>();
/** Where the areas of two languages meet. A gap as thin as a badly drawn border is no gap. */
export function languageBorders(fills: SpeechFill[]): LanguageBorder[] {
  const had = borders.get(fills);
  if (had) return had;
  const boxes = fills.map((f) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of f.polys) for (const [x, y] of p[0] ?? []) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; return b; });
  const size = Math.max(1e-9, ...boxes.map((b) => Math.max(b[2] - b[0], b[3] - b[1])).filter(Number.isFinite)), step = size / 120, off = size / 250, by = new Map<string, LanguageBorder>();
  const within = (p: Pt, j: number) => { const b = boxes[j]; return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] && fills[j].polys.some((x) => inPoly(p, x)); };
  fills.forEach((f, i) => {
    for (const poly of f.polys) for (const ring of poly) {
      let open: { j: number; line: Line } | undefined;
      const close = () => { if (open) { const k = `${i}|${open.j}`, b = by.get(k) ?? by.set(k, { a: f.note, b: fills[open.j].note, lines: [] }).get(k)!; b.lines.push(open.line); open = undefined; } };
      for (let k = 0; k < ring.length; k++) {
        const p = ring[k], q = ring[(k + 1) % ring.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (!len) continue;
        const n = Math.max(1, Math.ceil(len / step)), nx = (-(q[1] - p[1]) / len) * off, ny = ((q[0] - p[0]) / len) * off;
        for (let m = 0; m < n; m++) {
          const u: Pt = [p[0] + ((q[0] - p[0]) * m) / n, p[1] + ((q[1] - p[1]) * m) / n], v: Pt = [p[0] + ((q[0] - p[0]) * (m + 1)) / n, p[1] + ((q[1] - p[1]) * (m + 1)) / n], c: Pt = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
          // each border once: from the language that comes first
          let j = -1;
          for (let g = i + 1; g < fills.length && j < 0; g++) if (within([c[0] + nx, c[1] + ny], g) || within([c[0] - nx, c[1] - ny], g)) j = g;
          if (open && open.j === j) open.line.push(v);
          else { close(); if (j >= 0) open = { j, line: [u, v] }; }
        }
      }
      close();
    }
  });
  const out = [...by.values()];
  borders.set(fills, out);
  return out;
}

export interface Isogloss { a: VaultPath; b: VaultPath; lines: Line[]; /** Which of the themes change here. */ themes: number[] }
/** Where themes change: a border counts for each theme both sides are known for and differ in. Many together mark a real divide. */
export function isoglosses(fills: SpeechFill[], values: Map<VaultPath, AtlasValue>[]): Isogloss[] {
  return languageBorders(fills).flatMap((b) => { const themes = values.flatMap((v, i) => { const x = v.get(b.a), y = v.get(b.b); return x && y && x.key !== y.key ? [i] : []; }); return themes.length ? [{ ...b, themes }] : []; });
}

// ---------------------------------------------------------------- arcs

export const HOMELAND = "homeland";
/** Where on a map a language is at a date: its `homeland`, else the middle of where most people speak it. */
export function languageAnchor(vault: Vault, space: string, lang: VaultPath, t: Cursor): Pt | undefined {
  const n = vault.get(lang), home = n && linkedNote(vault, n.data[HOMELAND]), hn = home ? vault.get(home) : undefined;
  if (hn) { const p = vault.time.placeAt(hn, t) ?? hn.place, s = vault.shapeOn(hn, space, t); if (p?.space === space) return [p.x, p.y]; if (s) return labelPoint(s.shape) ?? undefined; }
  for (const role of ["native", "trade", "liturgical", "official", "literary"] as const) {
    const fills = speechFills(vault, speechCells(vault, space, t, role), "all", lang);
    if (fills.length) return labelPoint({ kind: "area", polys: fills.reduce((a, b) => (shapeArea({ kind: "area", polys: a.polys }) * a.bands[0].weight >= shapeArea({ kind: "area", polys: b.polys }) * b.bands[0].weight ? a : b)).polys }) ?? undefined;
    const pts = speechPoints(vault, space, t, role).filter((p) => p.langs.some((l) => l.lang === lang));
    if (pts.length) return pts.reduce((a, b) => { const w = (p: typeof a) => p.langs.find((l) => l.lang === lang)!.weight; return w(a) >= w(b) ? a : b; }).at;
  }
  return undefined;
}

export interface LanguageArc { from: VaultPath; to: VaultPath; a: Pt; b: Pt; /** Words borrowed. */ words?: number; fields?: string[]; dialect?: boolean }
/**
 * From each language to what grew out of it (where the older one was when the younger began, to where that
 * one was then), or from lender to borrower as they are now.
 */
export function languageArcs(vault: Vault, space: string, t: Cursor, kind: "family" | "borrowing"): LanguageArc[] {
  const out: LanguageArc[] = [], put = (x: Omit<LanguageArc, "a" | "b">, at: Cursor, then: Cursor = at) => { const a = languageAnchor(vault, space, x.from, at), b = languageAnchor(vault, space, x.to, then); if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) > 0) out.push({ ...x, a, b }); };
  if (kind === "borrowing") { for (const c of languageContacts(vault, t)) put({ from: c.from, to: c.to, words: c.words.length, fields: c.fields.slice(0, 3).map((f) => f.field) }, t); return out; }
  for (const { lang: { note }, up: ups } of languageChart(vault).rows) for (const { lang: up, kind: how } of ups) {
    const lang = note.path, from = day(vault, lang);
    if (t !== null && from !== null && from > t) continue;
    const at = t === null ? null : from ?? t;
    // on its last day the older one is still there, even where the younger takes its place
    put({ from: up, to: lang, ...(how === "dialect" && { dialect: true }) }, at === null ? null : from === null ? at : at - 1, at);
  }
  return out;
}

// ---------------------------------------------------------------- how many speak it

export interface SpeakerCount { lang: VaultPath; /** In towns and other places with a population. */ towns: number; /** In the country round them. */ country: number; places: { note: VaultPath; people: number }[] }
export interface SpeakerCounts { by: Map<VaultPath, SpeakerCount>; /** People nothing says the language of. */ unknown: number; people: number }
/**
 * People by native language, from populations and who speaks what where. The country is what a region has
 * over its towns when it says its population, else the farmers the towns need.
 */
export function speakerCounts(vault: Vault, t: Cursor): SpeakerCounts {
  const out: SpeakerCounts = { by: new Map(), unknown: 0, people: 0 }, done = new Set<VaultPath>();
  const add = (p: Pick<LanguageProfile, "native">, people: number, key: "towns" | "country", note: VaultPath) => {
    out.people += people;
    let left = people;
    for (const s of p.native) {
      const k = (people * s.weight) / 100, c = out.by.get(s.lang) ?? out.by.set(s.lang, { lang: s.lang, towns: 0, country: 0, places: [] }).get(s.lang)!, had = c.places.find((x) => x.note === note);
      c[key] += k; left -= k;
      if (had) had.people += k; else c.places.push({ note, people: k });
    }
    out.unknown += Math.max(0, left);
  };
  const isRegion = (n: NoteRecord) => populationKind(vault, n) === "region" || vault.schemas.isA(n.type, "region"), live = (n: NoteRecord) => t === null || vault.time.exists(n, t), pop = (n: NoteRecord) => noteInputs(vault, n, t).population ?? 0;
  const notes = [...vault.notes.values()], regions = notes.filter((n) => isRegion(n) && live(n) && pop(n) > 0);
  for (const r of regions) {
    const towns = regionSettlements(vault, r, t), inner = regions.filter((x) => x !== r && linkedNote(vault, vault.time.valueAt(x, "region", t)) === r.path);
    towns.forEach((x) => done.add(x.path));
    const rest = pop(r) - towns.reduce((a, x) => a + pop(x), 0) - inner.reduce((a, x) => a + pop(x), 0), s = vault.shapeAt(r, t);
    if (rest <= 0) continue;
    const w = new Map<VaultPath, number>(), whole = s?.shape.kind === "area" ? shapeArea(s.shape) : 0;
    if (s?.shape.kind === "area" && whole) for (const c of speechCells(vault, s.space, t)) { const part = shapeArea({ kind: "area", polys: intersection(c.polys, s.shape.polys) }) / whole; if (part > 1e-6) for (const l of c.langs) w.set(l.lang, (w.get(l.lang) ?? 0) + part * l.weight); }
    add({ native: [...w].map(([lang, weight]) => ({ lang, weight, role: "native" as const, source: { kind: "place" as const, note: r.path, key: "population" } })) }, rest, "country", r.path);
  }
  for (const n of notes) {
    if (populationKind(vault, n) !== "settlement" || isRegion(n) || !live(n)) continue;
    const people = pop(n), at = vault.time.placeAt(n, t);
    if (!(people > 0) || !at) continue;
    const loc = vault.locality(at.space, [at.x, at.y], t);
    add(languageProfile(vault, loc, n.path), people, "towns", n.path);
    if (done.has(n.path)) continue;
    const r = populationFor(vault, n, t), rural = r.mode === "with-farmers" && Number.isFinite(r.rural.value) ? r.rural.value : 0;
    if (rural > 0) add(languageProfile(vault, loc), rural, "country", n.path);
  }
  for (const c of out.by.values()) c.places.sort((a, b) => b.people - a.people);
  return out;
}

// ---------------------------------------------------------------- one place over time

export interface LanguageEra { from: number; to: number; native: { lang: VaultPath; weight: number }[]; other: number; roles: LanguageProfile["roles"] }
/** What was spoken at a place, from one change to the next. */
export function languageHistory(vault: Vault, space: string, at: Pt, note?: VaultPath): LanguageEra[] {
  const present = vault.present(), n = note ? vault.get(note) : undefined, langs = languageIndex(vault).byPath, own = n ? vault.time.noteTime(n) : undefined;
  const about = [...vault.notes.values()].filter((x) => x === n || langs.has(x.path) || mayList(x) || vault.schemas.isA(x.type, "region") || vault.schemas.isA(x.type, "spread"));
  const from = own?.start ? own.from : -Infinity, to = Math.min(own?.end ? own.to : Infinity, present ?? Infinity), days = [...new Set(vault.time.moments(about))].filter((d) => d > from && d < to), out: LanguageEra[] = [];
  if (Number.isFinite(from)) days.unshift(from);
  days.forEach((d, i) => {
    const end = days[i + 1] ?? (Number.isFinite(to) ? to : d), p = languageProfile(vault, vault.locality(space, at, d), note), native = p.native.map((s) => ({ lang: s.lang, weight: s.weight })), last = out.at(-1);
    const key = (x: Pick<LanguageEra, "native" | "roles">) => JSON.stringify([x.native.map((s) => [s.lang, Math.round(s.weight)]), x.roles.map((r) => [r.role, r.spoken.map((s) => s.lang)])]);
    if (last && key(last) === key(p)) last.to = end;
    else out.push({ from: d, to: end, native, other: p.other, roles: p.roles });
  });
  while (out.length && !out[0].native.length && !out[0].roles.length) out.shift();
  return out;
}

/** The words for a meaning in each language spoken somewhere, the commonest language first. */
export function sayHere(vault: Vault, p: LanguageProfile, meaning: string, t: Cursor): { lang: VaultPath; words: MeaningWord[] }[] {
  const langs = [...new Set([...p.native, ...p.roles.filter((r) => roleGroup(r.role) !== "secret").flatMap((r) => r.spoken)].map((s) => s.lang))];
  return langs.map((lang) => ({ lang, words: wordsFor(vault, lang, meaning, t) }));
}
