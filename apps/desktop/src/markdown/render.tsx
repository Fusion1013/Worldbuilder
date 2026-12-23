/**
 * Markdown to React elements, for the player's reading view and the Text view's preview.
 * Notes never become HTML: every element is built here, so a note can't inject markup.
 *
 * Covers Obsidian's common syntax: headings, paragraphs (single newlines are line breaks, as in
 * Obsidian), nested and task lists, quotes, callouts (foldable with - or +), fenced code, Dataview
 * blocks, tables, rules, footnotes, %% comments %%, note and image embeds, wikilinks, Markdown links
 * and images, bold, italic, strikethrough, highlight, inline code, tags and block ids.
 */
import { RangeCard } from "../geography/RangeCard.tsx";
import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { INLINE_WORD, splitLink, splitNote, type NoteRecord, type Vault } from "@worldbuilder/core";
import { renderDataview } from "../DataviewView.ts";
import { SettlementCard } from "../calc/SettlementCard.tsx";
import { InlineWord } from "../language/InlineWord.tsx";
import { ScriptCard } from "../language/Script.tsx";
import { LexiconCard } from "../language/LexiconCard.tsx";
import { GlossCard, ParadigmCard } from "../language/Paradigm.tsx";

export interface MdContext {
  vault: Vault;
  /** The note being rendered: Dataview's `this`, and what embeds are relative to. */
  note: NoteRecord;
  onOpen: (path: string) => void;
  /** GM view: comments and secret callouts are shown, and marked. (A player vault has them removed already.) */
  gm?: boolean;
  /** Added to heading levels: 1 in the player panel, whose note title is the h2 above. */
  headingShift?: number;
  /** Changes when the vault does: Dataview results are recomputed. */
  version?: number;
  /** Embed depth (embeds stop at 2). */
  depth?: number;
  /** Footnote numbers by id, set by <Markdown>. */
  fn?: Map<string, number>;
}

// ---------------------------------------------------------------- blocks

export type Block =
  | { kind: "fence"; lang: string; info: string; code: string; start: number; end: number; src: string }
  | { kind: "heading"; level: number; text: string; start: number; end: number; src: string }
  | { kind: "hr"; start: number; end: number; src: string }
  | { kind: "quote"; inner: string; start: number; end: number; src: string }
  | { kind: "list"; lines: string[]; start: number; end: number; src: string }
  | { kind: "table"; lines: string[]; start: number; end: number; src: string }
  | { kind: "comment"; text: string; start: number; end: number; src: string }
  | { kind: "fndef"; id: string; text: string; start: number; end: number; src: string }
  | { kind: "embed"; target: string; start: number; end: number; src: string }
  | { kind: "para"; text: string; start: number; end: number; src: string };

/** A block without its position (Omit spread over the union). */
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type BlockBody = DistOmit<Block, "start" | "end" | "src">;

const FENCE = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>/;
const LIST = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const FNDEF = /^\[\^([^\]\s]+)\]:\s?(.*)$/;
const EMBED_LINE = /^\s*!\[\[([^\]\n]+)\]\]\s*$/;

const isCommentStart = (ln: string) => ln.trimStart().startsWith("%%");
const startsBlock = (ln: string, next: string | undefined) =>
  FENCE.test(ln) || HEADING.test(ln) || QUOTE.test(ln) || LIST.test(ln) || HR.test(ln) || FNDEF.test(ln) || isCommentStart(ln)
  || (ln.includes("|") && next !== undefined && next.includes("-") && TABLE_SEP.test(next));

/** Top-level blocks with their 1-based line ranges (`first` is the number of the first line). */
export function parseBlocks(md: string, first = 1): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  const push = (b: BlockBody, from: number, to: number) =>
    out.push({ ...b, start: from + first, end: to + first, src: b.kind + "\u0000" + lines.slice(from, to + 1).join("\n") } as Block);
  while (i < lines.length) {
    const ln = lines[i];
    if (!ln.trim()) { i++; continue; }
    const s = i;
    const fence = FENCE.exec(ln);
    if (fence) {
      const mark = fence[1];
      let j = i + 1;
      const code: string[] = [];
      // closed by a line of the same character, at least as long, and nothing else
      const closes = (x: string) => { const c = /^\s*(`{3,}|~{3,})\s*$/.exec(x); return !!c && c[1][0] === mark[0] && c[1].length >= mark.length; };
      while (j < lines.length && !closes(lines[j])) code.push(lines[j++]);
      i = Math.min(j, lines.length - 1) + 1;
      push({ kind: "fence", lang: fence[2].toLowerCase(), info: ln.slice(fence[0].length).trim(), code: code.join("\n") }, s, i - 1);
      continue;
    }
    if (isCommentStart(ln)) {
      const rest = ln.trimStart().slice(2);
      const close = rest.indexOf("%%");
      if (close >= 0 && rest.slice(close + 2).trim()) { /* `%% x %% text`: a paragraph */ }
      else {
        let j = i;
        const parts: string[] = [];
        if (close >= 0) parts.push(rest.slice(0, close));
        else {
          parts.push(rest);
          j++;
          while (j < lines.length && !lines[j].includes("%%")) parts.push(lines[j++]);
          if (j < lines.length) parts.push(lines[j].slice(0, lines[j].indexOf("%%")));
        }
        i = Math.min(j, lines.length - 1) + 1;
        push({ kind: "comment", text: parts.join("\n").trim() }, s, i - 1);
        continue;
      }
    }
    const h = HEADING.exec(ln);
    if (h) { push({ kind: "heading", level: h[1].length, text: h[2] }, s, s); i++; continue; }
    if (HR.test(ln)) { push({ kind: "hr" }, s, s); i++; continue; }
    if (QUOTE.test(ln)) {
      const q: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      push({ kind: "quote", inner: q.join("\n") }, s, i - 1);
      continue;
    }
    if (ln.includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && TABLE_SEP.test(lines[i + 1])) {
      const t: string[] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) t.push(lines[i++]);
      push({ kind: "table", lines: t }, s, i - 1);
      continue;
    }
    if (LIST.test(ln)) {
      const l: string[] = [];
      // items, and lines indented under them; a blank line ends the list unless an item or an indented line follows
      while (i < lines.length) {
        const x = lines[i];
        if (LIST.test(x) || (x.trim() && /^\s+/.test(x) && l.length)) { l.push(x); i++; continue; }
        if (!x.trim() && i + 1 < lines.length && (LIST.test(lines[i + 1]) || /^\s{2,}\S/.test(lines[i + 1]))) { i++; continue; }
        break;
      }
      push({ kind: "list", lines: l }, s, i - 1);
      continue;
    }
    const fd = FNDEF.exec(ln);
    if (fd) {
      const t = [fd[2]];
      i++;
      while (i < lines.length && /^\s{2,}\S/.test(lines[i])) t.push(lines[i++].trim());
      push({ kind: "fndef", id: fd[1], text: t.join("\n") }, s, i - 1);
      continue;
    }
    const em = EMBED_LINE.exec(ln);
    if (em) { push({ kind: "embed", target: em[1] }, s, s); i++; continue; }
    const para: string[] = [ln];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++]);
    push({ kind: "para", text: para.join("\n") }, s, i - 1);
  }
  return out;
}

/** Block-level Markdown as React elements (nested content: quotes, callouts, embeds). */
export function blocks(md: string, ctx: MdContext, keyBase = "b"): ReactNode[] {
  return parseBlocks(md).map((b, i) => renderBlock(b, ctx, `${keyBase}${i}`));
}

function renderBlock(b: Block, ctx: MdContext, key: string): ReactNode {
  switch (b.kind) {
    case "fence":
      if (b.lang === "dataview") return <Dataview key={key} ctx={ctx} q={b.code} />;
      if (b.lang === "wb-population") return <SettlementCard key={key} vault={ctx.vault} note={ctx.note} code={b.code} onOpen={ctx.onOpen} version={ctx.version} />;
      if (b.lang === "wb-range") return <RangeCard key={key} vault={ctx.vault} note={ctx.note?.path} code={b.code} onOpen={ctx.onOpen} version={ctx.version} />;
      if (b.lang === "wb-lexicon") return <LexiconCard key={key} vault={ctx.vault} note={ctx.note?.path} code={b.code} onOpen={ctx.onOpen} version={ctx.version} />;
      if (b.lang === "wb-script") return <ScriptCard key={key} vault={ctx.vault} note={ctx.note?.path} code={b.code} onOpen={ctx.onOpen} version={ctx.version} />;
      if (b.lang === "gloss") return <GlossCard key={key} vault={ctx.vault} note={ctx.note?.path} info={b.info} code={b.code} onOpen={ctx.onOpen} version={ctx.version} />;
      if (b.lang === "wb-paradigm") return <ParadigmCard key={key} vault={ctx.vault} note={ctx.note?.path} code={b.code} onOpen={ctx.onOpen} version={ctx.version} />;
      if (b.lang === "dataviewjs") return ctx.gm ? <pre key={key} className="md-code" title="DataviewJS isn't run here"><code>{b.code}</code></pre> : null;
      return <pre key={key} className="md-code"><code>{b.code}</code></pre>;
    case "heading": {
      const H = `h${Math.min(6, b.level + (ctx.headingShift ?? 0))}` as "h2";
      return <H key={key}>{inline(b.text.replace(/\s\^[\w-]+$/, ""), ctx, key)}</H>;
    }
    case "hr": return <hr key={key} />;
    case "quote": return <Quote key={key} inner={b.inner} ctx={ctx} k={key} />;
    case "list": return <ListBlock key={key} lines={b.lines} ctx={ctx} k={key} />;
    case "table": return <Table key={key} lines={b.lines} ctx={ctx} k={key} />;
    case "comment": return ctx.gm ? <div key={key} className="md-comment" title="A comment: only in the source, never shown to players">{b.text}</div> : null;
    case "fndef": return null;
    case "embed": return <Embed key={key} target={b.target} ctx={ctx} k={key} />;
    case "para": return <p key={key}>{inline(b.text, ctx, key)}</p>;
  }
}

function Quote({ inner, ctx, k }: { inner: string; ctx: MdContext; k: string }) {
  const nl = inner.indexOf("\n");
  const first = nl < 0 ? inner : inner.slice(0, nl);
  const co = /^\[!([\w-]+)\]([-+]?)\s*(.*)$/.exec(first);
  if (!co) return <blockquote>{blocks(inner, ctx, k + "q")}</blockquote>;
  const kind = co[1].toLowerCase();
  const rest = nl < 0 ? "" : inner.slice(nl + 1);
  const titleText = co[3];
  let badge: ReactNode = null;
  if (kind === "secret" && ctx.gm) {
    // revealed when the title links a session (DESIGN.md §10.1)
    const session = [...titleText.matchAll(/\[\[([^\]|#]+)/g)].map((m) => ctx.vault.resolve(m[1].trim())).find((p) => p && ctx.vault.schemas.isA(ctx.vault.get(p)?.type ?? "", "session"));
    badge = <span className="gm md-badge" title={session ? "Players see this from that session on" : "Players never see this"}>{session ? `GM only until ${ctx.vault.get(session)!.title}` : "GM only"}</span>;
  }
  const title = <>{titleText ? inline(titleText, ctx, k + "t") : kind[0].toUpperCase() + kind.slice(1)}{badge}</>;
  const cls = "callout callout-" + kind;
  if (co[2]) {
    return (
      <details className={cls} open={co[2] === "+"}>
        <summary className="callout-title">{title}</summary>
        {blocks(rest, ctx, k + "c")}
      </details>
    );
  }
  return <div className={cls}><div className="callout-title">{title}</div>{blocks(rest, ctx, k + "c")}</div>;
}

interface Item { text: string; ordered: boolean; num: number; indent: number; children: Item[] }

const indentOf = (s: string) => s.replace(/\t/g, "    ").length;

function ListBlock({ lines, ctx, k }: { lines: string[]; ctx: MdContext; k: string }) {
  const roots: Item[] = [];
  const stack: Item[] = [];
  let last: Item | null = null;
  for (const ln of lines) {
    const m = LIST.exec(ln);
    if (!m) { if (last) last.text += "\n" + ln.trim(); continue; }
    const it: Item = { text: m[4], ordered: m[3] !== undefined, num: m[3] ? Number(m[3]) : 1, indent: indentOf(m[1]), children: [] };
    while (stack.length && stack[stack.length - 1].indent >= it.indent) stack.pop();
    (stack.length ? stack[stack.length - 1].children : roots).push(it);
    stack.push(it);
    last = it;
  }
  return <>{renderItems(roots, ctx, k)}</>;
}

function renderItems(items: Item[], ctx: MdContext, k: string): ReactNode {
  const lis = items.map((it, i) => {
    const task = /^\[([ xX/-])\]\s+([\s\S]*)$/.exec(it.text);
    return (
      <li key={i} className={task ? "task" + (task[1] !== " " ? " done" : "") : undefined}>
        {task && <input type="checkbox" checked={task[1] !== " "} readOnly tabIndex={-1} />}
        {inline(task ? task[2] : it.text, ctx, `${k}-${i}`)}
        {it.children.length > 0 && renderItems(it.children, ctx, `${k}-${i}c`)}
      </li>
    );
  });
  return items[0]?.ordered ? <ol start={items[0].num !== 1 ? items[0].num : undefined}>{lis}</ol> : <ul>{lis}</ul>;
}

/** Cells of a table row: split on pipes that aren't escaped (`\|`, as Obsidian needs inside a link's alias). */
export function tableCells(row: string): string[] {
  let t = row.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") { cur += "|"; i++; continue; }
    if (t[i] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += t[i];
  }
  cells.push(cur.trim());
  return cells;
}

function Table({ lines, ctx, k }: { lines: string[]; ctx: MdContext; k: string }) {
  const head = tableCells(lines[0]);
  const align = tableCells(lines[1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : undefined));
  const rows = lines.slice(2).map(tableCells);
  return (
    <div className="md-table-wrap">
      <table className="md-table">
        <thead><tr>{head.map((c, i) => <th key={i} style={{ textAlign: align[i] }}>{inline(c, ctx, `${k}h${i}`)}</th>)}</tr></thead>
        <tbody>{rows.map((r, j) => <tr key={j}>{head.map((_, i) => <td key={i} style={{ textAlign: align[i] }}>{inline(r[i] ?? "", ctx, `${k}r${j}c${i}`)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** The part of a body under a heading, up to the next heading of the same or a higher level. */
export function sectionOf(body: string, heading: string): string | null {
  const lines = body.split("\n");
  const want = heading.trim().toLowerCase();
  const at = lines.findIndex((l) => { const h = HEADING.exec(l); return !!h && h[2].replace(/\s\^[\w-]+$/, "").trim().toLowerCase() === want; });
  if (at < 0) return null;
  const level = HEADING.exec(lines[at])![1].length;
  let end = at + 1;
  while (end < lines.length) { const h = HEADING.exec(lines[end]); if (h && h[1].length <= level) break; end++; }
  return lines.slice(at, end).join("\n");
}

function Embed({ target, ctx, k }: { target: string; ctx: MdContext; k: string }) {
  const { alias, tp } = linkParts(target);
  const name = tp.split("#")[0].trim();
  const asset = ctx.vault.resolveAsset(name);
  if (asset && IMAGE.test(asset)) return <p>{imageEl(ctx, asset, alias, k)}</p>;
  const path = ctx.vault.resolve(name);
  const n = path ? ctx.vault.get(path) : undefined;
  if (!n) return <p><span className="link-missing">{alias ?? tp}</span></p>;
  const depth = ctx.depth ?? 0;
  const head = <div className="md-embed-title"><button className="linkish" onClick={() => ctx.onOpen(n.path)}>{n.title}{tp.includes("#") ? " › " + tp.split("#").slice(1).join(" › ") : ""}</button></div>;
  if (depth >= 2) return <div className="md-embed">{head}</div>;
  const body = splitNote(n.text).body;
  const heading = tp.includes("#") ? tp.slice(tp.indexOf("#") + 1).replace(/^\^/, "") : null;
  const part = heading ? sectionOf(body, heading) : body;
  return (
    <div className="md-embed">
      {head}
      {part === null ? <div className="muted">No heading “{heading}” in {n.title}.</div> : blocks(part, { ...ctx, note: n, depth: depth + 1, fn: undefined }, k + "e")}
    </div>
  );
}

function imageEl(ctx: MdContext, asset: string, alias: string | undefined, key: string) {
  // ![[map.png|300]] or |300x200 sets the size, as in Obsidian
  const size = alias ? /^(\d+)(?:x(\d+))?$/.exec(alias.trim()) : null;
  return <img key={key} className="read-embed" src={ctx.vault.assetUrl(asset)} alt={size ? "" : alias ?? ""}
    width={size ? Number(size[1]) : undefined} height={size?.[2] ? Number(size[2]) : undefined} />;
}

function Dataview({ ctx, q }: { ctx: MdContext; q: string }) {
  const el = useRef<HTMLDivElement>(null);
  const { vault, note, onOpen, version } = ctx;
  useEffect(() => { el.current!.replaceChildren(renderDataview(vault, note, q, false, onOpen)); }, [vault, note, q, onOpen, version]);
  return <div ref={el} className="md-dataview" />;
}

// ---------------------------------------------------------------- inline

const INLINE = new RegExp([
  String.raw`(?<esc>\\[\\\x60*_{}\[\]()#+\-.!|~=%^])`,
  INLINE_WORD,
  String.raw`(?<wbang>!?)\[\[(?<wl>[^\]\n]+?)\]\]`,
  String.raw`!\[(?<imgAlt>[^\]\n]*)\]\((?<imgSrc>[^)\s]+)(?:\s+"[^"]*")?\)`,
  String.raw`\[(?<lText>[^\]\n]*)\]\((?<lHref>[^)\s]+)(?:\s+"[^"]*")?\)`,
  String.raw`\[\^(?<fn>[^\]\s]+)\]`,
  String.raw`\*\*(?<b1>[^*]+?)\*\*`,
  String.raw`__(?<b2>[^_]+?)__`,
  String.raw`~~(?<s>[^~]+?)~~`,
  String.raw`\*(?<i1>[^*\n]+?)\*`,
  String.raw`(?<![\p{L}\p{N}])_(?<i2>[^_\n]+?)_(?![\p{L}\p{N}])`,
  String.raw`\x60(?<code>[^\x60]+)\x60`,
  String.raw`==(?<mark>[^=]+?)==`,
  String.raw`%%(?<cmt>[\s\S]*?)%%`,
  String.raw`(?<tagPre>^|\s)#(?<tag>[\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)`,
  String.raw`(?<bid>\s\^[\w-]+$)`,
].join("|"), "gu");

/** Text with its single newlines as line breaks. */
function text(s: string, key: string): ReactNode[] {
  const parts = s.split("\n");
  return parts.flatMap((p, i) => (i ? [<br key={`${key}br${i}`} />, p] : [p])).filter((x) => x !== "");
}

/** Inline Markdown: wikilinks, embeds, links, images, footnote references, emphasis, code, highlights, tags. */
export function inline(src: string, ctx: MdContext, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = new RegExp(INLINE.source, INLINE.flags);
  let last = 0, k = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(...text(src.slice(last, m.index), `${keyBase}-t${k}`));
    const key = `${keyBase}-${k++}`;
    const g = m.groups!;
    if (g.esc !== undefined) out.push(g.esc.slice(1));
    else if (g.wText !== undefined) out.push(<InlineWord key={key} vault={ctx.vault} version={ctx.version} note={ctx.note} lang={g.wLang} at={g.wAt} text={g.wText} meaning={g.wSay} raw={m[0]} onOpen={ctx.onOpen} />);
    else if (g.wl !== undefined) out.push(wikilink(g.wl, g.wbang === "!", ctx, key));
    else if (g.imgSrc !== undefined) {
      const href = g.imgSrc;
      const asset = /^https?:/i.test(href) ? undefined : ctx.vault.resolveAsset(decodeURIComponent(href));
      if (asset) out.push(imageEl(ctx, asset, g.imgAlt, key));
      else if (/^https?:/i.test(href)) out.push(<img key={key} className="read-embed" src={href} alt={g.imgAlt} referrerPolicy="no-referrer" />);
      else out.push(<span key={key} className="link-missing">{g.imgAlt || href}</span>);
    } else if (g.lHref !== undefined) {
      const href = g.lHref;
      if (/^(https?|mailto):/i.test(href)) out.push(<a key={key} href={href} target="_blank" rel="noreferrer noopener">{inline(g.lText, ctx, key)}</a>);
      else {
        const p = ctx.vault.resolve(decodeURIComponent(href.split("#")[0]).replace(/\.md$/i, ""));
        out.push(p ? <button key={key} className="linkish" onClick={() => ctx.onOpen(p)}>{inline(g.lText, ctx, key)}</button> : <span key={key} className="link-missing">{g.lText}</span>);
      }
    } else if (g.fn !== undefined) {
      const n = ctx.fn?.get(g.fn);
      out.push(<sup key={key} className="fn-ref">{n
        ? <button className="linkish" onClick={(e) => (e.currentTarget.closest(".md-root")?.querySelector(`[data-fn="${CSS.escape(g.fn)}"]`) as HTMLElement | null)?.scrollIntoView({ block: "nearest" })}>{n}</button>
        : `[${g.fn}]`}</sup>);
    } else if ((g.b1 ?? g.b2) !== undefined) out.push(<b key={key}>{inline(g.b1 ?? g.b2, ctx, key)}</b>);
    else if (g.s !== undefined) out.push(<s key={key}>{inline(g.s, ctx, key)}</s>);
    else if ((g.i1 ?? g.i2) !== undefined) out.push(<i key={key}>{inline(g.i1 ?? g.i2, ctx, key)}</i>);
    else if (g.code !== undefined) out.push(<code key={key}>{g.code}</code>);
    else if (g.mark !== undefined) out.push(<mark key={key}>{inline(g.mark, ctx, key)}</mark>);
    else if (g.cmt !== undefined) { if (ctx.gm) out.push(<span key={key} className="md-comment inline">{g.cmt.trim()}</span>); }
    else if (g.tag !== undefined) { if (g.tagPre) out.push(g.tagPre); out.push(<span key={key} className="md-tag">#{g.tag}</span>); }
    // a block id (` ^id` at the end) isn't shown
    last = re.lastIndex;
  }
  if (last < src.length) out.push(...text(src.slice(last), `${keyBase}-t${k}`));
  return out;
}

/** A link's target with its heading, and its shown text. */
function linkParts(inner: string): { tp: string; alias?: string } {
  const l = splitLink(inner);
  return { tp: l.target + (l.heading !== undefined ? "#" + l.heading : ""), alias: l.display };
}

function wikilink(inner: string, embed: boolean, ctx: MdContext, key: string): ReactNode {
  const { tp, alias } = linkParts(inner);
  const target = tp.split("#")[0].trim();
  if (embed) {
    const a = ctx.vault.resolveAsset(target);
    if (a && IMAGE.test(a)) return imageEl(ctx, a, alias, key);
    return <span key={key} className="muted">{alias ?? target}</span>;
  }
  const label = alias?.trim() || tp.replace(/#\^?/g, " › ").replace(/^ › /, "").trim();
  if (!target) return <span key={key} className="md-heading-link">{label}</span>;   // [[#Heading]]: this note
  const p = ctx.vault.resolve(target);
  return p
    ? <button key={key} className="linkish" onClick={() => ctx.onOpen(p)} data-link={p} data-heading={tp.includes("#") ? tp.slice(tp.indexOf("#") + 1).trim() : undefined}>{label}</button>
    : <span key={key} className="link-missing" title="No note with this name yet" data-missing={target}>{label}</span>;
}

// ---------------------------------------------------------------- the root

interface MarkdownProps {
  text: string;
  ctx: MdContext;
  /** Tag each top-level block with its source lines (`data-line="3-5"`), for scroll sync and click to source. */
  lines?: boolean;
  /** The source line the cursor is on: its block is marked. */
  activeLine?: number;
  className?: string;
}

const MdBlock = memo(function MdBlock({ b, ctx, lines, active }: { b: Block; ctx: MdContext; lines: boolean; active: boolean }) {
  const el = renderBlock(b, ctx, "k");
  if (!lines) return <>{el}</>;
  return <div className={"md-block" + (active ? " active" : "")} data-line={`${b.start}-${b.end}`}>{el}</div>;
}, (a, b) => a.b.src === b.b.src && a.b.start === b.b.start && a.ctx === b.ctx && a.lines === b.lines && a.active === b.active);

/** A note body (or any Markdown) rendered, with footnotes gathered at the end. */
export function Markdown({ text: md, ctx, lines = false, activeLine, className }: MarkdownProps) {
  const parsed = useMemo(() => parseBlocks(md), [md]);
  const defs = parsed.filter((b): b is Extract<Block, { kind: "fndef" }> => b.kind === "fndef");
  const fnKey = defs.map((d) => d.id).join("\u0000");
  const full = useMemo<MdContext>(() => ({ ...ctx, fn: new Map(defs.map((d, i) => [d.id, i + 1])) }), [ctx, fnKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={"md-root" + (className ? " " + className : "")}>
      {parsed.map((b, i) => b.kind === "fndef" ? null
        : <MdBlock key={i} b={b} ctx={full} lines={lines} active={activeLine !== undefined && activeLine >= b.start && activeLine <= b.end} />)}
      {defs.length > 0 && (
        <section className="footnotes">
          <ol>{defs.map((d) => <li key={d.id} data-fn={d.id} data-line={lines ? `${d.start}-${d.end}` : undefined}
            className={lines ? "md-block" + (activeLine !== undefined && activeLine >= d.start && activeLine <= d.end ? " active" : "") : undefined}>{inline(d.text, full, "fn" + d.id)}</li>)}</ol>
        </section>
      )}
    </div>
  );
}
