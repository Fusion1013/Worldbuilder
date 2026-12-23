/** A small XML reader for files from other tools (LIFT, SVG). It reads elements, attributes and text; it follows nothing the file points to. */
export interface XmlNode { name: string; attrs: Record<string, string>; children: (XmlNode | string)[] }

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => { if (name) return NAMED[name] ?? all; const n = parseInt(hex ?? dec!, hex ? 16 : 10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""; });
/** Without its prefix: `svg:path` is `path`. */
const local = (s: string) => s.slice(s.indexOf(":") + 1);

/** The outermost element, or a text saying why it can't be read. */
export function parseXml(text: string): XmlNode | string {
  const root: XmlNode = { name: "", attrs: {}, children: [] }, open = [root], src = text.replace(/^\uFEFF/, "");
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gi;
  let at = 0;
  for (let m = token.exec(src); m; m = token.exec(src)) {
    if (m.index !== at) break;
    at = token.lastIndex;
    const here = open[open.length - 1];
    if (m[1] !== undefined) here.children.push(m[1]);
    else if (m[2]) { if (local(m[2]) !== here.name) return `</${m[2]}> closes nothing that is open`; open.pop(); }
    else if (m[3]) {
      const n: XmlNode = { name: local(m[3]), attrs: {}, children: [] };
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) n.attrs[a[1]] = plain(a[2] ?? a[3]);
      here.children.push(n);
      if (!m[5]) { if (open.length > 200) return "it is nested too deep"; open.push(n); }
    } else if (m[6]) here.children.push(plain(m[6]));
  }
  if (at < src.length) return `it can't be read from "${src.slice(at, at + 30).replace(/\s+/g, " ")}" on`;
  if (open.length > 1) return `<${open[open.length - 1].name}> is never closed`;
  return elements(root)[0] ?? "there is nothing in it";
}
export const elements = (n: XmlNode, name?: string): XmlNode[] => n.children.filter((c): c is XmlNode => typeof c !== "string" && (!name || c.name === name));
export const textOf = (n: XmlNode): string => n.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("");
export const xmlText = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
