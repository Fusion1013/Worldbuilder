/**
 * The sidebar beside the Text view (TEXT-EDITOR.md §4.3): the minimap, the note's properties, its
 * outline, its links (backlinks with the lines that link, and unlinked mentions), and the note
 * panel's other sections folded below. The note's text isn't here: the Text view is the editor, so
 * the note has one editor at a time.
 */
import { useMemo, useState, type ReactNode } from "react";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import {
  applyChanges, linkMention, moveSection, sectionAt, sectionsOf, splitNote, unlinkedMentions,
  type Cursor, type Mention, type Mutation, type Vault,
} from "@worldbuilder/core";
import { PropertiesForm } from "../PropertiesForm.tsx";
import { NoteLinks } from "../NotePanel.tsx";
import { NoteRelations } from "../NoteRelations.tsx";

interface Props {
  vault: Vault;
  version: number;
  path: string | null;
  cursor: Cursor;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  mapSpace: string;
  onOpen: (path: string) => void;
  /** Make the note a broken link leads to. */
  onCreateLinked?: (target: string) => void;
  onSetProperty: (path: string, key: string, value: unknown) => void;
  onDeleteProperty: (path: string, key: string) => void;
  ranges?: string[];
  onRanges?: (paths: string[]) => void;
  /** The minimap, at the top (TEXT-EDITOR.md §7). */
  minimap?: ReactNode;
  /** The text as typed and the cursor's line, for the outline. */
  text?: string;
  line?: number;
  /** The editor, for the outline's jumps and section moves. */
  editor?: () => EditorView | null;
  /** The note panel's sections that aren't text (timeline, shape, players, battle). */
  sections?: ReactNode;
  /** Which sections are folded (remembered per vault). */
  folds?: Record<string, boolean>;
  onFolds?: (f: Record<string, boolean>) => void;
}

const DEFAULT_FOLDS: Record<string, boolean> = { properties: false, outline: false, relations: false, links: false, mentions: true, sections: true };

export function WriteSidebar(p: Props) {
  const note = p.path ? p.vault.get(p.path) : undefined;
  const folds = { ...DEFAULT_FOLDS, ...p.folds };
  const fold = (id: string, title: ReactNode, child: ReactNode) => (
    <section className={"ws-fold" + (folds[id] ? " folded" : "")} data-testid={"ws-" + id}>
      <h3 className="ws-fold-head">
        <button className="linkish" aria-expanded={!folds[id]} onClick={() => p.onFolds?.({ ...folds, [id]: !folds[id] })}>{folds[id] ? "▸" : "▾"} {title}</button>
      </h3>
      {!folds[id] && child}
    </section>
  );
  if (!note) return <aside className="note-panel write-sidebar">{p.minimap}<div className="empty">Pick a note in the list to see its properties.</div></aside>;
  const text = p.text ?? splitNote(note.text).body;
  return (
    <aside className="note-panel write-sidebar" data-testid="write-sidebar">
      {p.minimap}
      {fold("properties", "Properties",
        <PropertiesForm vault={p.vault} version={p.version} note={note} cursor={p.cursor} run={p.run} mapSpace={p.mapSpace} ranges={p.ranges} onRanges={p.onRanges} onOpen={p.onOpen} onCreate={p.onCreateLinked}
          onSet={(k, v) => p.onSetProperty(note.path, k, v)} onDelete={(k) => p.onDeleteProperty(note.path, k)} />)}
      {fold("outline", "Outline", <Outline text={text} line={p.line ?? 1} editor={p.editor} />)}
      {fold("relations", "Relations", <NoteRelations vault={p.vault} note={note} cursor={p.cursor} onOpen={p.onOpen} onCreate={p.onCreateLinked} />)}
      {fold("links", "Links", <NoteLinks vault={p.vault} note={note} onOpen={p.onOpen} onCreate={p.onCreateLinked} context />)}
      {fold("mentions", "Unlinked mentions", <Mentions vault={p.vault} version={p.version} path={note.path} run={p.run} onOpen={p.onOpen} />)}
      {p.sections && fold("sections", "Timeline, shape and players", p.sections)}
    </aside>
  );
}

// ---------------------------------------------------------------- outline

function Outline({ text, line, editor }: { text: string; line: number; editor?: () => EditorView | null }) {
  const secs = useMemo(() => sectionsOf(text), [text]);
  const current = useMemo(() => sectionAt(text, line)?.line, [text, line]);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | "end" | null>(null);
  if (!secs.length) return <div className="muted ws-empty">No headings yet. Start a line with # to add one.</div>;
  const view = () => editor?.() ?? null;
  const jump = (ln: number) => {
    const v = view();
    if (!v) return;
    const pos = v.state.doc.line(Math.min(ln, v.state.doc.lines)).from;
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 8 }) });
    v.focus();
  };
  const move = (from: number, before: number | null) => {
    const v = view();
    if (!v) return;
    const changes = moveSection(v.state.doc.toString(), from, before);
    if (!changes) return;
    v.dispatch({ changes: [...changes].sort((a, b) => a.from - b.from), userEvent: "move.section", annotations: isolateHistory.of("full") });
  };
  const done = () => { setDrag(null); setOver(null); };
  const min = Math.min(...secs.map((s) => s.level));
  return (
    <ol className="ws-outline" data-testid="ws-outline-list">
      {secs.map((s) => (
        <li key={s.line + ":" + s.text} className={(s.line === current ? "on" : "") + (over === s.line ? " drop" : "")} style={{ paddingLeft: (s.level - min) * 12 }}
          draggable onDragStart={(e) => { setDrag(s.line); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-wb-section", String(s.line)); }}
          onDragEnd={done}
          onDragOver={(e) => { if (drag !== null) { e.preventDefault(); setOver(s.line); } }}
          onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, s.line); done(); }}>
          <button className="linkish" onClick={() => jump(s.line)} title={`Line ${s.line}. Drag onto another heading to move this section (with what's under it) before it`}>{s.text}</button>
        </li>
      ))}
      <li className={"ws-outline-end" + (over === "end" ? " drop" : "")} hidden={drag === null}
        onDragOver={(e) => { e.preventDefault(); setOver("end"); }} onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, null); done(); }}>
        Move to the end
      </li>
    </ol>
  );
}

// ---------------------------------------------------------------- unlinked mentions

function Mentions({ vault, version, path, run, onOpen }: { vault: Vault; version: number; path: string; run: Props["run"]; onOpen: (p: string) => void }) {
  const ms = useMemo(() => unlinkedMentions(vault, path), [vault, path, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = vault.get(path)?.title ?? path;
  if (!ms.length) return <div className="muted ws-empty">No other note names {title} without linking it.</div>;
  const link = (m: Mention) => {
    const n = vault.get(m.path);
    if (!n) return;
    const body = splitNote(n.text).body;
    if (body.slice(m.from, m.to) !== m.matched) return;   // the note changed since: the list refreshes
    void run(`Link ${title} in ${n.title}`, [{ kind: "setBody", path: m.path, body: applyChanges(body, [linkMention(vault, m, path)]), baseBody: body }]);
  };
  const byNote = new Map<string, Mention[]>();
  for (const m of ms) byNote.set(m.path, [...(byNote.get(m.path) ?? []), m]);
  return (
    <div className="ws-mentions" data-testid="ws-mentions">
      {[...byNote].map(([p, list]) => (
        <div key={p} className="ws-mention-note">
          <button className="link" onClick={() => onOpen(p)}>{vault.get(p)?.title ?? p}</button>
          {list.map((m) => (
            <div key={m.from} className="ws-mention">
              <span className="ws-ctx">{highlight(m.text, m.matched)}</span>
              <button className="chip" onClick={() => link(m)} title={`Turn this into a link to ${title} (one undo step)`} data-testid="ws-link-mention">Link</button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function highlight(text: string, word: string): ReactNode {
  const i = text.toLowerCase().indexOf(word.toLowerCase());
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + word.length)}</mark>{text.slice(i + word.length)}</>;
}
