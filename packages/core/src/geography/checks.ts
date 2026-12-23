/** What doesn't add up on a map (GEOGRAPHY.md §9.11). Hints, not errors. */
import { knownValue } from "../environment.ts";
import { resolveLocality } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import { distributionNotes, distributionOf, matchHere, rangeOf } from "../where.ts";
import { gridFor, LocalityGrid } from "./thematic.ts";
import { hurriedLegs, formatDays } from "./travel.ts";
import { encounterIssues } from "./encounters.ts";

export interface EnvironmentIssue { note: NoteRecord; kind: "in-water" | "differs" | "nowhere" | "everywhere" | "hurried" | "encounters"; text: string }

const cache = new WeakMap<Vault, { version: number; found: Map<string, EnvironmentIssue[]> }>();
/** Points of the rough grid that says where things are found. */
const ROUGH = 1200;

/** Cached until the vault changes. It takes a moment on a large map: not for every keystroke. */
export function environmentChecks(vault: Vault, space: string, t: Cursor): EnvironmentIssue[] {
  let c = cache.get(vault);
  if (c?.version !== vault.version) cache.set(vault, (c = { version: vault.version, found: new Map() }));
  const key = `${space}\u0000${t}`;
  let out = c.found.get(key);
  if (!out) { if (c.found.size > 8) c.found.clear(); c.found.set(key, (out = check(vault, space, t))); }
  return out;
}

function check(vault: Vault, space: string, t: Cursor): EnvironmentIssue[] {
  const out: EnvironmentIssue[] = [], voc = vault.environment, word = (s: string) => s.replace(/-/g, " ");
  for (const { n, place } of vault.placedAt(space, t)) {
    if (!vault.schemas.isA(n.type, "place") || vault.schemas.isA(n.type, "region") || vault.schemas.isA(n.type, "zone") || vault.schemas.isA(n.type, "portal") || vault.shapeAt(n, t)) continue;
    const l = resolveLocality(vault, space, [place.x, place.y], t);
    // a harbour drawn a hair past the shoreline is still a harbour
    if (vault.schemas.isA(n.type, "city") && l.surface?.value === "water" && l.surface.source.kind !== "default" && !(l.coastDistance !== undefined && Math.abs(l.coastDistance) <= voc.coastWidth)) out.push({ note: n, kind: "in-water", text: "is in the water" });
    for (const [attr, v] of l.attrs) {
      const own = vault.time.valueAt(n, attr, t);
      if (typeof own !== "string" || !own.trim() || v.source.kind === "default" || typeof v.value === "number" || !knownValue(voc, attr, own)) continue;
      const here = Array.isArray(v.value) ? v.value : [v.value], up = (a: string, b: string) => { for (let c: string | undefined = a, i = 0; c !== undefined && i < 50; c = voc.attributes.get(attr)?.parents.get(c), i++) if (c === b) return true; return false; };
      if (!here.some((x) => up(x, own) || up(own, x))) out.push({ note: n, kind: "differs", text: `says its ${attr} is ${word(own)}, and the map says ${here.map(word).join(", ")}` });
    }
  }
  // how much of the map each is found in, roughly; what looks like nowhere is looked at closely
  const box = vault.spaceBounds(space), hits = new Map<string, number>();
  let points = 0;
  if (box) { const g = new LocalityGrid(vault, space, t, gridFor(box, ROUGH)); g.run(); for (const l of g.cells) if (l) { points++; for (const m of matchHere(vault, l)) hits.set(m.note, (hits.get(m.note) ?? 0) + 1); } }
  for (const n of distributionNotes(vault)) {
    const d = distributionOf(vault, n, t);
    if (!d?.clauses.length || d.clauses.some((c) => !c.q.ok) || vault.schemas.isA(n.type, "language")) continue;
    const share = points ? (hits.get(n.path) ?? 0) / points : 0;
    // a thing of another map or plane isn't missing on this one
    if (!share) { if (points && space === vault.defaultSpace && !d.explicit && !d.clauses.some((c) => /\b(space|within|on|range)\b/.test(c.src)) && !rangeOf(vault, n.path, space, t).area) out.push({ note: n, kind: "nowhere", text: "is found nowhere on this map" }); }
    else if (share > 0.95 && !d.clauses.some((c) => /\beverywhere\b/.test(c.src))) out.push({ note: n, kind: "everywhere", text: "is found almost everywhere on this map" });
  }
  for (const n of vault.notes.values()) {
    for (const h of hurriedLegs(vault, n)) out.push({ note: n, kind: "hurried", text: `goes from ${h.from} to ${h.to} in ${formatDays(h.days)}; ${h.mode ? `by ${h.mode} it` : "it"} takes ${formatDays(h.needs)}${h.mode ? "" : " at best"}` });
    for (const i of encounterIssues(vault, n)) out.push({ note: n, kind: "encounters", text: i.message });
  }
  return out;
}
