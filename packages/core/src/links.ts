import type { LinkRef } from "./types.ts";

const WIKILINK = /(!?)\[\[([^\]\n]+?)\]\]/g;

/**
 * The parts of a wikilink's inside: `Note#Heading|shown`. In a table the bar is written `\|`, or it
 * would end the cell, so a backslash before it belongs to the bar and not to the note's name.
 */
export function splitLink(inner: string): { target: string; heading?: string; display?: string } {
  let display: string | undefined;
  const bar = inner.indexOf("|");
  if (bar >= 0) { display = inner.slice(bar + 1).trim(); inner = inner.slice(0, bar).replace(/\\$/, ""); }
  let heading: string | undefined;
  const hash = inner.indexOf("#");
  if (hash >= 0) { heading = inner.slice(hash + 1).trim(); inner = inner.slice(0, hash); }
  return { target: inner.trim(), heading, display };
}

/**
 * Wikilinks in a note body, skipping fenced code blocks, inline code and %% comments %%
 * (Obsidian doesn't treat links there as links).
 */
export function bodyLinks(body: string): LinkRef[] {
  const out: LinkRef[] = [];
  const lines = body.split("\n");
  let fence: string | null = null;
  let inComment = false;
  lines.forEach((raw, lineNo) => {
    const line = raw.replace(/\r$/, "");
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (fence === null) { fence = f[1][0]; return; }
      if (f[1][0] === fence) { fence = null; return; }
    }
    if (fence !== null) return;
    // strip inline code and %%comments%% (which may span lines)
    let text = "";
    let i = 0;
    while (i < line.length) {
      if (inComment) {
        const end = line.indexOf("%%", i);
        if (end < 0) { i = line.length; break; }
        inComment = false; i = end + 2; continue;
      }
      if (line.startsWith("%%", i)) { inComment = true; i += 2; continue; }
      if (line[i] === "`") {
        const end = line.indexOf("`", i + 1);
        if (end < 0) { text += line.slice(i); break; }
        text += " ".repeat(end + 1 - i); i = end + 1; continue;
      }
      text += line[i]; i++;
    }
    for (const m of text.matchAll(WIKILINK)) {
      const p = splitLink(m[2]);
      if (p.target === "" && !p.heading) continue;
      out.push({ ...p, embed: m[1] === "!", source: "body", line: lineNo });
    }
  });
  return out;
}

/** Wikilinks in frontmatter values (Obsidian treats "[[X]]" strings in properties as links). */
export function propertyLinks(data: Record<string, unknown>): LinkRef[] {
  const out: LinkRef[] = [];
  const visit = (v: unknown, key: string) => {
    if (typeof v === "string") {
      for (const m of v.matchAll(WIKILINK)) out.push({ ...splitLink(m[2]), embed: m[1] === "!", source: `property:${key}` });
    } else if (Array.isArray(v)) v.forEach((x) => visit(x, key));
  };
  for (const [k, v] of Object.entries(data)) visit(v, k);
  return out;
}

/**
 * Resolve a link target the way Obsidian does for the common cases:
 * an exact vault path (with or without .md) wins; otherwise a case-insensitive file-name match,
 * preferring the shortest path when several notes share a name.
 * A trailing backslash is what is left of a table's `\|` when a caller cut the link at the bar; no
 * file name ends in one, so it is ignored.
 */
export class LinkResolver {
  private byName = new Map<string, string[]>();   // lower-case basename -> paths
  private byPath = new Map<string, string>();     // lower-case path without .md -> path

  constructor(paths: Iterable<string>) { for (const p of paths) this.add(p); }

  add(path: string) {
    const noExt = path.replace(/\.md$/i, "");
    this.byPath.set(noExt.toLowerCase(), path);
    const name = noExt.split("/").pop()!.toLowerCase();
    const list = this.byName.get(name) ?? [];
    if (!list.includes(path)) list.push(path);
    list.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
    this.byName.set(name, list);
  }

  remove(path: string) {
    const noExt = path.replace(/\.md$/i, "");
    this.byPath.delete(noExt.toLowerCase());
    const name = noExt.split("/").pop()!.toLowerCase();
    const list = (this.byName.get(name) ?? []).filter((p) => p !== path);
    if (list.length) this.byName.set(name, list); else this.byName.delete(name);
  }

  resolve(target: string): string | undefined {
    const t = target.replace(/\\$/, "").replace(/\.md$/i, "").replace(/^\/+/, "").toLowerCase();
    if (!t) return undefined;
    const exact = this.byPath.get(t);
    if (exact) return exact;
    if (t.includes("/")) {
      // partial path: "Places/Varn" matches "World/Places/Varn.md"
      const name = t.split("/").pop()!;
      return (this.byName.get(name) ?? []).find((p) => p.toLowerCase().replace(/\.md$/, "").endsWith("/" + t));
    }
    return this.byName.get(t)?.[0];
  }
}
