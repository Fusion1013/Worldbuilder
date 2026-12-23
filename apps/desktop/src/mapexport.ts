/**
 * Map export (design §10.5): the map at the time cursor as a standalone SVG, drawn from the
 * vault's data rather than from the screen: background images, map art, the shapes of regions
 * and routes, a war's control areas, and the places with their names. PNG is the same SVG drawn
 * onto a canvas. Built from a player vault, it has nothing in it players shouldn't see.
 */
import type { ThemeKey } from "@worldbuilder/core";
import { bleedZones, isPlane, labelPoint, placeLabel, portalEndsOn, stateAt, type Box, type Cursor, type LabelNames, type Line, type MapInfo, type MultiPoly, type Pt, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { sideColor } from "./battle/common.ts";

export interface MapExportOpts {
  vault: Vault;
  map: MapInfo;
  cursor: Cursor;
  /** The area to draw, in space units; default: the map's bounds (or what it contains). */
  box?: Box;
  width?: number;
  title?: string;
  /** Place names. */
  labels?: boolean;
  /** A key of the types shown. */
  legend?: boolean;
  /** Whose place names; default: the notes' titles. */
  names?: LabelNames;
  /** The Environment layer: a picture of it as a data URL, where it lies, its contour lines and its key. */
  theme?: { href: string; box: Box; opacity: number; lines: Pt[][]; key: ThemeKey };
  /** Images inlined as data URLs, by vault path (an SVG file can't load anything else). */
  images: Map<string, string>;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f1 = (n: number) => (Math.round(n * 10) / 10).toString();
const TERRAIN_FILL: Record<string, string> = { forest: "#4f7a45", hills: "#a8956a", desert: "#d9c58b", swamp: "#6f8462", tundra: "#c9d3d6", farmland: "#c3b46a" };
/** Place types drawn bigger. */
const BIG = ["capital", "city", "metropolis"];

/** The vault paths of every image the export of this map would use. */
export function exportImagePaths(vault: Vault, map: MapInfo, cursor: Cursor): string[] {
  const out: string[] = [];
  const bg = map.image ? vault.resolveAsset(map.image) : undefined;
  if (bg) out.push(bg);
  const art = vault.artFor(map.path, cursor).doc;
  for (const im of art?.images ?? []) {
    if (im.role !== "background" || im.hidden) continue;
    const p = vault.resolveAsset(im.src);
    if (p) out.push(p);
  }
  return out;
}

/** Fetch images as data URLs. Missing ones are left out (the map is drawn without them). */
export async function inlineImages(vault: Vault, paths: string[]): Promise<{ images: Map<string, string>; missing: string[] }> {
  const images = new Map<string, string>(), missing: string[] = [];
  await Promise.all(paths.map(async (p) => {
    try {
      const r = await fetch(vault.assetUrl(p));
      if (!r.ok) throw new Error(String(r.status));
      const b = await r.blob();
      images.set(p, await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); }));
    } catch { missing.push(p); }
  }));
  return { images, missing };
}

export function mapSvg(o: MapExportOpts): string {
  const { vault, map, cursor } = o;
  const space = map.space;
  const art = vault.artFor(map.path, cursor).doc;
  // with the other ends of the portals that come out here; one at a place is that place's mark
  const ends = portalEndsOn(vault, space, cursor).filter((e) => isPlane(vault, vault.get(e.portal.far.note)!)).map((e) => ({ n: e.n, place: e.portal.far }));
  const places = [...vault.placedAt(space, cursor), ...ends];
  const shapes = vault.shapesIn(space, cursor);

  // the frame
  let box = o.box ?? map.bounds;
  if (!box) {
    const pts: Pt[] = places.map((p) => [p.place.x, p.place.y]);
    for (const s of shapes) for (const poly of s.s.shape.kind === "area" ? s.s.shape.polys : []) pts.push(...poly[0]);
    for (const im of art?.images ?? []) pts.push(im.bounds[0], im.bounds[1]);
    if (!pts.length) pts.push([0, 0], [1000, 1000]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 20) * 0.06;
    box = [[Math.min(...xs) - pad, Math.min(...ys) - pad], [Math.max(...xs) + pad, Math.max(...ys) + pad]];
  }
  const [[x0, y0], [x1, y1]] = box;
  const W = o.width ?? 1600, k = W / (x1 - x0), H = Math.round((y1 - y0) * k);
  const X = (x: number) => f1((x - x0) * k), Y = (y: number) => f1((y - y0) * k);
  const pathOf = (polys: MultiPoly) => polys.map((poly) => poly.map((ring) => ring.map((q, i) => `${i ? "L" : "M"}${X(q[0])} ${Y(q[1])}`).join("") + "Z").join("")).join("");
  const lineOf = (l: Line) => l.map((q, i) => `${i ? "L" : "M"}${X(q[0])} ${Y(q[1])}`).join("");
  const img = (path: string | undefined, b: Box, opacity = 1) => {
    const href = path ? o.images.get(path) : undefined;
    if (!href) return "";
    return `<image href="${href}" x="${X(b[0][0])}" y="${Y(b[0][1])}" width="${f1((b[1][0] - b[0][0]) * k)}" height="${f1((b[1][1] - b[0][1]) * k)}" preserveAspectRatio="none"${opacity < 1 ? ` opacity="${opacity}"` : ""}/>`;
  };

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Georgia, 'Times New Roman', serif">`);
  out.push(`<defs><clipPath id="frame"><rect width="${W}" height="${H}"/></clipPath>`);
  out.push(`<filter id="halo" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="1.6" result="d"/><feFlood flood-color="#fbf6ea"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`);
  const hasLand = !!art?.layers.some((l) => l.kind === "land" && l.visible && l.items.length);
  out.push(`<rect width="${W}" height="${H}" fill="${esc(hasLand ? art!.style.water : "#e9e1cc")}"/>`);
  out.push(`<g clip-path="url(#frame)">`);

  // an echo has its parent's picture, tinted
  if (map.echoOf) out.push(`<filter id="echo" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0.55"/><feComponentTransfer><feFuncR type="linear" slope="0.82"/><feFuncG type="linear" slope="0.78"/></feComponentTransfer></filter><g filter="url(#echo)">`);
  // background image of the map note, then the art's own background images
  if (map.image && map.bounds) out.push(img(vault.resolveAsset(map.image), map.bounds));
  for (const im of art?.images ?? []) if (im.role === "background" && !im.hidden) out.push(img(vault.resolveAsset(im.src), im.bounds, im.opacity));

  // map art
  for (const l of art?.layers ?? []) {
    if (!l.visible || (l.gm && vault.player)) continue;
    out.push(`<g opacity="${l.opacity}">`);
    for (const it of l.items) {
      switch (it.kind) {
        case "area":
          if (l.kind === "land") out.push(`<path d="${pathOf(it.polys)}" fill="${esc(art!.style.land)}" fill-rule="evenodd" stroke="${esc(art!.style.coast)}" stroke-width="1.3"/>`);
          else out.push(`<path d="${pathOf(it.polys)}" fill="${TERRAIN_FILL[it.terrain ?? "forest"] ?? "#6a8"}" fill-opacity="0.55" fill-rule="evenodd"/>`);
          break;
        case "river": out.push(`<path d="${lineOf(it.line)}" fill="none" stroke="#3b6e99" stroke-width="${f1(Math.max(1, ((it.width[0] + it.width[1]) / 2) * k))}" stroke-linecap="round" stroke-linejoin="round"/>`); break;
        case "road": {
          const dash = it.style === "trail" ? ` stroke-dasharray="5 4"` : it.style === "sea-lane" ? ` stroke-dasharray="8 6"` : "";
          out.push(`<path d="${lineOf(it.line)}" fill="none" stroke="${it.style === "sea-lane" ? "#dcebffbf" : "#6b4f2a"}" stroke-width="${it.style === "road" ? 2.4 : 1.6}"${dash} stroke-linecap="round" stroke-linejoin="round"/>`);
          break;
        }
        case "stamp": out.push(stamp(it.symbol, +X(it.at[0]), +Y(it.at[1]), Math.max(3, it.size * k))); break;
        case "label": {
          const size = Math.max(7, it.size * Math.min(k, 3));
          out.push(`<text x="${X(it.at[0])}" y="${Y(it.at[1])}" font-size="${f1(size)}" fill="${esc(it.color ?? "#3a2f1f")}" text-anchor="middle" dominant-baseline="middle" font-style="italic" letter-spacing="1"${it.angle ? ` transform="rotate(${f1(it.angle)} ${X(it.at[0])} ${Y(it.at[1])})"` : ""} filter="url(#halo)">${esc(it.text)}</text>`);
          break;
        }
      }
    }
    out.push(`</g>`);
  }

  if (map.echoOf) out.push(`</g>`);
  if (o.theme) {
    const t = o.theme;
    out.push(`<image href="${t.href}" x="${X(t.box[0][0])}" y="${Y(t.box[0][1])}" width="${f1((t.box[1][0] - t.box[0][0]) * k)}" height="${f1((t.box[1][1] - t.box[0][1]) * k)}" preserveAspectRatio="none" opacity="${t.opacity}" style="image-rendering:pixelated"/>`);
    for (const l of t.lines) out.push(`<path d="${lineOf(l)}" fill="none" stroke="#101418" stroke-width="0.8" stroke-opacity="0.6"/>`);
  }
  // the shapes of notes: regions, routes, rivers that are notes
  for (const { n, s } of shapes) {
    const c = colorOf(vault, n.type);
    if (s.echo) out.push(`<g opacity="0.6">`);
    if (s.shape.kind === "area") out.push(`<path d="${pathOf(s.shape.polys)}" fill="${esc(c)}" fill-opacity="0.16" fill-rule="evenodd" stroke="${esc(c)}" stroke-width="1.6" stroke-opacity="0.85"/>`);
    else for (const l of s.shape.lines) out.push(`<path d="${lineOf(l)}" fill="none" stroke="${esc(c)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.9"/>`);
    if (s.echo) out.push(`</g>`);
  }
  // where other planes bleed through
  for (const z of bleedZones(vault, space, cursor)) if (z.shape.kind === "area" && z.n.data["map-hidden"] !== true) out.push(`<path d="${pathOf(z.shape.polys)}" fill="${esc(colorOf(vault, z.n.type))}" fill-opacity="0.14" fill-rule="evenodd" stroke="${esc(colorOf(vault, z.n.type))}" stroke-width="1" stroke-opacity="0.6" stroke-dasharray="2 5"/>`);
  // a war in this space: who holds what at the cursor
  if (cursor !== null) {
    for (const r of vault.scenarios()) {
      const c = r.compiled;
      if (r.space !== space || c.clock.scale !== "world") continue;
      if (cursor < c.clock.world(0) || cursor > c.clock.world(c.end) + 1) continue;
      const frame = stateAt(c, c.clock.fromWorld(cursor), { player: vault.player });
      const col = sideColor(vault, c.s);
      for (const a of frame.areas) {
        const fill = a.area.color ?? col(a.area.side);
        out.push(`<path d="${pathOf(a.polys)}" fill="${esc(fill)}" fill-opacity="${f1(0.3 * a.opacity)}" stroke="${esc(fill)}" stroke-width="1.5" stroke-dasharray="6 4" fill-rule="evenodd"/>`);
        const lp = a.area.label ? labelPoint({ kind: "area", polys: a.polys }) : null;
        if (lp) out.push(`<text x="${X(lp[0])}" y="${Y(lp[1])}" font-size="15" font-style="italic" text-anchor="middle" fill="#2b2418" filter="url(#halo)">${esc(a.area.label!)}</text>`);
      }
    }
  }
  // places
  const seenTypes = new Map<string, number>();
  const marks: string[] = [], names: string[] = [];
  for (const { n, place } of places) {
    const big = BIG.some((t) => vault.schemas.isA(n.type, t)) || vault.schemas.isA(n.type, "capital");
    const r = vault.schemas.isA(n.type, "capital") ? 7 : big ? 5.5 : 4;
    const c = colorOf(vault, n.type);
    seenTypes.set(n.type, (seenTypes.get(n.type) ?? 0) + 1);
    const x = X(place.x), y = Y(place.y);
    marks.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${esc(c)}" stroke="#2b2418" stroke-width="1.2"/>`);
    if (vault.schemas.isA(n.type, "capital")) marks.push(`<circle cx="${x}" cy="${y}" r="${r + 3}" fill="none" stroke="#2b2418" stroke-width="1"/>`);
    if (o.labels !== false) names.push(`<text x="${f1(+x + r + 3)}" y="${f1(+y + 4)}" font-size="${big ? 15 : 12.5}" ${big ? `font-weight="bold" ` : ""}fill="#2b2418" filter="url(#halo)">${esc(o.names ? placeLabel(vault, n, cursor, o.names) : n.title)}</text>`);
  }
  out.push(...marks, ...names);
  out.push(`</g>`);

  // cartouche: title and date; scale bar; legend
  const date = cursor === null ? "" : vault.calendars.format(Math.floor(cursor));
  const title = o.title ?? map.title;
  out.push(`<g font-family="Georgia, serif"><rect x="14" y="14" width="${f1(Math.max(title.length * 11, date.length * 8) + 30)}" height="${date ? 58 : 38}" rx="4" fill="#fbf6ea" fill-opacity="0.92" stroke="#7a6a4f"/>`);
  out.push(`<text x="28" y="41" font-size="20" font-weight="bold" fill="#2b2418">${esc(title)}</text>`);
  if (date) out.push(`<text x="28" y="62" font-size="13" fill="#5c4f38">${esc(date)}</text>`);
  out.push(`</g>`);
  const units = vault.spaceDef(space).units;
  const mpu = unitsToKm(units);
  if (mpu) {
    const target = (W * 0.18) / k * mpu, len = niceLen(target), px = (len / mpu) * k;
    out.push(`<g transform="translate(${f1(W - px - 30)} ${H - 30})"><rect x="-8" y="-20" width="${f1(px + 16)}" height="34" rx="3" fill="#fbf6ea" fill-opacity="0.9"/><rect width="${f1(px)}" height="5" fill="#2b2418"/><rect width="${f1(px / 2)}" height="5" fill="#fbf6ea" stroke="#2b2418" stroke-width="0.8"/><text x="${f1(px / 2)}" y="-6" font-size="11" text-anchor="middle" fill="#2b2418">${len.toLocaleString()} km</text></g>`);
  }
  if (o.legend && seenTypes.size) {
    const rows = [...seenTypes].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const h = 16 + rows.length * 18;
    out.push(`<g transform="translate(14 ${H - h - 14})"><rect width="150" height="${h}" rx="4" fill="#fbf6ea" fill-opacity="0.92" stroke="#7a6a4f"/>`);
    rows.forEach(([t], i) => out.push(`<circle cx="16" cy="${16 + i * 18}" r="5" fill="${esc(colorOf(vault, t))}" stroke="#2b2418"/><text x="28" y="${20 + i * 18}" font-size="12" fill="#2b2418">${esc(t)}</text>`));
    out.push(`</g>`);
  }
  if (o.legend && o.theme) {
    const t = o.theme.key, whole = (t.hi ?? 0) - (t.lo ?? 0) > 20, num = (v: number) => (whole ? Math.round(v) : Math.round(v * 100) / 100).toLocaleString("en"), rows = t.rows?.slice(0, 20).map((r) => [r.color, r.label]) ?? [...(t.classes ?? [])].reverse().map((c) => [c.color, `${num(c.from)} – ${num(c.to)}`]);
    const h = 34 + rows.length * 18, w = Math.max(150, ...rows.map((r) => r[1].length * 7 + 48), (t.title.length + (t.unit?.length ?? 0)) * 8 + 40);
    out.push(`<g transform="translate(${W - w - 14} 14)"><rect width="${w}" height="${h}" rx="4" fill="#fbf6ea" fill-opacity="0.92" stroke="#7a6a4f"/><text x="12" y="20" font-size="13" font-weight="bold" fill="#2b2418">${esc(t.title + (t.unit ? ` (${t.unit})` : ""))}</text>`);
    rows.forEach(([c, label], i) => out.push(`<rect x="12" y="${30 + i * 18}" width="12" height="12" fill="${c}" stroke="#2b2418" stroke-width="0.5"/><text x="32" y="${40 + i * 18}" font-size="12" fill="#2b2418">${esc(label)}</text>`));
    out.push(`</g>`);
  }
  out.push(`</svg>`);
  return out.join("\n");
}

/** km per space unit, from a space's `units` ("1 km", "50 m", "2 mi"). */
function unitsToKm(units?: string): number | null {
  const m = /^\s*([\d.]+)?\s*(km|m|mi|ft|leagues?)\s*$/i.exec(units ?? "");
  if (!m) return null;
  const n = m[1] ? Number(m[1]) : 1;
  const per: Record<string, number> = { km: 1, m: 0.001, mi: 1.609, ft: 0.0003048, league: 4.8, leagues: 4.8 };
  return n * (per[m[2].toLowerCase()] ?? 1);
}
function niceLen(x: number): number {
  const e = 10 ** Math.floor(Math.log10(Math.max(x, 1e-9)));
  const m = x / e;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * e;
}

/** Simple map symbols for art stamps. */
function stamp(symbol: string, x: number, y: number, s: number): string {
  const h = s / 2;
  switch (symbol) {
    case "mountain": case "peak": case "volcano":
      return `<path d="M${f1(x - h)} ${f1(y + h * 0.6)} L${f1(x)} ${f1(y - h)} L${f1(x + h)} ${f1(y + h * 0.6)} Z" fill="#c2b085" stroke="#5a4a30" stroke-width="0.8"/><path d="M${f1(x - h * 0.3)} ${f1(y - h * 0.4)} L${f1(x)} ${f1(y - h)} L${f1(x + h * 0.3)} ${f1(y - h * 0.4)}" fill="#fff" stroke="none"/>`;
    case "hill": return `<path d="M${f1(x - h)} ${f1(y + h * 0.3)} A${f1(h)} ${f1(h * 0.8)} 0 0 1 ${f1(x + h)} ${f1(y + h * 0.3)} Z" fill="#c2b085" stroke="#5a4a30" stroke-width="0.8"/>`;
    case "tree": case "palm": case "pine":
      return `<circle cx="${f1(x)}" cy="${f1(y - h * 0.2)}" r="${f1(h * 0.6)}" fill="#3f6b3a" stroke="#2a4a28" stroke-width="0.6"/><line x1="${f1(x)}" y1="${f1(y + h * 0.3)}" x2="${f1(x)}" y2="${f1(y + h * 0.7)}" stroke="#5a4a30"/>`;
    default: return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(h * 0.5)}" fill="#8a7a5a" stroke="#4a3f2a" stroke-width="0.6"/>`;
  }
}
