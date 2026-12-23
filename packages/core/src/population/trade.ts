/**
 * Trade (POPULATION.md §4.4): how much grain a settlement can bring in, and where it comes from.
 *
 * Each settlement has an access (land, road, river, coast, port, major port) from its locality and
 * tags, and that sets the most of its grain it can import. Grain travels over a network: along route
 * notes (roads) and rivers, overland between near neighbours, and from the sea through ports. Each
 * importer takes its grain from the cheapest sources first (the sea at a port, or a settlement that
 * exports), within the cost grain can bear. A siege or blockade (an event whose imports effect is 0)
 * closes a settlement: the sea can't reach the land through it, and no trade passes it.
 *
 * Portals carry grain only where the author says so (`trade.portals`, or `trade` on the portal): between
 * the settlement nearest each end, in the years it opens (PLANES.md C6).
 */
import { resolveLocality } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { portalAt, portalOpenings, portals } from "../planes/portals.ts";
import { capacityOf, noteInputs, populationKind, resolveCoefficients, round } from "./model.ts";
import type { Access } from "./profile.ts";
import { unitsPerKm } from "./rings.ts";
import { eventKind } from "./simulate.ts";

export type TradeMode = "sea" | "river" | "road" | "land" | "portal";
export interface TradeNode {
  path: VaultPath;
  title: string;
  space: string;
  x: number;
  y: number;
  population: number;
  access: Access;
  /** Why it has that access. */
  accessWhy: string;
  /** The most of its grain it can import. */
  cap: number;
  /** The share it imports (its imports coefficient), and what it can get of it (capped). */
  imports: number;
  importShare: number;
  /** People's worth of grain it imports, and sells. */
  need: number;
  exports: number;
  /** A port: the sea's grain lands here. */
  sea: boolean;
  /** Closed by a siege or blockade. */
  blocked?: { path: VaultPath; title: string };
}
export interface TradeEdge { a: number; b: number; mode: TradeMode; km: number; cost: number; via?: VaultPath; /** Grain only goes from a to b. */ oneWay?: boolean }
export interface ImportFlow {
  to: VaultPath;
  /** The port the sea's grain lands at, or the exporting settlement. */
  from: VaultPath;
  fromSea: boolean;
  /** People's worth of grain a year. */
  people: number;
  cost: number;
  /** Settlements on the way, from the source to the importer. */
  route: VaultPath[];
  modes: TradeMode[];
  /** The portals it comes through. */
  portals: VaultPath[];
}
export interface TradeNet {
  t: number;
  nodes: TradeNode[];
  edges: TradeEdge[];
  flows: ImportFlow[];
  /** Per importer: the share of its imports that arrives. */
  delivered: Map<VaultPath, number>;
  hints: Map<VaultPath, string[]>;
}

const nameOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().replace(/^\[\[|\]\]$/g, "").replace(/\|.*$/, "") : undefined);
const listOf = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(nameOf).filter((x): x is string => !!x);
const tagsOf = (n: NoteRecord) => listOf(n.data.tags).map((t) => t.replace(/^#/, "").toLowerCase());

// ---------- blockades ----------

export interface TradeBlock { node: VaultPath; event: VaultPath; title: string; from: number; to: number }
const blockCache = new WeakMap<Vault, { version: number; list: TradeBlock[] }>();

/** Every siege or blockade that closes a settlement to trade, with its days (cached per vault version). */
export function tradeBlocks(vault: Vault): TradeBlock[] {
  const c = blockCache.get(vault);
  if (c && c.version === vault.version) return c.list;
  const list: TradeBlock[] = [];
  for (const e of vault.notes.values()) {
    const kind = eventKind(vault, e);
    const def = kind ? vault.population.events.get(kind) : undefined;
    const own = e.data["pop-imports"];
    const value = typeof own === "number" ? own : Array.isArray(own) && typeof own[0] === "number" ? own[0] : def?.imports?.value;
    if (value === undefined || value > 0.5) continue;
    const nt = vault.time.noteTime(e);
    if (!nt.start) continue;
    const years = def?.imports?.years;
    const to = nt.end ? nt.end.to : typeof years === "number" ? nt.start.from + years * vault.calendars.default.meanYear : nt.start.to;
    for (const a of listOf(e.data.at)) {
      const p = vault.resolveLoose(a);
      const n = p ? vault.get(p) : undefined;
      if (n && populationKind(vault, n) === "settlement") list.push({ node: n.path, event: e.path, title: e.title, from: nt.start.from, to });
    }
  }
  blockCache.set(vault, { version: vault.version, list });
  return list;
}

export function blockedAt(vault: Vault, day: number): Map<VaultPath, TradeBlock> {
  const out = new Map<VaultPath, TradeBlock>();
  for (const b of tradeBlocks(vault)) if (day >= b.from && day <= b.to && !out.has(b.node)) out.set(b.node, b);
  return out;
}

// ---------- portals ----------

const portalCache = new WeakMap<Vault, { version: number; list: NoteRecord[]; years: Map<number, NoteRecord[]> }>();

/** The portals that carry grain and are open on some day of the year `t` is in (cached per vault version). */
export function tradePortals(vault: Vault, t: number): NoteRecord[] {
  let c = portalCache.get(vault);
  if (!c || c.version !== vault.version) {
    c = { version: vault.version, years: new Map(), list: portals(vault).filter((n) => (typeof n.data.trade === "boolean" ? n.data.trade : vault.population.trade.portals)) };
    portalCache.set(vault, c);
  }
  if (!c.list.length) return c.list;
  const cal = vault.calendars.default, year = cal.fromWorld(Math.floor(t)).year;
  let open = c.years.get(year);
  if (!open) { const a = cal.daysBeforeYear(year) + (cal.def.epochOffset ?? 0), b = a + cal.daysInYear(year) - 1; c.years.set(year, open = c.list.filter((n) => portalOpenings(vault, n, a, b).length > 0)); }
  return open;
}

// ---------- the network ----------

function segDist(p: [number, number], a: [number, number], b: [number, number]): { d: number; u: number } {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const u = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return { d: Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy), u };
}

/** A settlement's access to trade, and the cap that gives its imports. */
export function accessOf(vault: Vault, n: NoteRecord, t: Cursor): { access: Access; why: string; cap: number } {
  const caps = vault.population.trade.caps;
  const own = typeof n.data["import-cap"] === "number" ? (n.data["import-cap"] as number) : undefined;
  const tags = tagsOf(n);
  const here = vault.time.placeAt(n, t);
  let access: Access = "land", why = "no road, river or sea";
  const isPort = tags.includes("port") || n.data.port === true;
  if (isPort) { access = tags.includes("major") ? "major-port" : "port"; why = tags.includes("major") ? "a major port (tags port and major)" : "a port (tag port)"; }
  else if (here) {
    const l = resolveLocality(vault, here.space, [here.x, here.y], t);
    const snap = vault.population.trade.snapKm * unitsPerKm(vault.spaceDef(here.space).units);
    if (l.coast) { access = "coast"; why = "on the coast"; }
    else if (l.river && l.river.distance <= snap) { access = "river"; why = `on ${vault.get(l.river.note)?.title ?? "a river"}`; }
    else if (l.road && l.road.distance <= snap) { access = "road"; why = `on ${vault.get(l.road.note)?.title ?? "a road"}`; }
  }
  return { access, why: own !== undefined ? `${why}; the note's import-cap` : why, cap: own ?? caps[access] };
}

const netCache = new WeakMap<Vault, { version: number; key: string; net: TradeNet }[]>();

/**
 * The trade network at t: settlements, the ways between them, and where every importer's grain
 * comes from. `blocked` closes settlements (by default, the sieges and blockades at t).
 */
export function tradeNetwork(vault: Vault, t: number, blocked: Map<VaultPath, TradeBlock> = blockedAt(vault, t)): TradeNet {
  const Y = vault.calendars.default.meanYear;
  // the network's shape changes slowly: cache by decade, by which settlements are closed and by the portals open
  const gates = tradePortals(vault, t);
  const key = `${Math.floor(t / (10 * Y))}|${[...blocked.keys()].sort().join(",")}|${gates.map((n) => n.path).join(",")}`;
  const cached = netCache.get(vault)?.find((c) => c.version === vault.version && c.key === key);
  if (cached) return cached.net;
  const ts = vault.population.trade;
  const nodes: TradeNode[] = [];
  const hints = new Map<VaultPath, string[]>();
  const hint = (p: VaultPath, h: string) => { const l = hints.get(p) ?? []; l.push(h); hints.set(p, l); };
  for (const n of vault.notes.values()) {
    if (populationKind(vault, n) !== "settlement") continue;
    const here = vault.time.placeAt(n, t);
    if (!here) continue;
    const inputs = noteInputs(vault, n, t);
    const P = inputs.population ?? 0;
    if (!(P > 0)) continue;
    const c = resolveCoefficients(vault.population, inputs);
    const imports = c.values.get("imports")!.value, exports = c.values.get("exports")!.value;
    const a = accessOf(vault, n, t);
    const importShare = Math.min(imports, a.cap);
    if (imports > a.cap + 1e-9) hint(n.path, `It imports ${round(imports * 100)} % of its grain, but ${a.why} it can bring in at most ${round(a.cap * 100)} %.`);
    const b = blocked.get(n.path);
    nodes.push({
      path: n.path, title: n.title, space: here.space, x: here.x, y: here.y, population: P, access: a.access, accessWhy: a.why, cap: a.cap,
      imports, importShare, need: P * importShare, exports: P * exports, sea: a.access === "port" || a.access === "major-port" || a.access === "coast",
      blocked: b ? { path: b.event, title: b.title } : undefined,
    });
  }
  const idx = new Map(nodes.map((nd, i) => [nd.path, i]));
  const edges: TradeEdge[] = [];
  const kmIn = (space: string) => unitsPerKm(vault.spaceDef(space).units);
  // along routes (roads) and rivers
  for (const r of vault.notes.values()) {
    const mode: TradeMode | null = vault.schemas.isA(r.type, "route") ? "road" : vault.schemas.isA(r.type, "river") ? "river" : null;
    if (!mode) continue;
    const sh = vault.shapeAt(r, t);
    if (!sh || sh.shape.kind !== "line") continue;
    const upk = kmIn(sh.space);
    for (const line of sh.shape.lines) {
      // arc length to each vertex
      const arc = [0];
      for (let i = 1; i < line.length; i++) arc.push(arc[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
      const on: { i: number; s: number }[] = [];
      nodes.forEach((nd, i) => {
        if (nd.space !== sh.space) return;
        let best = { d: Infinity, s: 0 };
        for (let k = 1; k < line.length; k++) {
          const q = segDist([nd.x, nd.y], line[k - 1] as [number, number], line[k] as [number, number]);
          if (q.d < best.d) best = { d: q.d, s: arc[k - 1] + q.u * (arc[k] - arc[k - 1]) };
        }
        if (best.d / upk <= ts.snapKm) on.push({ i, s: best.s });
      });
      on.sort((a, b) => a.s - b.s);
      for (let k = 1; k < on.length; k++) {
        const km = (on[k].s - on[k - 1].s) / upk;
        edges.push({ a: on[k - 1].i, b: on[k].i, mode, km, cost: km * ts.costs[mode], via: r.path });
      }
    }
  }
  // overland between near neighbours
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    if (nodes[i].space !== nodes[j].space) continue;
    const km = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) / kmIn(nodes[i].space);
    if (km <= ts.overlandKm) edges.push({ a: i, b: j, mode: "land", km, cost: km * ts.costs.land });
  }
  // through portals, between the settlement nearest each end
  for (const g of gates) {
    const p = portalAt(vault, g, t);
    if (!p.near || !p.far) continue;
    const nearest = (at: { space: string; x: number; y: number }) => {
      let best = { i: -1, km: ts.portalKm };
      nodes.forEach((nd, i) => { if (nd.space !== at.space) return; const km = Math.hypot(nd.x - at.x, nd.y - at.y) / kmIn(at.space); if (km < best.km || (best.i < 0 && km <= best.km)) best = { i, km }; });
      return best;
    };
    const a = nearest(p.near), b = nearest(p.far), km = a.km + b.km;
    if (a.i >= 0 && b.i >= 0 && a.i !== b.i) edges.push({ a: a.i, b: b.i, mode: "portal", km, cost: km * ts.costs.land, via: g.path, ...(p.oneWay ? { oneWay: true } : {}) });
  }
  const adj: { to: number; e: TradeEdge }[][] = nodes.map(() => []);
  // followed from an importer to its sources, against the way the grain goes
  for (const e of edges) { if (!e.oneWay) adj[e.a].push({ to: e.b, e }); adj[e.b].push({ to: e.a, e }); }

  // each importer: the cheapest way to every source (no passing a closed settlement)
  interface Cand { imp: number; src: number; sea: boolean; cost: number; route: number[]; modes: TradeMode[]; portals: VaultPath[] }
  const cands: Cand[] = [];
  nodes.forEach((nd, i) => {
    if (!(nd.need > 0) || nd.blocked) { if (nd.need > 0 && nd.blocked) hint(nd.path, `${nd.blocked.title} closes it: no grain comes in.`); return; }
    const dist = nodes.map(() => Infinity), prev = nodes.map(() => -1), how = nodes.map((): TradeEdge | null => null);
    dist[i] = 0;
    const done = new Set<number>();
    for (;;) {
      let u = -1;
      for (let k = 0; k < nodes.length; k++) if (!done.has(k) && dist[k] < Infinity && (u < 0 || dist[k] < dist[u])) u = k;
      if (u < 0) break;
      done.add(u);
      if (u !== i && nodes[u].blocked) continue; // grain can't pass a closed settlement
      for (const { to, e } of adj[u]) if (dist[u] + e.cost < dist[to] && dist[u] + e.cost <= ts.maxCost) { dist[to] = dist[u] + e.cost; prev[to] = u; how[to] = e; }
    }
    for (let k = 0; k < nodes.length; k++) {
      if (dist[k] === Infinity || nodes[k].blocked) continue;
      const route: number[] = [], modes: TradeMode[] = [], through: VaultPath[] = [];
      for (let c = k; c >= 0; c = prev[c]) { route.push(c); const e = how[c]; if (e) { modes.push(e.mode); if (e.mode === "portal") through.push(e.via!); } }
      // walking back from the source gives the route (and its modes) from the source to the importer
      if (nodes[k].sea) cands.push({ imp: i, src: k, sea: true, cost: dist[k], route, modes, portals: through });
      if (k !== i && nodes[k].exports > 0) cands.push({ imp: i, src: k, sea: false, cost: dist[k], route, modes, portals: through });
    }
  });
  // the cheapest first, until each importer has what it needs (the sea never runs out)
  cands.sort((a, b) => a.cost - b.cost || Number(b.sea) - Number(a.sea));
  const left = nodes.map((nd) => nd.need), stock = nodes.map((nd) => nd.exports);
  const flows: ImportFlow[] = [];
  for (const c of cands) {
    if (left[c.imp] <= 1e-9) continue;
    const take = c.sea ? left[c.imp] : Math.min(left[c.imp], stock[c.src]);
    if (!(take > 0)) continue;
    left[c.imp] -= take;
    if (!c.sea) stock[c.src] -= take;
    flows.push({ to: nodes[c.imp].path, from: nodes[c.src].path, fromSea: c.sea, people: take, cost: c.cost, route: c.route.map((k) => nodes[k].path), modes: c.modes, portals: c.portals });
  }
  const delivered = new Map<VaultPath, number>();
  nodes.forEach((nd, i) => {
    if (!(nd.need > 0)) return;
    const got = (nd.need - left[i]) / nd.need;
    delivered.set(nd.path, got);
    if (got < 0.999 && !nd.blocked) hint(nd.path, got <= 0 ? `No port or exporter is within reach (grain goes ${round(ts.maxCost / ts.costs.road)} km by road, ${round(ts.maxCost / ts.costs.river)} km by river): none of its imports arrive.` : `Only ${round(got * 100)} % of its imports arrive: the sources within reach can't spare more.`);
  });
  const net: TradeNet = { t, nodes, edges, flows, delivered, hints };
  const l = (netCache.get(vault) ?? []).filter((c) => c.version === vault.version).slice(-40);
  l.push({ version: vault.version, key, net });
  netCache.set(vault, l);
  return net;
}

/** The share of a settlement's imports that arrives at day t (1 when it imports nothing). */
export function importSupply(vault: Vault, n: NoteRecord, t: number): number {
  const net = tradeNetwork(vault, t);
  return net.delivered.get(n.path) ?? (net.nodes.find((nd) => nd.path === n.path)?.blocked && net.nodes.find((nd) => nd.path === n.path)!.need > 0 ? 0 : 1);
}

export interface TradeReport {
  node?: TradeNode;
  flowsIn: ImportFlow[];
  flowsOut: ImportFlow[];
  /** What the land within capacity-km feeds, with its imports as they arrive and as asked. */
  kLocal: number;
  kWithImports: number;
  kAsked: number;
  hints: string[];
  /** Settlements whose grain passes through or comes from this one. */
  dependents: { path: VaultPath; title: string; people: number; share: number }[];
}

/** A settlement's trade at t: its access and cap, where its grain comes from, and who depends on it. */
export function tradeFor(vault: Vault, n: NoteRecord, t: number): TradeReport {
  const net = tradeNetwork(vault, t);
  const node = net.nodes.find((x) => x.path === n.path);
  const flowsIn = net.flows.filter((f) => f.to === n.path);
  const flowsOut = net.flows.filter((f) => f.to !== n.path && f.route.includes(n.path));
  const c = resolveCoefficients(vault.population, noteInputs(vault, n, t));
  const ownKm = vault.time.valueAt(n, "capacity-km", t);
  const ha = Math.PI * (typeof ownKm === "number" && ownKm > 0 ? ownKm : vault.population.growth.capacityKm) ** 2 * 100;
  const withImp = (share: number) => { const values = new Map(c.values); const v = values.get("imports")!; values.set("imports", { ...v, value: share }); return capacityOf({ ...c, values }, ha).population; };
  const delivered = net.delivered.get(n.path) ?? (node?.blocked && node.need > 0 ? 0 : 1);
  const asked = node?.importShare ?? c.values.get("imports")!.value;
  const deps = new Map<VaultPath, { path: VaultPath; title: string; people: number; share: number }>();
  for (const f of flowsOut) {
    const to = net.nodes.find((x) => x.path === f.to)!;
    const d = deps.get(f.to) ?? { path: f.to, title: to.title, people: 0, share: 0 };
    d.people += f.people;
    d.share = d.people / Math.max(1, to.population);
    deps.set(f.to, d);
  }
  return {
    node, flowsIn, flowsOut, kLocal: withImp(0), kWithImports: withImp(asked * delivered), kAsked: withImp(asked),
    hints: net.hints.get(n.path) ?? [], dependents: [...deps.values()].sort((a, b) => b.people - a.people),
  };
}
