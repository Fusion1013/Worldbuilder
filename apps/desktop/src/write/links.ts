/**
 * Links in the Text view's editor (TEXT-EDITOR.md §6, §8.2): completion for `[[`, `![[`, `#heading`,
 * `#^block`, `|alias` and `#tags`; link health underlines (missing, shared title, missing heading)
 * and a 🔒 after links that lead players to GM-only notes; and the pointer resting on a link, for
 * the hover card.
 */
import { EditorState, RangeSetBuilder, StateEffect, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import {
  blockIdsOf, excerptOf, fuzzyScore, headingsOf, linkCompletions, linkIssues, splitNote, vaultTags, wikilinkSpans,
  type LinkIssue, type LinkSpan, type Vault,
} from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";

export interface LinkEnv {
  vault: Vault;
  path: string;
  /** Recently opened notes, newest first. */
  recent: string[];
  /** The map space the minimap shows: places on it rank higher. */
  space?: string;
  /** Create a note for a link that has none (opens the New note dialog). */
  onCreate: (name: string) => void;
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const base = (p: string) => p.split("/").pop()!;
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** Extra fields the option renderer reads. */
interface LinkOption extends Completion { wbColor?: string; wbGm?: boolean; wbCreate?: boolean }

function firstLine(text: string): string {
  const ex = excerptOf(splitNote(text).body, undefined, 6);
  return ex.split("\n").find((l) => l.trim() && !/^\s*(#|```|>|\||-{3,})/.test(l))?.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2").replace(/[*_=~`]/g, "").trim() ?? "";
}
const infoOf = (text: string) => () => {
  const s = firstLine(text);
  if (!s) return null;
  const d = document.createElement("div");
  d.className = "cm-link-info";
  d.textContent = s.length > 160 ? s.slice(0, 157) + "…" : s;
  return d;
};

/**
 * Write a completion: the text up to an existing ]] is replaced too, ]] is added only when it's
 * missing, and the cursor ends after the link.
 */
function acceptLink(view: EditorView, from: number, at: number, insert: string) {
  const line = view.state.doc.lineAt(at);
  const rest = /^([^[\]\n|#]*)\]\]/.exec(line.text.slice(at - line.from));
  const to = at + (rest ? rest[1].length : 0);
  view.dispatch({ changes: { from, to, insert: insert + (rest ? "" : "]]") }, selection: { anchor: from + insert.length + 2 }, userEvent: "input.complete" });
}

/** The completion source: works out what is being typed from the text before the cursor. */
function linkSource(env: () => LinkEnv) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const { vault, path, recent, space, onCreate } = env();
    const line = ctx.state.doc.lineAt(ctx.pos);
    const col = ctx.pos - line.from;
    const before = line.text.slice(0, col), after = line.text.slice(col);
    const m = /(!?)\[\[([^[\]\n]*)$/.exec(before);
    if (!m) return tagSource(vault, ctx, before);
    const embed = m[1] === "!";
    const inner = m[2];
    const innerFrom = ctx.pos - inner.length;
    const to = ctx.pos + (/^([^[\]\n|#]*)\]\]/.exec(after)?.[1].length ?? 0);
    const accept = (insert: string) => (view: EditorView, _c: Completion, from: number, at: number) => acceptLink(view, from, at, insert);
    const bar = inner.indexOf("|"), hash = inner.indexOf("#");

    if (bar >= 0) {
      // [[Note|  → the note's title and aliases as the shown text
      const target = inner.slice(0, bar).split("#")[0].trim();
      const p = target ? vault.resolve(target) : undefined;
      const n = p ? vault.get(p) : undefined;
      if (!n) return null;
      const typed = inner.slice(bar + 1);
      const options: Completion[] = [n.title, ...n.aliases]
        .filter((a) => !typed || fuzzyScore(typed, a) >= 0)
        .map((a) => ({ label: a, detail: a === n.title ? "title" : "alias", apply: accept(a) }));
      return options.length ? { from: innerFrom + bar + 1, to, options, filter: false } : null;
    }
    if (hash >= 0) {
      // [[Note#heading or [[Note#^block (no note: this one, as typed so far)
      const target = inner.slice(0, hash).trim();
      const p = target ? vault.resolve(target) : path;
      const body = !target ? ctx.state.doc.toString() : p && vault.get(p) ? splitNote(vault.get(p)!.text).body : null;
      if (body === null) return null;
      const typed = inner.slice(hash + 1);
      if (typed.startsWith("^")) {
        const q = typed.slice(1);
        const options = blockIdsOf(body).filter((b) => !q || fuzzyScore(q, b.id) >= 0)
          .map((b): Completion => ({ label: b.id, detail: `line ${b.line}`, apply: accept(b.id) }));
        return options.length ? { from: innerFrom + hash + 2, to, options, filter: false } : null;
      }
      const options = headingsOf(body)
        .map((h) => ({ h, s: typed ? fuzzyScore(typed, h.text) : 0 }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => (typed ? b.s - a.s : 0) || a.h.line - b.h.line)
        .map(({ h }): Completion => ({ label: h.text, detail: "H" + h.level, apply: accept(h.text) }));
      return options.length ? { from: innerFrom + hash + 1, to, options, filter: false } : null;
    }

    // [[query → notes (and, for ![[, images first)
    const options: LinkOption[] = [];
    if (embed) {
      const imgs = [...vault.assetMtime.keys()].filter((a) => IMAGE.test(a))
        .map((a) => ({ a, s: inner ? fuzzyScore(inner, base(a)) : 0 })).filter((x) => x.s >= 0).sort((x, y) => y.s - x.s).slice(0, 12);
      for (const { a } of imgs) options.push({ label: base(a), detail: folderOf(a), section: { name: "Images", rank: 0 }, apply: accept(base(a)) });
    }
    const hits = linkCompletions(vault, inner, { from: path, recent, space });
    for (const h of hits) {
      const n = h.note;
      options.push({
        label: h.viaAlias ? h.matched : n.title,
        detail: (h.viaAlias ? `→ ${n.title} · ` : "") + (n.folder || "/"),
        wbColor: colorOf(vault, n.type), wbGm: vault.isSecret(n),
        section: embed ? { name: "Notes", rank: 1 } : undefined,
        info: infoOf(n.text),
        apply: accept(h.viaAlias ? `${h.target}|${h.matched}` : h.target),
      });
    }
    const name = inner.trim();
    if (!embed && name && !/[\\:*?"<>|^]/.test(name) && !hits.some((h) => h.note.title.toLowerCase() === name.toLowerCase())) {
      options.push({
        label: `Create "${name}"`, detail: "new note", wbCreate: true,
        apply: (view, c, from, at) => { accept(name)(view, c, from, at); onCreate(name); },
      });
    }
    return options.length ? { from: innerFrom, to, options, filter: false } : null;
  };
}

/** `#tag` after a space (or at the start of a line, once a letter is typed). */
function tagSource(vault: Vault, ctx: CompletionContext, before: string): CompletionResult | null {
  const m = /(?:^|\s)#([\p{L}\p{N}_/-]+)$/u.exec(before);
  if (!m) return null;
  const typed = m[1];
  const options = vaultTags(vault)
    .map((t) => ({ t, s: fuzzyScore(typed, t.tag) })).filter((x) => x.s >= 0 && x.t.tag !== typed)
    .sort((a, b) => b.s - a.s || b.t.count - a.t.count).slice(0, 30)
    .map(({ t }): Completion => ({ label: t.tag, detail: `${t.count} note${t.count === 1 ? "" : "s"}` }));
  return options.length ? { from: ctx.pos - typed.length, options, filter: false } : null;
}

/** The colour dot (and GM badge) in front of each note row. */
const optionDecor = autocompletion({
  addToOptions: [{
    position: 20,
    render: (c) => {
      const o = c as LinkOption;
      if (!o.wbColor && !o.wbCreate) return null;
      const s = document.createElement("span");
      s.className = o.wbCreate ? "cm-link-dot create" : "cm-link-dot";
      if (o.wbColor) s.style.background = o.wbColor;
      if (o.wbCreate) s.textContent = "+";
      return s;
    },
  }, {
    position: 60,
    render: (c) => {
      if (!(c as LinkOption).wbGm) return null;
      const s = document.createElement("span");
      s.className = "gm";
      s.textContent = "GM";
      return s;
    },
  }],
});

/** `[[` and `#` completion, with the note rows' colour dots. */
export function linkCompletion(env: () => LinkEnv): Extension {
  // one source function: CodeMirror tells a source's results apart by its identity
  const src = linkSource(env);
  const data = [{ autocomplete: src }];
  return [optionDecor, EditorState.languageData.of(() => data)];
}

// ---------------------------------------------------------------- link health

/** Ask the link-health underlines to look again (the vault changed: a note was created). */
export const refreshLinks = StateEffect.define<null>();

class LockWidget extends WidgetType {
  readonly title: string;
  constructor(title: string) { super(); this.title = title; }
  eq(o: LockWidget) { return o.title === this.title; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-link-leak";
    s.textContent = "🔒";
    s.title = `${this.title} is GM-only: players see the link text, not the note`;
    return s;
  }
}

const CLASS: Record<LinkIssue["kind"], string> = { missing: "cm-link-missing", ambiguous: "cm-link-ambiguous", anchor: "cm-link-missing", leak: "cm-link-gm" };

export function linkHealth(env: () => LinkEnv) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    issues: LinkIssue[] = [];
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshLinks)))) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const { vault, path } = env();
      this.issues = linkIssues(vault, path, view.state.doc.toString());
      const b = new RangeSetBuilder<Decoration>();
      for (const i of this.issues) {
        const title = i.path ? vault.get(i.path)?.title ?? i.target : i.target;
        b.add(i.from, i.to, Decoration.mark({ class: CLASS[i.kind] }));
        if (i.kind === "leak") b.add(i.to, i.to, Decoration.widget({ widget: new LockWidget(title), side: 1 }));
      }
      return b.finish();
    }
  }, { decorations: (p) => p.decorations });
}
export type LinkHealthPlugin = ReturnType<typeof linkHealth>;

// ---------------------------------------------------------------- the pointer on a link

export interface LinkAt {
  span: LinkSpan;
  issue?: LinkIssue;
  /** The note it resolves to. */
  path?: string;
  rect: { left: number; top: number; bottom: number };
}

/** The link under a screen point in the editor, if any. */
export function linkAtPoint(view: EditorView, x: number, y: number, vault: Vault, health: LinkHealthPlugin): LinkAt | null {
  const pos = view.posAtCoords({ x, y });
  if (pos === null) return null;
  const line = view.state.doc.lineAt(pos);
  const span = wikilinkSpans(line.text).find((s) => s.from + line.from <= pos && pos < s.to + line.from);
  if (!span) return null;
  const abs = { ...span, from: span.from + line.from, to: span.to + line.from };
  const issue = view.plugin(health)?.issues.find((i) => i.from === abs.from && i.to === abs.to);
  const a = view.coordsAtPos(abs.from), b = view.coordsAtPos(abs.to, -1);
  if (!a || !b) return null;
  const path = abs.target ? vault.resolve(abs.target) : undefined;
  return { span: abs, issue, path, rect: { left: a.left, top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) } };
}
