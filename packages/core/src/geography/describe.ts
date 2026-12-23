/** Words about a place (GEOGRAPHY.md §9.8): the variables templates can use, and "Describe this place". */
import { formatLength, type Pt } from "../geometry.ts";
import { fillTemplate } from "../format.ts";
import { nearestPlace, typicalWeather, type AttrValue, type Locality } from "../locality.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { matchHere } from "../where.ts";

const DIRECTION: Record<string, string> = { N: "north", NE: "northeast", E: "east", SE: "southeast", S: "south", SW: "southwest", W: "west", NW: "northwest" };
const words = (s: string) => s.replace(/[-_]+/g, " ");
const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** The starting template. A sentence with something unknown in it is left out. */
export const STARTER_DESCRIBE = "The terrain is {{terrain}}. It is covered in {{biome}}. The climate is {{climate}}. The ground lies {{elevation}} above the sea. "
  + "It is on {{landmass}}. It lies {{distance}} {{direction-from-nearest}} of {{nearest}}. The coast is {{coast-distance}} away. It belongs to {{region}}. In {{season}}: {{weather}}. Found here: {{life}}.";

/**
 * What is known here as template variables. What only the GM knows is left out unless `gm`:
 * the text goes into notes that players may read.
 */
export function placeVars(vault: Vault, l: Locality, o: { gm?: boolean; self?: VaultPath } = {}): Record<string, string> {
  const units = vault.spaceDef(l.space).units ?? "", voc = vault.environment, link = (p: VaultPath) => `[[${vault.get(p)?.title ?? p}]]`;
  const ok = (p: VaultPath) => { const n = vault.get(p); return !!n && p !== o.self && (o.gm || !vault.isSecret(n)); };
  const out: Record<string, string> = {};
  const text = (attr: string, v: AttrValue) => {
    const unit = voc.attributes.get(attr)?.unit;
    if (typeof v.value === "number") { const x = v.value, r = Math.abs(x) >= 1000 ? Math.round(x / 50) * 50 : Math.abs(x) >= 100 ? Math.round(x / 10) * 10 : Math.round(x * 10) / 10; return `${r.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`; }
    return and((Array.isArray(v.value) ? v.value : [v.value]).map(words));
  };
  for (const [attr, v] of l.attrs) {
    // a public value can stand under a secret one
    const seen = v.secret && !o.gm ? v.others?.find((x) => !x.secret && !voc.attributes.get(attr)?.secret) : v;
    if (seen) out[attr] = text(attr, seen);
  }
  if (l.surface) out.surface = l.surface.value;
  if (l.landmass && ok(l.landmass.note)) out.landmass = link(l.landmass.note);
  if (l.coastDistance !== undefined && Math.abs(l.coastDistance) > 0) out["coast-distance"] = formatLength(Math.abs(l.coastDistance), units);
  const region = l.regions.find((r) => ok(r.note));
  if (region) out.region = link(region.note);
  const near = nearestPublic(vault, l, ok);
  if (near) { out.nearest = link(near.note); if (near.distance > 1e-6) { out["direction-from-nearest"] = DIRECTION[near.direction] ?? near.direction; out.distance = formatLength(near.distance, units); } }
  if (l.season) out.season = l.season.name;
  const w = typicalWeather(vault, l);
  if (w && (o.gm || !w.secret)) out.weather = w.text.replace(/[.\s]+$/, "");
  const life = matchHere(vault, l).filter((m) => ok(m.note)).slice(0, 5).map((m) => link(m.note));
  if (life.length) out.life = and(life);
  return out;
}

function nearestPublic(vault: Vault, l: Locality, ok: (p: VaultPath) => boolean): { note: VaultPath; distance: number; direction: string } | undefined {
  const best = nearestPlace(vault, l.space, l.at, l.time);
  if (!best || ok(best.note)) return best;
  let out: { note: VaultPath; distance: number; at: Pt } | undefined;
  for (const { n, place } of vault.placedAt(l.space, l.time)) {
    if (!ok(n.path) || !vault.schemas.isA(n.type, "place") || vault.schemas.isA(n.type, "region")) continue;
    const d = Math.hypot(place.x - l.at[0], place.y - l.at[1]);
    if (!out || d < out.distance) out = { note: n.path, distance: d, at: [place.x, place.y] };
  }
  if (!out) return undefined;
  const a = Math.atan2(-(l.at[1] - out.at[1]), l.at[0] - out.at[0]);
  return { note: out.note, distance: out.distance, direction: ["E", "NE", "N", "NW", "W", "SW", "S", "SE"][(Math.round(a / (Math.PI / 4)) + 8) % 8] };
}

/** A paragraph about a place, from the world's template. Sentences that need something unknown are left out. */
export function describePlace(vault: Vault, l: Locality, o: { gm?: boolean; template?: string; self?: VaultPath } = {}): string {
  const vars = placeVars(vault, l, o), tpl = o.template ?? vault.environment.describe ?? STARTER_DESCRIBE;
  const known = (s: string) => [...s.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].every((m) => m[1] in vars);
  return tpl.split(/\n/).map((line) => line.split(/(?<=[.!?])\s+/).filter(known).map((s) => fillTemplate(s, vars)).join(" ")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
