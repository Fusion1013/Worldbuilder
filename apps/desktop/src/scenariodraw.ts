/**
 * Drawing scenarios: the live battle layer (canvas, every frame) and the summary diagram (SVG, for
 * export). Both share the symbol shapes, so a unit looks the same on screen and in the book.
 */
import L from "leaflet";
import {
  autoArrows, labelPoint, trail, type Compiled, type Frame, type MultiPoly, type Pt, type UnitState,
} from "@worldbuilder/core";
import type { View } from "./artdraw.ts";

export type SymbolStyle = "fantasy" | "nato" | "custom";

/** Metres in one unit of a space (`units:` in config.yaml). */
export function metresPerUnit(units?: string): number {
  switch ((units ?? "").toLowerCase()) {
    case "km": return 1000;
    case "mi": case "miles": return 1609.34;
    case "ft": case "feet": return 0.3048;
    case "yd": return 0.9144;
    case "league": case "leagues": return 4828;
    default: return 1;
  }
}

// ---------- symbols: SVG path data in a 20 × 20 box centred on 0 ----------

/** Fantasy glyphs, drawn in white on the side's colour. */
const FANTASY: Record<string, string> = {
  infantry: "M-7 7 L5 -5 M3 -7 L7 -3 M-4 2 L-2 4 M7 7 L-5 -5 M-3 -7 L-7 -3 M4 2 L2 4",                 // crossed swords
  cavalry: "M-6 7 L-4 0 L-6 -3 L-2 -7 L3 -6 L6 -2 L4 0 L1 -1 L2 7",                                  // horse head
  archers: "M-5 -7 Q6 0 -5 7 M-5 -7 L-5 7 M-7 0 L7 0 M4 -2 L7 0 L4 2",                               // bow and arrow
  artillery: "M-7 5 A2 2 0 1 0 -3 5 A2 2 0 1 0 -7 5 M-5 3 L6 -4 M-4 5 L7 -2",                         // catapult arm
  siege: "M-7 7 L-7 -3 L-3 -7 L3 -7 L7 -3 L7 7 Z M-3 7 L-3 1 L3 1 L3 7",                              // tower
  ships: "M-7 2 L7 2 L4 6 L-4 6 Z M0 2 L0 -7 L5 -1 L0 -1",                                          // hull and sail
  hero: "M0 -7 L2 -2 L7 -2 L3 1 L4.5 6.5 L0 3.5 L-4.5 6.5 L-3 1 L-7 -2 L-2 -2 Z",                    // star
  monster: "M-6 -6 Q-2 0 -6 6 M0 -7 Q4 0 0 7 M6 -6 Q2 0 6 6",                                       // claws
  supply: "M-7 -2 L5 -2 L5 4 L-7 4 Z M-5 6 A1.5 1.5 0 1 0 -4.9 6 M3 6 A1.5 1.5 0 1 0 3.1 6 M5 0 L7 0 L7 4 L5 4", // wagon
  army: "M-6 -7 L-6 7 M-6 -7 L5 -4 L-6 -1",                                                           // banner
};
/** NATO-style icons inside the frame (10 × 7 frame). */
const NATO: Record<string, string> = {
  infantry: "M-9 -6 L9 6 M-9 6 L9 -6",
  cavalry: "M-9 6 L9 -6",
  archers: "M-5 3 L0 -3 L5 3",
  artillery: "M-2.5 0 A2.5 2.5 0 1 0 2.5 0 A2.5 2.5 0 1 0 -2.5 0",
  siege: "M-2.5 0 A2.5 2.5 0 1 0 2.5 0 A2.5 2.5 0 1 0 -2.5 0 M-9 0 L-4 0 M4 0 L9 0",
  ships: "M0 -4 L0 4 M-3 -2 L3 -2 M-4 1 Q0 6 4 1",
  hero: "M0 -4 L1.2 -1.2 L4 -1.2 L1.8 0.7 L2.6 3.8 L0 2 L-2.6 3.8 L-1.8 0.7 L-4 -1.2 L-1.2 -1.2 Z",
  monster: "M-4 -3 L-1 3 M0 -3 L0 3 M4 -3 L1 3",
  supply: "M-9 3 L9 3",
  army: "M-9 -6 L9 6 M-9 6 L9 -6",
};
const FILLED = new Set(["artillery", "hero"]);

export function symbolPath(style: SymbolStyle, kind?: string): string {
  const k = kind ?? "infantry";
  return (style === "nato" ? NATO[k] ?? NATO.infantry : FANTASY[k] ?? FANTASY.infantry);
}

// ---------- the scene ----------

export interface Scene {
  c: Compiled;
  frame: Frame;
  /** Space units of the scenario (to size formations in metres). */
  units?: string;
  style: SymbolStyle;
  sideColor: (side?: string) => string;
  /** Friendly side for NATO frames (the first side); others are hostile. */
  friendly?: string;
  customImage?: (kind?: string) => HTMLImageElement | undefined;
  portrait?: (u: UnitState) => HTMLImageElement | undefined;
  selected: Set<string>;
  trails: boolean;
  trailWindow: number;
  arrows: boolean;
  labels: boolean;
  /** Scenario coordinates to the displayed space (a battle shown on the world map). */
  project?: (p: Pt) => Pt;
  /** Displayed units per scenario unit (projection scale). */
  projScale?: number;
  grid?: { size: number };
  /** Child scenarios (a skirmish inside this battle) shown as markers. */
  markers?: { id: string; pos: Pt; size: number; label: string; active: boolean }[];
  /** Overall opacity (inline playback on a larger map). */
  alpha?: number;
  /** Draw every unit as a fixed-size symbol (inline playback zoomed out). */
  compact?: boolean;
  hover?: string | null;
  /** Player view: secrets are already filtered from the frame; POIs and arrows follow. */
  player?: boolean;
}

const statusAlpha = (s: string) => (s === "destroyed" ? 0.3 : s === "routed" ? 0.55 : s === "hidden" ? 0.5 : 1);
const SYMBOL_W = 26, SYMBOL_H = 17;

export function isToken(sc: Scene, u: UnitState) { return !!u.unit.token || (sc.c.s.scale === "skirmish" && !u.unit.formation); }

/** Screen geometry of a unit: centre, rotation, size in px (for drawing and hit tests). */
export function unitBox(sc: Scene, v: View, u: UnitState): { x: number; y: number; rot: number; w: number; h: number; token: boolean; symbol: boolean } {
  const p = sc.project ? sc.project(u.pos) : u.pos;
  const x = (p[0] - v.ox) * v.scale, y = (p[1] - v.oy) * v.scale;
  const rot = (u.facing * Math.PI) / 180;
  const k = (sc.projScale ?? 1) * v.scale;
  if (isToken(sc, u)) {
    const cell = sc.grid?.size ?? 1.524 / metresPerUnit(sc.units);   // a 5 ft square
    const r = Math.max(9, Math.min(60, cell * k * 0.42));
    return { x, y, rot, w: r * 2, h: r * 2, token: true, symbol: false };
  }
  const f = u.unit.formation;
  const mpu = metresPerUnit(sc.units);
  const w = f ? (f.width / mpu) * k : 0, h = f ? (f.depth / mpu) * k : 0;
  if (sc.compact || !f || w < SYMBOL_W) return { x, y, rot, w: SYMBOL_W, h: SYMBOL_H, token: false, symbol: true };
  return { x, y, rot, w, h: Math.max(4, h), token: false, symbol: false };
}

/** The unit under a screen point (px within the view), topmost first. */
export function hitUnit(sc: Scene, v: View, px: number, py: number): string | null {
  for (let i = sc.frame.units.length - 1; i >= 0; i--) {
    const u = sc.frame.units[i];
    const b = unitBox(sc, v, u);
    const dx = px - b.x, dy = py - b.y;
    if (b.token) { if (dx * dx + dy * dy <= (b.w / 2 + 3) ** 2) return u.id; continue; }
    const rot = b.symbol ? 0 : b.rot;
    const lx = dx * Math.cos(-rot) - dy * Math.sin(-rot), ly = dx * Math.sin(-rot) + dy * Math.cos(-rot);
    if (Math.abs(lx) <= b.w / 2 + 4 && Math.abs(ly) <= b.h / 2 + 4) return u.id;
  }
  return null;
}

function polyPath(g: CanvasRenderingContext2D, v: View, polys: MultiPoly, project?: (p: Pt) => Pt) {
  g.beginPath();
  for (const poly of polys) for (const ring of poly) {
    ring.forEach((q, i) => { const p = project ? project(q) : q; const x = (p[0] - v.ox) * v.scale, y = (p[1] - v.oy) * v.scale; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.closePath();
  }
}

const AREA_STYLE: Record<string, { fill: string; alpha: number; stroke?: string }> = {
  weather: { fill: "#e9ecef", alpha: 0.38 },
  fog: { fill: "#e9ecef", alpha: 0.38 },
  fire: { fill: "#ff6b00", alpha: 0.42, stroke: "#ffb703" },
  smoke: { fill: "#6c757d", alpha: 0.4 },
  spell: { fill: "#9d4edd", alpha: 0.3, stroke: "#c77dff" },
  water: { fill: "#4895ef", alpha: 0.35 },
};

/** A smooth thick arrow through the points (history-book style). */
function arrow(g: CanvasRenderingContext2D, pts: [number, number][], color: string, width: number, alpha = 0.85) {
  if (pts.length < 2) return;
  g.save();
  g.globalAlpha *= alpha;
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = width; g.lineCap = "round"; g.lineJoin = "round";
  const end = pts[pts.length - 1];
  // shorten the shaft so the head covers its end
  const prev = pts[pts.length - 2];
  const ang = Math.atan2(end[1] - prev[1], end[0] - prev[0]);
  const head = Math.max(10, width * 2.6);
  const shaftEnd: [number, number] = [end[0] - Math.cos(ang) * head * 0.7, end[1] - Math.sin(ang) * head * 0.7];
  const line = [...pts.slice(0, -1), shaftEnd];
  g.beginPath();
  g.moveTo(line[0][0], line[0][1]);
  for (let i = 1; i < line.length - 1; i++) { const mx = (line[i][0] + line[i + 1][0]) / 2, my = (line[i][1] + line[i + 1][1]) / 2; g.quadraticCurveTo(line[i][0], line[i][1], mx, my); }
  g.lineTo(shaftEnd[0], shaftEnd[1]);
  g.stroke();
  g.beginPath();
  g.moveTo(end[0], end[1]);
  g.lineTo(end[0] - Math.cos(ang - 0.45) * head, end[1] - Math.sin(ang - 0.45) * head);
  g.lineTo(end[0] - Math.cos(ang + 0.45) * head, end[1] - Math.sin(ang + 0.45) * head);
  g.closePath(); g.fill();
  g.restore();
}

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, o: { size?: number; color?: string; bold?: boolean; italic?: boolean; align?: CanvasTextAlign; halo?: string } = {}) {
  g.font = `${o.italic ? "italic " : ""}${o.bold ? "600 " : ""}${o.size ?? 11.5}px system-ui, sans-serif`;
  g.textAlign = o.align ?? "center"; g.textBaseline = "middle";
  g.lineWidth = 3; g.strokeStyle = o.halo ?? "#000c"; g.lineJoin = "round";
  g.strokeText(s, x, y);
  g.fillStyle = o.color ?? "#f1f3f5";
  g.fillText(s, x, y);
}

const fmtStrength = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(Math.round(n)));

/** Draw one frame of a scenario. */
export function drawScene(g: CanvasRenderingContext2D, v: View, sc: Scene) {
  const { c, frame } = sc;
  const P = (q: Pt): [number, number] => { const p = sc.project ? sc.project(q) : q; return [(p[0] - v.ox) * v.scale, (p[1] - v.oy) * v.scale]; };
  g.save();
  g.globalAlpha = sc.alpha ?? 1;
  // areas
  for (const a of frame.areas) {
    const st = AREA_STYLE[a.area.kind ?? ""] ?? { fill: a.area.color ?? (a.area.side ? sc.sideColor(a.area.side) : "#ffd166"), alpha: a.area.kind === "control" ? 0.32 : 0.28, stroke: a.area.color ?? (a.area.side ? sc.sideColor(a.area.side) : undefined) };
    g.save();
    g.globalAlpha *= st.alpha * a.opacity;
    g.fillStyle = st.fill;
    polyPath(g, v, a.polys, sc.project);
    g.fill("evenodd");
    g.restore();
    if (st.stroke) { g.save(); g.globalAlpha *= 0.8 * a.opacity; g.strokeStyle = st.stroke; g.lineWidth = 2; g.setLineDash(a.area.kind === "control" ? [6, 4] : []); polyPath(g, v, a.polys, sc.project); g.stroke(); g.restore(); }
    if (sc.labels && a.area.label) { const lq = labelPoint({ kind: "area", polys: a.polys }); if (!lq) continue; const lp = P(lq); g.save(); g.globalAlpha *= Math.min(1, a.opacity + 0.3); text(g, a.area.label, lp[0], lp[1], { italic: true, size: 12, color: "#e9ecef" }); g.restore(); }
  }
  // points of interest
  for (const p of c.s.pois) {
    if (p.secret && sc.player) continue;
    const [x, y] = P(p.pos);
    g.fillStyle = "#ffd166"; g.strokeStyle = "#000"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 5, y); g.lineTo(x, y + 5); g.lineTo(x - 5, y); g.closePath(); g.fill(); g.stroke();
    if (sc.labels && p.name) text(g, p.name, x, y - 12, { italic: true, color: "#ffe8a3" });
  }
  // child scenarios (a skirmish inside this battle)
  for (const m of sc.markers ?? []) {
    const [x, y] = P(m.pos);
    const s = Math.max(16, m.size * v.scale);
    g.save();
    g.strokeStyle = m.active ? "#ffd166" : "#ffffff88"; g.lineWidth = m.active ? 2.5 : 1.5; g.setLineDash([5, 4]);
    g.strokeRect(x - s / 2, y - s / 2, s, s);
    g.restore();
    text(g, `⚔ ${m.label}`, x, y - s / 2 - 10, { size: 11, color: m.active ? "#ffd166" : "#ced4da" });
  }
  // trails
  if (sc.trails) {
    for (const cu of c.units) {
      const u = frame.units.find((x) => x.id === cu.u.id);
      if (!u) continue;
      const pts = trail(cu, frame.T, sc.trailWindow).map(P);
      if (pts.length < 2) continue;
      g.save(); g.strokeStyle = sc.sideColor(cu.u.side); g.lineWidth = 2.5; g.lineCap = "round";
      for (let i = 1; i < pts.length; i++) { g.globalAlpha = (sc.alpha ?? 1) * 0.6 * (i / pts.length); g.beginPath(); g.moveTo(pts[i - 1][0], pts[i - 1][1]); g.lineTo(pts[i][0], pts[i][1]); g.stroke(); }
      g.restore();
    }
  }
  // movement arrows for the current phase, then drawn annotations
  if (sc.arrows && frame.phase) {
    for (const a of autoArrows(c, frame.phase.T0, frame.phase.T1)) {
      if (sc.player && !frame.units.some((u) => u.id === a.unit.u.id)) continue;   // no arrows give a secret away
      arrow(g, a.path.map(P), sc.sideColor(a.side), 4, 0.45);
    }
  }
  for (const a of frame.annotations) {
    const color = a.color ?? sc.sideColor(a.side);
    if ((a.kind === "arrow" || a.kind === "line") && a.path && a.path.length > 1) {
      const pts = a.path.map(P);
      if (a.kind === "arrow") arrow(g, pts, color, 7);
      else { g.save(); g.strokeStyle = color; g.lineWidth = 3; g.setLineDash([10, 6]); g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); g.restore(); }
      if (a.label) { const m = pts[Math.floor(pts.length / 2)]; text(g, a.label, m[0], m[1] - 14, { bold: true, size: 12.5 }); }
    } else if ((a.kind === "circle" || a.kind === "cone") && a.pos) {
      const [x, y] = P(a.pos), r = (a.radius ?? 10) * (sc.projScale ?? 1) * v.scale;
      g.save(); g.fillStyle = color; g.globalAlpha *= 0.25; g.beginPath();
      if (a.kind === "cone") { const ang = ((a.angle ?? 0) - 90) * Math.PI / 180; g.moveTo(x, y); g.arc(x, y, r, ang - 0.5, ang + 0.5); g.closePath(); }
      else g.arc(x, y, r, 0, Math.PI * 2);
      g.fill(); g.globalAlpha /= 0.25; g.strokeStyle = color; g.lineWidth = 1.5; g.stroke(); g.restore();
      if (a.label) text(g, a.label, x, y - r - 8, { size: 11 });
    } else if (a.kind === "label" && a.pos && a.label) {
      const [x, y] = P(a.pos);
      text(g, a.label, x, y, { bold: true, size: 13, color });
    }
  }
  // units
  const labels: UnitLabel[] = [];
  for (const u of frame.units) drawUnit(g, v, sc, u, labels);
  drawLabels(g, labels);
  // moments: a ring that spreads and fades, and the text while fresh
  for (const { m, age } of frame.moments) {
    if (!m.pos) continue;
    const [x, y] = P(m.pos);
    const k = Math.min(1, age / 20);
    g.save();
    g.strokeStyle = "#ffd166"; g.lineWidth = 2; g.globalAlpha *= 1 - k * 0.7;
    g.beginPath(); g.arc(x, y, 8 + k * 22, 0, Math.PI * 2); g.stroke();
    g.restore();
    text(g, `${m.icon ?? "★"} ${m.text}`, x, y - 20 - k * 10, { bold: true, color: "#ffd166", size: 12 });
  }
  g.restore();
}

/** A unit's name, drawn after every unit. The higher `rank` keeps its place; `always` is drawn even where it covers another. */
interface UnitLabel { text: string; x: number; y: number; alpha: number; rank: number; always: boolean }
const LABEL_SIZE = 11;

/** Names one after another by rank, leaving out those that would cover one already there; pointing at a unit shows its name. */
function drawLabels(g: CanvasRenderingContext2D, labels: UnitLabel[]) {
  const taken: [number, number, number, number][] = [];
  g.save();
  g.font = `${LABEL_SIZE}px system-ui, sans-serif`;
  const kept = [...labels].sort((a, b) => Number(b.always) - Number(a.always) || b.rank - a.rank).filter((l) => {
    const w = g.measureText(l.text).width / 2 + 2, h = LABEL_SIZE / 2 + 1, box: [number, number, number, number] = [l.x - w, l.y - h, l.x + w, l.y + h];
    if (!l.always && taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) return false;
    taken.push(box);
    return true;
  });
  const base = g.globalAlpha;
  for (const l of kept.reverse()) { g.globalAlpha = base * l.alpha; text(g, l.text, l.x, l.y, { size: LABEL_SIZE }); }
  g.restore();
}

function drawUnit(g: CanvasRenderingContext2D, v: View, sc: Scene, u: UnitState, labels: UnitLabel[]) {
  const b = unitBox(sc, v, u);
  const color = sc.sideColor(u.unit.side);
  const sel = sc.selected.has(u.id), hov = sc.hover === u.id;
  // pointing at a unit always says what it is, with names off too
  const name = (s: string, dy: number) => { if (sc.labels || hov) labels.push({ text: s, x: b.x, y: b.y + dy, alpha: 1, rank: u.strength ?? 0, always: sel || hov }); };
  g.save();
  g.globalAlpha *= statusAlpha(u.status) * (u.secretNow ? 0.7 : 1);
  g.translate(b.x, b.y);
  if (b.token) {
    const r = b.w / 2;
    const img = sc.portrait?.(u);
    g.fillStyle = color;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    if (img?.complete && img.naturalWidth) { g.save(); g.beginPath(); g.arc(0, 0, r - 2, 0, Math.PI * 2); g.clip(); g.drawImage(img, -r + 2, -r + 2, 2 * r - 4, 2 * r - 4); g.restore(); }
    else text(g, initials(u.unit.name), 0, 0.5, { bold: true, size: Math.max(9, r * 0.8), halo: "#0006" });
    // hit points as a ring
    const max = u.unit["max-hp"] ?? u.unit.hp;
    if (max && u.hp !== undefined) {
      const f = Math.max(0, Math.min(1, u.hp / max));
      g.lineWidth = 3; g.strokeStyle = "#0008"; g.beginPath(); g.arc(0, 0, r + 2.5, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = f > 0.5 ? "#52b788" : f > 0.25 ? "#ffd166" : "#e63946";
      g.beginPath(); g.arc(0, 0, r + 2.5, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); g.stroke();
    }
    if (u.unit.track.some((k) => k.facing !== undefined)) { g.save(); g.rotate(b.rot); g.fillStyle = "#fff"; g.beginPath(); g.moveTo(0, -r - 7); g.lineTo(-4, -r - 1); g.lineTo(4, -r - 1); g.closePath(); g.fill(); g.restore(); }
    if (u.conditions.includes("dead") || u.conditions.includes("unconscious") || u.status === "destroyed") { g.strokeStyle = "#e63946"; g.lineWidth = 3; g.beginPath(); g.moveTo(-r * 0.6, -r * 0.6); g.lineTo(r * 0.6, r * 0.6); g.moveTo(r * 0.6, -r * 0.6); g.lineTo(-r * 0.6, r * 0.6); g.stroke(); }
    if (u.conditions.length) text(g, u.conditions.map((c) => c[0].toUpperCase()).join(""), r * 0.9, r * 0.9, { size: 9.5, color: "#ffd166", align: "left" });
    if (sel || hov) { g.strokeStyle = sel ? "#ffd166" : "#fff"; g.lineWidth = 2; g.setLineDash(sel ? [] : [3, 3]); g.beginPath(); g.arc(0, 0, r + 6, 0, Math.PI * 2); g.stroke(); }
    if (u.secretNow || u.uncertain) { g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.beginPath(); g.arc(0, 0, r + 1, 0, Math.PI * 2); g.stroke(); }
    g.restore();
    name(u.unit.name, b.h / 2 + 12);
    return;
  }
  const w = b.w, h = b.h;
  if (!b.symbol) g.rotate(b.rot);
  const nato = sc.style === "nato";
  const hostile = nato && sc.friendly !== undefined && u.unit.side !== sc.friendly;
  // body
  g.beginPath();
  if (hostile && b.symbol) { g.moveTo(0, -h * 0.75); g.lineTo(w / 2, 0); g.lineTo(0, h * 0.75); g.lineTo(-w / 2, 0); g.closePath(); }
  else g.rect(-w / 2, -h / 2, w, h);
  g.fillStyle = nato ? natoFill(color) : color;
  g.fill();
  g.lineWidth = nato ? 1.6 : 1; g.strokeStyle = nato ? "#111" : "#000a";
  if (u.status === "routed" || u.status === "hidden" || u.uncertain || u.secretNow) g.setLineDash([4, 3]);
  g.stroke(); g.setLineDash([]);
  // the front edge, for blocks with a facing
  if (!b.symbol) { g.strokeStyle = "#fff"; g.lineWidth = 2; g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(w / 2, -h / 2); g.stroke(); }
  // status marks
  if (u.status === "charging") { g.strokeStyle = "#fff"; g.lineWidth = 2; for (let k = 0; k < 2; k++) { const y0 = -h / 2 - 5 - k * 5; g.beginPath(); g.moveTo(-6, y0 + 3); g.lineTo(0, y0 - 1); g.lineTo(6, y0 + 3); g.stroke(); } }
  if (u.status === "engaged") { g.strokeStyle = "#ff4d4d"; g.lineWidth = 2.5; g.beginPath(); for (let k = -2; k <= 2; k++) { const x0 = (k * w) / 6; g.moveTo(x0 - 3, -h / 2 - 2); g.lineTo(x0, -h / 2 - 7); g.lineTo(x0 + 3, -h / 2 - 2); } g.stroke(); }
  if (sel || hov) { g.strokeStyle = sel ? "#ffd166" : "#fff"; g.lineWidth = 2; g.setLineDash(sel ? [] : [3, 3]); g.strokeRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8); g.setLineDash([]); }
  // symbol, upright
  if (!b.symbol) g.rotate(-b.rot);
  const img = sc.style === "custom" ? sc.customImage?.(u.unit.kind) : undefined;
  const sz = Math.min(b.symbol ? 1 : 1.4, Math.min(w, h * 1.6) / 22);
  if (img?.complete && img.naturalWidth) { const s = 18 * Math.max(0.6, sz); g.drawImage(img, -s / 2, -s / 2, s, s); }
  else if (sz > 0.35) {
    g.save(); g.scale(sz, sz);
    const path = new Path2D(symbolPath(nato ? "nato" : "fantasy", u.unit.kind));
    g.strokeStyle = nato ? "#111" : "#fff"; g.lineWidth = (nato ? 1.4 : 1.6) / Math.max(0.6, sz) * Math.max(0.6, sz); g.lineCap = "round"; g.lineJoin = "round";
    if (nato && FILLED.has(u.unit.kind ?? "")) { g.fillStyle = "#111"; g.fill(path); } else g.stroke(path);
    g.restore();
    if (nato && u.unit.kind === "army") text(g, "XXXX", 0, -h / 2 - 6, { size: 8, color: "#111", halo: "#fff8" });
  }
  if (u.status === "destroyed") { g.strokeStyle = "#e63946"; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-8, -8); g.lineTo(8, 8); g.moveTo(8, -8); g.lineTo(-8, 8); g.stroke(); }
  if (u.secretNow) { g.fillStyle = "#c77dff"; g.beginPath(); g.arc(w / 2, -h / 2, 3.5, 0, Math.PI * 2); g.fill(); }
  g.restore();
  {
    const label = u.strength !== undefined && !u.unit.token ? `${u.unit.name} (${fmtStrength(u.strength)})` : u.unit.name;
    const dy = b.symbol ? b.h / 2 + 10 : Math.max(Math.abs(Math.cos(b.rot)) * h, Math.abs(Math.sin(b.rot)) * w) / 2 + 10;
    name(label, dy);
  }
}

const natoFill = (color: string) => color + "cc";
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// ---------- the Leaflet layer ----------

/** A canvas over the map that redraws with the view and when asked. */
export const SceneLayer = L.Layer.extend({
  initialize(this: any, pane = "wbScene", z = 450) { this._draw = null; this._paneName = pane; this._z = z; },
  onAdd(this: any, map: L.Map) {
    this._map = map;
    const pane = map.getPane(this._paneName) ?? map.createPane(this._paneName);
    pane.style.zIndex = String(this._z); pane.style.pointerEvents = "none";
    this._canvas = L.DomUtil.create("canvas", "wb-art leaflet-zoom-animated", pane);
    map.on("moveend zoomend resize viewreset", this.redraw, this);
    map.on("zoomanim", this._animZoom, this);
    map.on("zoom", this._onZoom, this);
    this.redraw();
    return this;
  },
  onRemove(this: any, map: L.Map) {
    map.off("moveend zoomend resize viewreset", this.redraw, this);
    map.off("zoomanim", this._animZoom, this);
    map.off("zoom", this._onZoom, this);
    L.DomUtil.remove(this._canvas);
    return this;
  },
  _onZoom(this: any) { const m = this._map as L.Map; this._animZoom({ center: m.getCenter(), zoom: m.getZoom() }); },
  _animZoom(this: any, e: { center: L.LatLng; zoom: number }) {
    const map = this._map as any;
    if (!this._center || !this._canvas) return;
    const scale = map.getZoomScale(e.zoom, this._zoom);
    const offset = map.getSize().multiplyBy(-scale * 0.5).add(map.project(this._center, e.zoom)).subtract(map._getNewPixelOrigin(e.center, e.zoom));
    L.DomUtil.setTransform(this._canvas, offset, scale);
  },
  setDraw(this: any, f: ((g: CanvasRenderingContext2D, v: View) => void) | null) { this._draw = f; this.redraw(); },
  /** The view of the last redraw: screen px = (x - ox) * scale relative to the map container. */
  view(this: any): View | null {
    const map = this._map as L.Map | undefined;
    if (!map || !(map as any)._mapPane) return null;
    const nw = map.containerPointToLatLng([0, 0]);
    return { ox: nw.lng, oy: -nw.lat, scale: 2 ** map.getZoom() };
  },
  redraw(this: any) {
    const map = this._map as L.Map | undefined;
    if (!map || !this._canvas || !(map as any)._mapPane) return;   // the map was removed
    const size = map.getSize();
    const c = this._canvas as HTMLCanvasElement;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== size.x * dpr || c.height !== size.y * dpr) { c.width = size.x * dpr; c.height = size.y * dpr; c.style.width = size.x + "px"; c.style.height = size.y + "px"; }
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
    this._center = map.getCenter(); this._zoom = map.getZoom();
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.x, size.y);
    const v = this.view();
    if (this._draw && v) this._draw(g, v);
  },
});
