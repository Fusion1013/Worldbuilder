/**
 * Languages as notes (LANGUAGES.md §3.1, §11.3): which notes are languages, the family each one
 * belongs to, and the colours they get on maps and in lists.
 */
import { isCollection, isMap, parseDocument } from "yaml";
import type { Mutation } from "../mutations.ts";
import { STARTER_SCHEMAS, TYPES_FOLDER } from "../schema.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";

export const LANGUAGE_STATUS = ["living", "endangered", "dead", "extinct", "revived", "liturgical", "constructed"] as const;
/** With one of these, nobody speaks it natively. */
const NO_NATIVES = new Set(["dead", "extinct", "liturgical"]);

export const isLanguage = (vault: Vault, n: NoteRecord) => vault.schemas.isA(n.type, "language");
export const isLanguageGroup = (vault: Vault, n: NoteRecord) => vault.schemas.isA(n.type, "language-group");

const LANGUAGES_FIELD = "languages";
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);

/** The note a link names. Text that isn't a link names nothing. */
export function linkedNote(vault: Vault, v: unknown): VaultPath | undefined {
  const t = typeof v === "string" ? /^\s*\[\[([^\]|#^]+)/.exec(v)?.[1].trim() : undefined;
  const p = t ? vault.resolve(t) ?? vault.resolveLoose(t) : undefined;
  return p && vault.get(p) ? p : undefined;
}

/** What a property says whatever the date: the plain value, else the latest dated one. */
const anyValue = (vault: Vault, n: NoteRecord, key: string): unknown => n.data[key] ?? vault.time.noteTime(n).changes.get(key)?.at(-1)?.value;
const linked = (vault: Vault, n: NoteRecord, key: string) => asList(anyValue(vault, n, key)).map((x) => linkedNote(vault, x)).filter((x) => !!x) as VaultPath[];

/** The languages it comes from: what it descends from, or the language it is a dialect of. */
export const parentsOf = (vault: Vault, n: NoteRecord): VaultPath[] => {
  const d = linked(vault, n, "descends-from");
  return (d.length ? d : linked(vault, n, "dialect-of")).filter((p) => p !== n.path);
};

export interface LanguageInfo {
  note: NoteRecord;
  /** The language above it in its family tree. */
  parent?: VaultPath;
  /** Its family: a group note, or the language the family starts from (itself, when it stands alone). */
  family: VaultPath;
  color: string;
}
export interface LanguageIndex { byPath: Map<VaultPath, LanguageInfo>; familyColors: Map<VaultPath, string> }

const cache = new WeakMap<Vault, { version: number; index: LanguageIndex }>();

/** Every language with its family and colour (cached until the vault changes). */
export function languageIndex(vault: Vault): LanguageIndex {
  const c = cache.get(vault);
  if (c && c.version === vault.version) return c.index;
  const notes = [...vault.notes.values()].filter((n) => isLanguage(vault, n)).sort((a, b) => a.title.localeCompare(b.title));
  // a group that names the language its family starts from
  const groupOf = new Map<VaultPath, VaultPath>();
  for (const g of vault.notes.values()) if (isLanguageGroup(vault, g)) for (const r of linked(vault, g, "root")) if (!groupOf.has(r)) groupOf.set(r, g.path);

  const families = new Map<VaultPath, VaultPath>();
  const familyOf = (path: VaultPath, seen: Set<VaultPath>): VaultPath => {
    const done = families.get(path);
    if (done) return done;
    const n = vault.get(path)!;
    // in a loop of ancestors, all agree on the first by path
    if (seen.has(path)) return [...seen].sort()[0];
    seen.add(path);
    const said = linked(vault, n, "family")[0];
    if (said && said !== path) return isLanguage(vault, vault.get(said)!) ? familyOf(said, seen) : said;
    const up = parentsOf(vault, n).find((p) => isLanguage(vault, vault.get(p)!));
    if (up) return familyOf(up, seen);
    // a mixed language is in a family only when everything it is mixed from is
    const mixed = [...new Set(linked(vault, n, "mixed-from").filter((p) => p !== path && isLanguage(vault, vault.get(p)!)).map((p) => familyOf(p, new Set(seen))))];
    if (mixed.length === 1) return mixed[0];
    return groupOf.get(path) ?? path;
  };
  for (const n of notes) families.set(n.path, familyOf(n.path, new Set()));

  const names = [...new Set(families.values())].sort((a, b) => (vault.get(a)?.title ?? a).localeCompare(vault.get(b)?.title ?? b));
  const familyColors = new Map(names.map((f, i) => [f, ownColor(vault.get(f)) ?? HUES[i % HUES.length]]));
  const byPath = new Map<VaultPath, LanguageInfo>();
  const count = new Map<VaultPath, number>();
  // languages nobody speaks any more come last: the clearest colours are for what is on maps now
  const gone = (n: NoteRecord) => (spokenNatively(vault, n, vault.present()) ? 0 : 1);
  const order = [...notes].sort((a, b) => gone(a) - gone(b)), dialectOf = (n: NoteRecord) => linked(vault, n, "dialect-of").find((p) => p !== n.path && families.get(p) === families.get(n.path));
  const colorOf = (n: NoteRecord, seen: Set<VaultPath>): string => {
    const done = byPath.get(n.path);
    if (done) return done.color;
    const family = families.get(n.path)!, base = dialectOf(n);
    let color = ownColor(n);
    if (!color && base && !seen.has(base)) {   // a dialect: its language's colour, lighter or darker
      const of = colorOf(vault.get(base)!, seen.add(n.path)), i = (count.get(base) ?? 0) + 1;
      count.set(base, i);
      color = tint(of, i);
    }
    if (!color) { const i = count.get(family) ?? 0; count.set(family, i + 1); color = shade(familyColors.get(family)!, i); }
    byPath.set(n.path, { note: n, parent: parentsOf(vault, n).find((p) => isLanguage(vault, vault.get(p)!)), family, color });
    return color;
  };
  for (const n of order) colorOf(n, new Set());
  const index = { byPath, familyColors };
  cache.set(vault, { version: vault.version, index });
  return index;
}

/** The languages of one family as a tree: ancestors before what comes from them, with their depth. */
export function familyTree(vault: Vault, family: VaultPath): { info: LanguageInfo; depth: number }[] {
  const all = [...languageIndex(vault).byPath.values()].filter((l) => l.family === family), out: { info: LanguageInfo; depth: number }[] = [], placed = new Set<VaultPath>();
  const add = (l: LanguageInfo, depth: number) => {
    if (placed.has(l.note.path)) return;
    placed.add(l.note.path);
    out.push({ info: l, depth });
    for (const c of all) if (c.parent === l.note.path) add(c, depth + 1);
  };
  // those with descendants first, then the ones on their own
  const tops = all.filter((l) => !l.parent || !all.some((x) => x.note.path === l.parent)), bears = (l: LanguageInfo) => (all.some((x) => x.parent === l.note.path) ? 0 : 1);
  for (const l of tops.sort((a, b) => Number(!!linked(vault, a.note, "mixed-from").length) - Number(!!linked(vault, b.note, "mixed-from").length) || bears(a) - bears(b))) add(l, 0);
  for (const l of all) add(l, 0);   // what is left goes round in a loop
  return out;
}

/** Can it have native speakers at t: it exists then, and its status doesn't say otherwise? */
export function spokenNatively(vault: Vault, n: NoteRecord, t: number | null): boolean {
  if (t !== null && !vault.time.exists(n, t)) return false;
  const s = vault.time.valueAt(n, "status", t);
  return !(typeof s === "string" && NO_NATIVES.has(s.trim().toLowerCase()));
}

/** What a world still needs for languages: its missing types, and missing fields on the types it has. Nothing already there is changed. */
export function languageSetup(vault: Vault): Mutation[] {
  const out: Mutation[] = [];
  const need: [type: string, fields?: string[]][] = [["language"], ["language-group"], ["script"], ["place", [LANGUAGES_FIELD, "names", "name-lang", "name-words", "name-meaning"]], ["spread", ["language", "share"]], ["character", [LANGUAGES_FIELD]], ["faction", [LANGUAGES_FIELD, "official-language"]], ["text", ["translated-in"]]];
  for (const [type, only] of need) {
    if (!vault.schemas.has(type)) { if (!only) out.push({ kind: "create", path: `${TYPES_FOLDER}/${type}.yaml`, text: STARTER_SCHEMAS[type] }); continue; }
    const path = `${TYPES_FOLDER}/${type}.yaml`, prev = vault.fileText(path);
    if (!prev) continue;
    const doc = parseDocument(prev), starter = parseDocument(STARTER_SCHEMAS[type]);
    if (doc.errors.length || (doc.hasIn(["fields"]) && !isMap(doc.getIn(["fields"])))) continue;
    let changed = false;
    for (const f of only ?? Object.keys((starter.toJS() as { fields: object }).fields)) {
      if (vault.schemas.field(type, f)) continue;
      const node = doc.createNode(starter.toJS().fields[f]);
      if (isCollection(node)) node.flow = true;
      doc.setIn(["fields", f], node);
      changed = true;
    }
    if (changed) out.push({ kind: "setText", path, text: doc.toString({ lineWidth: 0 }), baseText: prev });
  }
  return out;
}

// ---------- colours ----------

const HUES = ["#3d6fb6", "#c8553d", "#4f9d69", "#8e5ea2", "#d19a2e", "#2a9d9d", "#c2527f", "#7d8a3a"];

function ownColor(n: NoteRecord | undefined): string | undefined {
  const c = typeof n?.data.color === "string" ? n.data.color.trim() : "";
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  return /^#[0-9a-f]{3}$/i.test(c) ? ("#" + [...c.slice(1)].map((x) => x + x).join("")).toLowerCase() : undefined;
}

/** Relatives look related but can be told apart on a map: neighbours differ in both hue and lightness. */
function shade(hex: string, i: number): string {
  if (!i) return hex;
  const [h, s, l] = toHsl(hex), side = i % 2 ? 1 : -1, step = Math.ceil(i / 2);
  return fromHsl((h + side * step * 26 + 360) % 360, Math.min(0.75, s + 0.08), Math.max(0.3, Math.min(0.78, l + side * (step % 2 ? 0.2 : 0.08))));
}
/** The same hue, lighter or darker. */
function tint(hex: string, i: number): string {
  const [h, s, l] = toHsl(hex), d = (i % 2 ? 1 : -1) * (0.13 + 0.06 * Math.floor((i - 1) / 2));
  return fromHsl(h, s, l + d > 0.82 || l + d < 0.25 ? l - d : l + d);
}
function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function fromHsl(h: number, s: number, l: number): string {
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
