/**
 * Scenarios (§9.6, §9.7): the choreography of a battle, skirmish, war, journey or spread, kept in a
 * `*.scenario.json` sidecar next to its history note.
 *
 * Times inside a scenario are strings (`"07:00"`, `"D2 06:30"`, `"1040-03-12T07:00"`, or `"R3:2"` in
 * skirmishes). They are compiled once into minutes from the scenario's start (`T`), and every frame
 * is a pure function of the compiled scenario and T: scrubbing back is as cheap as playing forward.
 */
import type { MultiPoly, Pt, Ring } from "./geometry.ts";
import { dist, lineLength, simplify } from "./geometry.ts";

export const SCENARIO_FORMAT = "worldbuilder-scenario/1";

export type Scale = "field" | "skirmish" | "world";
export const STATUSES = ["marching", "holding", "engaged", "charging", "routed", "destroyed", "hidden"] as const;
export const UNIT_KINDS = ["infantry", "cavalry", "archers", "artillery", "siege", "ships", "hero", "monster", "supply", "army"] as const;
export const CONDITIONS = ["prone", "stunned", "hidden", "poisoned", "grappled", "frightened", "unconscious", "dead"] as const;

export interface Formation { width: number; depth: number; shape?: "line" | "column" | "wedge" | "square" }
export const FORMATIONS: Record<string, Formation> = {
  line: { width: 180, depth: 30, shape: "line" },
  column: { width: 30, depth: 150, shape: "column" },
  wedge: { width: 120, depth: 80, shape: "wedge" },
  square: { width: 80, depth: 80, shape: "square" },
};
/** Defaults per unit kind: footprint (field scale, metres) and march speed (metres a minute). */
export const KIND_DEFAULTS: Record<string, { formation: Formation; speed: number; strength: number }> = {
  infantry: { formation: FORMATIONS.line, speed: 70, strength: 1000 },
  cavalry: { formation: { width: 140, depth: 40, shape: "line" }, speed: 250, strength: 500 },
  archers: { formation: { width: 160, depth: 25, shape: "line" }, speed: 70, strength: 600 },
  artillery: { formation: { width: 60, depth: 40, shape: "square" }, speed: 30, strength: 200 },
  siege: { formation: { width: 60, depth: 60, shape: "square" }, speed: 15, strength: 150 },
  ships: { formation: { width: 120, depth: 50, shape: "column" }, speed: 150, strength: 300 },
  hero: { formation: { width: 20, depth: 20, shape: "square" }, speed: 80, strength: 1 },
  monster: { formation: { width: 40, depth: 40, shape: "square" }, speed: 90, strength: 1 },
  supply: { formation: { width: 80, depth: 40, shape: "column" }, speed: 40, strength: 100 },
  army: { formation: { width: 30, depth: 20, shape: "square" }, speed: 20, strength: 10000 },
};

export interface Keyframe {
  t: string;
  pos?: Pt;
  facing?: number;
  strength?: number;
  status?: string;
  /** Points the unit passes on its way to this keyframe's position. */
  path?: Pt[];
  uncertain?: boolean;
  hp?: number;
  conditions?: string[];
}
export interface Unit {
  id: string;
  name: string;
  note?: string;
  side?: string;
  kind?: string;
  strength?: number;
  formation?: Formation;
  group?: string;
  /** Skirmish: a token (one creature) rather than a block. */
  token?: boolean;
  hp?: number;
  "max-hp"?: number;
  secret?: boolean;
  "secret-until"?: string;
  track: Keyframe[];
}
export interface Side { name?: string; faction?: string; color: string }
export interface Phase { id: string; name: string; start: string; end: string; narrative?: string }
export interface Poi { id: string; name: string; pos: Pt; note?: string; secret?: boolean }
export interface AreaKey { t: string; shape?: string; polys?: MultiPoly; opacity?: number }
export interface Area {
  id: string; kind?: string; label?: string; side?: string; color?: string;
  /** A region note: "commit to borders" writes this area as its new shape. */
  region?: string;
  secret?: boolean; keys: AreaKey[];
}
export interface Annotation {
  id: string; kind: "arrow" | "line" | "label" | "circle" | "cone";
  side?: string; color?: string; from?: string; to?: string; path?: Pt[]; pos?: Pt; radius?: number; angle?: number; label?: string; secret?: boolean;
}
export interface Moment { id: string; t: string; text: string; note?: string; pos?: Pt; icon?: string; secret?: boolean; scenario?: string }
export interface CameraKey { t: string; center: Pt; zoom: number }
export interface Scenario {
  format: string;
  note?: string;
  space?: string;
  scale?: Scale;
  calendar?: string;
  start: string;
  end?: string;
  "round-length"?: number;
  initiative?: string[];
  sides: Record<string, Side>;
  phases: Phase[];
  pois: Poi[];
  units: Unit[];
  areas: Area[];
  annotations: Annotation[];
  moments: Moment[];
  camera: CameraKey[];
  shapes: Record<string, MultiPoly>;
}

export function newScenario(o: { note?: string; space?: string; scale?: Scale; start: string; end?: string }): Scenario {
  return {
    format: SCENARIO_FORMAT, note: o.note, space: o.space, scale: o.scale ?? "field", start: o.start, end: o.end,
    ...(o.scale === "skirmish" ? { "round-length": 6, initiative: [] } : {}),
    sides: {}, phases: [], pois: [], units: [], areas: [], annotations: [], moments: [], camera: [], shapes: {},
  };
}

// ---------- time ----------

/** Turns a date string into a world day (from the vault's calendars). */
export type DayOf = (date: string) => number | undefined;

export interface Clock {
  scale: Scale;
  /** World day (fractional) of T = 0. */
  origin: number;
  /** Minute of the start day at T = 0. */
  startMinute: number;
  roundLength: number;   // seconds
  turns: number;
  parse(t: string): number | undefined;
  format(T: number): string;
  world(T: number): number;
  fromWorld(day: number): number;
  /** Duration of the scenario in minutes. */
  end: number;
}

const HHMM = /^(?:D(\d+)\s+)?(\d{1,2}):(\d{2})$/;
const ROUND = /^R(\d+)(?::(\d+))?$/;
const FULL = /^(-?\d+(?:-\d{1,2}){0,2})(?:T(\d{1,2}):(\d{2}))?$/;

export function makeClock(s: Pick<Scenario, "start" | "end" | "scale" | "round-length" | "initiative">, dayOf: DayOf, turnsHint = 1): Clock | string {
  const m = FULL.exec(String(s.start ?? "").trim());
  if (!m) return `start "${s.start}" isn't a date like 1040-03-12T05:30`;
  const day = dayOf(m[1]);
  if (day === undefined) return `start "${s.start}" isn't a valid date`;
  const startMinute = m[2] ? Number(m[2]) * 60 + Number(m[3]) : 0;
  const scale: Scale = s.scale === "skirmish" || s.scale === "world" ? s.scale : "field";
  const roundLength = Number(s["round-length"]) > 0 ? Number(s["round-length"]) : 6;
  const turns = Math.max(1, s.initiative?.length ?? 0, turnsHint);
  const clock: Clock = {
    scale, origin: Math.floor(day) + startMinute / 1440, startMinute, roundLength, turns, end: 0,
    parse(t: string) {
      const v = String(t ?? "").trim();
      let r: RegExpExecArray | null;
      if ((r = ROUND.exec(v))) {
        const round = Number(r[1]), turn = r[2] ? Number(r[2]) : 1;
        if (round < 1 || turn < 1) return undefined;
        return (((round - 1) + (turn - 1) / clock.turns) * roundLength) / 60;
      }
      if ((r = HHMM.exec(v))) {
        const d = r[1] ? Number(r[1]) : 1, h = Number(r[2]), mi = Number(r[3]);
        if (d < 1 || h > 23 || mi > 59) return undefined;
        return (d - 1) * 1440 + h * 60 + mi - startMinute;
      }
      if ((r = FULL.exec(v))) {
        const dd = dayOf(r[1]);
        if (dd === undefined) return undefined;
        const mins = r[2] ? Number(r[2]) * 60 + Number(r[3]) : 0;
        return (Math.floor(dd) - Math.floor(day)) * 1440 + mins - startMinute;
      }
      return undefined;
    },
    format(T: number) {
      if (scale === "skirmish") {
        const turnLen = roundLength / 60 / clock.turns;
        const k = Math.max(0, Math.round(T / turnLen));
        const round = Math.floor(k / clock.turns) + 1, turn = (k % clock.turns) + 1;
        return clock.turns > 1 ? `R${round}:${turn}` : `R${round}`;
      }
      const abs = Math.round(T + startMinute);
      const d = Math.floor(abs / 1440), rem = ((abs % 1440) + 1440) % 1440;
      const hm = `${String(Math.floor(rem / 60)).padStart(2, "0")}:${String(rem % 60).padStart(2, "0")}`;
      return d > 0 ? `D${d + 1} ${hm}` : d < 0 ? `D${d + 1} ${hm}` : hm;
    },
    world: (T: number) => clock.origin + T / 1440,
    fromWorld: (w: number) => (w - clock.origin) * 1440,
  };
  return clock;
}

/** A time label for display: clock time, day and round. */
export function timeLabel(c: Clock, T: number): string {
  if (c.scale === "skirmish") {
    const turnLen = c.roundLength / 60 / c.turns;
    const k = Math.max(0, Math.floor(T / turnLen + 1e-6));
    const round = Math.floor(k / c.turns) + 1, turn = (k % c.turns) + 1;
    return `Round ${round}${c.turns > 1 ? `, turn ${turn}` : ""}`;
  }
  if (c.scale === "world") return "";
  const abs = Math.floor(T + c.startMinute + 1e-6);
  const d = Math.floor(abs / 1440), rem = ((abs % 1440) + 1440) % 1440;
  const hm = `${String(Math.floor(rem / 60)).padStart(2, "0")}:${String(rem % 60).padStart(2, "0")}`;
  return d ? `Day ${d + 1}, ${hm}` : hm;
}

// ---------- parsing and writing ----------

const isPt = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const pts = (v: unknown): Pt[] | undefined => (Array.isArray(v) && v.every(isPt) ? (v as Pt[]).map((p) => [p[0], p[1]]) : undefined);
/** Accepts a ring list (one polygon) or a list of polygons. */
function multi(v: unknown): MultiPoly | undefined {
  if (!Array.isArray(v) || !v.length) return undefined;
  if (v.every((r) => pts(r))) return [(v as Pt[][]).map((r) => r.map((p) => [p[0], p[1]] as Pt))];
  if (v.every((p) => Array.isArray(p) && p.every((r: unknown) => pts(r)))) return (v as Pt[][][]).map((p) => p.map((r) => r.map((q) => [q[0], q[1]] as Pt)));
  return undefined;
}
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export interface ParsedScenario { scenario?: Scenario; errors: string[]; warnings: string[] }

/** Read a scenario file. Errors mean it can't be used (it opens read-only); warnings name skipped parts. */
export function parseScenario(text: string): ParsedScenario {
  const errors: string[] = [], warnings: string[] = [];
  let o: any;
  try { o = JSON.parse(text); } catch (e) { return { errors: [`not valid JSON: ${e instanceof Error ? e.message : e}`], warnings }; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return { errors: ["the file should hold one JSON object"], warnings };
  const fmt = String(o.format ?? "");
  if (!fmt.startsWith("worldbuilder-scenario/")) errors.push(`format should be "${SCENARIO_FORMAT}"`);
  else if (Number(fmt.split("/")[1]) > 1) warnings.push(`made by a newer Worldbuilder (${fmt}); some parts may be ignored`);
  if (!str(o.start)) errors.push("start is missing (a date like 1040-03-12T05:30)");
  if (errors.length) return { errors, warnings };
  const ids = new Set<string>();
  const id = (v: unknown, prefix: string, k: number) => {
    let s = str(v) ?? `${prefix}${k + 1}`;
    while (ids.has(s)) s += "'";
    ids.add(s);
    return s;
  };
  const list = (v: unknown, what: string): any[] => { if (v === undefined) return []; if (Array.isArray(v)) return v.filter((x) => x && typeof x === "object"); warnings.push(`${what} should be a list`); return []; };
  const sides: Record<string, Side> = {};
  if (o.sides && typeof o.sides === "object") for (const [k, v] of Object.entries<any>(o.sides)) sides[k] = { name: str(v?.name), faction: str(v?.faction), color: str(v?.color) ?? "#888888" };
  const shapes: Record<string, MultiPoly> = {};
  if (o.shapes && typeof o.shapes === "object") for (const [k, v] of Object.entries(o.shapes)) { const m = multi(v); if (m) shapes[k] = m; else warnings.push(`shape ${k} isn't a list of rings`); }
  const key = (k: any): Keyframe | null => {
    const t = str(k.t);
    if (!t) return null;
    const f: Keyframe = { t };
    if (isPt(k.pos)) f.pos = [k.pos[0], k.pos[1]];
    if (num(k.facing) !== undefined) f.facing = k.facing;
    if (num(k.strength) !== undefined) f.strength = k.strength;
    if (str(k.status)) f.status = k.status;
    const p = pts(k.path); if (p?.length) f.path = p;
    if (k.uncertain === true) f.uncertain = true;
    if (num(k.hp) !== undefined) f.hp = k.hp;
    if (Array.isArray(k.conditions)) f.conditions = k.conditions.filter((c: unknown) => typeof c === "string");
    return f;
  };
  const units: Unit[] = list(o.units, "units").map((u, k) => {
    const out: Unit = { id: id(u.id, "u", k), name: str(u.name) ?? `Unit ${k + 1}`, track: [] };
    for (const f of ["note", "side", "kind", "group", "secret-until"] as const) if (str(u[f])) (out as any)[f] = u[f];
    if (num(u.strength) !== undefined) out.strength = u.strength;
    if (num(u.hp) !== undefined) out.hp = u.hp;
    if (num(u["max-hp"]) !== undefined) out["max-hp"] = u["max-hp"];
    if (u.token === true) out.token = true;
    if (u.secret === true) out.secret = true;
    if (u.formation && num(u.formation.width) && num(u.formation.depth)) out.formation = { width: u.formation.width, depth: u.formation.depth, ...(str(u.formation.shape) ? { shape: u.formation.shape } : {}) };
    out.track = list(u.track, `track of ${out.name}`).map(key).filter((x): x is Keyframe => !!x);
    if (out.side && !sides[out.side]) warnings.push(`${out.name}: no side "${out.side}"`);
    if (!out.track.length) warnings.push(`${out.name} has no keyframes`);
    return out;
  });
  const phases: Phase[] = list(o.phases, "phases").filter((p) => str(p.start) && str(p.end)).map((p, k) => ({ id: id(p.id, "p", k), name: str(p.name) ?? `Phase ${k + 1}`, start: p.start, end: p.end, ...(str(p.narrative) ? { narrative: p.narrative } : {}) }));
  const pois: Poi[] = list(o.pois, "pois").filter((p) => isPt(p.pos)).map((p, k) => ({ id: id(p.id, "poi", k), name: str(p.name) ?? "", pos: [p.pos[0], p.pos[1]], ...(str(p.note) ? { note: p.note } : {}), ...(p.secret === true ? { secret: true } : {}) }));
  const areas: Area[] = list(o.areas, "areas").map((a, k) => {
    const out: Area = { id: id(a.id, "a", k), keys: [] };
    for (const f of ["kind", "label", "side", "color", "region"] as const) if (str(a[f])) (out as any)[f] = a[f];
    if (a.secret === true) out.secret = true;
    out.keys = list(a.keys, `keys of area ${out.id}`).filter((x) => str(x.t)).map((x) => {
      const kf: AreaKey = { t: x.t };
      if (str(x.shape)) { kf.shape = x.shape; if (!shapes[x.shape]) warnings.push(`area ${out.id}: no shape "${x.shape}"`); }
      const m = multi(x.polys); if (m) kf.polys = m;
      if (num(x.opacity) !== undefined) kf.opacity = x.opacity;
      return kf;
    });
    return out;
  });
  const annotations: Annotation[] = list(o.annotations, "annotations").map((a, k) => {
    const kind = ["arrow", "line", "label", "circle", "cone"].includes(a.kind) ? a.kind : "arrow";
    const out: Annotation = { id: id(a.id, "n", k), kind };
    for (const f of ["side", "color", "from", "to", "label"] as const) if (str(a[f])) (out as any)[f] = a[f];
    const p = pts(a.path); if (p?.length) out.path = p;
    if (isPt(a.pos)) out.pos = [a.pos[0], a.pos[1]];
    if (num(a.radius) !== undefined) out.radius = a.radius;
    if (num(a.angle) !== undefined) out.angle = a.angle;
    if (a.secret === true) out.secret = true;
    return out;
  });
  const moments: Moment[] = list(o.moments, "moments").filter((m) => str(m.t) && str(m.text)).map((m, k) => {
    const out: Moment = { id: id(m.id, "m", k), t: m.t, text: m.text };
    for (const f of ["note", "icon", "scenario"] as const) if (str(m[f])) (out as any)[f] = m[f];
    if (isPt(m.pos)) out.pos = [m.pos[0], m.pos[1]];
    if (m.secret === true) out.secret = true;
    return out;
  });
  const camera: CameraKey[] = list(o.camera, "camera").filter((c) => str(c.t) && isPt(c.center) && num(c.zoom) !== undefined).map((c) => ({ t: c.t, center: [c.center[0], c.center[1]], zoom: c.zoom }));
  const scale: Scale = o.scale === "skirmish" || o.scale === "world" ? o.scale : "field";
  const scenario: Scenario = {
    format: SCENARIO_FORMAT, start: o.start, scale, sides, phases, pois, units, areas, annotations, moments, camera, shapes,
  };
  for (const f of ["note", "space", "calendar", "end"] as const) if (str(o[f])) (scenario as any)[f] = o[f];
  if (num(o["round-length"])) scenario["round-length"] = o["round-length"];
  if (Array.isArray(o.initiative)) scenario.initiative = o.initiative.filter((x: unknown) => typeof x === "string");
  return { scenario, errors, warnings };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "number" ? r2(x) : x));
/** Stable, diff-friendly JSON: one unit header, keyframe, area key or shape per line. */
export function writeScenario(s: Scenario): string {
  const lines: string[] = ["{"];
  const top: [string, unknown][] = [["format", SCENARIO_FORMAT]];
  for (const k of ["note", "space", "scale", "calendar", "start", "end", "round-length"] as const) if (s[k] !== undefined) top.push([k, s[k]]);
  if (s.initiative) top.push(["initiative", s.initiative]);
  const blocks: string[] = top.map(([k, v]) => `  ${JSON.stringify(k)}: ${j(v)}`);
  const objList = (name: string, items: unknown[]) => `  ${JSON.stringify(name)}: [${items.length ? "\n" + items.map((x) => "    " + j(x)).join(",\n") + "\n  " : ""}]`;
  blocks.push(`  "sides": {${Object.keys(s.sides).length ? "\n" + Object.entries(s.sides).map(([k, v]) => `    ${JSON.stringify(k)}: ${j(v)}`).join(",\n") + "\n  " : ""}}`);
  blocks.push(objList("phases", s.phases), objList("pois", s.pois));
  blocks.push(`  "units": [${s.units.length ? "\n" + s.units.map((u) => {
    const { track, ...head } = u;
    const h = j(head);
    return `    ${h.slice(0, -1)}${h.length > 2 ? "," : ""} "track": [${track.length ? "\n" + track.map((k) => "        " + j(k)).join(",\n") + "\n      " : ""}]}`;
  }).join(",\n") + "\n  " : ""}]`);
  blocks.push(`  "areas": [${s.areas.length ? "\n" + s.areas.map((a) => {
    const { keys, ...head } = a;
    const h = j(head);
    return `    ${h.slice(0, -1)}, "keys": [${keys.length ? "\n" + keys.map((k) => "        " + j(k)).join(",\n") + "\n      " : ""}]}`;
  }).join(",\n") + "\n  " : ""}]`);
  blocks.push(objList("annotations", s.annotations), objList("moments", s.moments), objList("camera", s.camera));
  blocks.push(`  "shapes": {${Object.keys(s.shapes).length ? "\n" + Object.entries(s.shapes).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `    ${JSON.stringify(k)}: ${j(v)}`).join(",\n") + "\n  " : ""}}`);
  lines.push(blocks.join(",\n"), "}");
  return lines.join("\n") + "\n";
}

// ---------- compiling ----------

export interface CKey { T: number; pos: Pt; facing: number; strength?: number; status: string; hp?: number; conditions: string[]; uncertain: boolean; route: Pt[]; routeLen: number; raw: Keyframe; index: number }
export interface CUnit { u: Unit; keys: CKey[]; secretUntil?: number; startStrength: number }
export interface CArea { a: Area; keys: { T: number; polys: MultiPoly | null; opacity: number; index: number }[] }
export interface Compiled {
  s: Scenario;
  clock: Clock;
  units: CUnit[];
  areas: CArea[];
  phases: (Phase & { T0: number; T1: number })[];
  moments: (Moment & { T: number })[];
  annotations: (Annotation & { T0: number; T1: number })[];
  camera: (CameraKey & { T: number })[];
  /** Ticks for the playback bar: every keyframe time. */
  keyTimes: number[];
  warnings: string[];
  /** Scenario span in minutes: [0, end]. */
  end: number;
}

const normAngle = (a: number) => ((a % 360) + 540) % 360 - 180;

export function compileScenario(s: Scenario, dayOf: DayOf): Compiled | string {
  // a skirmish's turns per round: the initiative order, else the highest turn any time mentions
  let turnsHint = 1;
  const scanT = (t?: string) => { const m = t ? ROUND.exec(t.trim()) : null; if (m?.[2]) turnsHint = Math.max(turnsHint, Number(m[2])); };
  for (const u of s.units) u.track.forEach((k) => scanT(k.t));
  s.moments.forEach((m) => scanT(m.t));
  const clock = makeClock(s, dayOf, turnsHint);
  if (typeof clock === "string") return clock;
  const warnings: string[] = [];
  const T = (t: string | undefined, what: string): number | undefined => {
    if (t === undefined) return undefined;
    const v = clock.parse(t);
    if (v === undefined) warnings.push(`${what}: "${t}" isn't a time like 07:00, D2 06:30, R3:2 or a date`);
    return v;
  };
  let maxT = 0;
  const units: CUnit[] = s.units.map((u) => {
    const raw = u.track.map((k, index) => ({ k, index, T: T(k.t, u.name) })).filter((x) => x.T !== undefined) as { k: Keyframe; index: number; T: number }[];
    raw.sort((a, b) => a.T - b.T);
    const keys: CKey[] = [];
    let pos: Pt | undefined, facing = 0, strength = u.strength, status = "holding", hp = u.hp, conditions: string[] = [];
    for (const { k, index, T: t } of raw) {
      const prev = pos;
      if (k.pos) pos = k.pos;
      if (!pos) { warnings.push(`${u.name}: the keyframe at ${k.t} has no position yet`); continue; }
      if (k.facing !== undefined) facing = k.facing;
      if (k.strength !== undefined) strength = k.strength;
      if (k.status) status = k.status;
      if (k.hp !== undefined) hp = k.hp;
      if (k.conditions) conditions = k.conditions;
      const route: Pt[] = prev ? [prev, ...(k.path ?? []), pos] : [pos];
      keys.push({ T: t, pos, facing, strength, status, hp, conditions, uncertain: !!k.uncertain, route, routeLen: lineLength(route), raw: k, index });
      maxT = Math.max(maxT, t);
    }
    const su = u["secret-until"] ? T(u["secret-until"], `${u.name} secret-until`) : undefined;
    return { u, keys, secretUntil: su, startStrength: keys.find((k) => k.strength !== undefined)?.strength ?? u.strength ?? 0 };
  });
  const areas: CArea[] = s.areas.map((a) => {
    const keys = a.keys.map((k, index) => {
      const t = T(k.t, `area ${a.label ?? a.id}`);
      if (t === undefined) return null;
      return { T: t, polys: k.polys ?? (k.shape ? s.shapes[k.shape] ?? null : null), opacity: k.opacity ?? 1, index };
    }).filter((x): x is NonNullable<typeof x> => !!x).sort((x, y) => x.T - y.T);
    // missing shapes hold the last one
    let last: MultiPoly | null = null;
    for (const k of keys) { if (k.polys) last = k.polys; else k.polys = last; maxT = Math.max(maxT, k.T); }
    return { a, keys };
  });
  const phases = s.phases.map((p) => ({ ...p, T0: T(p.start, `phase ${p.name}`)!, T1: T(p.end, `phase ${p.name}`)! })).filter((p) => p.T0 !== undefined && p.T1 !== undefined).sort((a, b) => a.T0 - b.T0);
  for (const p of phases) maxT = Math.max(maxT, p.T1);
  const moments = s.moments.map((m) => ({ ...m, T: T(m.t, `moment ${m.text}`)! })).filter((m) => m.T !== undefined).sort((a, b) => a.T - b.T);
  const annotations = s.annotations.map((a) => ({ ...a, T0: a.from ? T(a.from, `annotation ${a.label ?? a.id}`) ?? -Infinity : -Infinity, T1: a.to ? T(a.to, `annotation ${a.label ?? a.id}`) ?? Infinity : Infinity }));
  const camera = s.camera.map((c) => ({ ...c, T: T(c.t, "camera")! })).filter((c) => c.T !== undefined).sort((a, b) => a.T - b.T);
  const endT = s.end ? T(s.end, "end") : undefined;
  const end = Math.max(endT ?? 0, maxT, clock.scale === "skirmish" ? clock.roundLength / 60 : 1);
  clock.end = end;
  const keyTimes = [...new Set(units.flatMap((u) => u.keys.map((k) => k.T)))].sort((a, b) => a - b);
  return { s, clock, units, areas, phases, moments, annotations, camera, keyTimes, warnings, end };
}

// ---------- frames ----------

export interface UnitState {
  id: string; unit: Unit; pos: Pt; facing: number; strength?: number; status: string; hp?: number; conditions: string[];
  uncertain: boolean;
  /** Hidden from players now (secret, secret-until not reached, or status hidden). */
  secretNow: boolean;
  /** Between keyframes: moving. */
  moving: boolean;
}
export interface AreaState { id: string; area: Area; polys: MultiPoly; opacity: number }
export interface Frame {
  T: number;
  phase?: Compiled["phases"][number];
  units: UnitState[];
  areas: AreaState[];
  annotations: Compiled["annotations"];
  /** Moments already passed, newest last, with minutes since. */
  moments: { m: Compiled["moments"][number]; age: number }[];
  camera?: { center: Pt; zoom: number };
}

/** Where along a polyline at fraction f (0..1) of its length, and the direction of travel there. */
export function alongRoute(route: Pt[], len: number, f: number): { p: Pt; heading: number } {
  if (route.length === 1 || len === 0) return { p: route[route.length - 1], heading: NaN };
  let d = Math.max(0, Math.min(1, f)) * len;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], s = dist(a, b);
    if (d <= s || i === route.length - 1) {
      const k = s ? Math.min(1, d / s) : 1;
      return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], heading: (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI };
    }
    d -= s;
  }
  return { p: route[route.length - 1], heading: NaN };
}

/** One unit at T, or null before its first keyframe. */
export function unitAt(cu: CUnit, T: number): Omit<UnitState, "secretNow"> | null {
  const ks = cu.keys;
  if (!ks.length || T < ks[0].T - 1e-9) return null;
  let i = ks.length - 1;
  if (T < ks[i].T) { let lo = 0, hi = ks.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ks[mid].T <= T) lo = mid; else hi = mid - 1; } i = lo; }
  const a = ks[i], b = ks[i + 1];
  if (!b || T <= a.T) return { id: cu.u.id, unit: cu.u, pos: a.pos, facing: a.facing, strength: a.strength, status: a.status, hp: a.hp, conditions: a.conditions, uncertain: false, moving: false };
  const f = (T - a.T) / (b.T - a.T);
  const { p } = alongRoute(b.route, b.routeLen, f);
  const facing = a.facing + normAngle(b.facing - a.facing) * f;
  const strength = a.strength !== undefined && b.strength !== undefined ? a.strength + (b.strength - a.strength) * f : a.strength;
  const hp = a.hp !== undefined && b.hp !== undefined ? a.hp + (b.hp - a.hp) * f : a.hp;
  const moving = b.routeLen > 0;
  return { id: cu.u.id, unit: cu.u, pos: p, facing, strength, status: a.status, hp, conditions: a.conditions, uncertain: b.uncertain, moving };
}

/** Resample a ring to n points by arc length. */
function resample(r: Ring, n: number): Ring {
  const closed = [...r, r[0]], len = lineLength(closed);
  const out: Ring = [];
  for (let k = 0; k < n; k++) out.push(alongRoute(closed, len, k / n).p);
  return out;
}
/** Morph between two areas (outer rings, paired by order; extra polygons appear at the switch). */
function morph(a: MultiPoly, b: MultiPoly, f: number): MultiPoly {
  if (f <= 0) return a;
  if (f >= 1) return b;
  const out: MultiPoly = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const pa = a[i], pb = b[i];
    if (!pa || !pb) { const p = (f < 0.5 ? pa : pb); if (p) out.push(p); continue; }
    const N = 64, ra = resample(pa[0], N), rb = resample(pb[0], N);
    // line the rings up: the rotation with the smallest total distance
    let best = 0, bestD = Infinity;
    for (let s = 0; s < N; s += 2) { let d = 0; for (let k = 0; k < N; k += 4) d += dist(ra[k], rb[(k + s) % N]); if (d < bestD) { bestD = d; best = s; } }
    out.push([ra.map((p, k) => { const q = rb[(k + best) % N]; return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f] as Pt; })]);
  }
  return out;
}

export function areaAt(ca: CArea, T: number): { polys: MultiPoly; opacity: number } | null {
  const ks = ca.keys;
  if (!ks.length || T < ks[0].T) return null;
  let i = 0;
  while (i + 1 < ks.length && ks[i + 1].T <= T) i++;
  const a = ks[i], b = ks[i + 1];
  if (!a.polys) return null;
  if (!b || !b.polys) return { polys: a.polys, opacity: a.opacity };
  const f = (T - a.T) / (b.T - a.T);
  return { polys: a.polys === b.polys ? a.polys : morph(a.polys, b.polys, f), opacity: a.opacity + (b.opacity - a.opacity) * f };
}

export interface FrameOptions { player?: boolean; momentWindow?: number }

/** Everything on the field at T. With `player`, secret elements are left out. */
export function stateAt(c: Compiled, T: number, o: FrameOptions = {}): Frame {
  const units: UnitState[] = [];
  for (const cu of c.units) {
    const st = unitAt(cu, T);
    if (!st) continue;
    const secretNow = !!cu.u.secret || (cu.secretUntil !== undefined && T < cu.secretUntil) || st.status === "hidden";
    if (o.player && secretNow) continue;
    units.push({ ...st, secretNow });
  }
  const areas: AreaState[] = [];
  for (const ca of c.areas) {
    if (o.player && ca.a.secret) continue;
    const st = areaAt(ca, T);
    if (st && st.opacity > 0.01) areas.push({ id: ca.a.id, area: ca.a, ...st });
  }
  const annotations = c.annotations.filter((a) => T >= a.T0 && T <= a.T1 && !(o.player && a.secret));
  const win = o.momentWindow ?? Math.max(30, c.end / 20);
  const moments = c.moments.filter((m) => m.T <= T + 1e-9 && !(o.player && m.secret)).map((m) => ({ m, age: T - m.T })).filter((x) => x.age <= win);
  const phase = c.phases.find((p) => T >= p.T0 && T < p.T1) ?? (T >= (c.phases.at(-1)?.T1 ?? Infinity) ? c.phases.at(-1) : undefined);
  let camera: Frame["camera"];
  if (c.camera.length) {
    let i = 0;
    while (i + 1 < c.camera.length && c.camera[i + 1].T <= T) i++;
    const a = c.camera[i], b = c.camera[i + 1];
    if (T <= a.T || !b) camera = { center: a.center, zoom: a.zoom };
    else { const f = (T - a.T) / (b.T - a.T), e = f * f * (3 - 2 * f); camera = { center: [a.center[0] + (b.center[0] - a.center[0]) * e, a.center[1] + (b.center[1] - a.center[1]) * e], zoom: a.zoom + (b.zoom - a.zoom) * e }; }
  }
  return { T, phase, units, areas, annotations, moments, camera };
}

/** Positions a unit passed through in the `window` minutes before T (for fading trails). */
export function trail(cu: CUnit, T: number, window: number, samples = 24): Pt[] {
  const t0 = Math.max(cu.keys[0]?.T ?? T, T - window);
  const out: Pt[] = [];
  for (let k = 0; k <= samples; k++) {
    const st = unitAt(cu, t0 + ((T - t0) * k) / samples);
    if (st && (!out.length || dist(out[out.length - 1], st.pos) > 1e-6)) out.push(st.pos);
  }
  return out;
}

/** Movement arrows for a time span (a phase): where each unit went, history-book style. */
export function autoArrows(c: Compiled, T0: number, T1: number, minLength?: number): { unit: CUnit; side?: string; path: Pt[] }[] {
  const min = minLength ?? extentOf(c) / 40;
  const out: { unit: CUnit; side?: string; path: Pt[] }[] = [];
  for (const cu of c.units) {
    const path: Pt[] = [];
    for (let k = 0; k <= 40; k++) {
      const st = unitAt(cu, T0 + ((T1 - T0) * k) / 40);
      if (st && (!path.length || dist(path[path.length - 1], st.pos) > 1e-6)) path.push(st.pos);
    }
    if (path.length >= 2 && lineLength(path) >= min) out.push({ unit: cu, side: cu.u.side, path: simplify(path, min / 6) });
  }
  return out;
}

function extentOf(c: Compiled): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const cu of c.units) for (const k of cu.keys) for (const p of k.route) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return Number.isFinite(x0) ? Math.hypot(x1 - x0, y1 - y0) || 1 : 1;
}

/** Strength per side over the scenario (for the live chart), and casualties at T. */
export function strengthSeries(c: Compiled, samples = 80): { side: string; points: [number, number][] }[] {
  const sides = [...new Set(c.units.map((u) => u.u.side ?? ""))];
  return sides.map((side) => ({
    side,
    points: Array.from({ length: samples + 1 }, (_, k) => {
      const T = (c.end * k) / samples;
      let total = 0;
      for (const cu of c.units) if ((cu.u.side ?? "") === side) { const st = unitAt(cu, T); total += st?.strength ?? 0; }
      return [T, total] as [number, number];
    }),
  }));
}
export function sideTotals(c: Compiled, T: number): { side: string; now: number; start: number }[] {
  const by = new Map<string, { now: number; start: number }>();
  for (const cu of c.units) {
    const side = cu.u.side ?? "";
    const e = by.get(side) ?? { now: 0, start: 0 };
    const st = unitAt(cu, T);
    e.now += st?.strength ?? 0;
    e.start += cu.startStrength;
    by.set(side, e);
  }
  return [...by].map(([side, v]) => ({ side, ...v }));
}

// ---------- editing (pure: each returns a new scenario) ----------

const clone = (s: Scenario): Scenario => JSON.parse(JSON.stringify(s));
const sameT = (c: Clock, a: string, T: number) => { const v = c.parse(a); return v !== undefined && Math.abs(v - T) < 1e-6; };

/** Record mode: create or update the unit's keyframe at T. */
export function setKey(s: Scenario, c: Clock, unitId: string, T: number, patch: Partial<Omit<Keyframe, "t">>): Scenario {
  const n = clone(s), u = n.units.find((x) => x.id === unitId);
  if (!u) return s;
  const t = c.format(T);
  const k = u.track.find((x) => sameT(c, x.t, c.parse(t)!));
  if (k) Object.assign(k, patch);
  else { u.track.push({ t, ...patch }); u.track.sort((a, b) => (c.parse(a.t) ?? 0) - (c.parse(b.t) ?? 0)); }
  for (const kk of u.track) for (const f of Object.keys(kk) as (keyof Keyframe)[]) if (kk[f] === undefined) delete kk[f];
  return n;
}
export function deleteKey(s: Scenario, unitId: string, index: number): Scenario {
  const n = clone(s), u = n.units.find((x) => x.id === unitId);
  if (!u || !u.track[index]) return s;
  u.track.splice(index, 1);
  return n;
}
/** Shift keyframes (several units at once) by dT minutes. */
export function retime(s: Scenario, c: Clock, sel: { unit: string; index: number }[], dT: number): Scenario {
  const n = clone(s);
  for (const { unit, index } of sel) {
    const k = n.units.find((x) => x.id === unit)?.track[index];
    const T = k ? c.parse(k.t) : undefined;
    if (k && T !== undefined) k.t = c.format(Math.max(-c.startMinute, T + dT));
  }
  for (const u of n.units) u.track.sort((a, b) => (c.parse(a.t) ?? 0) - (c.parse(b.t) ?? 0));
  return n;
}
export function retimeAreaKey(s: Scenario, c: Clock, areaId: string, index: number, dT: number): Scenario {
  const n = clone(s), a = n.areas.find((x) => x.id === areaId), k = a?.keys[index];
  const T = k ? c.parse(k.t) : undefined;
  if (!a || !k || T === undefined) return s;
  k.t = c.format(T + dT);
  a.keys.sort((x, y) => (c.parse(x.t) ?? 0) - (c.parse(y.t) ?? 0));
  return n;
}

export function nextId(s: Scenario, prefix: string): string {
  const used = new Set<string>([...s.units, ...s.phases, ...s.pois, ...s.areas, ...s.annotations, ...s.moments].map((x) => x.id));
  let k = 1;
  while (used.has(prefix + k)) k++;
  return prefix + k;
}

export function addUnit(s: Scenario, c: Clock, T: number, u: Omit<Unit, "id" | "track"> & { id?: string }, pos: Pt, facing = 0): { s: Scenario; id: string } {
  const n = clone(s);
  const id = u.id ?? nextId(s, "u");
  const d = KIND_DEFAULTS[u.kind ?? "infantry"] ?? KIND_DEFAULTS.infantry;
  const unit: Unit = { ...u, id, track: [{ t: c.format(T), pos, facing, ...(u.token ? (u.hp !== undefined ? { hp: u.hp } : {}) : { strength: u.strength ?? d.strength }) }] };
  if (!u.token && !unit.formation && s.scale !== "world") unit.formation = { ...d.formation };
  if (!u.token && unit.strength === undefined) unit.strength = d.strength;
  n.units.push(unit);
  if (n.scale === "skirmish" && n.initiative && !n.initiative.includes(id)) n.initiative.push(id);
  return { s: n, id };
}
export function updateUnit(s: Scenario, id: string, patch: Partial<Omit<Unit, "id" | "track">>): Scenario {
  const n = clone(s), u = n.units.find((x) => x.id === id);
  if (!u) return s;
  Object.assign(u, patch);
  for (const f of Object.keys(u) as (keyof Unit)[]) if (u[f] === undefined || u[f] === "") delete u[f];
  return n;
}
export function removeUnit(s: Scenario, id: string): Scenario {
  const n = clone(s);
  n.units = n.units.filter((u) => u.id !== id);
  if (n.initiative) n.initiative = n.initiative.filter((x) => x !== id);
  return n;
}

/** Move a group (or any units) by (dx, dy) at T, keeping their formation. */
export function moveUnits(s: Scenario, c: Compiled, ids: string[], T: number, dx: number, dy: number): Scenario {
  let n = s;
  for (const id of ids) {
    const cu = c.units.find((u) => u.u.id === id);
    const st = cu ? unitAt(cu, T) : null;
    if (st) n = setKey(n, c.clock, id, T, { pos: [st.pos[0] + dx, st.pos[1] + dy] });
  }
  return n;
}

/** Path drawing: the unit follows `path` from T0, arriving at T1 (or at its kind's speed). */
export function followPath(s: Scenario, c: Compiled, id: string, path: Pt[], T0: number, o: { T1?: number; speed?: number }): Scenario | string {
  if (path.length < 2) return "Draw at least two points.";
  const cu = c.units.find((u) => u.u.id === id);
  if (!cu) return "No such unit.";
  const len = lineLength(path);
  const speed = o.speed ?? KIND_DEFAULTS[cu.u.kind ?? "infantry"]?.speed ?? 70;
  const T1 = o.T1 ?? T0 + len / Math.max(0.001, speed);
  if (!(T1 > T0)) return "The end time must be after the start.";
  const last = path[path.length - 1], before = path[path.length - 2];
  const facing = Math.round((Math.atan2(last[0] - before[0], -(last[1] - before[1])) * 180) / Math.PI);
  let n = setKey(s, c.clock, id, T0, { pos: path[0] });
  n = setKey(n, c.clock, id, T1, { pos: last, facing, ...(path.length > 2 ? { path: path.slice(1, -1) } : {}) });
  return n;
}

/** "Hold position until…": a keyframe at T1 with the state at T0. */
export function holdUntil(s: Scenario, c: Compiled, id: string, T0: number, T1: number): Scenario {
  const cu = c.units.find((u) => u.u.id === id), st = cu ? unitAt(cu, T0) : null;
  if (!st || !(T1 > T0)) return s;
  let n = setKey(s, c.clock, id, T0, { pos: st.pos, facing: Math.round(st.facing) });
  n = setKey(n, c.clock, id, T1, { pos: st.pos, facing: Math.round(st.facing), status: "holding" });
  return n;
}

/** "Retreat along the reverse path": from T0 back along the route it came, arriving at T1, routed. */
export function retreat(s: Scenario, c: Compiled, id: string, T0: number, T1: number): Scenario | string {
  const cu = c.units.find((u) => u.u.id === id);
  if (!cu) return "No such unit.";
  const came = trail(cu, T0, T0 - (cu.keys[0]?.T ?? T0), 60).reverse();
  if (came.length < 2) return "It hasn't moved yet, so there's no path to retreat along.";
  const path = simplify(came, lineLength(came) / 200);
  const n = followPath(s, c, id, path, T0, { T1 });
  return typeof n === "string" ? n : setKey(n, c.clock, id, T1, { status: "routed" });
}

/** "Copy state from previous phase": every unit's state at the previous phase's end, keyed at T. */
export function copyPreviousPhase(s: Scenario, c: Compiled, T: number): Scenario | string {
  const prev = [...c.phases].reverse().find((p) => p.T1 <= T + 1e-6);
  if (!prev) return "There's no earlier phase.";
  let n = s;
  for (const cu of c.units) {
    const st = unitAt(cu, prev.T1);
    if (st) n = setKey(n, c.clock, cu.u.id, T, { pos: st.pos, facing: Math.round(st.facing), ...(st.strength !== undefined ? { strength: Math.round(st.strength) } : {}), status: st.status });
  }
  return n;
}

/** Phases from the note's headings, splitting the span evenly (the user then adjusts them). */
export function phasesFromHeadings(s: Scenario, c: Clock, note: string, headings: string[], end: number): Scenario {
  const n = clone(s);
  const name = note.replace(/^\[\[|\]\]$/g, "");
  const step = end / Math.max(1, headings.length);
  n.phases = headings.map((h, k) => ({ id: `p${k + 1}`, name: h, start: c.format(step * k), end: c.format(step * (k + 1)), narrative: `[[${name}#${h}]]` }));
  return n;
}

export function setList<K extends "phases" | "pois" | "annotations" | "moments" | "camera" | "areas">(s: Scenario, key: K, list: Scenario[K]): Scenario {
  const n = clone(s);
  (n as any)[key] = JSON.parse(JSON.stringify(list));
  return n;
}

/** Record an area's shape (or opacity) at T. */
export function setAreaKey(s: Scenario, c: Clock, areaId: string, T: number, patch: Partial<Omit<AreaKey, "t">>): Scenario {
  const n = clone(s), a = n.areas.find((x) => x.id === areaId);
  if (!a) return s;
  const k = a.keys.find((x) => sameT(c, x.t, T));
  if (k) { Object.assign(k, patch); if (patch.polys) delete k.shape; }
  else { a.keys.push({ t: c.format(T), ...patch }); a.keys.sort((x, y) => (c.parse(x.t) ?? 0) - (c.parse(y.t) ?? 0)); }
  return n;
}

/** Notes a scenario links to (for rename checks and backlinks). */
export function scenarioLinks(s: Scenario): { where: string; link: string }[] {
  const out: { where: string; link: string }[] = [];
  const add = (where: string, v?: string) => { if (v && /^\[\[.+\]\]$/.test(v.trim())) out.push({ where, link: v.trim().slice(2, -2).split(/[|#]/)[0] }); };
  add("note", s.note);
  for (const [k, v] of Object.entries(s.sides)) add(`side ${k}`, v.faction);
  for (const p of s.phases) add(`phase ${p.name}`, p.narrative);
  for (const p of s.pois) add(`point ${p.name}`, p.note);
  for (const u of s.units) add(`unit ${u.name}`, u.note);
  for (const a of s.areas) add(`area ${a.label ?? a.id}`, a.region);
  for (const m of s.moments) { add(`moment ${m.text}`, m.note); add(`moment ${m.text}`, m.scenario); }
  return out;
}
