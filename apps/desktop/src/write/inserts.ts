/**
 * The insert menu (TEXT-EDITOR.md §5.2–5.3): one list of entries, shown by the `/` menu at the
 * start of an empty line and by the toolbar's + button. Each entry is a core transform on the
 * text and selection, so both menus insert the same thing.
 */
import { ChangeSet, EditorState, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import {
  describePlace, fillTemplate, placeVars, insertAt, insertBlock, insertDataview, insertExternalLink, insertFootnote, insertRule, insertTable,
  setBlock, splitNote, toggleInline, toggleWikiLink, wrapCallout, wrapCodeBlock, wrapSecret, type Vault,
} from "@worldbuilder/core";
import type { Transform } from "./formatting.ts";

export interface InsertEntry {
  id: string;
  label: string;
  section: Section;
  /** Extra words the filter matches ("h2", "gm"). */
  keywords?: string;
  /** Shown to the right: a shortcut or what it writes. */
  detail?: string;
  f: Transform;
}
type Section = "Text" | "Blocks" | "Callouts" | "Secrets" | "Insert" | "Templates" | "Images";
const SECTIONS: Section[] = ["Blocks", "Callouts", "Secrets", "Insert", "Text", "Templates", "Images"];

export interface InsertEnv { vault: Vault; path: string; worldDate: string | null }

export const CALLOUTS = ["note", "info", "tip", "warning", "danger", "quote", "example"];
const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const base = (p: string) => p.split("/").pop()!;

/** Every insert-menu entry for this note. */
export function insertEntries({ vault, path, worldDate }: InsertEnv): InsertEntry[] {
  const out: InsertEntry[] = [];
  const add = (e: InsertEntry) => out.push(e);
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

  add({ id: "b", label: "Bold", section: "Text", detail: "Ctrl+B", f: (t, a, b) => toggleInline(t, a, b, "**") });
  add({ id: "i", label: "Italic", section: "Text", detail: "Ctrl+I", f: (t, a, b) => toggleInline(t, a, b, "*") });
  add({ id: "s", label: "Strikethrough", section: "Text", detail: "Ctrl+Shift+X", f: (t, a, b) => toggleInline(t, a, b, "~~") });
  add({ id: "hl", label: "Highlight", section: "Text", keywords: "mark", detail: "Ctrl+Shift+H", f: (t, a, b) => toggleInline(t, a, b, "==") });
  add({ id: "code", label: "Inline code", section: "Text", detail: "Ctrl+`", f: (t, a, b) => toggleInline(t, a, b, "`") });

  for (let n = 1; n <= 6; n++) add({ id: "h" + n, label: `Heading ${n}`, section: "Blocks", keywords: "h" + n + " title", detail: `Ctrl+${n}`, f: (t, a, b) => setBlock(t, a, b, { heading: n }) });
  add({ id: "ul", label: "Bulleted list", section: "Blocks", keywords: "bullet ul", detail: "Ctrl+Shift+8", f: (t, a, b) => setBlock(t, a, b, "bullet") });
  add({ id: "ol", label: "Numbered list", section: "Blocks", keywords: "ordered ol", detail: "Ctrl+Shift+7", f: (t, a, b) => setBlock(t, a, b, "number") });
  add({ id: "task", label: "Task list", section: "Blocks", keywords: "todo checkbox", detail: "Ctrl+L", f: (t, a, b) => setBlock(t, a, b, "task") });
  add({ id: "quote", label: "Quote", section: "Blocks", keywords: "blockquote", detail: "Ctrl+Shift+.", f: (t, a, b) => setBlock(t, a, b, "quote") });
  add({ id: "fence", label: "Code block", section: "Blocks", keywords: "fence", detail: "Ctrl+Shift+`", f: (t, a, b) => wrapCodeBlock(t, a, b) });
  add({ id: "table", label: "Table", section: "Blocks", detail: "3 × 3", f: insertTable });
  add({ id: "rule", label: "Rule", section: "Blocks", keywords: "divider hr line", detail: "---", f: insertRule });

  for (const c of CALLOUTS) add({ id: "callout-" + c, label: `${cap(c)} callout`, section: "Callouts", keywords: "callout admonition", detail: `[!${c}]`, f: (t, a, b) => wrapCallout(t, a, b, c) });

  add({ id: "secret", label: "Secret block", section: "Secrets", keywords: "callout gm hidden", detail: "GM only", f: (t, a, b) => wrapSecret(t, a, b) });
  for (const s of [...vault.time.sessions(vault.notes.values())].reverse()) {
    const target = base(s.path).replace(/\.md$/i, "");
    add({ id: "secret:" + s.path, label: `Secret, revealed in ${s.title}`, section: "Secrets", keywords: "callout gm hidden block session reveal", detail: `[[${target}]]`, f: (t, a, b) => wrapSecret(t, a, b, target) });
  }
  add({ id: "comment", label: "GM comment", section: "Secrets", keywords: "note hidden %%", detail: "%% %%", f: (t, a, b) => toggleInline(t, a, b, "%%") });

  add({ id: "wikilink", label: "Link to note", section: "Insert", keywords: "wikilink", detail: "Ctrl+K", f: (t, a, b) => toggleWikiLink(t, a, b) });
  add({ id: "embed", label: "Embed note", section: "Insert", keywords: "transclude", detail: "![[ ]]", f: (t, a, b) => toggleWikiLink(t, a, b, true) });
  add({ id: "link", label: "External link", section: "Insert", keywords: "url web", detail: "Ctrl+Shift+K", f: insertExternalLink });
  add({ id: "footnote", label: "Footnote", section: "Insert", detail: "[^1]", f: insertFootnote });
  add({ id: "dataview", label: "Dataview query", section: "Insert", keywords: "query", detail: "```dataview", f: insertDataview });
  add({ id: "wb-range", label: "Range map", section: "Insert", keywords: "where found map distribution", detail: "```wb-range", f: (t, a, b) => insertBlock(t, a, b, "```wb-range\nnote: [[" + (vault.get(path)?.title ?? "") + "]]\n```") });
  if (worldDate) add({ id: "date", label: "World date", section: "Insert", keywords: "today calendar time", detail: worldDate, f: (_t, a, b) => insertAt(a, b, worldDate) });

  const note = vault.get(path);
  const place = note && vault.time.placeAt(note, vault.present()), here = place ? { ...placeVars(vault, vault.locality(place.space ?? vault.defaultSpace, [place.x, place.y], vault.present()), { self: path }), describe: describePlace(vault, vault.locality(place.space ?? vault.defaultSpace, [place.x, place.y], vault.present()), { self: path }) } : {};
  const folder = vault.templatesFolder.replace(/\/+$/, "") + "/";
  for (const n of [...vault.notes.values()].filter((x) => x.path.startsWith(folder)).sort((x, y) => x.title.localeCompare(y.title))) {
    add({ id: "tpl:" + n.path, label: `Template: ${n.title}`, section: "Templates", keywords: "template", f: (t, a, b) => {
      const body = fillTemplate(splitNote(n.text).body, { title: note?.title ?? "", date: new Date().toISOString().slice(0, 10), "world-date": worldDate ?? "", ...here });
      return insertBlock(t, a, b, body.replace(/^\n+|\n+$/g, ""));
    } });
  }

  const images = [...vault.assetMtime.keys()].filter((p) => IMAGE.test(p)).sort((x, y) => base(x).localeCompare(base(y)));
  const named = new Map<string, number>();
  for (const p of images) named.set(base(p).toLowerCase(), (named.get(base(p).toLowerCase()) ?? 0) + 1);
  for (const p of images) {
    const ref = named.get(base(p).toLowerCase())! > 1 ? p : base(p);
    add({ id: "img:" + p, label: `Image: ${base(p)}`, section: "Images", keywords: "picture embed", detail: p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : undefined, f: (_t, a, b) => insertAt(a, b, `![[${ref}]]`) });
  }
  return out;
}

/** Does an entry match a filter? Every word typed must start a word of its label, keywords or section. */
export function matchEntry(e: InsertEntry, query: string): boolean {
  const q = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!q.length) return true;
  const words = `${e.label} ${e.keywords ?? ""} ${e.section}`.toLowerCase().split(/[^\p{L}\p{N}%[\]!]+/u).filter(Boolean);
  return q.every((w) => words.some((x) => x.startsWith(w)));
}

/** Entries matching a filter, grouped in section order; label matches first within a section. */
export function filterEntries(entries: InsertEntry[], query: string): InsertEntry[] {
  const q = query.trim().toLowerCase();
  const hit = entries.filter((e) => matchEntry(e, q));
  const first = (e: InsertEntry) => (q && e.label.toLowerCase().startsWith(q) ? 0 : 1);
  return hit
    .map((e, i) => ({ e, i }))
    .sort((x, y) => SECTIONS.indexOf(x.e.section) - SECTIONS.indexOf(y.e.section) || first(x.e) - first(y.e) || x.i - y.i)
    .map((x) => x.e);
}

/** Run an entry in place of [from, to) (the typed "/query"), as one undo step. */
export function applyEntry(view: EditorView, e: InsertEntry, from: number, to: number) {
  const doc = view.state.doc;
  const text = doc.toString();
  const rest = text.slice(0, from) + text.slice(to);
  const r = e.f(rest, from, from);
  const del = ChangeSet.of(from < to ? [{ from, to }] : [], doc.length);
  if (!r) { view.dispatch({ changes: del }); return; }
  view.dispatch({
    changes: del.compose(ChangeSet.of(r.changes, rest.length)),
    selection: { anchor: r.anchor, head: r.head },
    scrollIntoView: true,
    userEvent: "input.complete",
    annotations: isolateHistory.of("full"),
  });
  view.focus();
}

/** The `/` menu: typing a slash at the start of an empty line lists the entries, filtered as you type. */
export function slashMenu(entries: () => InsertEntry[]): Extension {
  const source = (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const col = ctx.pos - line.from;
    const m = /^(\s*)\/([^/]*)$/.exec(line.text.slice(0, col));
    if (!m || line.text.slice(col).trim()) return null;
    const list = filterEntries(entries(), m[2]);
    if (!list.length) return null;
    const options: Completion[] = list.map((e) => ({
      label: e.label,
      detail: e.detail,
      section: { name: e.section, rank: SECTIONS.indexOf(e.section) },
      apply: (view, _c, from, to) => applyEntry(view, e, from, to),
    }));
    return { from: line.from + m[1].length, options, filter: false };
  };
  return EditorState.languageData.of(() => [{ autocomplete: source }]);
}
