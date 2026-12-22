/** Names written in the text of a note that doesn't link to them yet (PROSE-TO-STRUCTURE.md §5.5). */
import { splitNote } from "../frontmatter.ts";
import { linkTarget } from "../linking.ts";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { applyChanges, linkMention, lineStarts, proseMask } from "../writing.ts";
import { inWorkbench } from "../workbench/settings.ts";
import { linkCounts } from "../workbench/unfinished.ts";
import { findNames, nameIndex, sameNote, tokensOf, type NameIndex } from "./names.ts";
import { sentencesOf, type Sentence } from "./sentences.ts";
import { reject } from "./suggest.ts";

/** A note that names another without linking to it: its first mention is what gets linked. */
export interface NameToLink {
  id: string;
  note: VaultPath;
  /** The note it names; several when they share the name, and the user picks. */
  targets: VaultPath[];
  /** As written. */
  text: string;
  /** Where it is: in the body, or in the property `description`. */
  from: number;
  to: number;
  property?: string;
  line?: number;
  /** The sentence, as a reader sees it. */
  plain: string;
  /** How many sentences name it. */
  count: number;
  said: string[];
  /** Players can read the text, but not the note it would link to. */
  secret: boolean;
}

/** What prose.yaml calls the field of a name that isn't to be linked. */
const FIELD = "link";
type Listed = NameToLink & { rejected: boolean };

const cache = new WeakMap<Vault, { version: number; prose: unknown; list: Listed[] }>();
/** Names per note, kept until the note or any name changes. */
const spotted = new WeakMap<Vault, { key: string; workbench: unknown; notes: WeakMap<NoteRecord, Spot[]> }>();
type Spot = Pick<NameToLink, "targets" | "text" | "from" | "to" | "property" | "line" | "plain" | "count" | "said">;

export function namesToLink(vault: Vault, opts: { scope?: (n: NoteRecord) => boolean; rejected?: boolean } = {}): NameToLink[] {
  if (vault.player) return [];
  let had = cache.get(vault);
  if (!had || had.version !== vault.version || had.prose !== vault.prose) cache.set(vault, (had = { version: vault.version, prose: vault.prose, list: find(vault) }));
  return had.list.filter((x) => x.rejected === !!opts.rejected && (!opts.scope || opts.scope(vault.get(x.note)!)));
}

function find(vault: Vault): Listed[] {
  const index = nameIndex(vault), key = index.key + "\n" + vault.prose.titles.join();
  let c = spotted.get(vault);
  if (!c || c.key !== key || c.workbench !== vault.workbench) spotted.set(vault, (c = { key, workbench: vault.workbench, notes: new WeakMap() }));
  const out: Listed[] = [];
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || vault.prose.leaveOut.some((t) => vault.schemas.isA(n.type, t))) continue;
    let spots = c.notes.get(n);
    if (!spots) c.notes.set(n, (spots = spotsOf(vault, index, n)));
    if (!spots.length) continue;
    const linked = new Set(n.links.map((l) => vault.resolve(l.target)));
    for (const s of spots) {
      // a name two notes share probably means the one that is linked already
      if (s.targets.some((t) => linked.has(t))) continue;
      const said = new Set(vault.prose.rejected.filter((r) => r.field === FIELD && s.targets.some((t) => sameNote(vault, r.value, t)) && sameNote(vault, r.note, n.path)).flatMap((r) => r.said));
      out.push({ ...s, id: `${n.path}|${s.targets.join("|")}`, note: n.path, secret: !vault.isSecret(n) && s.targets.some((t) => vault.isSecret(vault.get(t)!)), rejected: s.said.every((h) => said.has(h)) });
    }
  }
  const count = linkCounts(vault), links = new Map<VaultPath, number>();
  for (const x of out) if (!links.has(x.note)) links.set(x.note, count(x.note));
  return out.sort((a, b) => links.get(b.note)! - links.get(a.note)! || a.note.localeCompare(b.note) || +!!a.property - +!!b.property || a.from - b.from);
}

const LINK = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|`[^`]*`|https?:\/\/\S+/g;

function spotsOf(vault: Vault, index: NameIndex, n: NoteRecord): Spot[] {
  const named = new Map<string, { targets: VaultPath[]; at: { s: Sentence; name: string }[] }>();
  for (const s of sentencesOf(vault, n)) for (const x of tokensOf(vault, index, s).names) {
    if (!x.plain || x.notes.includes(n.path)) continue;
    // "Mountain" at the start of a line is a word, not the note about that kind of land
    if (x.notes.some((p) => vault.schemas.isA(vault.get(p)?.type ?? "", "biome"))) continue;
    const k = [...x.notes].sort().join("|"), had = named.get(k);
    if (had) had.at.push({ s, name: x.text }); else named.set(k, { targets: [...x.notes], at: [{ s, name: x.text }] });
  }
  if (!named.size) return [];
  const body = splitNote(n.text).body, mask = proseMask(body.replace(/\r/g, " ")), starts = lineStarts(body);
  const places = new Map<number, { at: number; name: string }[]>();   // by line
  const onLine = (line: number) => {
    let l = places.get(line);
    if (!l) places.set(line, (l = findNames(vault, index, mask.slice(starts[line], starts[line + 1]).replace(/\n$/, "")).map((x) => ({ ...x, at: x.at + starts[line] }))));
    return l;
  };
  const description = typeof n.data.description === "string" ? n.data.description : "";
  const out: Spot[] = [];
  for (const { targets, at } of named.values()) {
    for (const { s, name } of at) {
      let from: number | undefined, line = s.line;
      if (s.property) from = findNames(vault, index, description.replace(LINK, (m) => " ".repeat(m.length))).find((x) => x.name === name)?.at;
      // a sentence may run on over the next lines, up to an empty one
      else for (; line! < starts.length - 1; line!++) {
        from = onLine(line!).find((x) => x.name === name)?.at;
        if (from !== undefined || !mask.slice(starts[line!], starts[line! + 1]).trim()) break;
      }
      if (from === undefined) continue;   // broken over two lines, where a link can't be
      out.push({ targets, text: name, from, to: from + name.length, ...(s.property ? { property: s.property } : { line }), plain: s.plain, count: at.length, said: [...new Set(at.map((x) => x.s.hash))] });
      break;
    }
  }
  return out;
}

export interface LinkPlan { mutations: Mutation[]; label: string; error?: string }

/** Link the first mention of each. Only the name changes: `[[Note]]`, or `[[Note|as written]]`. */
export function linkPlan(vault: Vault, items: { x: NameToLink; to?: VaultPath }[]): LinkPlan {
  const fail = (error: string): LinkPlan => ({ mutations: [], label: "", error });
  if (!items.length) return fail("Nothing is chosen");
  const now = new Map([...namesToLink(vault), ...namesToLink(vault, { rejected: true })].map((x) => [x.id, x]));
  const notes = new Map<VaultPath, { x: NameToLink; to: VaultPath }[]>();
  for (const { x: old, to } of items) {
    const x = now.get(old.id);   // it may have moved since the list was made
    if (!x) return fail(`${vault.get(old.note)?.title ?? "The note"} no longer names ${old.text} without a link. The list will catch up in a moment.`);
    const target = to ?? (x.targets.length === 1 ? x.targets[0] : undefined);
    if (!target || !x.targets.includes(target)) return fail(`Which ${x.text} is it?`);
    notes.set(x.note, [...(notes.get(x.note) ?? []), { x, to: target }]);
  }
  const mutations: Mutation[] = [];
  for (const [path, list] of notes) {
    const n = vault.get(path)!, body = splitNote(n.text).body;
    const changes = (property: boolean) => list.filter(({ x }) => !!x.property === property).map(({ x, to }) => linkMention(vault, { from: x.from, to: x.to, matched: x.text }, to));
    const inBody = changes(false), inText = changes(true);
    if (inBody.length) mutations.push({ kind: "setBody", path, body: applyChanges(body, inBody), baseBody: body });
    if (inText.length) mutations.push({ kind: "setProperty", path, key: "description", value: applyChanges(n.data.description as string, inText) });
  }
  const [{ x, to }] = [...notes.values()][0], title = (p: VaultPath) => vault.get(p)!.title;
  return { mutations, label: items.length === 1 ? `Link ${title(to)} in ${title(x.note)}` : notes.size === 1 ? `Link ${items.length} names in ${title(x.note)}` : `Link ${items.length} names in ${notes.size} notes` };
}

/** Leave a name as text, or (`on` false) list it again. It comes back when a new sentence names it. */
export function leaveNameMutations(vault: Vault, x: NameToLink, on: boolean): Mutation[] {
  return reject(vault, x.targets.map((t) => ({ note: x.note, field: FIELD, value: linkTarget(vault, t), said: x.said, same: (r) => r.field === FIELD && sameNote(vault, r.value, t) && sameNote(vault, r.note, x.note) })), on);
}
