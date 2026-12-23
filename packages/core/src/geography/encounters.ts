/**
 * Encounters (GEOGRAPHY.md §9.5): notes of the type `encounter-table`, whose `applies` says where they
 * hold and whose text has a table with the columns Weight, Encounter, Where and When. For the GM only.
 */
import { splitNote } from "../frontmatter.ts";
import type { Locality } from "../locality.ts";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { compileWhere, matchHere, testWhere } from "../where.ts";
import type { Rng } from "../language/generate.ts";

export const ENCOUNTER_TABLE = "encounter-table";
export const isEncounterTable = (vault: Vault, n: NoteRecord) => n.type === ENCOUNTER_TABLE || vault.schemas.isA(n.type, ENCOUNTER_TABLE);

export interface EncounterRow { line: number; weight: number; text: string; where?: string; when: string[] }
const HOURS = ["day", "night"];

/** The rows of a note's encounter table: the first table with a column named Encounter. */
export function encounterRows(n: NoteRecord): EncounterRow[] {
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
  const lines = splitNote(n.text).body.split(/\r?\n/);
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].includes("|") || !/^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1])) continue;
    const head = cells(lines[i]).map((h) => h.toLowerCase()), at = (...names: string[]) => head.findIndex((h) => names.includes(h));
    const what = at("encounter", "encounters", "what"), weight = at("weight", "chance"), where = at("where"), when = at("when");
    if (what < 0) continue;
    const out: EncounterRow[] = [];
    for (let k = i + 2; k < lines.length && lines[k].includes("|"); k++) {
      const c = cells(lines[k]), w = weight < 0 || !c[weight] ? 1 : Number(c[weight]);
      if (!c[what]) continue;
      out.push({ line: k, weight: Number.isFinite(w) && w >= 0 ? w : NaN, text: c[what], ...(where >= 0 && c[where] && { where: c[where].replace(/^`|`$/g, "") }), when: when >= 0 && c[when] ? c[when].toLowerCase().split(/\s*(?:,|\/|\bor\b)\s*/).filter((x) => x && x !== "always" && x !== "any") : [] });
    }
    return out;
  }
  return [];
}

/** What is wrong with an encounter table. */
export function encounterIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  if (!isEncounterTable(vault, n)) return [];
  const rows = encounterRows(n), seasons = (vault.calendars.default.def.seasons ?? []).map((s) => s.name.toLowerCase()), out: { key: string; message: string }[] = [];
  if (!rows.length) out.push({ key: "body", message: "has no encounters yet: a table with the columns Weight, Encounter, Where and When" });
  for (const r of rows) {
    if (Number.isNaN(r.weight)) out.push({ key: "body", message: `${r.text}: the weight should be a number` });
    if (r.where) { const q = compileWhere(r.where, vault); if (!q.ok) out.push({ key: "body", message: `${r.text}: where: ${q.error}` }); else for (const w of q.warnings) out.push({ key: "body", message: `${r.text}: where: ${w}` }); }
    for (const w of r.when) if (!HOURS.includes(w) && !seasons.includes(w)) out.push({ key: "body", message: `${r.text}: when: "${w}" isn't day, night${seasons.length ? ` or a season (${seasons.join(", ")})` : ""}` });
  }
  if (typeof n.data.applies === "string" && n.data.applies.trim()) { const q = compileWhere(n.data.applies, vault); if (!q.ok && !vault.schemas.field(n.type, "applies")) out.push({ key: "applies", message: `applies: ${q.error}` }); }
  if (n.data.die !== undefined && dieSides(n.data.die) === undefined) out.push({ key: "die", message: "die should be like d100" });
  return out;
}
const dieSides = (v: unknown): number | undefined => { const m = typeof v === "string" ? /^\s*1?d(\d+)\s*$/i.exec(v) : null, k = m ? Number(m[1]) : 0; return k >= 2 && k <= 10000 ? k : undefined; };

export interface EncounterOption { weight: number; text: string; /** The table it is from, or the note of the creature. */ note: VaultPath; wild?: string }
export interface EncounterPool { options: EncounterOption[]; tables: VaultPath[]; die: number }
const WILD: Record<string, number> = { abundant: 15, common: 10, uncommon: 4, rare: 1, "very-rare": 0.3 };
const CREATURES = ["animal", "monster", "creature", "beast", "species", "fauna"];

/** The tables that hold at a place. */
export const tablesHere = (vault: Vault, l: Locality): NoteRecord[] => [...vault.notes.values()].filter((n) => {
  if (!isEncounterTable(vault, n) || (l.time !== null && !vault.time.exists(n, l.time))) return false;
  const a = n.data.applies;
  if (typeof a !== "string" || !a.trim()) return true;
  const q = compileWhere(a, vault);
  return q.ok && testWhere(q, l);
}).sort((a, b) => a.title.localeCompare(b.title));

/** What can be met here. `night`: by day or by night; `wildlife`: also what is found here (default: when a table says so, or none holds). */
export function encounterPool(vault: Vault, l: Locality, o: { night: boolean; wildlife?: boolean; only?: VaultPath }): EncounterPool {
  const tables = tablesHere(vault, l).filter((n) => !o.only || n.path === o.only), season = l.season?.name.toLowerCase() ?? (l.when ? (l.south ? l.when.south : l.when.north)?.name.toLowerCase() : undefined);
  const options: EncounterOption[] = [];
  for (const n of tables) for (const r of encounterRows(n)) {
    if (!(r.weight > 0)) continue;
    // hours and seasons are asked apart: "night, winter" is a winter night
    const hours = r.when.filter((w) => HOURS.includes(w)), seasons = r.when.filter((w) => !HOURS.includes(w));
    if (hours.length && !hours.includes(o.night ? "night" : "day")) continue;
    if (seasons.length && season !== undefined && !seasons.includes(season)) continue;
    if (r.where) { const q = compileWhere(r.where, vault); if (!q.ok || !testWhere(q, l)) continue; }
    options.push({ weight: r.weight, text: r.text, note: n.path });
  }
  if (o.wildlife ?? (!tables.length || tables.some((n) => n.data.wildlife === true))) {
    const named = new Set(options.flatMap((x) => [...x.text.matchAll(/\[\[([^\]|#^]+)/g)].map((m) => vault.resolve(m[1].trim()))));
    for (const m of matchHere(vault, l)) {
      const n = vault.get(m.note)!;
      if (named.has(m.note) || !(CREATURES.some((c) => n.type === c || vault.schemas.isA(n.type, c)) || CREATURES.includes(String(n.data.kind ?? "").toLowerCase()))) continue;
      options.push({ weight: WILD[m.abundance] ?? 4, text: `[[${n.title}]]`, note: m.note, wild: m.abundance });
    }
  }
  return { options, tables: tables.map((n) => n.path), die: dieSides(tables.find((n) => n.data.die !== undefined)?.data.die) ?? 100 };
}

/** The dice in a text, rolled: "2d6 bandits" → "2d6 (9) bandits". */
export const rollDice = (text: string, rng: Rng): string => text.replace(/(?<![\w[])(\d{0,2})d(\d{1,4})(?:\s*([+-])\s*(\d{1,3}))?(?!\w)/gi, (all, n: string, s: string, sign?: string, plus?: string) => {
  let sum = sign ? Number(plus) * (sign === "-" ? -1 : 1) : 0;
  if (!Number(s)) return all;
  for (let i = 0; i < Math.max(1, Number(n || 1)); i++) sum += 1 + Math.floor(rng() * Number(s));
  return `${all} (${sum})`;
});

export interface Encounter { roll: number; die: number; option: EncounterOption; text: string }
/** Roll once on everything that can be met here. The roll is what the die shows; each option has its part of the die. */
export function rollEncounter(pool: EncounterPool, rng: Rng): Encounter | undefined {
  const total = pool.options.reduce((s, o) => s + o.weight, 0);
  if (!(total > 0)) return undefined;
  const x = rng();
  let at = x * total;
  const option = pool.options.find((o) => (at -= o.weight) < 0) ?? pool.options.at(-1)!;
  return { roll: Math.min(pool.die, 1 + Math.floor(x * pool.die)), die: pool.die, option, text: rollDice(option.text, rng) };
}

/** Add a line to a session note, under a heading of its own. */
export function logEncounter(vault: Vault, session: VaultPath, line: string): Mutation[] {
  const n = vault.get(session);
  if (!n) return [];
  const body = splitNote(n.text).body, nl = body.includes("\r\n") ? "\r\n" : "\n", lines = body.split(/\r?\n/), h = lines.findIndex((l) => /^#{1,6}\s+Encounters\s*$/i.test(l));
  if (h < 0) return [{ kind: "setBody", path: session, baseBody: body, body: `${body.replace(/\s*$/, "")}${body.trim() ? nl + nl : ""}## Encounters${nl}${nl}- ${line}${nl}` }];
  let end = h + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end++;
  while (end > h + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, ...(end === h + 1 ? [""] : []), `- ${line}`);
  return [{ kind: "setBody", path: session, baseBody: body, body: lines.join(nl) }];
}
