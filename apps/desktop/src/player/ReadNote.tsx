/**
 * A note in reading view: what players see (in the player window, or the GM's preview). The
 * vault given is a player vault, so there's nothing secret to hide here; this only renders.
 * Markdown is turned into React elements (never HTML), so a note can't inject markup.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { splitNote, type Cursor, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { spanLabel } from "../timeui.ts";
import { renderDataview } from "../DataviewView.ts";

const HIDDEN_KEYS = new Set(["type", "coords", "space", "fc-date", "fc-end", "fc-start", "fc-calendar", "date-precision", "aliases", "tags", "icon", "image", "shape", "art", "scenario", "map-hidden", "bounds"]);

export function ReadNote({ vault, path, cursor, onOpen, onClose }: { vault: Vault; path: string; cursor: Cursor; onOpen: (p: string) => void; onClose?: () => void }) {
  const note = vault.get(path);
  if (!note) return <aside className="note-panel read"><div className="empty">Players don't know about this note.</div></aside>;
  // the title is in the header: drop a first heading that repeats it
  const body = splitNote(note.text).body.replace(/^\s*#\s+(.+)\n?/, (m, h: string) => (h.trim().toLowerCase() === note.title.toLowerCase() ? "" : m));
  const props = Object.keys(note.data).filter((k) => !k.includes("@") && !HIDDEN_KEYS.has(k))
    .map((k) => [k, vault.time.valueAt(note, k, cursor)] as const).filter(([, v]) => v !== undefined && v !== null && v !== "");
  const img = typeof note.data.image === "string" ? vault.resolveAsset(note.data.image) : undefined;
  return (
    <aside className="note-panel read" data-testid="read-note">
      <header className="note-head">
        <div>
          <h2>{note.title}</h2>
          <div className="note-meta">
            <span className="type-badge" style={{ background: colorOf(vault, note.type) }}>{note.type}</span>
            {vault.time.noteTime(note).dated && <span className="muted">{spanLabel(vault, note)}</span>}
          </div>
        </div>
        {onClose && <button onClick={onClose} aria-label="Close">×</button>}
      </header>
      {img && <img className="read-image" src={vault.assetUrl(img)} alt="" />}
      {props.length > 0 && (
        <dl className="read-props">
          {props.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{(Array.isArray(v) ? v : [v]).map((x, i) => <span key={i}>{i ? ", " : ""}{inline(String(x), vault, onOpen, k + i)}</span>)}</dd></div>)}
        </dl>
      )}
      <div className="read-body">{blocks(body, vault, note, onOpen)}</div>
    </aside>
  );
}

function Dataview({ vault, note, q, onOpen }: { vault: Vault; note: NoteRecord; q: string; onOpen: (p: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => { const box = el.current!; box.replaceChildren(renderDataview(vault, note, q, false, onOpen)); }, [vault, note, q, onOpen]);
  return <div ref={el} />;
}

/** Block-level Markdown: headings, lists, tasks, quotes, callouts, code, rules, paragraphs. */
export function blocks(md: string, vault: Vault, note: NoteRecord, onOpen: (p: string) => void): ReactNode[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  const key = () => "b" + k++;
  while (i < lines.length) {
    const ln = lines[i];
    if (!ln.trim()) { i++; continue; }
    const fence = /^(```|~~~)\s*(\S*)/.exec(ln);
    if (fence) {
      const lang = fence[2].toLowerCase();
      let j = i + 1; const code: string[] = [];
      while (j < lines.length && !lines[j].startsWith(fence[1])) code.push(lines[j++]);
      i = j + 1;
      if (lang === "dataview") out.push(<Dataview key={key()} vault={vault} note={note} q={code.join("\n")} onOpen={onOpen} />);
      else if (lang !== "dataviewjs") out.push(<pre key={key()}><code>{code.join("\n")}</code></pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(ln);
    if (h) { const H = `h${Math.min(6, h[1].length + 1)}` as "h2"; out.push(<H key={key()}>{inline(h[2], vault, onOpen, "h")}</H>); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(ln)) { out.push(<hr key={key()} />); i++; continue; }
    if (/^\s*>/.test(ln)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      const co = /^\[!(\w+)\][-+]?\s*(.*)$/.exec(q[0]);
      if (co) out.push(<div key={key()} className={"callout callout-" + co[1].toLowerCase()}><div className="callout-title">{co[2] ? inline(co[2], vault, onOpen, "ct") : co[1]}</div>{blocks(q.slice(1).join("\n"), vault, note, onOpen)}</div>);
      else out.push(<blockquote key={key()}>{blocks(q.join("\n"), vault, note, onOpen)}</blockquote>);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(ln)) {
      const ordered = /^\s*\d/.test(ln);
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        const t = lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, "");
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(t);
        items.push(<li key={items.length} className={task ? "task" : undefined}>{task && <input type="checkbox" checked={task[1] !== " "} readOnly />}{inline(task ? task[2] : t, vault, onOpen, "li" + items.length)}</li>);
      }
      out.push(ordered ? <ol key={key()}>{items}</ol> : <ul key={key()}>{items}</ul>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) { para.push(lines[i++]); }
    out.push(<p key={key()}>{inline(para.join(" "), vault, onOpen, "p")}</p>);
  }
  return out;
}

/** Inline Markdown: wikilinks, embeds, Markdown links, bold, italic, code. */
export function inline(text: string, vault: Vault, onOpen: (p: string) => void, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(!?)\[\[([^\]\n]+?)\]\]|\[([^\]\n]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\n]+)\*|_([^_\n]+)_|`([^`]+)`|==([^=]+)==/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = keyBase + "-" + k++;
    if (m[2] !== undefined) {
      const [tp, alias] = m[2].split("|");
      const target = tp.split("#")[0].trim();
      if (m[1]) {
        const a = vault.resolveAsset(target);
        if (a && /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(a)) out.push(<img key={key} className="read-embed" src={vault.assetUrl(a)} alt={alias ?? ""} />);
        else out.push(<span key={key} className="muted">{alias ?? target}</span>);
      } else {
        const p = vault.resolve(target);
        const label = alias?.trim() || tp.replace(/#/g, " › ").trim();
        out.push(p ? <button key={key} className="linkish" onClick={() => onOpen(p)}>{label}</button> : <span key={key} className="link-missing">{label}</span>);
      }
    } else if (m[3] !== undefined) {
      const href = m[4];
      if (/^https?:/i.test(href)) out.push(<a key={key} href={href} target="_blank" rel="noreferrer noopener">{m[3]}</a>);
      else {
        const p = vault.resolve(decodeURIComponent(href.split("#")[0]).replace(/\.md$/i, ""));
        out.push(p ? <button key={key} className="linkish" onClick={() => onOpen(p)}>{m[3]}</button> : <span key={key}>{m[3]}</span>);
      }
    } else if (m[5] ?? m[6]) out.push(<b key={key}>{inline(m[5] ?? m[6], vault, onOpen, key)}</b>);
    else if (m[7] ?? m[8]) out.push(<i key={key}>{inline(m[7] ?? m[8], vault, onOpen, key)}</i>);
    else if (m[9]) out.push(<code key={key}>{m[9]}</code>);
    else if (m[10]) out.push(<mark key={key}>{m[10]}</mark>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
