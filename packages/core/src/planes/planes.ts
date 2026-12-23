/**
 * Planes (PLANES.md §4.4, §6.3): which plane a note is on, what portals join, and the settings of the
 * cosmology board. A space says its plane in config.yaml; spaces inside it are on the same one.
 */
import type { BoardSettings } from "../relations/board.ts";
import { parseDocument } from "yaml";
import { splitLink } from "../links.ts";
import type { Mutation } from "../mutations.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { CONFIG_PATH } from "../world.ts";
import { isPlane, isPortal, portalAt, portals, type PortalState } from "./portals.ts";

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

/** The spaces with a map that belong to a plane, without those inside them. */
export function planeSpaces(vault: Vault, plane: VaultPath): string[] {
  return Object.values(vault.config.spaces).filter((s) => !s.parent && linked(vault, s.plane)?.path === plane).map((s) => s.name);
}
/** Where an `exit` on a plane can be: its spaces that have a map. */
export const exitSpaces = (vault: Vault, plane: VaultPath): string[] => planeSpaces(vault, plane).filter((s) => vault.maps(s).length > 0);

/** What is wrong with `plane` on the spaces of config.yaml. */
export function planeSpaceErrors(vault: Vault): string[] {
  return Object.values(vault.config.spaces).flatMap((s) => {
    if (!s.plane) return [];
    const n = linked(vault, s.plane);
    return !n ? [`config.yaml: space "${s.name}": there is no note "${s.plane}" for its plane`] : isPlane(vault, n) ? [] : [`config.yaml: space "${s.name}": ${n.title} isn't a plane`];
  });
}

/** Spaces in the order of the map pickers, with their headings: by plane once two or more have a map. */
export function spaceGroups(vault: Vault, spaces: string[]): { space: string; label: string }[] {
  const of = new Map(spaces.map((s) => [s, planeOfSpace(vault, s)])), name = (s: string) => { const p = of.get(s); return p ? vault.get(p)!.title : ""; };
  const many = new Set(spaces.filter((s) => vault.maps(s).length).map((s) => of.get(s)).filter(Boolean)).size > 1, home = of.get(vault.defaultSpace);
  const rank = (s: string) => (of.get(s) === undefined ? 2 : of.get(s) === home ? 0 : 1);
  const order = many ? spaces.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || name(a.s).localeCompare(name(b.s)) || a.i - b.i).map((x) => x.s) : spaces;
  return order.map((space) => { const units = vault.spaceDef(space).units; return { space, label: `${many && name(space) ? name(space) + ": " : ""}${space}${units ? ` (${units})` : ""}` }; });
}

const linkTo = (vault: Vault, n: NoteRecord) => `[[${vault.resolve(n.title) === n.path ? n.title : n.path.replace(/\.md$/i, "")}]]`;
const writeSpaces = (vault: Vault, change: (doc: ReturnType<typeof parseDocument>) => void): Mutation => {
  const prev = vault.fileText(CONFIG_PATH), doc = parseDocument(prev ?? "");
  change(doc);
  return { kind: "setText", path: CONFIG_PATH, text: doc.toString({ lineWidth: 0, flowCollectionPadding: false }), baseText: prev };
};

/** The spaces a plane's map can echo: outermost ones with a map, first that of the plane it `echoes`. */
export function echoChoices(vault: Vault, plane: NoteRecord): string[] {
  const of = linked(vault, plane.data.echoes)?.path, all = [...new Set(vault.maps().map((m) => m.space))].filter((s) => { const d = vault.spaceDef(s); return !d.parent && !d.echoOf && planeOfSpace(vault, s) !== plane.path; });
  const rank = (s: string) => (of && planeOfSpace(vault, s) === of ? 0 : s === vault.defaultSpace ? 1 : 2);
  return all.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Say that a space, and all inside it, is on a plane. */
export const setSpacePlane = (vault: Vault, space: string, plane: NoteRecord): Mutation => writeSpaces(vault, (doc) => {
  if (!doc.getIn(["spaces", space])) doc.setIn(["spaces", space], doc.createNode({}));
  doc.setIn(["spaces", space, "plane"], linkTo(vault, plane));
});

/** A new map for a plane: a space of its own in config.yaml, and a map note to draw on. Or what is wrong. */
export function planeMapPlan(vault: Vault, plane: NoteRecord, o: { title: string; width: number; height: number; units: string; /** Show the land of this space instead of an empty map. */ echoOf?: string }): { ms: Mutation[]; path: VaultPath; space: string } | { error: string } {
  const title = o.title.trim(), units = o.units.trim();
  if (!title) return { error: "Give the map a name" };
  if (/[\\/:*?"<>|#^[\]]/.test(title)) return { error: 'Names can\'t contain \\ / : * ? " < > | # ^ [ ]' };
  if (!o.echoOf && !(o.width > 0 && o.height > 0 && Number.isFinite(o.width) && Number.isFinite(o.height))) return { error: "The size should be two numbers above 0" };
  if (!o.echoOf && !units) return { error: "Say what the size is measured in, like km" };
  const first = vault.maps()[0]?.path, folder = first?.includes("/") ? first.slice(0, first.lastIndexOf("/")) : "Maps", path = `${folder}/${title}.md`;
  if ([...vault.notes.keys()].some((k) => k.toLowerCase() === path.toLowerCase())) return { error: `There is already a note ${path}` };
  const base = plane.title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "plane";
  const taken = new Set(vault.spaces());
  let space = base;
  for (let i = 2; taken.has(space); i++) space = `${base}-${i}`;
  const secret = vault.isSecret(plane) ? "secret: true\n" : "";
  return {
    space, path, ms: [
      writeSpaces(vault, (doc) => doc.setIn(["spaces", space], doc.createNode(o.echoOf ? { plane: linkTo(vault, plane), "echo-of": o.echoOf } : { units, plane: linkTo(vault, plane) }))),
      { kind: "create", path, text: `---\ntype: map\nspace: ${space}\nmap-kind: region\n${o.echoOf ? "" : `bounds: [[0, 0], [${o.width}, ${o.height}]]\n`}${secret}---\n# ${title}\n\nA map of ${linkTo(vault, plane)}.\n` },
    ],
  };
}

/** The place a portal says it is at. */
export const portalHost = (vault: Vault, n: NoteRecord, t: Cursor): VaultPath | undefined => linked(vault, vault.time.valueAt(n, "at", t))?.path;

/** The region it says it is in. */
export const regionOf = (vault: Vault, n: NoteRecord, t: Cursor): VaultPath | undefined => linked(vault, vault.time.valueAt(n, "region", t))?.path;

/** The plane a place is on: its own `plane`, else that of the space it is in. On other notes `plane` means something else. */
export function planeOf(vault: Vault, n: NoteRecord, t: Cursor): VaultPath | undefined {
  if (isPlane(vault, n)) return n.path;
  const own = isPortal(vault, n) || vault.schemas.isA(n.type, "place") ? linked(vault, vault.time.valueAt(n, "plane", t)) : undefined;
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
