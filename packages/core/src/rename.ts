/**
 * Rename or move a note, as one undoable step. Everything that names it follows: links and dated
 * links in other notes, map scenarios, boards, languages, and the world's settings.
 *
 * A link is only rewritten when it would stop leading where it did. That covers links to the moved
 * note, and also `[[Mill]]` in the rare case that moving one Mill changes which of two it means.
 */
import { parse as parseYaml } from "yaml";
import { deepEqual, joinNote, parseNote, setProperty } from "./frontmatter.ts";
import { LinkResolver } from "./links.ts";
import type { Mutation } from "./mutations.ts";
import { isSecret } from "./world.ts";
import type { VaultPath } from "./types.ts";
import { isNotePath, type Vault } from "./vault.ts";

export interface NoteMove {
  mutations: Mutation[];
  /** Other files whose links change. */
  linked: number;
  /** The folder it goes to makes it known to players, or hides it from them. */
  secrecy?: "hidden" | "shown";
}

const BAD_NAME = /[\\/:*?"<>|#^[\]\u0000-\u001f]/;
const noExt = (p: string) => p.replace(/\.md$/i, "");
const nameOf = (p: string) => noExt(p).split("/").pop()!;
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where a note goes when it gets this name, or this folder ("" is the vault's root). */
export const renamedPath = (path: VaultPath, name: string): VaultPath => (folderOf(path) ? folderOf(path) + "/" : "") + name.trim() + ".md";
export const movedPath = (path: VaultPath, folder: string): VaultPath => (folder ? folder + "/" : "") + path.split("/").pop()!;

/** Settings that name a note without brackets. */
const NAME_KEYS = new Set(["template", "anchor", "plane", "note"]);

/** The edits that move a note to a new path, or why it can't be. */
export function moveNote(vault: Vault, from: VaultPath, to: VaultPath): NoteMove | string {
  const note = vault.get(from);
  if (!note) return "This note isn't in the vault any more.";
  if (from === to) return { mutations: [], linked: 0 };
  const name = nameOf(to);
  if (!name.trim()) return "Give it a name.";
  if (BAD_NAME.test(name)) return "Names can't contain \\ / : * ? \" < > | # ^ [ ]";
  if (/^\.|[. ]$/.test(name)) return "Names can't start with a dot, or end with a dot or a space.";
  if (!isNotePath(to)) return `Notes can't be kept in ${folderOf(to)}.`;
  const taken = [...vault.notes.keys()].find((p) => p !== from && p.toLowerCase() === to.toLowerCase());
  if (taken) return `There's already a note ${taken}.`;

  const after = new LinkResolver([...vault.notes.keys()].map((p) => (p === from ? to : p)));
  const known = new Map<string, string | undefined>();
  /** What a link target becomes; undefined: it stays. */
  const retarget = (target: string): string | undefined => {
    if (known.has(target)) return known.get(target);
    const was = vault.resolve(target), want = was === from ? to : was;
    let out: string | undefined;
    if (want && after.resolve(target) !== want) {
      const parts = noExt(want).split("/"), md = /\.md$/i.test(target) ? ".md" : "";
      // as short as leads there, but a link written with folders keeps them
      let k = Math.min(parts.length, target.replace(/^\/+/, "").split("/").length);
      while (k < parts.length && after.resolve(parts.slice(-k).join("/")) !== want) k++;
      out = parts.slice(-k).join("/") + md;
    }
    known.set(target, out);
    return out;
  };

  const wiki = (s: string, quote = (x: string) => x) => !s.includes("[[") ? s
    : s.replace(/\[\[([^\]\n|#]+?)(?=\s*(?:\\?\||#|\]\]))/g, (all, t: string) => { const x = retarget(t.trim()); return x === undefined ? all : "[[" + quote(x); });
  /** `[shown](Places/Varn.md)`: Markdown links to notes. */
  const mdLinks = (s: string) => !s.includes("](") ? s : s.replace(/\]\(([^()\s#]+)(?=[#)\s])/g, (all, href: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return all;
    let t: string;
    try { t = decodeURIComponent(href); } catch { return all; }
    const x = retarget(t);
    return x === undefined ? all : "](" + encodeURI(x).replace(/\(/g, "%28").replace(/\)/g, "%29");
  });
  /** The whole path, as a board's pins and a type's template give it. */
  const pathAt = new RegExp(`(^|["'?|#,]|:\\s)${escapeRe(from)}(?=["'#|,?]|\\s*$)`, "gm");
  const paths = (s: string, quote = (x: string) => x) => (s.includes(from) ? s.replace(pathAt, (_, lead: string) => lead + quote(to)) : s);

  /** Parsed settings with their links rewritten: what the edited text must read as. */
  const deep = (v: unknown, key?: string): unknown => {
    if (typeof v === "string") {
      if (v === from) return to;
      return !v.includes("[[") && key && NAME_KEYS.has(key) ? retarget(v.trim()) ?? v : wiki(v);
    }
    if (Array.isArray(v)) return v.map((x) => deep(x, key));
    if (v && typeof v === "object" && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, k)]));
    return v;
  };

  /** A note's text with its links rewritten. */
  const noteText = (text: string, type: string): string => {
    const p = parseNote(text);
    const body = mdLinks(wiki(p.split.body));
    let out = joinNote({ ...p.split, yaml: wiki(p.split.yaml), body });
    if (p.errors.length || !p.split.hasFrontmatter) return out;
    const want = Object.fromEntries(Object.entries(p.data).map(([k, v]) => {
      // a link field may name its note without brackets
      const f = vault.schemas.field(type, k.split("@")[0])?.type;
      const plain = (s: unknown) => (typeof s === "string" && !s.includes("[[") ? retarget(s.trim()) ?? s : s);
      const val = f === "link" || f === "links" ? (Array.isArray(v) ? v.map(plain) : plain(v)) : v;
      return [k, wikiDeep(val)];
    }));
    // quoting can get in the way ('[[Isra''s Hall]]'): those keys go through the frontmatter writer
    if (!deepEqual(parseNote(out).data, want)) {
      out = joinNote({ ...p.split, body });
      for (const [k, v] of Object.entries(want)) if (!deepEqual(v, p.data[k])) out = setProperty(out, k, v);
    }
    return out;
  };
  const wikiDeep = (v: unknown): unknown => typeof v === "string" ? wiki(v) : Array.isArray(v) ? v.map(wikiDeep)
    : v && typeof v === "object" && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wikiDeep(x)])) : v;

  const settingsText = (text: string): string => {
    let want: unknown;
    try { want = deep(parseYaml(text)); } catch { want = undefined; }
    const edit = (quote: (x: string) => string) => paths(wiki(text, quote), quote)
      .replace(/^([ \t-]*(template|anchor|plane|note):[ \t]*)(["']?)([^"'\n[\]{}#]+?)\3(?=[ \t]*(?:#.*)?\r?$)/gm, (all, lead: string, _k, q: string, v: string) => { const x = retarget(v.trim()); return x === undefined ? all : lead + q + quote(x) + q; });
    const plain = edit((x) => x);
    if (want === undefined || reads(plain, want)) return plain;
    const doubled = edit((x) => x.replace(/'/g, "''"));
    return reads(doubled, want) ? doubled : plain;
  };

  const links: Mutation[] = [];
  for (const n of vault.notes.values()) {
    if (n.path === from) continue;
    const text = noteText(n.text, n.type);
    if (text !== n.text) links.push({ kind: "setText", path: n.path, text, baseText: n.text });
  }
  for (const [path, { text: was }] of vault.files) {
    if (/\.(geojson|field\.json)$/i.test(path)) continue;   // coordinates only
    const text = /\.ya?ml$/i.test(path) ? settingsText(was) : paths(wiki(was));
    if (text !== was) links.push({ kind: "setText", path, text, baseText: was });
  }

  // the note itself: its links, and a heading that repeats its name
  let own = noteText(note.text, note.type);
  if (name !== note.title) {
    const s = parseNote(own).split;
    own = joinNote({ ...s, body: s.body.replace(new RegExp(`^# ${escapeRe(note.title)}[ \\t]*(?=\\r?$)`, "m"), () => `# ${name}`) });
  }
  const create: Mutation = { kind: "create", path: to, text: own }, trash: Mutation = { kind: "trash", path: from };
  const hid = isSecret(note, vault.config), hides = isSecret({ ...note, path: to, folder: folderOf(to) }, vault.config);
  return {
    // the new file first, so there's always a note; but Varn.md and varn.md are one file on Windows
    mutations: from.toLowerCase() === to.toLowerCase() ? [trash, ...links, create] : [create, ...links, trash],
    linked: links.length,
    ...(hid !== hides && { secrecy: hides ? "hidden" as const : "shown" as const }),
  };
}

function reads(text: string, want: unknown): boolean {
  try { return deepEqual(parseYaml(text), want); } catch { return false; }
}
