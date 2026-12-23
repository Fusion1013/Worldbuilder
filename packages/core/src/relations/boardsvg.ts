/** A board as a picture (RELATIONS.md §10.9): drawn from its data alone, so a players' version holds nothing else. */
import type { Vault } from "../vault.ts";
import { bandsOf, portalLine, type BoardData, type BoardEdge, type BoardNode } from "./board.ts";
import type { LayoutResult, XY } from "./layout.ts";
import { valenceColor } from "./matrix.ts";

type Box = { x: number; y: number; w: number; h: number };
function hullOf(boxes: Box[], pad: number): XY[] {
  const pts: XY[] = boxes.flatMap((b) => [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: b.x + sx * (b.w / 2 + pad), y: b.y + sy * (b.h / 2 + pad) }))));
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: XY[]) => { const h: XY[] = []; for (const p of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half([...pts].reverse())];
}

/** A soft outline around cards: their convex hull, `pad` further out. */
export function hullPath(boxes: Box[], pad = 18): string {
  if (!boxes.length) return "";
  const hull = hullOf(boxes, pad);
  // round every corner
  const f = (n: number) => Math.round(n * 10) / 10;
  return hull.map((p, i) => {
    const a = hull[(i + hull.length - 1) % hull.length], b = hull[(i + 1) % hull.length];
    const to = (q: XY) => { const l = Math.hypot(q.x - p.x, q.y - p.y) || 1, r = Math.min(16, l / 2); return `${f(p.x + ((q.x - p.x) * r) / l)},${f(p.y + ((q.y - p.y) * r) / l)}`; };
    return `${i ? "L" : "M"}${to(a)} Q${f(p.x)},${f(p.y)} ${to(b)}`;
  }).join(" ") + " Z";
}

/** A band through some cards: their outline, with a hole round the others inside it. Draw it with fill-rule evenodd. */
export function bandPath(members: Box[], others: Box[], pad = 26): string {
  const outer = members.length ? hullOf(members, pad) : [];
  const within = (h: XY[], q: XY) => { let hit = false; for (let i = 0, j = h.length - 1; i < h.length; j = i++) if ((h[i].y > q.y) !== (h[j].y > q.y) && q.x < ((h[j].x - h[i].x) * (q.y - h[i].y)) / (h[j].y - h[i].y) + h[i].x) hit = !hit; return hit; };
  const inside = others.filter((b) => within(outer, b)), hole = inside.length ? hullOf(inside, pad / 2) : [];
  return hullPath(members, pad) + (hole.length && !members.some((b) => within(hole, b)) ? " " + hullPath(inside, pad / 2) : "");
}

export interface BoardSvgOptions {
  title: string;
  labels?: boolean;
  legend?: boolean;
  colors?: "kind" | "feeling";
  /** The colour of a type of note. */
  nodeColor?: (type: string | undefined) => string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

export function boardSvg(vault: Vault, d: BoardData, r: LayoutResult, o: BoardSvgOptions): string {
  const at = r.positions, f = (n: number) => Math.round(n * 10) / 10;
  const node = new Map(d.nodes.map((n) => [n.id, n]));
  const color = (e: BoardEdge) => (o.colors === "feeling" ? valenceColor(e.valence) : e.state === "unknown" ? portalLine(e.state).color! : e.role === "descent" ? "#6c757d" : e.color ?? "#868e96");
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  const boxes = [...d.nodes.filter((n) => at[n.id]).map((n) => ({ ...at[n.id], w: n.w, h: n.h })), ...(r.family?.copies ?? [])];
  for (const b of boxes) { grow(b.x - b.w / 2, b.y - b.h / 2); grow(b.x + b.w / 2, b.y + b.h / 2); }
  for (const route of Object.values(r.routes ?? {})) for (const q of route) grow(q.x, q.y);
  if (x0 > x1) { x0 = y0 = 0; x1 = 300; y1 = 60; }
  const exit = (c: XY, p: XY, n: BoardNode): XY => {
    const dx = p.x - c.x, dy = p.y - c.y;
    const s = Math.min(1, dx ? (n.w / 2 + 3) / Math.abs(dx) : Infinity, dy ? (n.h / 2 + 3) / Math.abs(dy) : Infinity);
    return dx || dy ? { x: c.x + dx * s, y: c.y + dy * s } : c;
  };
  const stories = d.stories.filter((s) => !s.hidden).map((s, i) => {
    const path = hullPath(s.members.filter((m) => at[m]).map((m) => ({ ...at[m], w: node.get(m)!.w, h: node.get(m)!.h })), 16);
    const top = s.members.map((m) => at[m]).filter(Boolean).reduce((a, b) => (b.y < a.y ? b : a), { x: 0, y: Infinity });
    return `<path d="${path}" fill="#b08d57" fill-opacity=".1" stroke="#b08d57" stroke-dasharray="4 4"/>${Number.isFinite(top.y) ? `<text x="${f(top.x)}" y="${f(top.y - 36 - i * 0.1)}" text-anchor="middle" font-size="11" font-style="italic" fill="#8a6d3b">${esc(s.title)}</text>` : ""}`;
  });
  const pairs = new Map<string, BoardEdge[]>();
  const bands = bandsOf(d).map((b) => {
    const box = (n: BoardNode) => ({ ...at[n.id], w: n.w, h: n.h }), on = new Set(b.members), all = d.nodes.filter((n) => at[n.id]), c = b.color ?? "#868e96";
    const mine = all.filter((n) => on.has(n.id)).map(box), top = mine.length ? mine.reduce((x, y) => (y.y < x.y ? y : x)) : undefined;
    return top ? `<path d="${bandPath(mine, all.filter((n) => !on.has(n.id)).map(box))}" fill-rule="evenodd" fill="${c}" fill-opacity=".12" stroke="${c}" stroke-opacity=".5"/><text x="${f(top.x)}" y="${f(top.y - top.h / 2 - 32)}" text-anchor="middle" font-size="11" font-style="italic" fill="${c}">${esc(`${b.title} ${b.label}`)}</text>` : "";
  });
  for (const b of bandsOf(d)) for (const m of b.members) if (at[m]) { const n = node.get(m)!; grow(at[m].x - n.w / 2 - 28, at[m].y - n.h / 2 - 48); grow(at[m].x + n.w / 2 + 28, at[m].y + n.h / 2 + 28); }
  const ringName = new Map(d.rings?.map((x) => [x.ring, x.label]));
  const ringEls = (r.rings ?? []).map((x) => `<ellipse rx="${f(x.rx)}" ry="${f(x.ry)}" fill="none" stroke="#dee2e6" stroke-dasharray="3 6"/><text x="0" y="${f(-x.ry - 4)}" text-anchor="middle" font-size="10" fill="#adb5bd">${esc(ringName.get(x.ring) ?? "")}</text>`);
  const edges = [...d.edges, ...d.ghosts].filter((e) => e.role !== "band" && !(r.family && e.derived) && at[e.from] && at[e.to]);
  for (const e of edges) { const k = [e.from, e.to].sort().join("\n"); (pairs.get(k) ?? pairs.set(k, []).get(k)!).push(e); }
  const ghosts = new Set(d.ghosts.map((e) => e.id));
  const lines = edges.map((e) => {
    const c = color(e), route = r.routes?.[e.id];
    if (route && route.length > 1) return `<path d="M${route.map((q) => `${f(q.x)},${f(q.y)}`).join(" L")}" fill="none" stroke="${c}" stroke-width="${e.role === "descent" ? 1.4 : 2}"${e.unionKind === "affair" ? ' stroke-dasharray="6 4"' : e.unionKind === "betrothal" ? ' stroke-dasharray="2 3"' : ""}/>`;
    const list = pairs.get([e.from, e.to].sort().join("\n"))!;
    const off = (list.indexOf(e) - (list.length - 1) / 2) * 30 * (e.from < e.to ? 1 : -1);
    const a = at[e.from], b = at[e.to], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const m = { x: (a.x + b.x) / 2 - ((b.y - a.y) / len) * off, y: (a.y + b.y) / 2 + ((b.x - a.x) / len) * off };
    const s = exit(a, m, node.get(e.from)!), t = exit(b, m, node.get(e.to)!);
    const portal = e.state && portalLine(e.state);
    const dash = ghosts.has(e.id) ? "1 6" : portal ? portal.dash ?? "" : e.dash ? "7 5" : e.derived && !e.parts ? "2 4" : "";
    const ang = Math.atan2(t.y - m.y, t.x - m.x), wing = (k: number) => `${f(t.x - 9 * Math.cos(ang + k))},${f(t.y - 9 * Math.sin(ang + k))}`;
    const label = o.labels !== false && !e.mention ? `<text x="${f((s.x + 2 * m.x + t.x) / 4)}" y="${f((s.y + 2 * m.y + t.y) / 4 + 3)}" text-anchor="middle" font-size="10.5" fill="${c}" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(e.label + (ghosts.has(e.id) ? ` (${e.rel?.claim ? "claimed" : "believed"})` : ""))}</text>` : "";
    return `<g${portal && portal.opacity < 1 ? ` opacity="${portal.opacity}"` : ""}><path d="M${f(s.x)},${f(s.y)} Q${f(m.x)},${f(m.y)} ${f(t.x)},${f(t.y)}" fill="none" stroke="${c}" stroke-width="${e.width ?? 1.6}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>${e.directed && !e.mention ? `<path d="M${f(t.x)},${f(t.y)} L${wing(-0.4)} L${wing(0.4)} Z" fill="${c}"/>` : ""}${label}</g>`;
  });
  const cards = d.nodes.filter((n) => at[n.id]).map((n) => {
    const x = f(at[n.id].x - n.w / 2), y = f(at[n.id].y - n.h / 2), c = o.nodeColor?.(n.type) ?? "#6c757d";
    const name = esc(`${n.crown ? "♛ " : ""}${n.title}${n.ended ? " †" : ""}`);
    if (n.h <= 34) return `<g transform="translate(${x},${y})"><circle cx="${n.w / 2}" cy="9" r="7" fill="${c}"/><text x="${n.w / 2}" y="27" text-anchor="middle" font-size="11" fill="#212529" stroke="#fff" stroke-width="3" paint-order="stroke">${name}</text></g>`;
    return `<g transform="translate(${x},${y})"><rect width="${n.w}" height="${n.h}" rx="7" fill="#fff" stroke="#adb5bd"${n.path ? "" : ' stroke-dasharray="5 4"'}/><rect width="5" height="${n.h}" rx="2" fill="${c}"/><text x="14" y="19" font-size="13" font-weight="600" fill="#212529">${name}</text>${n.subtitle ? `<text x="14" y="34" font-size="11" fill="#6c757d">${esc(n.subtitle)}</text>` : ""}${n.lines.map((l, i) => `<text x="14" y="${(n.subtitle ? 50 : 36) + i * 15}" font-size="11" fill="#495057">${esc(l.key)}: ${esc(l.text)}</text>`).join("")}</g>`;
  });
  const copies = (r.family?.copies ?? []).map((c) => `<g transform="translate(${f(c.x - c.w / 2)},${f(c.y - c.h / 2)})"><rect width="${c.w}" height="${c.h}" rx="7" fill="#fff" stroke="#adb5bd" stroke-dasharray="5 4"/><text x="12" y="19" font-size="13" font-style="italic" fill="#6c757d">${esc(node.get(c.of)?.title ?? "")}</text><text x="12" y="34" font-size="11" fill="#868e96">drawn with their partner</text></g>`);
  const unions = (r.family?.unions ?? []).filter((u) => !u.single).map((u) => `<circle cx="${f(u.x)}" cy="${f(u.y)}" r="4" fill="${u.affair ? "#fff" : "#b08d57"}" stroke="${u.affair ? "#c678dd" : "#fff"}"/>`);
  // the legend: one entry per kind drawn
  const kinds = new Map<string, BoardEdge>();
  for (const e of edges) if (!kinds.has(e.kind)) kinds.set(e.kind, e);
  const legend: { c: string; text: string; dash?: boolean }[] = o.legend === false ? [] : o.colors === "feeling"
    ? [{ c: valenceColor(3), text: "friends" }, { c: valenceColor(0), text: "neutral" }, { c: valenceColor(-3), text: "enemies" }]
    : [...kinds].map(([k, e]) => ({ c: color(e), text: k === "mentions" ? "mentions" : vault.relations.kinds.get(k)?.label ?? e.label, dash: e.dash }));
  const W = Math.max(x1 - x0 + 80, 420), perRow = Math.max(1, Math.floor((W - 40) / 170)), rows = Math.ceil(legend.length / perRow);
  const H = y1 - y0 + 150 + rows * 18, when = d.at === null ? "" : ` · ${vault.calendars.format(d.at, "year")}`;
  const dx = f((W - (x1 - x0)) / 2 - x0), dy = f(90 - y0);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(W)}" height="${Math.ceil(H)}" viewBox="0 0 ${Math.ceil(W)} ${Math.ceil(H)}" font-family="system-ui, sans-serif"><rect width="100%" height="100%" fill="#fff"/><text x="24" y="34" font-size="18" font-weight="700" fill="#212529">${esc(o.title + when)}</text><g transform="translate(${dx},${dy})">${ringEls.join("")}${bands.join("")}${stories.join("")}${lines.join("")}${unions.join("")}${cards.join("")}${copies.join("")}</g>${legend.map((l, i) => { const x = 24 + (i % perRow) * 170, y = Math.ceil(H) - 14 - (rows - 1 - Math.floor(i / perRow)) * 18; return `<path d="M${x},${y - 4} h26" stroke="${l.c}" stroke-width="2.5"${l.dash ? ' stroke-dasharray="7 5"' : ""}/><text x="${x + 32}" y="${y}" font-size="11" fill="#495057">${esc(l.text)}</text>`; }).join("")}</svg>`;
}
