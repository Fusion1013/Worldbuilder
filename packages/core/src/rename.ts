/**
 * Rename or move a note, several, or a folder, as one undoable step. Everything that names it follows: links and dated
 * links in other notes, map scenarios, boards, languages, and the world's settings.
 *
 * A link is only rewritten when it would stop leading where it did. That covers links to the moved
 * note, and also `[[Mill]]` in the rare case that moving one Mill changes which of two it means.
 */
import { parse as parseYaml, parseDocument } from "yaml";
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

/** What is wrong with a note's or a folder's name, if anything. */
export function nameIssue(name: string): string | undefined {
  if (!name.trim()) return "Give it a name.";
  if (BAD_NAME.test(name)) return "Names can't contain \\ / : * ? \" < > | # ^ [ ]";
  if (/^\.|[. ]$/.test(name)) return "Names can't start with a dot, or end with a dot or a space.";
  return undefined;
}

/** The edits that move a note to a new path, or why it can't be. */
export const moveNote = (vault: Vault, from: VaultPath, to: VaultPath): NoteMove | string => moveNotes(vault, [{ from, to }]);

/**
 * The edits that give a folder another path: the notes in it and below it move, and it stays a GM-only
 * folder if the settings name it as one. Files that aren't notes stay where they are.
 */
export function moveFolder(vault: Vault, from: string, to: string): (NoteMove & { moves: Move[] }) | string {
  if (!to) return "Give it a name.";
  for (const part of to.split("/")) { const bad = nameIssue(part); if (bad) return bad; }
  if ((to + "/").startsWith(from + "/") && to !== from) return "A folder can't go inside itself.";
  const moves = [...vault.notes.keys()].filter((p) => p.startsWith(from + "/")).map((p) => ({ from: p, to: to + p.slice(from.length) }));
  const r = moveNotes(vault, moves, { from, to });
  return typeof r === "string" ? r : { ...r, moves };
}

export interface Move { from: VaultPath; to: VaultPath }

/** The edits that move several notes at once. `folder`: they move because this folder does. */
export function moveNotes(vault: Vault, all: Move[], folder?: { from: string; to: string }): NoteMove | string {
  const moves = all.filter((m) => m.from !== m.to), goes = new Map(moves.map((m) => [m.from, m.to]));
  const lower = new Map([...vault.notes.keys()].map((p) => [p.toLowerCase(), p])), ends = new Set<string>();
  for (const { from, to } of moves) {
    if (!vault.get(from)) return "This note isn't in the vault any more.";
    const bad = nameIssue(nameOf(to));
    if (bad) return bad;
    if (!isNotePath(to)) return `Notes can't be kept in ${folderOf(to)}.`;
    const taken = lower.get(to.toLowerCase());
    if (taken && taken !== from) return `There's already a note ${taken}.`;
    if (ends.has(to.toLowerCase())) return `Two of these notes are called ${nameOf(to)}, so they can't be in one folder.`;
    ends.add(to.toLowerCase());
  }
  if (!moves.length) return { mutations: [], linked: 0 };

  const after = new LinkResolver([...vault.notes.keys()].map((p) => goes.get(p) ?? p));
  const known = new Map<string, string | undefined>();
  /** What a link target becomes; undefined: it stays. */
  const retarget = (target: string): string | undefined => {
    if (known.has(target)) return known.get(target);
    const was = vault.resolve(target), want = was && (goes.get(was) ?? was);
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
  const pathAt = moves.map(({ from, to }) => ({ from, to, at: new RegExp(`(^|["'?|#,]|:\\s)${escapeRe(from)}(?=["'#|,?]|\\s*$)`, "gm") }));
  const paths = (s: string, quote = (x: string) => x) => pathAt.reduce((t, { from, to, at }) => (t.includes(from) ? t.replace(at, (_, lead: string) => lead + quote(to)) : t), s);

  /** Parsed settings with their links rewritten: what the edited text must read as. */
  const deep = (v: unknown, key?: string): unknown => {
    if (typeof v === "string") {
      if (goes.has(v)) return goes.get(v);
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
    if (goes.has(n.path)) continue;
    const text = noteText(n.text, n.type);
    if (text !== n.text) links.push({ kind: "setText", path: n.path, text, baseText: n.text });
  }
  for (const [path, { text: was }] of vault.files) {
    if (/\.(geojson|field\.json)$/i.test(path)) continue;   // coordinates only
    let text = /\.ya?ml$/i.test(path) ? settingsText(was) : paths(wiki(was));
    if (folder && path === CONFIG_PATH) text = secretFolder(text, folder.from, folder.to);
    if (text !== was) links.push({ kind: "setText", path, text, baseText: was });
  }

  // the notes themselves: their links, and a heading that repeats the name
  const cfg = vault.config, later = folder ? { ...cfg, secretFolders: cfg.secretFolders.map((f) => inFolder(f, folder.from, folder.to)) } : cfg;
  const first: Mutation[] = [], last: Mutation[] = [];
  let hidden = false, shown = false;
  for (const { from, to } of moves) {
    const note = vault.get(from)!, name = nameOf(to);
    let own = noteText(note.text, note.type);
    if (name !== note.title) {
      const s = parseNote(own).split;
      own = joinNote({ ...s, body: s.body.replace(new RegExp(`^# ${escapeRe(note.title)}[ \\t]*(?=\\r?$)`, "m"), () => `# ${name}`) });
    }
    const create: Mutation = { kind: "create", path: to, text: own }, trash: Mutation = { kind: "trash", path: from };
    // the new file first, so there's always a note; but Varn.md and varn.md are one file on Windows
    if (from.toLowerCase() === to.toLowerCase()) { first.push(trash); last.push(create); } else { first.push(create); last.push(trash); }
    const was = isSecret(note, cfg), is = isSecret({ ...note, path: to, folder: folderOf(to) }, later);
    if (is && !was) hidden = true; else if (was && !is) shown = true;
  }
  return { mutations: [...first, ...links, ...last], linked: links.length, ...((hidden || shown) && { secrecy: shown ? "shown" as const : "hidden" as const }) };
}

const CONFIG_PATH = "_worldbuilder/config.yaml";
/** A folder's path after another folder moved: it may be that one, or be inside it. */
const inFolder = (f: string, from: string, to: string) => (f === from || f.startsWith(from + "/") ? to + f.slice(from.length) : f);

/** The world's settings with a moved folder's new path in `secret-folders`. */
function secretFolder(text: string, from: string, to: string): string {
  const doc = parseDocument(text), list = doc.toJS()?.["secret-folders"] as unknown;
  if (doc.errors.length || !Array.isArray(list)) return text;
  let changed = false;
  list.forEach((f, i) => {
    if (typeof f !== "string") return;
    const x = f.replace(/^\/+|\/+$/g, ""), y = inFolder(x, from, to);
    if (y !== x) { doc.setIn(["secret-folders", i], y); changed = true; }
  });
  return changed ? doc.toString({ lineWidth: 0 }) : text;
}

function reads(text: string, want: unknown): boolean {
  try { return deepEqual(parseYaml(text), want); } catch { return false; }
}
