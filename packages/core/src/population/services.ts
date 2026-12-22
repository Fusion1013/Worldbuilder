/**
 * Services (POPULATION.md §8): how many shoemakers, smiths, temples and magic shops a settlement
 * supports, from the profile's service table. Thresholds, scaling and `requires` queries decide
 * whether a settlement can have a service at all; counts are rounded the same way every time for a
 * settlement; and a place without one is served from the nearest place that has it (central place
 * theory), whose catchment then counts the visitors.
 */
import { isMap, parseDocument } from "yaml";
import type { Pt } from "../geometry.ts";
import { resolveLocality, type Locality } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { compileWhere, testWhere } from "../where.ts";
import { populationFor, populationKind, round, type Explained, type PopulationOverrides, type PopulationResult, type Source } from "./model.ts";
import { POPULATION_PATH, STARTER_POPULATION, type ModOp, type PopulationProfile, type ServiceDef } from "./profile.ts";
import { unitsPerKm } from "./rings.ts";

export type ServiceStatus = "ok" | "none" | "below-min" | "requires" | "banned";

export interface ServiceRow {
  id: string;
  label: string;
  category: string;
  unit: ServiceDef["unit"];
  def: ServiceDef;
  /** The people the service draws on: the settlement, plus its farmers and visiting villages for catchment. */
  servedPop: number;
  /** The fractional count, after modifiers. */
  expected: number;
  /** The rounded count: the whole part, plus one more with the fraction as its chance. */
  count: number;
  status: ServiceStatus;
  /** Why requires failed: the query, or its error. */
  requiresWhy?: string;
  /** Where people go for it when there is none here. */
  servedFrom?: { path: VaultPath; title: string; km: number };
  /** Places without their own that come here (catchment services count them). */
  visitors: { path: VaultPath; title: string; population: number }[];
  why: Explained;
  secret: boolean;
}

export interface WhoLives { label: string; people: number; note?: string }

export interface ServiceResult {
  population: number;
  rows: ServiceRow[];
  /** Categories in table order. */
  categories: string[];
  who: WhoLives[];
  /** Farm families in the hinterland, outside the settlement's own count. */
  hinterland: number;
  hints: string[];
}

// ---------- counting one settlement ----------

/** A stable number in [0, 1) for a settlement and a service (FNV-1a). */
export function serviceChance(seed: string, id: string): number {
  let h = 0x811c9dc5;
  const s = `${seed}\u0000${id}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h / 2 ** 32;
}

interface ModSrc { op: ModOp; source: Source }

export interface CountInput {
  profile: PopulationProfile;
  /** Rounding seed: the note's path, or a probe's coordinates. */
  seed: string;
  population: number;
  /** Farm families' people in the hinterland (with-farmers mode). */
  rural: number;
  /** Visitors per service id, from places without their own. */
  visitors?: Map<string, ServiceRow["visitors"]>;
  /** Test a requires query: true, false, or why it can't be tested. */
  requires: (src: string) => boolean | string;
  /** The note's resolved modifiers (the note's list, its culture's, what-ifs). */
  modifiers: { id: string; source: Source }[];
}

export function countServices(inp: CountInput): ServiceRow[] {
  const { profile } = inp;
  const rows: ServiceRow[] = [];
  const mods: { id: string; source: Source; secret: boolean; ops: ModOp[] }[] = [];
  for (const m of inp.modifiers) {
    const def = profile.modifiers.get(m.id);
    if (def?.services.length) mods.push({ id: m.id, source: { ...m.source, kind: "modifier", label: def.label, key: m.id, secret: def.secret || undefined }, secret: def.secret, ops: def.services });
  }
  for (const def of profile.services.table.values()) {
    const visitors = def.served === "catchment" ? inp.visitors?.get(def.id) ?? [] : [];
    const visiting = visitors.reduce((a, v) => a + v.population, 0);
    const rural = def.served === "catchment" ? inp.rural : 0;
    const served = inp.population + rural + visiting;
    const servedNode: Explained = {
      label: def.served === "catchment" ? "People served (catchment)" : "People served", value: served, unit: "people",
      formula: def.served === "catchment" ? "the settlement + its farm families + places that come here" : "the settlement's population",
      inputs: [
        { label: "The settlement", value: inp.population, unit: "people" },
        ...(rural ? [{ label: "Farm families in the hinterland", value: rural, unit: "people" }] : []),
        ...visitors.map((v) => ({ label: `Coming from ${v.title}`, value: v.population, unit: "people", source: { kind: "note" as const, label: v.title, path: v.path } })),
      ],
    };
    const ops: ModSrc[] = [];
    for (const id of def.modifiers) {
      const m = profile.modifiers.get(id);
      if (m) for (const op of m.services.length ? m.services : []) if (op.coeff === def.id || op.coeff === def.category) ops.push({ op, source: { kind: "profile", label: `${m.label} (the service's own)`, key: id, secret: m.secret || undefined } });
    }
    for (const m of mods) for (const op of m.ops) if (op.coeff === def.id || op.coeff === def.category) ops.push({ op, source: m.source });

    let status: ServiceStatus = "ok";
    let requiresWhy: string | undefined;
    if (def.requires) {
      const r = inp.requires(def.requires);
      if (r !== true) { status = "requires"; requiresWhy = r === false ? `needs ${def.requires}` : r; }
    }
    const base = (served / def.per) ** def.scale;
    let expected = status === "requires" ? 0 : def.min !== undefined && served < def.min ? 0 : base;
    if (status === "ok" && def.min !== undefined && served < def.min) status = "below-min";
    const steps: Explained[] = [];
    if (status === "ok") {
      for (const kind of ["add", "mul", "max", "min", "set"] as const) for (const { op, source } of ops.filter((o) => o.op.op === kind)) {
        const before = expected;
        expected = kind === "add" ? before + op.value : kind === "mul" ? before * op.value : kind === "max" ? Math.max(before, op.value) : kind === "min" ? Math.min(before, op.value) : op.value;
        expected = Math.max(0, expected);
        steps.push({ label: source.label, value: expected, formula: `${fmt(before)} ${op.text}`, source, secret: source.secret });
      }
      if (expected <= 0 && base > 0) status = "banned";
    }
    const whole = Math.floor(expected + 1e-9), frac = expected - whole;
    const count = whole + (frac > 1e-9 && serviceChance(inp.seed, def.id) < frac ? 1 : 0);
    if (status === "ok" && count === 0) status = "none";
    const perText = def.unit === "businesses" ? `${def.per.toLocaleString("en-US")} people per one` : `one per ${def.per.toLocaleString("en-US")} people`;
    const secret = steps.some((s) => s.secret);
    rows.push({
      id: def.id, label: def.label, category: def.category, unit: def.unit, def, servedPop: served, expected, count, status, requiresWhy, visitors,
      secret,
      why: {
        label: def.label, value: expected, unit: def.unit === "businesses" ? "" : def.unit,
        formula: status === "requires" ? `none: ${requiresWhy}` : status === "below-min" ? `none: fewer than ${def.min!.toLocaleString("en-US")} people served` :
          `(${Math.round(served).toLocaleString("en-US")} / ${def.per.toLocaleString("en-US")})${def.scale !== 1 ? `^${def.scale}` : ""}${steps.length ? " then modifiers" : ""}; rounded to ${count}${frac > 1e-9 ? ` (${Math.round(frac * 100)} % chance of the last one)` : ""}`,
        inputs: [servedNode, { label: def.unit === "businesses" ? "Support value" : "Per", value: def.per, unit: "people", formula: perText, source: { kind: "profile", label: profile.starter ? "starter profile" : "population.yaml", path: profile.starter ? undefined : POPULATION_PATH, key: `services.${def.id}` } }, ...steps],
        secret,
      },
    });
  }
  return rows;
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString("en-US") : String(round(n, 2)));

/** Who lives in the settlement, from the table's people and household rows (§8.3). */
export function whoLivesHere(rows: ServiceRow[], r: PopulationResult): { who: WhoLives[]; hints: string[] } {
  const P = r.population;
  const fam = r.coeffs.values.get("family-size")?.value ?? 5;
  const who: WhoLives[] = [];
  const hints: string[] = [];
  if (r.mode === "farming" && r.feasible) {
    const fams = r.labor?.needed.value ?? 0;
    who.push({ label: "Farm families", people: Math.min(P, Math.round(fams * fam)), note: `${Math.round(fams).toLocaleString("en-US")} families of ${fam}` });
  }
  const biz = rows.filter((x) => x.unit === "businesses").reduce((a, x) => a + x.count, 0);
  if (biz) who.push({ label: "Craftspeople, traders and their households", people: Math.round(biz * fam), note: `${biz.toLocaleString("en-US")} businesses × ${fam}` });
  for (const x of rows.filter((x) => x.count > 0 && x.unit !== "businesses")) {
    who.push({ label: x.label, people: Math.round(x.unit === "households" ? x.count * fam : x.count), note: x.unit === "households" ? `${x.count} households × ${fam}` : undefined });
  }
  const counted = who.reduce((a, w) => a + w.people, 0);
  if (counted > P) hints.push(`The table adds up to ${counted.toLocaleString("en-US")} people, more than the ${P.toLocaleString("en-US")} who live here; for a place this size the farm families or businesses overlap.`);
  who.push({ label: r.mode === "farming" ? "Everyone else" : "Labourers, servants, the poor and everyone else", people: Math.max(0, P - counted) });
  return { who, hints };
}

// ---------- the network: every settlement in a space ----------

interface NetNode { note: NoteRecord; at: Pt; result: PopulationResult; locality: Locality; rows: ServiceRow[]; rural: number }
interface Network { nodes: Map<VaultPath, NetNode>; visitors: Map<VaultPath, Map<string, ServiceRow["visitors"]>> }
const netCache = new WeakMap<Vault, { version: number; key: string; net: Network }[]>();

function requiresTester(vault: Vault, locality: Locality | null) {
  return (src: string): boolean | string => {
    const q = compileWhere(src, vault);
    if (!q.ok) return `requires "${src}" can't be read: ${q.error}`;
    if (!locality) return `needs ${src}; the note has no place, so this can't be checked`;
    return testWhere(q, locality);
  };
}
const ruralOf = (r: PopulationResult) => (r.mode === "with-farmers" && r.feasible ? Math.round(r.rural.value) : 0);

/**
 * Services for every placed settlement in a space at time t: counts at home first, then each place
 * without a service is sent to the nearest settlement that has one within range, and catchment
 * services there are counted again with the visitors.
 */
export function serviceNetwork(vault: Vault, space: string, t: Cursor): Network {
  const key = `${space}\u0000${t}`;
  const cached = netCache.get(vault)?.find((c) => c.version === vault.version && c.key === key);
  if (cached) return cached.net;
  const nodes = new Map<VaultPath, NetNode>();
  for (const { n, place } of vault.placedAt(space, t)) {
    if (populationKind(vault, n) !== "settlement") continue;
    const result = populationFor(vault, n, t);
    const at: Pt = [place.x, place.y];
    const locality = resolveLocality(vault, space, at, t, 0, { allYear: true });
    const rural = ruralOf(result);
    const rows = countServices({ profile: vault.population, seed: n.path, population: result.population, rural, requires: requiresTester(vault, locality), modifiers: result.coeffs.modifiers });
    nodes.set(n.path, { note: n, at, result, locality, rows, rural });
  }
  const upk = unitsPerKm(vault.spaceDef(space).units);
  const visitors = new Map<VaultPath, Map<string, ServiceRow["visitors"]>>();
  const list = [...nodes.values()];
  for (const def of vault.population.services.table.values()) {
    const range = (def.rangeKm ?? vault.population.services.rangeKm) * upk;
    for (const a of list) {
      const row = a.rows.find((x) => x.id === def.id)!;
      if (row.count > 0) continue;
      let best: NetNode | undefined, bd = Infinity;
      for (const b of list) {
        if (b === a || !(b.rows.find((x) => x.id === def.id)!.count > 0)) continue;
        const d = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
        if (d <= range && d < bd) { bd = d; best = b; }
      }
      if (!best) continue;
      row.servedFrom = { path: best.note.path, title: best.note.title, km: bd / upk };
      if (def.served !== "catchment") continue;
      const m = visitors.get(best.note.path) ?? new Map();
      const l = m.get(def.id) ?? [];
      l.push({ path: a.note.path, title: a.note.title, population: a.result.population + a.rural });
      m.set(def.id, l);
      visitors.set(best.note.path, m);
    }
  }
  // count the hubs again with their visitors; keep each place's served-from
  for (const [path, m] of visitors) {
    const node = nodes.get(path)!;
    const from = new Map(node.rows.map((r) => [r.id, r.servedFrom]));
    node.rows = countServices({ profile: vault.population, seed: path, population: node.result.population, rural: node.rural, visitors: m, requires: requiresTester(vault, node.locality), modifiers: node.result.coeffs.modifiers });
    for (const r of node.rows) if (r.count === 0) r.servedFrom = from.get(r.id);
  }
  const net = { nodes, visitors };
  const l = (netCache.get(vault) ?? []).filter((c) => c.version === vault.version).slice(-7);
  l.push({ version: vault.version, key, net });
  netCache.set(vault, l);
  return net;
}

function finish(rows: ServiceRow[], r: PopulationResult, hints: string[]): ServiceResult {
  const categories: string[] = [];
  for (const x of rows) if (!categories.includes(x.category)) categories.push(x.category);
  const w = whoLivesHere(rows, r);
  return { population: r.population, rows, categories, who: w.who, hinterland: ruralOf(r), hints: [...hints, ...w.hints] };
}

/** The services of one settlement at time t, with what-if overrides if any (a what-if is counted on its own). */
export function servicesFor(vault: Vault, n: NoteRecord, t: Cursor, over: PopulationOverrides = {}, population?: number): ServiceResult {
  const place = vault.time.placeAt(n, t);
  const hints: string[] = [];
  const plain = !Object.keys(over).length && population === undefined;
  const net = place ? serviceNetwork(vault, place.space, t) : null;
  const node = net?.nodes.get(n.path);
  if (plain && node) return finish(node.rows, node.result, hints);
  const r = populationFor(vault, n, t, over, population);
  const locality = place ? resolveLocality(vault, place.space, [place.x, place.y], t, 0, { allYear: true }) : null;
  if (!place) hints.push("The note has no place on a map, so services with requires can't be checked and nothing is served from elsewhere.");
  const rows = countServices({
    profile: vault.population, seed: n.path, population: r.population, rural: ruralOf(r), visitors: net?.visitors.get(n.path),
    requires: requiresTester(vault, locality), modifiers: r.coeffs.modifiers,
  });
  if (node) for (const x of rows) if (x.count === 0) x.servedFrom = node.rows.find((y) => y.id === x.id)?.servedFrom;
  return finish(rows, r, hints);
}

// ---------- output ----------

export const categoryLabel = (c: string) => c.replace(/-/g, " ").replace(/^./, (x) => x.toUpperCase());

/** The services as a Markdown table for a city guide (§8.3). */
export function servicesMarkdown(title: string, s: ServiceResult, opts: { hideCategories?: Set<string>; includeNone?: boolean } = {}): string {
  const lines = [`| ${title} | Count | Notes |`, "|---|---:|---|"];
  for (const c of s.categories) {
    if (opts.hideCategories?.has(c)) continue;
    const rows = s.rows.filter((x) => x.category === c && !x.secret && (opts.includeNone || x.count > 0 || x.servedFrom));
    if (!rows.length) continue;
    lines.push(`| **${categoryLabel(c)}** | | |`);
    for (const x of rows) {
      const unit = x.unit === "businesses" ? "" : ` ${x.unit}`;
      const note = x.count === 0 && x.servedFrom ? `from [[${x.servedFrom.title}]]` : "";
      lines.push(`| ${x.label} | ${x.count.toLocaleString("en-US")}${unit} | ${note} |`);
    }
  }
  return lines.join("\n") + "\n";
}

// ---------- the table editor ----------

/** A service row as YAML values: only what differs from the defaults. */
export function serviceYaml(d: ServiceDef): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (d.label !== d.id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())) o.label = d.label;
  if (d.unit === "businesses") o.sv = d.per; else o.per = d.per;
  o.category = d.category;
  if (d.unit !== "businesses") o.unit = d.unit;
  if (d.served !== "local") o.served = d.served;
  if (d.min !== undefined) o.min = d.min;
  if (d.scale !== 1) o.scale = d.scale;
  if (d.requires) o.requires = d.requires;
  if (d.modifiers.length) o.modifiers = d.modifiers;
  if (d.rangeKm !== undefined) o["range-km"] = d.rangeKm;
  if (d.type) o.type = d.type;
  return o;
}

/** A YAML scalar for a flow map: plain where that's safe, else quoted. */
const scalar = (v: unknown): string => {
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return `[${v.map(scalar).join(", ")}]`;
  const t = String(v);
  return /^[A-Za-z][A-Za-z0-9_.-]*$/.test(t) && !["true", "false", "null", "yes", "no", "on", "off"].includes(t.toLowerCase()) ? t : JSON.stringify(t);
};
/** A service row as one flow-map line's value: { sv: 1500, category: trade }. */
export const serviceFlow = (d: ServiceDef) => `{ ${Object.entries(serviceYaml(d)).map(([k, v]) => `${k}: ${scalar(v)}`).join(", ")} }`;

/**
 * Change the service table in population.yaml text (the starter when there is no file). Rows written
 * on one line are changed in place, so every other line, its comments and its alignment stay as they
 * were; a table in any other layout is rewritten through the YAML document (comments kept).
 * `null` deletes the row; `rename` moves it to a new id in the same place.
 */
export function editServiceTable(text: string | null, edits: { id: string; def: ServiceDef | null; rename?: string }[]): string {
  const src = text ?? STARTER_POPULATION;
  const nl = src.includes("\r\n") ? "\r\n" : "\n";
  const lines = src.split(/\r?\n/);
  const head = lines.findIndex((l) => /^services:\s*(#.*)?$/.test(l));
  const esc = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let ok = head >= 0;
  if (ok) {
    // the block: indented lines (or blank and comment lines) after the header
    let end = head + 1;
    while (end < lines.length && (/^\s+\S/.test(lines[end]) || /^\s*$/.test(lines[end]))) end++;
    while (end > head + 1 && /^\s*$/.test(lines[end - 1])) end--;
    const block = lines.slice(head + 1, end);
    // every row must be one line (key: { ... }) for the line edit to be safe
    ok = block.every((l) => /^\s*$/.test(l) || /^\s*#/.test(l) || /^\s+[^\s:#][^:]*:\s*\{.*\}\s*(#.*)?$/.test(l));
    if (ok) {
      const indent = /^(\s+)\S/.exec(block.find((l) => /^\s+[^\s#]/.test(l)) ?? "  x")![1];
      for (const e of edits) {
        const at = block.findIndex((l) => new RegExp(`^\\s+${esc(e.id)}:\\s*\\{`).test(l));
        if (!e.def) { if (at >= 0) block.splice(at, 1); continue; }
        const id = e.rename ?? e.id;
        if (at >= 0) {
          const m = /^(\s+)(\S+?:)(\s*)\{.*\}(\s*#.*)?$/.exec(block[at])!;
          const width = m[2].length + m[3].length;
          block[at] = `${m[1]}${`${id}:`.padEnd(Math.max(width - 1, id.length + 1))} ${serviceFlow(e.def)}${m[4] ?? ""}`;
        } else {
          const prev = [...block].reverse().find((l) => /^\s+[^\s#]/.test(l));
          const pm = prev ? /^\s+(\S+?:)(\s*)\{/.exec(prev) : null;
          const width = pm ? pm[1].length + pm[2].length : id.length + 2;
          block.push(`${indent}${`${id}:`.padEnd(Math.max(width - 1, id.length + 1))} ${serviceFlow(e.def)}`);
        }
      }
      return [...lines.slice(0, head + 1), ...block, ...lines.slice(end)].join(nl);
    }
  }
  const doc = parseDocument(src);
  if (!isMap(doc.get("services"))) doc.set("services", doc.createNode({}));
  const table = doc.get("services") as import("yaml").YAMLMap;
  for (const e of edits) {
    if (!e.def) { table.delete(e.id); continue; }
    const node = doc.createNode(serviceYaml(e.def)) as import("yaml").YAMLMap;
    node.flow = true;
    const id = e.rename ?? e.id;
    if (e.rename && e.rename !== e.id) {
      const i = table.items.findIndex((p) => String((p.key as { value?: unknown })?.value ?? p.key) === e.id);
      if (i >= 0) { table.items.splice(i, 1, doc.createPair(id, node) as never); continue; }
    }
    if (table.has(id)) table.set(id, node); else table.add(doc.createPair(id, node));
  }
  return doc.toString({ lineWidth: 0 });
}
