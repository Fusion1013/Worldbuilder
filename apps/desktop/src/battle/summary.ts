/**
 * Summary mode (§9.6.3): a static, history-book-style diagram of the battle or one phase: numbered
 * phases, movement arrows per side, start and final positions, landmarks and terrain from the
 * space's notes. Built as SVG; PNG is the same SVG drawn onto a canvas.
 */
import { autoArrows, labelPoint, stateAt, type Compiled, type MultiPoly, type Pt, type Vault } from "@worldbuilder/core";
import { metresPerUnit, symbolPath, type SymbolStyle } from "../scenariodraw.ts";

export interface SummaryOpts {
  vault: Vault;
  c: Compiled;
  space: string;
  units?: string;
  title: string;
  subtitle: string;
  /** null: the whole battle, numbered by phase. */
  phase: number | null;
  sideColor: (side?: string) => string;
  sideName: (side?: string) => string;
  style: SymbolStyle;
  friendly?: string;
  player: boolean;
  width?: number;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f1 = (n: number) => (Math.round(n * 10) / 10).toString();

export function summarySvg(o: SummaryOpts): string {
  const { c } = o;
  const phases = o.phase === null ? c.phases.map((p, i) => ({ p, i })) : [{ p: c.phases[o.phase], i: o.phase }];
  const T0 = o.phase === null ? 0 : phases[0].p.T0;
  const T1 = o.phase === null ? c.end : phases[0].p.T1;
  const spans = phases.length && phases[0].p ? phases.map(({ p, i }) => ({ T0: p.T0, T1: p.T1, n: i + 1 })) : [{ T0, T1, n: 1 }];
  const start = stateAt(c, T0, { player: o.player }), end = stateAt(c, T1, { player: o.player });
  const visible = new Set(end.units.map((u) => u.id).concat(start.units.map((u) => u.id)));
  const arrows = spans.flatMap((s) => autoArrows(c, s.T0, s.T1).filter((a) => visible.has(a.unit.u.id)).map((a) => ({ ...a, n: s.n })));
  // the frame: everything that moved, plus points of interest
  const pts: Pt[] = [...arrows.flatMap((a) => a.path), ...start.units.map((u) => u.pos), ...end.units.map((u) => u.pos), ...c.s.pois.map((p) => p.pos)];
  for (const a of end.areas) for (const poly of a.polys) pts.push(...poly[0]);
  if (!pts.length) pts.push([0, 0], [100, 100]);
  let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0]));
  let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  const pad = Math.max(x1 - x0, y1 - y0, 50) * 0.12;
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  const W = o.width ?? 1200, mapW = W, k = mapW / (x1 - x0), mapH = Math.round((y1 - y0) * k);
  const head = 70, foot = 46 + 22 * Math.ceil(Object.keys(c.s.sides).length / 3);
  const H = head + mapH + foot;
  const X = (x: number) => f1((x - x0) * k), Y = (y: number) => f1(head + (y - y0) * k);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Georgia, 'Times New Roman', serif">`);
  out.push(`<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#7a6a4f" stroke-width="1" opacity="0.35"/></pattern>`);
  for (const [id, s] of Object.entries(c.s.sides)) out.push(`<marker id="ah-${esc(id)}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${esc(s.color)}"/></marker>`);
  out.push(`<marker id="ah-" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#555"/></marker></defs>`);
  out.push(`<rect width="${W}" height="${H}" fill="#f3ead6"/>`);
  out.push(`<rect x="0" y="${head}" width="${mapW}" height="${mapH}" fill="#efe3c8"/>`);
  // terrain and landmarks from the space's own notes
  const cursor = c.clock.world(T1);
  for (const sh of o.vault.shapesIn(o.space, cursor)) {
    const s = sh.s.shape;
    if (s.kind === "area") out.push(`<path d="${polyD(s.polys, X, Y)}" fill="#cdbf9b" fill-opacity="0.5" stroke="#8a7a5a" stroke-width="1"/>`);
    else for (const line of s.lines) out.push(`<polyline points="${line.map((p: Pt) => `${X(p[0])},${Y(p[1])}`).join(" ")}" fill="none" stroke="${/river|stream|water/i.test(sh.n.type) ? "#5b8bb5" : "#8a7a5a"}" stroke-width="${/river/i.test(sh.n.type) ? 5 : 2}" stroke-linecap="round"/>`);
  }
  for (const n of o.vault.placed(o.space)) {
    if (o.player && o.vault.isSecret(n)) continue;
    const p = n.place!;
    if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
    out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4" fill="#5a4a32"/><text x="${X(p.x)}" y="${f1(Number(Y(p.y)) - 9)}" font-size="13" text-anchor="middle" fill="#3d3222" font-style="italic">${esc(n.title)}</text>`);
  }
  // areas at the end of the span
  for (const a of end.areas) {
    const col = a.area.kind === "weather" || a.area.kind === "fog" ? "#9aa5ad" : a.area.side ? o.sideColor(a.area.side) : a.area.color ?? "#b08d57";
    out.push(`<path d="${polyD(a.polys, X, Y)}" fill="${col}" fill-opacity="${f1(0.25 * a.opacity)}" stroke="${col}" stroke-dasharray="5 4" stroke-width="1.2"/>`);
    if (a.area.label) { const lp = labelPoint({ kind: "area", polys: a.polys }); if (lp) out.push(`<text x="${X(lp[0])}" y="${Y(lp[1])}" font-size="13" font-style="italic" text-anchor="middle" fill="#4a4a4a">${esc(a.area.label)}</text>`); }
  }
  for (const p of c.s.pois) {
    if (o.player && p.secret) continue;
    out.push(`<path d="M${X(p.pos[0])} ${f1(Number(Y(p.pos[1])) - 5)} l5 5 l-5 5 l-5 -5 z" fill="#5a4a32"/><text x="${X(p.pos[0])}" y="${f1(Number(Y(p.pos[1])) - 10)}" font-size="13" text-anchor="middle" font-style="italic" fill="#3d3222">${esc(p.name)}</text>`);
  }
  // start positions: outlines
  const mpu = metresPerUnit(o.units);
  const block = (u: (typeof start.units)[number], final: boolean) => {
    const col = o.sideColor(u.unit.side);
    const f = u.unit.formation;
    let w = f ? (f.width / mpu) * k : 0, h = f ? (f.depth / mpu) * k : 0;
    if (u.unit.token || w < 22) { w = 24; h = 15; }
    const tr = `translate(${X(u.pos[0])} ${Y(u.pos[1])}) rotate(${f1(u.unit.token || !f ? 0 : u.facing)})`;
    if (!final) return `<rect transform="${tr}" x="${f1(-w / 2)}" y="${f1(-h / 2)}" width="${f1(w)}" height="${f1(h)}" fill="none" stroke="${col}" stroke-width="1.4" stroke-dasharray="3 2" opacity="0.8"/>`;
    const op = u.status === "destroyed" ? 0.35 : u.status === "routed" ? 0.6 : 1;
    const sym = symbolPath(o.style === "nato" ? "nato" : "fantasy", u.unit.kind);
    const sc = Math.min(1, Math.min(w, h * 1.6) / 22);
    return `<g opacity="${op}"><rect transform="${tr}" x="${f1(-w / 2)}" y="${f1(-h / 2)}" width="${f1(w)}" height="${f1(h)}" fill="${col}" stroke="#222" stroke-width="1"/>`
      + `<line transform="${tr}" x1="${f1(-w / 2)}" y1="${f1(-h / 2)}" x2="${f1(w / 2)}" y2="${f1(-h / 2)}" stroke="#fff" stroke-width="2"/>`
      + `<path transform="translate(${X(u.pos[0])} ${Y(u.pos[1])}) scale(${f1(sc)})" d="${sym}" fill="none" stroke="${o.style === "nato" ? "#111" : "#fff"}" stroke-width="1.6" stroke-linecap="round"/>`
      + `<text x="${X(u.pos[0])}" y="${f1(Number(Y(u.pos[1])) + Math.max(w, h) / 2 + 14)}" font-size="12" text-anchor="middle" fill="#222">${esc(u.unit.name)}${u.strength !== undefined && !u.unit.token ? ` (${Math.round(u.strength)})` : ""}</text></g>`;
  };
  for (const u of start.units) out.push(block(u, false));
  // arrows, numbered by phase
  for (const a of arrows) {
    const side = a.side ?? "";
    const col = o.sideColor(a.side);
    out.push(`<path d="${smoothD(a.path.map((p) => [Number(X(p[0])), Number(Y(p[1]))] as Pt))}" fill="none" stroke="${col}" stroke-width="7" stroke-opacity="0.75" stroke-linecap="round" marker-end="url(#ah-${esc(c.s.sides[side] ? side : "")})"/>`);
    if (o.phase === null && c.phases.length > 1) {
      const p = a.path[0];
      out.push(`<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="9" fill="#fff" stroke="${col}" stroke-width="2"/><text x="${X(p[0])}" y="${f1(Number(Y(p[1])) + 4)}" font-size="11" font-weight="bold" text-anchor="middle" fill="#222">${a.n}</text>`);
    }
  }
  for (const a of end.annotations) if (a.kind === "arrow" && a.path && a.path.length > 1) {
    const col = a.color ?? o.sideColor(a.side);
    out.push(`<path d="${smoothD(a.path.map((p) => [Number(X(p[0])), Number(Y(p[1]))] as Pt))}" fill="none" stroke="${col}" stroke-width="9" stroke-linecap="round" marker-end="url(#ah-${esc(a.side && c.s.sides[a.side] ? a.side : "")})"/>`);
    if (a.label) { const m = a.path[Math.floor(a.path.length / 2)]; out.push(`<text x="${X(m[0])}" y="${f1(Number(Y(m[1])) - 12)}" font-size="14" font-weight="bold" text-anchor="middle" fill="#222">${esc(a.label)}</text>`); }
  }
  for (const u of end.units) out.push(block(u, true));
  // moments in the span
  for (const m of c.moments) {
    if (m.T < T0 || m.T > T1 || !m.pos || (o.player && m.secret)) continue;
    out.push(`<text x="${X(m.pos[0])}" y="${Y(m.pos[1])}" font-size="16" text-anchor="middle" fill="#7a1f1f">${esc(m.icon ?? "✝")}</text><text x="${X(m.pos[0])}" y="${f1(Number(Y(m.pos[1])) + 16)}" font-size="12" text-anchor="middle" fill="#7a1f1f" font-style="italic">${esc(m.text)}</text>`);
  }
  // title, legend, scale
  out.push(`<text x="24" y="34" font-size="24" font-weight="bold" fill="#2b2418">${esc(o.title)}</text><text x="24" y="56" font-size="14" fill="#5a4a32">${esc(o.subtitle)}</text>`);
  let ly = head + mapH + 26, lx = 24;
  Object.keys(c.s.sides).forEach((id, i) => {
    if (i && i % 3 === 0) { ly += 22; lx = 24; }
    out.push(`<rect x="${lx}" y="${ly - 10}" width="18" height="12" fill="${o.sideColor(id)}" stroke="#222"/><text x="${lx + 26}" y="${ly}" font-size="13" fill="#2b2418">${esc(o.sideName(id))}</text>`);
    lx += 260;
  });
  if (o.phase === null && c.phases.length > 1) out.push(`<text x="${W - 24}" y="${head + mapH + 26}" font-size="12" text-anchor="end" fill="#5a4a32">${esc(c.phases.map((p, i) => `${i + 1}. ${p.name}`).join("   "))}</text>`);
  const nice = niceLen(((x1 - x0) * mpu) / 5);
  const barPx = (nice / mpu) * k;
  out.push(`<g transform="translate(${W - 24 - barPx} ${head + mapH - 18})"><rect width="${f1(barPx)}" height="5" fill="#2b2418"/><text x="${f1(barPx / 2)}" y="-5" font-size="11" text-anchor="middle" fill="#2b2418">${nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}</text></g>`);
  out.push(`</svg>`);
  return out.join("\n");
}

function polyD(polys: MultiPoly, X: (x: number) => string, Y: (y: number) => string): string {
  return polys.map((poly) => poly.map((r) => "M" + r.map((p) => `${X(p[0])} ${Y(p[1])}`).join(" L") + " Z").join(" ")).join(" ");
}
function smoothD(p: Pt[]): string {
  if (p.length < 3) return `M${f1(p[0][0])} ${f1(p[0][1])} L${f1(p[p.length - 1][0])} ${f1(p[p.length - 1][1])}`;
  let d = `M${f1(p[0][0])} ${f1(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) d += ` Q${f1(p[i][0])} ${f1(p[i][1])} ${f1((p[i][0] + p[i + 1][0]) / 2)} ${f1((p[i][1] + p[i + 1][1]) / 2)}`;
  return d + ` L${f1(p[p.length - 1][0])} ${f1(p[p.length - 1][1])}`;
}
function niceLen(x: number): number {
  const e = 10 ** Math.floor(Math.log10(Math.max(x, 1e-9)));
  const m = x / e;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * e;
}

/** PNG of an SVG string, at `scale` times its size. */
export function svgToPng(svg: string, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.width * scale; c.height = img.height * scale;
      const g = c.getContext("2d")!;
      g.scale(scale, scale);
      g.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png");
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("The diagram couldn't be drawn")); };
    img.src = url;
  });
}
