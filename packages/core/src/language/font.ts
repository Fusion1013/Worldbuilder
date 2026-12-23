/**
 * Fonts (LANGUAGES.md §7.2): a script's letters as a TrueType file, to type with in other programs, and
 * letters taken out of one. Only what letters need is written or read.
 */
import { outlines, type P2 } from "./outline.ts";
import { GLYPH_LINE, GLYPH_SHEET, type Glyph, type GlyphSet } from "./script.ts";

/** Where letters go that no key types: the first of the code points kept free for private use. */
export const PRIVATE_USE = 0xe000;

class Bytes {
  a: number[] = [];
  u8(...v: number[]) { for (const x of v) this.a.push(x & 255); return this; }
  u16(...v: number[]) { for (const x of v) this.a.push((x >> 8) & 255, x & 255); return this; }
  u32(...v: number[]) { for (const x of v) this.a.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255); return this; }
  tag(s: string) { for (const c of s) this.a.push(c.charCodeAt(0)); return this; }
  add(b: Bytes) { for (const x of b.a) this.a.push(x); return this; }
  pad(n = 4) { while (this.a.length % n) this.a.push(0); return this; }
  get length() { return this.a.length; }
}
interface Made { width: number; rings: P2[][]; box: [number, number, number, number]; left: number }
const boxOf = (rings: P2[][]): Made["box"] => { const p = rings.flat(); return p.length ? [Math.min(...p.map((x) => x[0])), Math.min(...p.map((x) => x[1])), Math.max(...p.map((x) => x[0])), Math.max(...p.map((x) => x[1]))] : [0, 0, 0, 0]; };
const made = (rings: P2[][], width: number): Made => { const box = boxOf(rings); return { width, rings, box, left: box[0] }; };
/** A letter with its feet on 0 and up as up; outer edges turn right, as TrueType has it. */
function shape(g: Glyph, pen: number): Made {
  // a mark takes no room and reaches back over the letter before it, about the middle of a common one
  const dx = g.over ? -Math.round(g.width / 2 + 300) : 0, rings = outlines(g.strokes ?? [], g.fill, pen).map((r) => r.map(([x, y]): P2 => [Math.round(x + dx), Math.round(GLYPH_LINE - y)]));
  return made(rings, g.over ? 0 : Math.round(g.width));
}
function glyf(m: Made): Bytes {
  const b = new Bytes();
  if (!m.rings.length) return b;
  b.u16(m.rings.length, ...m.box);
  let n = -1;
  for (const r of m.rings) b.u16((n += r.length));
  b.u16(0);
  const pts = m.rings.flat();
  for (const _ of pts) b.u8(1);
  for (const k of [0, 1]) { let was = 0; for (const p of pts) { b.u16(p[k] - was); was = p[k]; } }
  return b.pad();
}
/** Which character each letter is typed with: its own, and one for private use. */
export function fontKeys(set: GlyphSet): { char: Map<number, number>; joined: { from: number[]; to: number }[] } {
  const char = new Map<number, number>(), joined: { from: number[]; to: number }[] = [], order = set.glyphs.map((g, i) => ({ g, i: i + 1 }));
  for (const { i } of order) char.set(PRIVATE_USE + i - 1, i);
  // one that is only used somewhere gives way to one that is used anywhere
  for (const { g, i } of [...order].sort((a, b) => Number(!!a.g.where) - Number(!!b.g.where))) for (const w of g.writes) if ([...w].length === 1) for (const c of new Set([w.toLowerCase(), w.toUpperCase()])) { const cp = c.codePointAt(0)!; if ([...c].length === 1 && cp < 0xffff && !char.has(cp)) char.set(cp, i); }
  for (const { g, i } of order) if (!g.where) for (const w of g.writes) { const cs = [...w.toLowerCase()].map((c) => char.get(c.codePointAt(0)!)); if (cs.length > 1 && cs.every((c) => c !== undefined)) joined.push({ from: cs as number[], to: i }); }
  return { char, joined };
}
function cmap(char: Map<number, number>): Bytes {
  const cs = [...char].sort((a, b) => a[0] - b[0]), runs: [number, number, number][] = [];
  for (const [c, g] of cs) { const r = runs[runs.length - 1]; if (r && c === r[1] + 1 && g === r[2] + (c - r[0])) r[1] = c; else runs.push([c, c, g]); }
  runs.push([0xffff, 0xffff, 0]);
  const n = runs.length, pow = 2 ** Math.floor(Math.log2(n)), t = new Bytes().u16(4, 16 + n * 8, 0, n * 2, pow * 2, Math.log2(pow), (n - pow) * 2);
  t.u16(...runs.map((r) => r[1])).u16(0).u16(...runs.map((r) => r[0])).u16(...runs.map((r, i) => (i === n - 1 ? 1 : r[2] - r[0]))).u16(...runs.map(() => 0));
  return new Bytes().u16(0, 2, 0, 3).u32(20).u16(3, 1).u32(20).add(t);
}
/** `t` + `h` typed after each other become the letter for `th`. */
function gsub(joined: { from: number[]; to: number }[]): Bytes {
  const by = new Map<number, { from: number[]; to: number }[]>(), seen = new Set<string>();
  for (const j of joined) { const key = j.from.join(); if (seen.has(key)) continue; seen.add(key); const l = by.get(j.from[0]); if (l) l.push(j); else by.set(j.from[0], [j]); }
  const firsts = [...by.keys()].sort((a, b) => a - b), sets = firsts.map((f) => { const ls = by.get(f)!.sort((a, b) => b.from.length - a.from.length), s = new Bytes().u16(ls.length), bodies = ls.map((l) => new Bytes().u16(l.to, l.from.length, ...l.from.slice(1))); let at = 2 + ls.length * 2; for (const b of bodies) { s.u16(at); at += b.length; } for (const b of bodies) s.add(b); return s; });
  const sub = new Bytes(), head = 6 + firsts.length * 2, cover = head + sets.reduce((a, s) => a + s.length, 0);
  sub.u16(1, cover, firsts.length);
  let at = head;
  for (const s of sets) { sub.u16(at); at += s.length; }
  for (const s of sets) sub.add(s);
  sub.u16(1, firsts.length, ...firsts);
  const script = new Bytes().u16(4, 0).u16(0, 0xffff, 1, 0), scripts = new Bytes().u16(2).tag("DFLT").u16(14).tag("latn").u16(14).add(script);
  const features = new Bytes().u16(1).tag("liga").u16(8).u16(0, 1, 0), lookups = new Bytes().u16(1, 4).u16(4, 0, 1, 8).add(sub);
  return new Bytes().u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length).add(scripts).add(features).add(lookups);
}
/** The script as a `.ttf` file. */
export function makeFont(set: GlyphSet, family: string): Uint8Array {
  const empty: Made = made([[[60, 0], [60, 700], [440, 700], [440, 0]], [[110, 50], [390, 50], [390, 650], [110, 650]]], 500), all = [empty, ...set.glyphs.map((g) => shape(g, set.pen))], { char, joined } = fontKeys(set);
  if (!char.has(32)) { char.set(32, all.length); all.push(made([], set.space)); }
  const bodies = all.map(glyf), loca = new Bytes(), glyfs = new Bytes();
  for (const b of bodies) { loca.u32(glyfs.length); glyfs.add(b); }
  loca.u32(glyfs.length);
  const box = all.filter((m) => m.rings.length).reduce((a, m) => [Math.min(a[0], m.box[0]), Math.min(a[1], m.box[1]), Math.max(a[2], m.box[2]), Math.max(a[3], m.box[3])], [0, 0, 0, 0]), up = Math.max(GLYPH_LINE, box[3]), down = Math.min(GLYPH_LINE - GLYPH_SHEET, box[1]), wide = Math.max(...all.map((m) => m.width));
  const codes = [...char.keys()], ascii = family.replace(/[^\x20-\x7e]/g, "").trim() || "Script", post = ascii.replace(/[^A-Za-z0-9-]/g, "") || "Script";
  const name = (() => {
    const items: [number, string][] = [[1, ascii], [2, "Regular"], [3, `${ascii} Regular, made with Worldbuilder`], [4, ascii], [5, "Version 1.0"], [6, post]], t = new Bytes().u16(0, items.length, 6 + items.length * 12), text = new Bytes();
    for (const [id, s] of items) { t.u16(3, 1, 0x409, id, s.length * 2, text.length); for (const c of s) text.u16(c.charCodeAt(0)); }
    return t.add(text);
  })();
  const tables: Record<string, Bytes> = {
    "OS/2": new Bytes().u16(4, Math.round(all.reduce((a, m) => a + m.width, 0) / all.length), 400, 5, 0, 650, 700, 0, 140, 650, 700, 0, 480, 50, 250, 0).u8(0, 0, 0, 0, 0, 0, 0, 0, 0, 0).u32(1, 0x10000000, 0, 0).tag("WBLD").u16(0x40, Math.min(...codes), Math.max(...codes), up, down, 0, up, -down).u32(1, 0).u16(450, 700, 0, 32, Math.max(2, ...joined.map((j) => j.from.length))),
    cmap: cmap(char), glyf: glyfs.length ? glyfs : new Bytes().u32(0),
    head: new Bytes().u32(0x10000, 0x10000, 0, 0x5f0f3cf5).u16(3, GLYPH_SHEET).u32(0, 0, 0, 0).u16(...box, 0, 8, 2, 1, 0),
    hhea: new Bytes().u32(0x10000).u16(up, down, 0, wide, Math.min(0, ...all.map((m) => m.left)), Math.min(...all.map((m) => m.width - m.box[2])), box[2], 1, 0, 0, 0, 0, 0, 0, 0, all.length),
    hmtx: all.reduce((b, m) => b.u16(m.width, m.left), new Bytes()), loca,
    maxp: new Bytes().u32(0x10000).u16(all.length, Math.max(...all.map((m) => m.rings.flat().length)), Math.max(...all.map((m) => m.rings.length)), 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0),
    name, post: new Bytes().u32(0x30000, 0).u16(-100, 50).u32(0, 0, 0, 0, 0),
    ...(joined.length && { GSUB: gsub(joined) }),
  };
  const tags = Object.keys(tables).sort(), pow = 2 ** Math.floor(Math.log2(tags.length)), out = new Bytes().u32(0x10000).u16(tags.length, pow * 16, Math.log2(pow), (tags.length - pow) * 16);
  const sum = (a: ArrayLike<number>, from: number, to: number) => { let s = 0; for (let i = from; i < to; i += 4) s = (s + (((a[i] ?? 0) << 24) | ((a[i + 1] ?? 0) << 16) | ((a[i + 2] ?? 0) << 8) | (a[i + 3] ?? 0))) >>> 0; return s; };
  let at = 12 + tags.length * 16, headAt = 0;
  for (const t of tags) { const b = tables[t]; if (t === "head") headAt = at; out.tag(t).u32(sum(b.a, 0, b.length), at, b.length); at += Math.ceil(b.length / 4) * 4; }
  for (const t of tags) out.add(tables[t]).pad();
  const file = new Uint8Array(out.a);
  new DataView(file.buffer).setUint32(headAt + 8, (0xb1b0afba - sum(file, 0, file.length)) >>> 0);
  return file;
}

/** Letters of a TrueType font, as shapes on our sheet. A text is why it can't be read. */
export function readFont(bytes: Uint8Array): { family: string; letter: (char: string) => { fill: string; width: number } | undefined } | string {
  try {
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), u16 = (i: number) => d.getUint16(i), i16 = (i: number) => d.getInt16(i), u32 = (i: number) => d.getUint32(i), tag = (i: number) => String.fromCharCode(...bytes.slice(i, i + 4)), first = tag(0);
    if (first === "wOFF" || first === "wOF2") return "This is a font for web pages. Choose the .ttf file instead";
    const base = first === "ttcf" ? u32(12) : 0, tables = new Map<string, number>();
    if (!["\0\u0001\0\0", "true", "OTTO"].includes(tag(base))) return "This isn't a TrueType font";
    for (let i = 0; i < u16(base + 4); i++) tables.set(tag(base + 12 + i * 16), u32(base + 12 + i * 16 + 8));
    const need = (t: string) => { const o = tables.get(t); if (o === undefined) throw new Error(t); return o; };
    if (!tables.has("glyf")) return "Its letters are kept in a way that can't be read here (OpenType CFF). A .ttf version of it works";
    const head = need("head"), em = u16(head + 18), long = i16(head + 50) === 1, loca = need("loca"), glyfAt = need("glyf"), count = u16(need("maxp") + 4), metrics = u16(need("hhea") + 34), hmtx = need("hmtx"), k = GLYPH_SHEET / em;
    const maps = need("cmap"), subs = Array.from({ length: u16(maps + 2) }, (_, i) => ({ platform: u16(maps + 4 + i * 8), at: maps + u32(maps + 8 + i * 8) })), rank = (at: number) => [12, 4].indexOf(u16(at)), sub = subs.filter((s) => rank(s.at) >= 0).sort((a, b) => rank(a.at) - rank(b.at) || b.platform - a.platform)[0]?.at;
    if (sub === undefined) return "It doesn't say which letter is which";
    const find = (cp: number): number => {
      if (u16(sub) === 12) { for (let i = 0, n = u32(sub + 12); i < n; i++) { const g = sub + 16 + i * 12; if (cp >= u32(g) && cp <= u32(g + 4)) return u32(g + 8) + cp - u32(g); } return 0; }
      const n = u16(sub + 6) / 2, ends = sub + 14, starts = ends + n * 2 + 2, deltas = starts + n * 2, offs = deltas + n * 2;
      for (let i = 0; i < n; i++) if (cp <= u16(ends + i * 2)) { const s = u16(starts + i * 2); if (cp < s) return 0; const o = u16(offs + i * 2); if (!o) return (cp + u16(deltas + i * 2)) & 0xffff; const g = u16(offs + i * 2 + o + (cp - s) * 2); return g ? (g + u16(deltas + i * 2)) & 0xffff : 0; }
      return 0;
    };
    type Dot = { x: number; y: number; on: boolean };
    const rings = (g: number, depth = 0): Dot[][] => {
      if (g >= count || depth > 5) return [];
      const a = long ? u32(loca + g * 4) : u16(loca + g * 2) * 2, b = long ? u32(loca + g * 4 + 4) : u16(loca + g * 2 + 2) * 2;
      if (a === b) return [];
      let p = glyfAt + a + 10;
      const n = i16(glyfAt + a);
      if (n < 0) {
        const out: Dot[][] = [];
        for (let flags = 0x20; flags & 0x20; ) {
          flags = u16(p); const part = u16(p + 2); p += 4;
          const wide = flags & 1, dx = flags & 2 ? (wide ? i16(p) : d.getInt8(p)) : 0, dy = flags & 2 ? (wide ? i16(p + 2) : d.getInt8(p + 1)) : 0, f = () => { const v = i16(p) / 16384; p += 2; return v; };
          p += wide ? 4 : 2;
          let m = [1, 0, 0, 1];
          if (flags & 8) { const s = f(); m = [s, 0, 0, s]; } else if (flags & 0x40) m = [f(), 0, 0, f()]; else if (flags & 0x80) m = [f(), f(), f(), f()];
          out.push(...rings(part, depth + 1).map((r) => r.map((q) => ({ x: m[0] * q.x + m[2] * q.y + dx, y: m[1] * q.x + m[3] * q.y + dy, on: q.on }))));
        }
        return out;
      }
      const ends = Array.from({ length: n }, (_, i) => u16(p + i * 2)), total = n ? ends[n - 1] + 1 : 0;
      p += n * 2; p += 2 + u16(p);
      const flags: number[] = [];
      while (flags.length < total) { const f = bytes[p++]; flags.push(f); if (f & 8) for (let r = bytes[p++]; r > 0; r--) flags.push(f); }
      const read = (short: number, same: number) => { let v = 0; return Array.from({ length: total }, (_, i) => { if (flags[i] & short) v += flags[i] & same ? bytes[p++] : -bytes[p++]; else if (!(flags[i] & same)) { v += i16(p); p += 2; } return v; }); }, xs = read(2, 16), ys = read(4, 32);
      let from = 0;
      return ends.map((e) => { const r = xs.slice(from, e + 1).map((x, i): Dot => ({ x, y: ys[from + i], on: !!(flags[from + i] & 1) })); from = e + 1; return r; });
    };
    const path = (r: Dot[]): string => {
      if (r.length < 2) return "";
      const mid = (a: Dot, b: Dot): Dot => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true }), at = r.findIndex((q) => q.on), dots = at >= 0 ? [...r.slice(at), ...r.slice(0, at)] : [mid(r[r.length - 1], r[0]), ...r], w = (q: Dot) => `${Math.round(q.x * k)} ${Math.round(GLYPH_LINE - q.y * k)}`;
      let out = `M${w(dots[0])}`;
      for (let i = 1; i <= dots.length; i++) { const q = dots[i % dots.length]; if (q.on) { if (i < dots.length) out += `L${w(q)}`; continue; } const next = dots[(i + 1) % dots.length], end = next.on ? next : mid(q, next); out += `Q${w(q)} ${w(end)}`; if (next.on) i++; }
      return out + "Z";
    };
    const family = (() => { const n = tables.get("name"); if (n === undefined) return ""; for (let i = 0; i < u16(n + 2); i++) { const r = n + 6 + i * 12; if (u16(r + 6) === 1 && u16(r) === 3) { const o = n + u16(n + 4) + u16(r + 10); return Array.from({ length: u16(r + 8) / 2 }, (_, j) => String.fromCharCode(u16(o + j * 2))).join(""); } } return ""; })();
    return { family, letter: (char) => { try { const g = find(char.codePointAt(0)!); return g ? { fill: rings(g).map(path).join(""), width: Math.round(u16(hmtx + Math.min(g, metrics - 1) * 4) * k) } : undefined; } catch { return undefined; } } };
  } catch { return "The font can't be read"; }
}
