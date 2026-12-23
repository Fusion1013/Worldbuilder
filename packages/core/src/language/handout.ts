/** A text as a sheet to hand out (LANGUAGES.md §13.5): in its script or in letters, on paper, as SVG; and a picture as a PDF of one page. */
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { parseNote } from "../frontmatter.ts";
import { xmlText } from "../xml.ts";
import { textUses } from "./gloss.ts";
import { linkedNote } from "./languages.ts";
import { directionOf, drawnScript, layoutScript, pageSvg, scriptFile, scriptOfText, writeTokens, writeIn, type Written } from "./script.ts";

export const PAPERS = { parchment: "Parchment", stone: "Stone", plain: "Plain white" } as const;
export type Paper = keyof typeof PAPERS;
export interface HandoutOptions { paper?: Paper; /** In which script; none for its letters as the note has them. */ script?: VaultPath; title?: boolean; translation?: boolean; /** How high the letters are. */ size?: number; width?: number; /** How wide a text is at a size, when it can be measured. */ measure?: (text: string, size: number, italic: boolean) => number }
export interface Handout { svg: string; w: number; h: number; /** What the script has no letter for. */ missing: string[]; /** Words that are the GM's alone, which the sheet would show. */ secrets: string[] }
/** Can this note be made into one? */
export const handoutScript = (vault: Vault, note: VaultPath): VaultPath | undefined => { const n = vault.get(note), lang = linkedNote(vault, n?.data.lang), t = n ? vault.time.noteTime(n) : undefined; return scriptOfText(vault, n) ?? (lang && drawnScript(vault, lang, t?.dated && Number.isFinite(t.from) ? t.from : null)); };

const prose = (s: string) => s.replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->|^(`{3,}|~{3,})[\s\S]*?^\1.*$/gm, "").replace(/^[ \t]*>[ \t]*\[!secret\].*(?:\r?\n[ \t]*>.*)*/gim, "").replace(/!\[\[[^\]]*\]\]/g, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\{[^{}|\n]+\\?\|([^{}|\n]+)(?:\|[^{}\n]*)?\}/g, "$1").replace(/^#{1,6}\s.*$/gm, "").replace(/^\s*(?:>|[-*+]\s)\s?/gm, "").replace(/[*_`]/g, "");

export function handout(vault: Vault, note: VaultPath, o: HandoutOptions = {}): Handout | string {
  const n = vault.get(note);
  if (!n) return "the note is gone";
  const body = parseNote(n.text).split.body, uses = textUses(vault, note, body), lang = linkedNote(vault, n.data.lang), width = o.width ?? 800, size = o.size ?? 44, side = Math.round(width * 0.11), room = width - 2 * side, dark = o.paper === "stone", ink = o.paper === "plain" ? "#111" : dark ? "#23262b" : "#3a2413";
  const measure = o.measure ?? ((s: string, z: number) => [...s].length * z * 0.48);
  // without glossed sentences, what the note says is the text
  const parts: { text: string; write: () => Written; translation?: string }[] = uses.length
    ? uses.map((u) => ({ text: u.sentence.tokens.map((t) => t.before + t.text + t.after).join(" "), write: () => writeTokens(vault, u.lang, o.script!, u.sentence.tokens), translation: u.sentence.translation }))
    : prose(body).split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean).map((text) => ({ text, write: () => writeIn(vault, lang, o.script!, text) }));
  if (!parts.length) return "There is nothing in the note to write out yet";
  const out: string[] = [], missing = new Set<string>(), secrets = [...new Set(uses.flatMap((u) => u.sentence.tokens.flatMap((t) => (t.pick?.word.entry.secret ? [t.text] : []))))];
  let y = side;
  const lines = (text: string, z: number, italic: boolean) => { const all = [""]; for (const w of text.split(" ")) { const next = all[all.length - 1] ? `${all[all.length - 1]} ${w}` : w; if (all[all.length - 1] && measure(next, z, italic) > room) all.push(w); else all[all.length - 1] = next; } return all; };
  const say = (text: string, z: number, italic = false, middle = true, faint = false) => { for (const l of lines(text, z, italic)) { y += z * 1.35; out.push(`<text x="${middle ? width / 2 : side}" y="${Math.round(y - z * 0.3)}" font-size="${z}"${middle ? ' text-anchor="middle"' : ""}${italic ? ' font-style="italic"' : ""}${faint ? ' opacity="0.8"' : ""}>${xmlText(l)}</text>`); } };
  if (o.title) { say(n.title, 30); y += 22; }
  const f = o.script ? scriptFile(vault, o.script) : undefined, dir = o.script ? directionOf(vault, o.script) : "ltr";
  if (o.script && !f!.set.glyphs.length) return `${vault.get(o.script)?.title ?? "The script"} has no letters yet`;
  for (const p of parts) {
    if (f) {
      const w = p.write(), page = layoutScript(f.set, w.words, { size, length: dir === "ttb" ? 520 : room, direction: dir });
      for (const c of w.missing) missing.add(c);
      const x = Math.round(dir === "ltr" ? side + (page.lines > 1 ? 0 : (room - page.w) / 2) : dir === "rtl" ? side + (page.lines > 1 ? room - page.w : (room - page.w) / 2) : side + (room - page.w) / 2);
      out.push(`<g transform="translate(${x} ${Math.round(y)})">${pageSvg(f.set, page, size)}</g>`);
      y += page.h + size * 0.35;
    } else say(p.text, Math.round(size * 0.62), false);
    if (o.translation && p.translation) say(p.translation, Math.round(size * 0.42), true, true, true);
    y += size * 0.35;
  }
  const h = Math.round(y - size * 0.35 + side), seed = [...n.title].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}">${paper(o.paper ?? "parchment", width, h, seed)}<g color="${ink}" fill="${ink}" font-family="Palatino Linotype, Book Antiqua, Palatino, Georgia, serif"${dark ? ' style="filter:drop-shadow(1px 1px 0 rgba(255,255,255,.35))"' : ""}>${out.join("")}</g></svg>`, w: width, h, missing: [...missing], secrets };
}

/** The sheet itself. Its torn edge depends on the note, so it is the same each time. */
function paper(kind: Paper, w: number, h: number, seed: number): string {
  if (kind === "plain") return `<rect width="${w}" height="${h}" fill="#fff"/>`;
  let s = seed || 1;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }, stone = kind === "stone";
  const edge: string[] = [], along = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 14)); for (let i = 0; i < n; i++) { const t = i / n, off = () => (rnd() - 0.5) * (stone ? 5 : 7); edge.push(`${(x0 + (x1 - x0) * t + off()).toFixed(1)} ${(y0 + (y1 - y0) * t + off()).toFixed(1)}`); } }, m = 10;
  along(m, m, w - m, m); along(w - m, m, w - m, h - m); along(w - m, h - m, m, h - m); along(m, h - m, m, m);
  const d = `M${edge.join("L")}Z`;
  return `<defs><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${stone ? "0.035 0.05" : "0.012 0.02"}" numOctaves="5" seed="${seed % 997}"/><feColorMatrix values="0 0 0 0 ${stone ? 0.25 : 0.42} 0 0 0 0 ${stone ? 0.26 : 0.28} 0 0 0 0 ${stone ? 0.29 : 0.12} 0 0 0 ${stone ? 1.5 : 1.1} -0.35"/></filter><radialGradient id="tone" cx="50%" cy="45%" r="75%"><stop offset="0.55" stop-color="${stone ? "#a9acb0" : "#f1e2bd"}"/><stop offset="1" stop-color="${stone ? "#7f8388" : "#c9a96c"}"/></radialGradient><clipPath id="sheet"><path d="${d}"/></clipPath></defs><g clip-path="url(#sheet)"><rect width="${w}" height="${h}" fill="url(#tone)"/><rect width="${w}" height="${h}" filter="url(#grain)" opacity="0.55"/></g><path d="${d}" fill="none" stroke="${stone ? "#5a5e63" : "#8a6532"}" stroke-width="2" opacity="0.7"/>`;
}

/** A JPEG picture as a PDF of one page, `w` by `h` points. */
export function picturePdf(jpeg: Uint8Array, px: { w: number; h: number }, w: number, h: number): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], at: number[] = [];
  let n = 0;
  const put = (x: string | Uint8Array) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); n += b.length; }, obj = (i: number, head: string, body?: Uint8Array) => { at[i] = n; put(`${i} 0 obj\n${head}\n`); if (body) { put("stream\n"); put(body); put("\nendstream\n"); } put("endobj\n"); };
  const draw = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`);
  put("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${px.w} /Height ${px.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  obj(5, `<< /Length ${draw.length} >>`, draw);
  const xref = n;
  put(`xref\n0 6\n0000000000 65535 f \n${at.slice(1).map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(n);
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
}
