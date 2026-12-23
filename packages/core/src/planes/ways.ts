/** How to get a material found on another plane (PLANES.md C6): its planes, and the portals between them and here. */
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { planeOf, planeOfSpace, portalHost, regionOf } from "./planes.ts";
import { isPlane, portalAt, portals, type PortalState } from "./portals.ts";

/** `place`: what the portal is `at`, else the region it is `in`; or what one that stands on the plane leads `to`. */
export interface Way { portal: VaultPath; place?: { how: "at" | "in" | "to"; note: VaultPath }; state: PortalState }
/** `home`: the plane the world's own map is on, so there is nowhere to go. */
export interface PlaneSource { plane: VaultPath; home: boolean; ways: Way[] }

const TYPES = ["resource", "material", "plant", "item"];
const EASE: PortalState[] = ["open", "needs", "sometimes", "unpredictable", "closed", "unknown", "gone"];

/** The planes a material, resource, plant or item says it is found on, and the ways there. On other notes `plane` means something else. */
export function waysToGet(vault: Vault, n: NoteRecord, t: Cursor): PlaneSource[] {
  if (!TYPES.some((x) => n.type === x || vault.schemas.isA(n.type, x))) return [];
  const v = vault.time.valueAt(n, "plane", t), home = planeOfSpace(vault, vault.defaultSpace);
  const planes = [...new Set((Array.isArray(v) ? v : [v]).flatMap((x) => {
    const m = typeof x === "string" ? /\[\[([^\]|#^]+)/.exec(x)?.[1].trim() ?? x.trim() : "", p = m ? vault.resolve(m) : undefined;
    return p && isPlane(vault, vault.get(p)!) ? [p] : [];
  }))];
  if (!planes.length) return [];
  const all = portals(vault).map((p) => ({ p, portal: portalAt(vault, p, t), on: planeOf(vault, p, t) })).filter((x) => x.portal.state !== "gone");
  return planes.map((plane) => {
    if (plane === home) return { plane, home: true, ways: [] };
    const ways = all.flatMap(({ p, portal, on }): Way[] => {
      if (on !== plane) {
        if (!portal.planes.includes(plane)) return [];
        const at = portalHost(vault, p, t), region = at ? undefined : regionOf(vault, p, t);
        return [{ portal: p.path, ...(at ? { place: { how: "at" as const, note: at } } : region ? { place: { how: "in" as const, note: region } } : {}), state: portal.state }];
      }
      const out = portal.oneWay ? undefined : portal.to.find((x) => { const q = planeOf(vault, vault.get(x)!, t); return q !== undefined && q !== plane; });
      return out ? [{ portal: p.path, place: { how: "to", note: out }, state: portal.state }] : [];
    });
    return { plane, home: false, ways: ways.sort((a, b) => EASE.indexOf(a.state) - EASE.indexOf(b.state) || vault.get(a.portal)!.title.localeCompare(vault.get(b.portal)!.title)) };
  });
}
