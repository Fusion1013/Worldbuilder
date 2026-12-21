/**
 * The Text view (TEXT-EDITOR.md): the selected note's body in a split editor, the Markdown source
 * on the left and the formatted note on the right, kept in step while typing and scrolling.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { undoDepth, redoDepth } from "@codemirror/commands";
import { formatAt, splitNote, wordCount, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { Markdown, type MdContext } from "../markdown/render.tsx";
import { saveLabel, useNoteEditor, type SaveFn } from "./useNoteEditor.ts";
import { syncPreviewToSource, syncSourceToPreview } from "./scrollsync.ts";
import { formatKeymap, pasteLinks } from "./formatting.ts";
import { insertEntries, slashMenu } from "./inserts.ts";
import { NO_FORMAT, Toolbar, type ToolbarState } from "./Toolbar.tsx";

export type TextLayout = "split" | "source" | "preview";
export interface TextPrefs { layout: TextLayout; ratio: number; sync: boolean }
export const DEFAULT_TEXT_PREFS: TextPrefs = { layout: "split", ratio: 0.5, sync: true };

interface Props {
  vault: Vault;
  version: number;
  path: string | null;
  onOpen: (path: string) => void;
  onSaveBody: SaveFn;
  onNewNote: () => void;
  onGoTo: () => void;
  onShowOnMap: (path: string) => void;
  onTrash: (path: string) => void;
  prefs: TextPrefs;
  onPrefs: (p: TextPrefs) => void;
  /** The time cursor's date in the vault's calendar, for the World date insert (null: no cursor). */
  worldDate: string | null;
}

const LAYOUTS: [TextLayout, string, string][] = [
  ["source", "Source", "Only the Markdown source"],
  ["split", "Split", "Source and preview side by side"],
  ["preview", "Preview", "Only the formatted note"],
];
const PREVIEW_DELAY = 150;
/** Below this width the split stacks source above preview. */
const STACK_WIDTH = 640;

export function TextView(p: Props) {
  // Ctrl+E cycles the layout, as in Obsidian
  const prefsRef = useRef(p.prefs);
  prefsRef.current = p.prefs;
  const onPrefs = useRef(p.onPrefs);
  onPrefs.current = p.onPrefs;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "e") return;
      e.preventDefault();
      const order: TextLayout[] = ["split", "source", "preview"];
      const cur = prefsRef.current;
      onPrefs.current({ ...cur, layout: order[(order.indexOf(cur.layout) + 1) % order.length] });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const note = p.path ? p.vault.get(p.path) : undefined;
  if (!p.path || !note) {
    return (
      <div className="text-view" data-testid="text-view">
        <div className="tv-empty">
          {p.path ? <p>This note isn't in the vault any more. It was deleted, renamed or undone.</p> : <p>Pick a note in the list to write in it.</p>}
          <div className="tv-empty-actions">
            <button className="primary" onClick={p.onNewNote}>New note…</button>
            <button onClick={p.onGoTo}>Go to a note… <span className="muted">Ctrl+O</span></button>
          </div>
        </div>
      </div>
    );
  }
  return <NoteWriter {...p} path={p.path} />;
}

function NoteWriter(p: Props & { path: string }) {
  const { vault } = p;
  const note = vault.get(p.path)!;
  const body = splitNote(note.text).body;

  // the preview follows the editor's text, saved or not
  const [text, setText] = useState(body);
  const [line, setLine] = useState(1);
  const textTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setText(body); setLine(1); }, [p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (textTimer.current) clearTimeout(textTimer.current); }, []);
  const onChange = useCallback((t: string) => {
    if (textTimer.current) clearTimeout(textTimer.current);
    textTimer.current = setTimeout(() => setText(t), PREVIEW_DELAY);
  }, []);

  // the toolbar's pressed buttons follow the cursor
  const [fmt, setFmt] = useState<ToolbarState>(NO_FORMAT);
  const fmtKey = useRef("");
  // the insert menu's entries, read fresh each time a menu opens
  const env = useRef({ vault, path: p.path, worldDate: p.worldDate });
  env.current = { vault, path: p.path, worldDate: p.worldDate };
  const entries = useCallback(() => insertEntries(env.current), []);

  const ed = useNoteEditor({
    path: p.path, body, onSave: p.onSaveBody, onChange,
    extensions: () => [
      formatKeymap(), basicSetup, markdown(), EditorView.lineWrapping, pasteLinks, slashMenu(entries),
      EditorView.contentAttributes.of({ spellcheck: "true", "aria-label": "Note text" }),
      EditorView.updateListener.of((u) => {
        if (!u.selectionSet && !u.docChanged) return;
        const head = u.state.selection.main.head;
        setLine(u.state.doc.lineAt(head).number);
        const f: ToolbarState = { ...formatAt(u.state.doc.toString(), head), undo: undoDepth(u.state), redo: redoDepth(u.state) };
        const k = JSON.stringify(f);
        if (k !== fmtKey.current) { fmtKey.current = k; setFmt(f); }
      }),
    ],
  });

  // ---- layout: the split ratio, and stacking when narrow
  const box = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStacked(el.clientWidth < STACK_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { layout, ratio, sync } = p.prefs;
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const shownRatio = dragRatio ?? ratio;
  const startDrag = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    let last = ratio;
    const move = (ev: PointerEvent) => { last = Math.max(0.2, Math.min(0.8, stacked ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width)); setDragRatio(last); };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragRatio(null);
      p.onPrefs({ ...p.prefs, ratio: last });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ---- scroll sync: the pane the user is working in drives the other
  const preview = useRef<HTMLDivElement>(null);
  const driver = useRef<"source" | "preview" | null>(null);
  const syncRef = useRef(sync && layout === "split");
  syncRef.current = sync && layout === "split";
  useEffect(() => {
    const v = ed.view.current, pv = preview.current;
    if (!v || !pv) return;
    const src = v.scrollDOM;
    const drive = (who: "source" | "preview") => () => { driver.current = who; };
    const bySource = drive("source"), byPreview = drive("preview");
    const onSrc = () => { if (driver.current === "source" && syncRef.current) syncPreviewToSource(v, pv); };
    const onPv = () => { if (driver.current === "preview" && syncRef.current) syncSourceToPreview(v, pv); };
    const evs = ["pointerenter", "pointerdown", "wheel", "focusin", "keydown"] as const;
    for (const ev of evs) { v.dom.addEventListener(ev, bySource, { passive: true }); pv.addEventListener(ev, byPreview, { passive: true }); }
    src.addEventListener("scroll", onSrc, { passive: true });
    pv.addEventListener("scroll", onPv, { passive: true });
    return () => {
      for (const ev of evs) { v.dom.removeEventListener(ev, bySource); pv.removeEventListener(ev, byPreview); }
      src.removeEventListener("scroll", onSrc);
      pv.removeEventListener("scroll", onPv);
    };
  }, [p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the preview re-rendered (typing, images loading): keep it level with the source
  useEffect(() => {
    const v = ed.view.current, pv = preview.current;
    if (v && pv && syncRef.current && driver.current !== "preview") syncPreviewToSource(v, pv);
  }, [text]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- click to source: a block in the preview puts the cursor on it (double-click selects it)
  const toSource = (e: React.MouseEvent, select: boolean) => {
    const t = e.target as HTMLElement;
    if (t.closest("a, button, input, summary, .md-dataview, img")) return;
    if (select && window.getSelection()?.toString()) window.getSelection()?.removeAllRanges();
    const el = t.closest<HTMLElement>("[data-line]");
    const v = ed.view.current;
    if (!el || !v) return;
    const [a, b] = el.dataset.line!.split("-").map(Number);
    const doc = v.state.doc;
    const from = doc.line(Math.min(a, doc.lines)).from, to = doc.line(Math.min(b, doc.lines)).to;
    v.dispatch({ selection: select ? { anchor: from, head: to } : { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
    if (layout !== "preview") v.focus();
  };

  const ctx = useMemo<MdContext>(() => ({ vault, note, onOpen: p.onOpen, gm: true, version: p.version }), [vault, note, p.onOpen, p.version]);
  const words = useMemo(() => wordCount(text), [text]);
  const secret = vault.isSecret(note);

  const srcStyle = layout === "split" ? { flexBasis: `${shownRatio * 100}%` } : undefined;
  return (
    <div className="text-view" data-testid="text-view">
      <header className="tv-head">
        <div className="tv-title">
          <h2>{note.title}</h2>
          <div className="note-meta">
            <span className="type-badge" style={{ background: colorOf(vault, note.type) }}>{note.type}</span>
            {secret && <span className="gm big" title="GM-only: kept out of player views and exports">GM only</span>}
            <span className="path">{note.path}</span>
          </div>
        </div>
        <div className="tv-actions">
          <span className="editor-state" data-state={ed.state} data-testid="tv-save-state">{saveLabel(ed.state)}</span>
          <span className="muted" data-testid="tv-words">{words.toLocaleString()} word{words === 1 ? "" : "s"}</span>
          <div className="seg" role="group" aria-label="Editor layout">
            {LAYOUTS.map(([k, label, title]) => (
              <button key={k} className={layout === k ? "on" : ""} aria-pressed={layout === k} title={`${title} (Ctrl+E cycles)`} data-testid={"tv-layout-" + k}
                onClick={() => p.onPrefs({ ...p.prefs, layout: k })}>{label}</button>
            ))}
          </div>
          <label className="opt" title="Scroll the source and preview together">
            <input type="checkbox" checked={sync} onChange={(e) => p.onPrefs({ ...p.prefs, sync: e.target.checked })} disabled={layout !== "split"} /> Sync scroll
          </label>
          {(note.place || vault.shapeAt(note, null)) && <button onClick={() => p.onShowOnMap(note.path)}>Show on map</button>}
          <button className="danger" onClick={() => p.onTrash(note.path)} title="Moves the file to the vault's .trash folder">Delete</button>
        </div>
      </header>
      {ed.conflict !== null && (
        <div className="banner warn slim" role="alert">
          This note was changed in another app while you were typing.
          <button onClick={() => void ed.keepMine()}>Keep my text</button>
          <button onClick={ed.takeTheirs}>Use the other version</button>
        </div>
      )}
      {layout !== "preview" && <Toolbar view={() => ed.view.current} state={fmt} entries={entries} />}
      <div ref={box} className={`tv-split layout-${layout}` + (stacked ? " stacked" : "")}>
        <div className="tv-source" style={srcStyle} hidden={layout === "preview"}>
          <div ref={ed.host} className="tv-cm" data-testid="tv-source" />
        </div>
        {layout === "split" && <div className="tv-divider" role="separator" aria-orientation={stacked ? "horizontal" : "vertical"} onPointerDown={startDrag} title="Drag to resize" />}
        <div ref={preview} className="tv-preview" hidden={layout === "source"} data-testid="tv-preview"
          onClick={(e) => toSource(e, false)} onDoubleClick={(e) => toSource(e, true)}>
          <Markdown text={text} ctx={ctx} lines activeLine={layout === "split" ? line : undefined} className="md-preview" />
        </div>
      </div>
    </div>
  );
}
