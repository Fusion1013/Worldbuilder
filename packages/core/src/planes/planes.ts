/**
 * Planes (PLANES.md §4.4, §6.3): which plane a note is on, what portals join, and the settings of the
 * cosmology board. A space says its plane in config.yaml; spaces inside it are on the same one.
 */
import type { BoardSettings } from "../relations/board.ts";
import { splitLink } from "../links.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { isPlane, portalAt, portals, type PortalState } from "./portals.ts";

const linked = (vault: Vault, v: unknown): NoteRecord | undefined => {
  const x = Array.isArray(v) ? v[0] : v;
  if (typeof x !== "string" || !x.trim()) return undefined;
  const p = vault.resolve(splitLink(x.trim().replace(/^\[\[|\]\]$/g, "")).target);
  return p ? vault.get(p) : undefined;
};

/** The plane a space is on: its own `plane`, or that of the space it is in. */
export function planeOfSpace(vault: Vault, space: string): VaultPath | undefined {
  const seen = new Set<string>();
  for (let s = vault.config.spaces[space]; s && !seen.has(s.name); s = vault.config.spaces[s.parent ?? ""]) {
    seen.add(s.name);
    const n = linked(vault, s.plane);
    if (n) return isPlane(vault, n) ? n.path : undefined;
  }
  return undefined;
}

/** The plane a place is on: its own `plane`, else that of the space it is in. */
export function planeOf(vault: Vault, n: NoteRecord, t: Cursor): VaultPath | undefined {
  if (isPlane(vault, n)) return n.path;
  const own = linked(vault, vault.time.valueAt(n, "plane", t));
  if (own && isPlane(vault, own)) return own.path;
  const at = vault.time.placeAt(n, t);
  return at ? planeOfSpace(vault, at.space) : undefined;
}

export interface PlaneLink {
  a: VaultPath;
  b: VaultPath;
  portals: { path: VaultPath; state: PortalState }[];
  /** The best of its portals' states: the pair is as open as its most open portal. */
  state: PortalState;
  /** Every portal goes one way, from a to b. */
  oneWay: boolean;
}

const BEST: PortalState[] = ["open", "needs", "unpredictable", "sometimes", "closed", "unknown", "gone"];

/** The pairs of planes that portals join at `t`. `known` leaves portals out, for a version that isn't the whole truth. */
export function planeLinks(vault: Vault, t: Cursor, known: (n: NoteRecord) => boolean = () => true): PlaneLink[] {
  const out = new Map<string, PlaneLink & { ways: Set<string> }>();
  for (const n of portals(vault)) {
    if (!known(n)) continue;
    const p = portalAt(vault, n, t), from = planeOf(vault, n, t);
    if (!from || p.state === "gone") continue;
    for (const to of p.planes) {
      if (to === from) continue;
      const [a, b] = from < to ? [from, to] : [to, from], key = `${a}\n${b}`;
      const l = out.get(key) ?? { a, b, portals: [], state: "gone" as PortalState, oneWay: false, ways: new Set<string>() };
      out.set(key, l);
      l.portals.push({ path: n.path, state: p.state });
      if (BEST.indexOf(p.state) < BEST.indexOf(l.state)) l.state = p.state;
      l.ways.add(p.oneWay ? from : "both");
    }
  }
  return [...out.values()].map(({ ways, ...l }) => {
    const [only] = ways, oneWay = ways.size === 1 && only !== "both";
    return { ...l, oneWay, ...(oneWay && only === l.b ? { a: l.b, b: l.a } : {}) };
  });
}

export const PLANE_KINDS = ["material", "inner", "transitive", "outer", "bubble", "minor"];
/** Relations between planes that the board draws, so cards needn't list them. */
const DRAWN = new Set(["echoes", "encompasses", "inside", "touches"]);

/** Settings for a board of every plane, from what this world's plane notes say; null without planes. */
export function cosmologyBoard(vault: Vault): Partial<BoardSettings> | null {
  const planes = [...vault.notes.values()].filter((n) => isPlane(vault, n));
  if (!planes.length) return null;
  const type = vault.schemas.resolve("plane"), above = new Set(type?.extends ? vault.schemas.resolve(type.extends)?.fields.map((f) => f.name) : []);
  const links = (type?.fields ?? []).filter((f) => !above.has(f.name) && (f.type === "link" || f.type === "links") && !DRAWN.has(f.name) && !DRAWN.has(f.kind ?? ""));
  const used = links.filter((f) => planes.some((n) => n.data[f.name]));
  // most planes point to a heading there: the order of those headings is the order round the ring
  const heads = used.find((f) => planes.filter((n) => typeof n.data[f.name] === "string" && /#/.test(n.data[f.name] as string)).length > planes.length / 2);
  const back: string[] = [];
  for (const type of vault.schemas.types()) {
    if (["plane", "portal"].some((x) => type === x || vault.schemas.isA(type, x))) continue;
    if (links.some((f) => f.target?.some((x) => vault.schemas.isA(type, x)))) continue;   // the plane names it already
    const s = vault.schemas.resolve(type);
    for (const f of s?.fields ?? []) {
      if ((f.type !== "link" && f.type !== "links") || !f.target?.includes("plane")) continue;
      if (s!.extends && vault.schemas.resolve(s!.extends)?.fields.some((x) => x.name === f.name)) continue;   // its parent type is listed
      if ([...vault.notes.values()].some((n) => vault.schemas.isA(n.type, type) && n.data[f.name])) back.push(`<-${type}.${f.name}`);
    }
  }
  return {
    scope: "type = plane", isolated: true, mentions: false, placeholders: false, mode: "auto", card: "card", layout: "rings",
    ringBy: "kind", ringOrder: PLANE_KINDS, ringBeside: ["inside", "plane"], ...(heads ? { ringSort: heads.name } : {}),
    cardFields: [...used.map((f) => f.name), ...back],
  };
}
