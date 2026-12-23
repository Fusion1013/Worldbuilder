/** The lines and shapes letters are drawn with: SVG paths as points, strokes as outlines, and drawings brought in from SVG files. */
import pc from "polygon-clipping";
import { elements, parseXml, type XmlNode } from "../xml.ts";

export type P2 = [number, number];
/** A line of the pen. `smooth` goes through its points in a curve. */
export interface Stroke { points: P2[]; smooth?: true; closed?: true }

const r1 = (n: number) => Math.round(n * 10) / 10;
/** The corners of the curve through points, as Bézier handles: from, two handles, to. */
function curve({ points: p, closed }: Stroke): [P2, P2, P2, P2][] {
  const n = p.length, at = (i: number) => (closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  return Array.from({ length: closed ? n : n - 1 }, (_, i) => { const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; return [b, [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6], [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6], c]; });
}
/** A stroke as an SVG path. */
export function strokePath(s: Stroke): string {
  const p = s.points;
  if (!p.length) return "";
  if (p.length === 1) return `M${p[0].join(" ")}h0`;
  const body = s.smooth && p.length > 2 ? curve(s).map(([, a, b, c]) => `C${[...a, ...b, ...c].map(r1).join(" ")}`).join("") : p.slice(1).map((x) => `L${x.join(" ")}`).join("");
  return `M${p[0].join(" ")}${body}${s.closed ? "Z" : ""}`;
}
const cubic = (a: P2, b: P2, c: P2, d: P2, n: number): P2[] => Array.from({ length: n }, (_, i) => { const t = (i + 1) / n, u = 1 - t; return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]) as P2; });
const steps = (...p: P2[]) => Math.max(2, Math.min(24, Math.ceil(p.slice(1).reduce((a, x, i) => a + Math.hypot(x[0] - p[i][0], x[1] - p[i][1]), 0) / 45)));

/** The flags of an arc may be written together with what follows them: `a5 5 0 0150 10`. */
const N = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`, ARC = new RegExp(String.raw`(${N})[\s,]*(${N})[\s,]*(${N})[\s,]*([01])[\s,]*([01])[\s,]*(${N})[\s,]*(${N})`, "gi");
const apart = (d: string) => d.replace(/(a)([^a-df-z]*)/gi, (_, a: string, rest: string) => `${a} ${rest.replace(ARC, (...m) => ` ${m.slice(1, 8).join(" ")} `)}`);
/** An SVG path as lines through points. */
export function flattenPath(d: string): { points: P2[]; closed: boolean }[] {
  const out: { points: P2[]; closed: boolean }[] = [], tok = [...apart(d).matchAll(/([a-z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/gi)].map((m) => m[1] ?? Number(m[2]));
  let i = 0, cmd = "", x = 0, y = 0, now: P2[] | undefined, ctrl: P2 | undefined, was = "";
  const num = (): number => { const v = tok[i]; if (typeof v !== "number") throw new Error("path"); i++; return v; };
  const put = (...ps: P2[]) => { if (!now) out.push({ points: (now = [[x, y]]), closed: false }); now.push(...ps); [x, y] = ps[ps.length - 1]; };
  try {
    while (i < tok.length) {
      if (typeof tok[i] === "string") cmd = tok[i++] as string; else if (cmd === "M") cmd = "L"; else if (cmd === "m") cmd = "l"; else if (/^z?$/i.test(cmd)) break;
      const rel = cmd === cmd.toLowerCase(), c = cmd.toUpperCase(), pt = (): P2 => { const a = num(), b = num(); return rel ? [x + a, y + b] : [a, b]; }, here: P2 = [x, y];
      const mirror = (on: string): P2 => (ctrl && on.includes(was) ? [2 * x - ctrl[0], 2 * y - ctrl[1]] : here);
      let next: P2 | undefined;
      if (c === "M") { [x, y] = pt(); now = undefined; }
      else if (c === "L") put(pt());
      else if (c === "H") { const v = num(); put([rel ? x + v : v, y]); }
      else if (c === "V") { const v = num(); put([x, rel ? y + v : v]); }
      else if (c === "C" || c === "S") { const a = c === "C" ? pt() : mirror("CS"), b = pt(), e = pt(); next = b; put(...cubic(here, a, b, e, steps(here, a, b, e))); }
      else if (c === "Q" || c === "T") { const a = c === "Q" ? pt() : mirror("QT"), e = pt(); next = a; const m = (p: P2): P2 => [p[0] + (2 / 3) * (a[0] - p[0]), p[1] + (2 / 3) * (a[1] - p[1])]; put(...cubic(here, m(here), m(e), e, steps(here, a, e))); }
      else if (c === "A") { const rx = num(), ry = num(), turn = num(), large = num(), sweep = num(); put(...arc(here, pt(), rx, ry, turn, !!large, !!sweep)); }
      else if (c === "Z") { if (now) { out[out.length - 1].closed = true; [x, y] = now[0]; } now = undefined; }
      else break;
      ctrl = next; was = c;
    }
  } catch { /* what could be read until there */ }
  return out.filter((s) => s.points.length > 1 && s.points.every((p) => p.every(Number.isFinite)));
}
function arc(a: P2, b: P2, rx: number, ry: number, turn: number, large: boolean, sweep: boolean): P2[] {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || (a[0] === b[0] && a[1] === b[1])) return [b];
  const f = (turn * Math.PI) / 180, cos = Math.cos(f), sin = Math.sin(f), dx = (a[0] - b[0]) / 2, dy = (a[1] - b[1]) / 2, x = cos * dx + sin * dy, y = cos * dy - sin * dx, big = (x / rx) ** 2 + (y / ry) ** 2;
  if (big > 1) { rx *= Math.sqrt(big); ry *= Math.sqrt(big); }
  const q = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x) / (rx * rx * y * y + ry * ry * x * x))), cx = (q * rx * y) / ry, cy = (-q * ry * x) / rx;
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let by = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - from;
  if (sweep && by < 0) by += 2 * Math.PI; else if (!sweep && by > 0) by -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(by) / 0.25)), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  return Array.from({ length: n }, (_, i) => { const t = from + (by * (i + 1)) / n, u = rx * Math.cos(t) + cx, v = ry * Math.sin(t) + cy; return i === n - 1 ? b : [cos * u - sin * v + mx, sin * u + cos * v + my]; });
}

/** Twice the area; its sign says which way round the points go. */
export const turning = (p: P2[]) => p.reduce((a, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return a + x * v - u * y; }, 0);
/** What the pen covers going along a line, as one shape for each stretch of it. */
function penShapes(points: P2[], pen: number): P2[][] {
  const r = pen / 2, SIDES = 16, dot = (c: P2): P2[] => Array.from({ length: SIDES }, (_, i) => [c[0] + r * Math.cos((2 * Math.PI * i) / SIDES), c[1] + r * Math.sin((2 * Math.PI * i) / SIDES)]);
  const ends = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  return [...ends.map(dot), ...ends.slice(1).map((b, i): P2[] => { const a = ends[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (-(b[1] - a[1]) / l) * r, ny = ((b[0] - a[0]) / l) * r; return [[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]; })];
}
/** A drawing as closed shapes without overlaps, holes turning the other way. */
export function outlines(strokes: Stroke[], fill: string | undefined, pen: number): P2[][] {
  const lines = strokes.flatMap((s) => { const f = s.points.length === 1 ? [{ points: s.points, closed: false }] : flattenPath(strokePath(s)); return f.map((x) => (x.closed ? [...x.points, x.points[0]] : x.points)); }), parts = lines.flatMap((l) => penShapes(l, pen));
  const rings = fill ? flattenPath(fill).map((x) => x.points).filter((p) => p.length > 2 && Math.abs(turning(p)) > 1) : [], main = rings.reduce((a, p) => (Math.abs(turning(p)) > Math.abs(a) ? turning(p) : a), 0);
  const whole = (p: P2[]): P2[] => p.map(([x, y]) => [Math.round(x), Math.round(y)]), solid = rings.filter((p) => turning(p) * main > 0), holes = rings.filter((p) => turning(p) * main < 0);
  if (!parts.length && !rings.length) return [];
  try {
    const poly = (p: P2[]): pc.Polygon => [whole(p)], join = (ps: P2[][]): pc.MultiPolygon => (ps.length ? pc.union(poly(ps[0]), ...ps.slice(1).map(poly)) : []);
    let shape = join(solid);
    if (shape.length && holes.length) shape = pc.difference(shape, ...holes.map(poly));
    if (parts.length) shape = shape.length ? pc.union(shape, join(parts)) : join(parts);
    return shape.flatMap((p) => p.map((r, k) => { const ring = whole(r.slice(0, -1) as P2[]), out = k === 0; return (turning(ring) > 0) === out ? ring : ring.reverse(); })).filter((r) => r.length > 2);
  } catch {
    // shapes that overlap look the same in a font, as long as they all turn one way
    return [...parts, ...solid].map(whole).map((r) => (turning(r) > 0 ? r : r.reverse())).concat(holes.map(whole).map((r) => (turning(r) < 0 ? r : r.reverse())));
  }
}

// ---------------------------------------------------------------- from an SVG file

type M6 = [number, number, number, number, number, number];
const times = (a: M6, b: M6): M6 => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
function transform(text: string | undefined): M6 {
  let m: M6 = [1, 0, 0, 1, 0, 0];
  for (const t of (text ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = t[2].split(/[\s,]+/).filter(Boolean).map(Number), a = ((v[0] ?? 0) * Math.PI) / 180;
    if (v.some((x) => !Number.isFinite(x))) continue;
    if (t[1] === "translate") m = times(m, [1, 0, 0, 1, v[0], v[1] ?? 0]);
    else if (t[1] === "scale") m = times(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
    else if (t[1] === "matrix" && v.length === 6) m = times(m, v as M6);
    else if (t[1] === "rotate") m = times(times(times(m, [1, 0, 0, 1, v[1] ?? 0, v[2] ?? 0]), [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]), [1, 0, 0, 1, -(v[1] ?? 0), -(v[2] ?? 0)]);
  }
  return m;
}
/** The path a shape stands for. */
function shapePath(n: XmlNode): string {
  const v = (k: string) => parseFloat(n.attrs[k] ?? "0") || 0, round = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}Z`;
  switch (n.name) {
    case "path": return n.attrs.d ?? "";
    case "line": return `M${v("x1")} ${v("y1")}L${v("x2")} ${v("y2")}`;
    case "polyline": case "polygon": return `M${n.attrs.points ?? ""}${n.name === "polygon" ? "Z" : ""}`;
    case "rect": return `M${v("x")} ${v("y")}h${v("width")}v${v("height")}h${-v("width")}Z`;
    case "circle": return round(v("cx"), v("cy"), v("r"), v("r"));
    case "ellipse": return round(v("cx"), v("cy"), v("rx"), v("ry"));
    default: return "";
  }
}
/** Fewer points along a line, never more than `off` away from it. */
function simpler(p: P2[], off: number): P2[] {
  if (p.length < 3) return p;
  const [a, b] = [p[0], p[p.length - 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let far = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) { const d = l ? Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / l : Math.hypot(p[i][0] - a[0], p[i][1] - a[1]); if (d > far) { far = d; at = i; } }
  return far > off ? [...simpler(p.slice(0, at + 1), off).slice(0, -1), ...simpler(p.slice(at), off)] : [a, b];
}
/** A drawing from an SVG file, set on the line at the usual height. Its lines become strokes and its filled shapes stay shapes. */
export function readSvg(text: string, box: { top: number; bottom: number; side: number }): { strokes: Stroke[]; fill?: string; width: number } | string {
  const root = parseXml(text);
  if (typeof root === "string") return `The SVG can't be read: ${root}`;
  if (root.name !== "svg") return "This isn't an SVG file";
  const lines: { points: P2[]; closed: boolean }[] = [], shapes: P2[][] = [];
  const walk = (n: XmlNode, m: M6, fill: string, stroke: string) => {
    if (/^(defs|clipPath|mask|symbol|pattern|marker|title|desc|metadata|style|text)$/.test(n.name)) return;
    const style = Object.fromEntries((n.attrs.style ?? "").split(";").map((x) => x.split(":").map((y) => y.trim()))) as Record<string, string>, own = (k: string, or: string) => style[k] ?? n.attrs[k] ?? or;
    if (own("display", "") === "none") return;
    const f = own("fill", fill), s = own("stroke", stroke), at = times(m, transform(n.attrs.transform)), to = ([x, y]: P2): P2 => [at[0] * x + at[2] * y + at[4], at[1] * x + at[3] * y + at[5]];
    const d = shapePath(n);
    if (d) {
      const parts = flattenPath(d).map((x) => ({ ...x, points: x.points.map(to) }));
      if (f !== "none" && n.name !== "line") {
        const rings = parts.map((x) => x.points).filter((p) => p.length > 2);
        let done = false;
        if (own("fill-rule", "") === "evenodd" && rings.length > 1) try { shapes.push(...pc.xor([rings[0]], ...rings.slice(1).map((r): pc.Polygon => [r])).flatMap((p) => p.map((r) => r.slice(0, -1) as P2[]))); done = true; } catch { /* as they are */ }
        if (!done) shapes.push(...rings);
      } else if (s !== "none" && s) lines.push(...parts);
    }
    for (const c of elements(n)) walk(c, at, f, s);
  };
  walk(root, [1, 0, 0, 1, 0, 0], "black", "none");
  const all = [...lines.map((l) => l.points), ...shapes].flat();
  if (!all.length) return "There is nothing drawn in it";
  const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1])), k = (box.bottom - box.top) / Math.max(y1 - y0, (x1 - x0) * 0.6, 1e-6);
  const fit = (p: P2[]): P2[] => simpler(p.map(([x, y]) => [box.side + (x - x0) * k, box.bottom - (y1 - y) * k]), 2).map(([x, y]) => [Math.round(x), Math.round(y)]);
  const fill = shapes.map(fit).filter((p) => p.length > 2).map((p) => `M${p.map((x) => x.join(" ")).join("L")}Z`).join("");
  return { strokes: lines.map((l) => ({ points: fit(l.points), ...(l.closed && { closed: true as const }) })), ...(fill && { fill }), width: Math.round((x1 - x0) * k + 2 * box.side) };
}
