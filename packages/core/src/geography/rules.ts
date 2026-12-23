/**
 * Rules (GEOGRAPHY.md §4.6): values worked out from others, in the order environment.yaml lists them.
 * They fill in what zones and fields leave open, or replace it with `override: true`.
 */
import { isAValue, knownValue, suggestValue, type RuleDef } from "../environment.ts";
import type { AttrValue, Locality } from "../locality.ts";
import { lex } from "../query.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { compileWhere, forgetWhere, type WhereQuery } from "../where.ts";
import { fieldNotes, fieldAttr } from "./fields.ts";

export interface CompiledRule {
  def: RuleDef;
  q?: WhereQuery;
  sets: string[];
  /** The attributes it goes by. */
  reads: string[];
  /** It asks about the season or the month. */
  timed: boolean;
  /** It goes by a secret attribute, or by a note players don't get. */
  secret: boolean;
  /** Why it can't run. */
  error?: string;
  /** It runs, but something looks wrong. */
  warnings: string[];
}
interface Cache { version: number; rules: CompiledRule[]; sets: Set<string>; timed: Set<string> }
const caches = new WeakMap<Vault, Cache>();
const busy = new WeakSet<Vault>();

function compile(vault: Vault, def: RuleDef): CompiledRule {
  const voc = vault.environment, r: CompiledRule = { def, sets: [], reads: [], timed: false, secret: false, warnings: [] };
  const attr = (a: string, what: string) => { if (!voc.attributes.has(a)) r.error ??= `${what}: "${a}" isn't an attribute in environment.yaml`; };
  const value = (a: string, v: string | number | null) => { if (v !== null && !knownValue(voc, a, v)) { const s = suggestValue(voc, a, String(v)); r.warnings.push(`"${v}" isn't a known ${a}${s ? `; did you mean ${s}?` : ""}`); } };
  let deps: VaultPath[] = [];
  if (def.when !== undefined) {
    // what depends on ranges or on other notes' surroundings could depend on the rule itself
    const words = (() => { try { return lex(def.when).flatMap((t) => (t.k === "word" ? [t.v.toLowerCase()] : [])); } catch { return []; } })();
    if (words.some((w) => w === "range" || w === "any")) r.error = "a rule can't go by ranges or by any(…), which can depend on rules";
    else {
      const q = compileWhere(def.when, vault);
      r.q = q;
      if (!q.ok) r.error = `when: ${q.error}`;
      else { r.reads.push(...q.attrs); r.warnings.push(...q.warnings); r.timed = q.timed.length > 0; deps = q.deps; }
    }
  }
  if (def.table) {
    const t = def.table;
    attr(t.x, "x"); attr(t.set, "set");
    if (voc.attributes.get(t.x) && voc.attributes.get(t.x)!.type !== "number") r.error ??= `x: ${t.x} should be a number`;
    r.reads.push(t.x); r.sets.push(t.set);
    if (t.y) {
      attr(t.y, "y"); r.reads.push(t.y);
      const num = voc.attributes.get(t.y)?.type === "number";
      if (num && !t.yBreaks) r.error ??= `y: ${t.y} is a number, so the table needs y-breaks`;
      if (!num && t.yBreaks) r.error ??= `y: ${t.y} has named values, so it takes no y-breaks`;
      if (!num) for (const k of t.rows.keys()) value(t.y, k);
    }
    for (const row of t.rows.values()) for (const v of row) value(t.set, v);
  }
  for (const [a, v] of Object.entries(def.set ?? {})) { attr(a, "set"); r.sets.push(a); value(a, v); }
  r.reads = [...new Set(r.reads)];
  r.warnings = [...new Set(r.warnings)];
  r.secret = [...r.reads, ...r.sets].some((a) => voc.attributes.get(a)?.secret) || deps.some((p) => { const n = vault.get(p); return !!n && vault.isSecret(n); });
  return r;
}

function cacheOf(vault: Vault): Cache {
  let c = caches.get(vault);
  if (c && c.version === vault.version) return c;
  // compiling asks the vault which attributes rules set: none, while they are being read
  if (busy.has(vault)) return { version: -1, rules: [], sets: new Set(), timed: new Set() };
  busy.add(vault);
  try {
    const rules = vault.environment.rules.map((d) => compile(vault, d));
    const live = rules.filter((r) => !r.error);
    // what is known before any rule runs, or from an earlier one
    const known = new Set(fieldNotes(vault).flatMap((n) => fieldAttr(n) ?? []));
    rules.forEach((r, i) => {
      const later = r.reads.find((a) => !known.has(a) && !live.some((x) => rules.indexOf(x) < i && x.sets.includes(a)) && live.some((x) => rules.indexOf(x) > i && x.sets.includes(a)));
      if (!r.error && later) r.warnings.push(`goes by ${later}, which a later rule works out; put that one first`);
      if (!r.error && r.sets.some((a) => r.reads.includes(a)) && !r.def.override) r.warnings.push(`gives ${r.sets.find((a) => r.reads.includes(a))} where it already has a value, so it needs override: true`);
    });
    const timed = new Set<string>();
    for (const r of live) if (r.timed || r.reads.some((a) => timed.has(a))) for (const a of r.sets) timed.add(a);
    c = { version: vault.version, rules, sets: new Set(live.flatMap((r) => r.sets)), timed };
    caches.set(vault, c);
    if (timed.size) forgetWhere(vault);   // what was compiled so far didn't know that these change with the seasons
    return c;
  } finally { busy.delete(vault); }
}
export const compiledRules = (vault: Vault): CompiledRule[] => cacheOf(vault).rules;
/** The attributes some rule gives. */
export const ruleAttrs = (vault: Vault): Set<string> => cacheOf(vault).sets;
/** Those that depend on the time of year through a rule. */
export const timedRuleAttrs = (vault: Vault): Set<string> => cacheOf(vault).timed;

const valueOf = (l: Locality, a: string): string | number | undefined => { const v = l.attrs.get(a)?.value; return Array.isArray(v) ? v[0] : v; };

/** What a table says here. */
function lookUp(vault: Vault, r: CompiledRule, l: Locality): string | number | undefined {
  const t = r.def.table!, x = valueOf(l, t.x);
  if (typeof x !== "number") return undefined;
  const step = (v: number, breaks: number[]) => { let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return i; };
  let row = t.y ? undefined : t.rows.get("");
  if (t.y) {
    const y = valueOf(l, t.y);
    if (y === undefined) return undefined;
    if (t.yBreaks) row = typeof y === "number" ? t.rows.get(String(step(y, t.yBreaks))) : undefined;
    else {
      // a value without a row of its own goes by the one above it in the taxonomy
      for (let v: string | undefined = String(y), i = 0; v !== undefined && !row && i < 50; v = vault.environment.attributes.get(t.y)?.parents.get(v), i++) row = t.rows.get(v);
    }
  }
  return row?.[step(x, t.breaks)] ?? undefined;
}

/** The values one rule gives here, whether or not they are needed. */
export function ruleGives(vault: Vault, r: CompiledRule, l: Locality): [string, string | number][] {
  if (r.error || (r.q && !(r.q.ok && r.q.node.test(l)))) return [];
  if (r.def.table) { const v = lookUp(vault, r, l); return v === undefined ? [] : [[r.def.table.set, v]]; }
  return Object.entries(r.def.set ?? {});
}

/** Run the rules on a locality that has its other values. `allYear`: leave out those about seasons. */
export function applyRules(vault: Vault, l: Locality, allYear = false): void {
  const voc = vault.environment;
  for (const r of cacheOf(vault).rules) {
    if (allYear && r.timed) continue;
    for (const [attr, value] of ruleGives(vault, r, l)) {
      const def = voc.attributes.get(attr)!, cur = l.attrs.get(attr);
      if (!def.sources.includes("rules")) continue;
      if (cur && cur.source.kind !== "default" && !r.def.override) {
        // an attribute can ask its rules first; between rules, the first one holds
        const at = cur.source.kind === "zone" ? def.sources.indexOf("zones") : cur.source.kind === "field" ? def.sources.indexOf("fields") : -1;
        if (at < def.sources.indexOf("rules")) continue;
      }
      const v: AttrValue = { value: def.multi ? [String(value)] : value, source: { kind: "rule", name: r.def.name, at: r.def.at } };
      if (r.secret || r.reads.some((a) => l.attrs.get(a)?.secret)) v.secret = true;
      if (typeof value === "string" && !knownValue(voc, attr, value)) v.unknown = { suggestion: suggestValue(voc, attr, value) };
      if (cur && cur.source.kind !== "default") v.others = [{ ...cur, others: undefined }, ...(cur.others ?? [])];
      l.attrs.set(attr, v);
    }
  }
}

/** Is one of the attribute's values the ancestor, or below it? */
export const hasValue = (vault: Vault, l: Locality, attr: string, v: string) => { const x = l.attrs.get(attr)?.value; return (Array.isArray(x) ? x : x === undefined ? [] : [String(x)]).some((y) => isAValue(vault.environment, attr, y, v)); };

/** What is wrong with the rules, for the banner and the Environment window. */
export const ruleErrors = (vault: Vault): string[] => compiledRules(vault).filter((r) => r.error).map((r) => `environment.yaml: rules: ${r.def.name}: ${r.error}`);
