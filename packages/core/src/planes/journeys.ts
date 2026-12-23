/**
 * Journeys between maps (PLANES.md C6). A journey is cut where it leaves a space. It passes through a
 * portal when one joins the two stops: the stop that is a portal, else one that is open on the way,
 * else the one with the least walking.
 */
import { unitsPerKm } from "../population/rings.ts";
import { journeyStops, type Cursor } from "../time.ts";
import type { NoteRecord, Place, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { planeOf, portalHost } from "./planes.ts";
import { isPlane, nextOpening, openUntil, portalAt, portals, portalSpells, type Portal } from "./portals.ts";

/** `stop`: the note the journey stops at; none where it only goes through a portal. */
export interface JourneyPoint { x: number; y: number; day?: number; stop?: VaultPath }
/** A stretch on one map, unbroken. */
export interface JourneyPiece { space: string; pts: JourneyPoint[] }
/** Where a journey is cut between two stops. `shut`: the portal could not be passed on any day between them. */
export interface Crossing { from: VaultPath; to: VaultPath; days: [number | undefined, number | undefined]; portal?: VaultPath; /** Through it against `leads-to`. */ back?: boolean; day?: number; shut?: "closed" | "gone" }
export interface Journey { pieces: JourneyPiece[]; crossings: Crossing[] }

interface Side { n: NoteRecord; day?: number; place?: Place; plane?: VaultPath }

/** Whether it could be passed on some day from–to; unpredictable and unreadable ones might have been. */
function shutBetween(vault: Vault, n: NoteRecord, from: number, to: number): Crossing["shut"] {
  const a = Math.floor(from), b = Math.floor(to), spells = portalSpells(vault, n).filter((s) => s.to >= a && s.from <= b);
  if (!spells.length) return "gone";
  if (spells.some((s) => s.rule.kind === "unpredictable" || (s.rule.kind === "when" && !s.rule.q.ok)) || openUntil(vault, n, a) !== undefined) return undefined;
  return (nextOpening(vault, n, a)?.from ?? Infinity) <= b ? undefined : "closed";
}

/** The day of passing: `day`, or the nearest one between the stops when it is open. */
function passDay(vault: Vault, n: NoteRecord, day: number, from: number, to: number): number {
  const d = Math.floor(day);
  if (openUntil(vault, n, d) !== undefined || portalSpells(vault, n).some((s) => s.rule.kind === "unpredictable" && s.from <= d && s.to >= d)) return day;
  const next = nextOpening(vault, n, d), last = nextOpening(vault, n, d, -1);
  if (next && next.from <= to) return Math.max(from, next.from);
  return last && last.to >= Math.floor(from) ? Math.max(from, last.to) : day;
}

/** A journey's stretches, map by map, and what lies between them. `placeOf`: where a stop is, if not as at `t`. */
export function journeyPath(vault: Vault, n: NoteRecord, t: Cursor, placeOf: (n: NoteRecord) => Place | undefined = (x) => vault.time.placeAt(x, t)): Journey {
  const pieces: JourneyPiece[] = [], crossings: Crossing[] = [];
  let cut = true, prev: Side | undefined;
  const add = (p: Place, pt: Omit<JourneyPoint, "x" | "y">) => {
    let piece = pieces.at(-1);
    if (cut || !piece || piece.space !== p.space) pieces.push(piece = { space: p.space, pts: [] });
    piece.pts.push({ x: p.x, y: p.y, ...pt });
    cut = false;
  };
  const km = (a?: Place, b?: Place) => (a && b && a.space === b.space ? Math.hypot(a.x - b.x, a.y - b.y) / unitsPerKm(vault.spaceDef(a.space).units) : undefined);

  const portalFor = (a: Side, b: Side) => {
    const here = a.place?.space === b.place?.space && a.plane === b.plane, when = a.day ?? t;
    const [d0, d1] = [a.day, b.day];
    let best: { portal: Portal; back: boolean; into?: Place; out?: Place; shut: Crossing["shut"]; rank: number; far: number; walk: [number | undefined, number | undefined] } | undefined;
    for (const p of portals(vault)) {
      const portal = portalAt(vault, p, when), plane = planeOf(vault, p, when), host = portalHost(vault, p, when);
      const isNear = (s: Side) => s.n.path === p.path || s.n.path === host;
      for (const back of portal.oneWay ? [false] : [false, true]) {
        const [x, y] = back ? [b, a] : [a, b];   // x on the near side, y on the far
        if (here) { if (!isNear(x) || !portal.to.includes(y.n.path)) continue; }
        else {
          const across = a.plane !== b.plane;
          const near = (!!x.place && portal.near?.space === x.place.space) || (across && !!plane && x.plane === plane);
          const far = (!!y.place && portal.far?.space === y.place.space) || (across && !!y.plane && portal.planes.includes(y.plane));
          if (!near || !far) continue;
        }
        const into = back ? portal.far : portal.near, out = back ? portal.near : portal.far, walk: [number | undefined, number | undefined] = [km(a.place, into), km(out, b.place)];
        const shut = d0 !== undefined && d1 !== undefined ? shutBetween(vault, p, d0, d1) : undefined;
        const rank = a.n.path === p.path || b.n.path === p.path ? 0 : shut ? 2 : 1, far = (walk[0] ?? 1e9) + (walk[1] ?? 1e9);
        if (!best || rank < best.rank || (rank === best.rank && far < best.far)) best = { portal, back, into, out, shut, rank, far, walk };
      }
    }
    return best;
  };

  for (const st of journeyStops(n, vault.time).stops) {
    const path = vault.resolve(st.target), note = path ? vault.get(path) : undefined;
    if (!note) continue;
    const place = placeOf(note), s: Side = { n: note, day: st.day, place, plane: isPlane(vault, note) ? note.path : planeOf(vault, note, t) ?? undefined };
    if (!place && (!s.plane || !prev || s.plane === prev.plane)) { if (!prev && s.plane) prev = s; continue; }   // nowhere to draw it, and no sign that it is elsewhere
    if (prev) {
      const apart = prev.place?.space !== place?.space || (!!s.plane && !!prev.plane && s.plane !== prev.plane), via = apart || (prev.place && place) ? portalFor(prev, s) : undefined;
      if (via) {
        const [a, b] = [prev.day, s.day], [w0, w1] = via.walk;
        let day: number | undefined;
        if (a !== undefined && b !== undefined) {
          const f = w0 === undefined || w1 === undefined ? 0.5 : w0 + w1 > 0 ? w0 / (w0 + w1) : 0;
          day = a + (b - a) * f;
          if (!via.shut) day = passDay(vault, vault.get(via.portal.note)!, day, a, b);
        }
        if (via.into && w0 !== 0) add(via.into, { day });
        cut = true;
        if (via.out && w1 !== 0) add(via.out, { day });
        crossings.push({ from: prev.n.path, to: note.path, days: [a, b], portal: via.portal.note, ...(via.back ? { back: true } : {}), ...(day !== undefined ? { day } : {}), ...(via.shut ? { shut: via.shut } : {}) });
      } else if (apart) { cut = true; crossings.push({ from: prev.n.path, to: note.path, days: [prev.day, s.day] }); }
    }
    if (place) add(place, { day: st.day, stop: note.path });
    prev = s;
  }
  return { pieces, crossings };
}

/** Crossings on days when the portal can't be passed, for Checks. */
export function journeyIssues(vault: Vault, n: NoteRecord): { message: string; portal: VaultPath }[] {
  if (!vault.schemas.isA(n.type, "journey")) return [];
  const fmt = (d: number) => vault.calendars.format(Math.floor(d));
  return journeyPath(vault, n, vault.time.noteTime(n).dated ? vault.time.noteTime(n).from : null).crossings.flatMap((c) => {
    if (!c.shut || !c.portal || c.days[0] === undefined || c.days[1] === undefined) return [];
    const title = (p: VaultPath) => vault.get(p)!.title, [a, b] = c.days, same = Math.floor(a) === Math.floor(b);
    return [{ portal: c.portal, message: `goes from ${title(c.from)} to ${title(c.to)} through ${title(c.portal)}, which ${c.shut === "gone" ? "isn't there" : "is closed"} ${same ? `on ${fmt(a)}` : `from ${fmt(a)} to ${fmt(b)}`}` }];
  });
}
