/**
 * The Text view (TEXT-EDITOR.md): the selected note's body in a split editor, the Markdown source
 * on the left and the formatted note on the right, kept in step while typing and scrolling.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { undoDepth, redoDepth } from "@codemirror/commands";
import {
  attachmentFolder, attachmentName, formatAt, Redactor, splitNote, stripForPlayers, taskLines, toggleTask, wordCount,
  type Lens, type Vault,
} from "@worldbuilder/core";
import { NOTE_DRAG_TYPE } from "../MapView.tsx";
import { NoteTitle, type RenameFn } from "../NoteTitle.tsx";
import { focusDim } from "./comfort.ts";
import { colorOf } from "../mapstyle.ts";
import { Markdown, type MdContext } from "../markdown/render.tsx";
import { saveLabel, useNoteEditor, type SaveFn } from "./useNoteEditor.ts";
import { syncPreviewToSource, syncSourceToPreview } from "./scrollsync.ts";
import { formatKeymap, pasteLinks } from "./formatting.ts";
import { insertEntries, slashMenu } from "./inserts.ts";
import { NO_FORMAT, Toolbar, type ToolbarState } from "./Toolbar.tsx";
import { linkAtPoint, linkCompletion, linkHealth, refreshLinks, type LinkEnv } from "./links.ts";
import { LinkCard, type CardAt } from "./LinkCard.tsx";
import { linkAt, type LinkIssue, type LinkSpan } from "@worldbuilder/core";
import { docOff, docOn, winOff, winOn } from "../workspace/windows.ts";

export type TextLayout = "split" | "source" | "preview";
export interface TextPrefs {
  layout: TextLayout; ratio: number; sync: boolean;
  /** The minimap (TEXT-EDITOR.md §7): follow the note to its map, its height, and whether it's open. */
  follow: boolean; miniHeight: number; miniOpen: boolean;
  /** Writing comfort (§8.10): keep the cursor line centred, the spellchecker, the text size in px. */
  typewriter: boolean; spellcheck: boolean; fontSize: number;
  /** The sidebar's folded sections. */
  folds?: Record<string, boolean>;
}
export const DEFAULT_TEXT_PREFS: TextPrefs = {
  layout: "split", ratio: 0.5, sync: true, follow: true, miniHeight: 220, miniOpen: true, typewriter: false, spellcheck: true, fontSize: 14,
};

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
  onRename?: RenameFn;
  prefs: TextPrefs;
  onPrefs: (p: TextPrefs) => void;
  /** The time cursor's date in the vault's calendar, for the World date insert (null: no cursor). */
  worldDate: string | null;
  /** Create a note a link names; `done` runs when the dialog closes, to give the editor focus back. */
  onCreateNote: (name: string, done: () => void) => void;
  /** What's being written, for the minimap: the text as typed, and the note whose link is under the cursor or the mouse. */
  onWriting?: (w: { text: string; link: string | null; line: number }) => void;
  /** The editor, so the minimap can write links into it. */
  onEditor?: (v: EditorView | null) => void;
  /** The map space shown (by the minimap): link completion ranks its places higher. */
  mapSpace?: string;
  /** The player lens and its label, for the player preview (§8.5). */
  lens?: Lens;
  lensLabel?: string;
  /** Messages for the status bar (image paste). */
  onStatus?: (text: string, kind?: "error") => void;
  /** Ctrl+click on a link: open it in a new tab. */
  onOpenTab?: (path: string) => void;
  /** The tab strip, above the note (§8.9). */
  tabStrip?: ReactNode;
  /** Focus mode: everything but the editor hidden, and the other paragraphs dimmed. */
  focus?: boolean;
  onFocus?: (on: boolean) => void;
}

/** Notes opened in the Text view this session, newest first (for ranking link completions). */
const recent: string[] = [];
/** Where each note was left (cursor and scroll), so a tab comes back as it was. */
const places = new Map<string, { anchor: number; head: number; top: number }>();
/** A note was renamed or moved: its place in the text goes with it. */
export function movePlace(from: string, to: string) {
  const at = places.get(from), i = recent.indexOf(from);
  if (at) { places.set(to, at); places.delete(from); }
  if (i >= 0) recent[i] = to;
}
const HOVER_DELAY = 400;
type Card = CardAt & { span?: LinkSpan; key: string };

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
    winOn("keydown", onKey, true);
    return () => winOff("keydown", onKey, true);
  }, []);

  const note = p.path ? p.vault.get(p.path) : undefined;
  if (!p.path || !note) {
    return (
      <div className="text-view" data-testid="text-view">
        {p.tabStrip}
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
  useEffect(() => {
    setText(body); setLine(1);
    const i = recent.indexOf(p.path);
    if (i >= 0) recent.splice(i, 1);
    recent.unshift(p.path);
    recent.length = Math.min(recent.length, 20);
  }, [p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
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

  // ---- links: completion, health underlines and the hover card
  const refocus = useCallback(() => setTimeout(() => ed.view.current?.focus(), 0), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const createNote = useRef(p.onCreateNote);
  createNote.current = p.onCreateNote;
  const linkEnv = useRef<LinkEnv>(null!);
  linkEnv.current = { vault, path: p.path, recent: recent.slice(1), space: p.mapSpace, onCreate: (name) => createNote.current(name, refocus) };
  const health = useRef(linkHealth(() => linkEnv.current)).current;
  const [card, setCard] = useState<Card | null>(null);
  // the minimap pulses the place whose link is under the cursor, or under the mouse
  const [cursorLink, setCursorLink] = useState<string | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const cardRef = useRef<Card | null>(null);
  cardRef.current = card;
  const timers = useRef<{ show?: ReturnType<typeof setTimeout>; hide?: ReturnType<typeof setTimeout> }>({});
  const want = useCallback((next: Card | null) => {
    const t = timers.current;
    if (next && cardRef.current?.key === next.key) { clearTimeout(t.hide); t.hide = undefined; return; }
    clearTimeout(t.show); t.show = undefined;
    if (next) { t.show = setTimeout(() => { clearTimeout(t.hide); setCard(next); }, HOVER_DELAY); return; }
    if (!t.hide && cardRef.current) t.hide = setTimeout(() => { t.hide = undefined; setCard(null); }, 250);
  }, []);
  useEffect(() => () => { clearTimeout(timers.current.show); clearTimeout(timers.current.hide); }, []);
  useEffect(() => { setCard(null); }, [p.path]);

  // ---- writing comfort: reconfigured in place when the settings change
  const comp = useRef({ spell: new Compartment(), type: new Compartment(), dim: new Compartment() }).current;
  const spellExt = (on: boolean) => EditorView.contentAttributes.of({ spellcheck: on ? "true" : "false" });
  // room under the text, so the last lines can come up to the middle too
  const typeExt = (on: boolean) => (on ? [EditorView.theme({ ".cm-content": { paddingBottom: "45vh" } }), EditorState.transactionExtender.of((tr) => (tr.selection && tr.isUserEvent("select") || tr.docChanged
    ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: "center" }) } : null))] : []);
  const dimExt = (on: boolean) => (on ? focusDim : []);
  const [selWords, setSelWords] = useState(0);
  const setSize = (d: number) => {
    const cur = prefsRef.current;
    onPrefsRef.current({ ...cur, fontSize: Math.max(10, Math.min(28, cur.fontSize + d)) });
  };
  const prefsRef = useRef(p.prefs);
  prefsRef.current = p.prefs;
  const onPrefsRef = useRef(p.onPrefs);
  onPrefsRef.current = p.onPrefs;
  const focusRef = useRef(p.focus);
  focusRef.current = p.focus;

  // ---- images pasted or dropped into the source, and notes dropped from the list
  const statusRef = useRef(p.onStatus);
  statusRef.current = p.onStatus;
  const attachSetting = useRef<string | undefined | null>(null);
  const putImages = async (view: EditorView, files: File[], pos: number) => {
    const v = linkEnv.current.vault, path = linkEnv.current.path;
    const n = v.get(path);
    if (!n) return;
    if (attachSetting.current === null) {
      // Obsidian's attachment folder, if the vault says
      try { const f = await v.fs.read(".obsidian/app.json"); attachSetting.current = f && "text" in f && f.text ? JSON.parse(f.text).attachmentFolderPath : undefined; }
      catch { attachSetting.current = undefined; }
    }
    const folder = attachmentFolder(attachSetting.current ?? undefined, path);
    const made: string[] = [];
    for (const file of files) {
      const ext = (/\.(\w+)$/.exec(file.name)?.[1] ?? file.type.split("/")[1] ?? "png").toLowerCase().replace("jpeg", "jpg");
      const name = attachmentName((q) => v.assetMtime.has(q) || !!v.get(q) || made.includes(q), folder, n.title, ext);
      const err = await v.writeAsset(name, new Uint8Array(await file.arrayBuffer()));
      if (err) { statusRef.current?.(`Couldn't save ${name}: ${err}`, "error"); continue; }
      made.push(name);
    }
    if (!made.length) return;
    const text = made.map((m) => `![[${m.split("/").pop()}]]`).join("\n");
    view.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.paste" });
    statusRef.current?.(made.length === 1 ? `Saved ${made[0]}` : `Saved ${made.length} images in ${folder || "the vault's root"}`);
  };
  const imagesOf = (dt: DataTransfer | null) => [...(dt?.files ?? [])].filter((f) => f.type.startsWith("image/"));

  const ed = useNoteEditor({
    path: p.path, body, onSave: p.onSaveBody, onChange,
    extensions: () => [
      comp.spell.of(spellExt(prefsRef.current.spellcheck)), comp.type.of(typeExt(prefsRef.current.typewriter)), comp.dim.of(dimExt(!!focusRef.current)),
      keymap.of([
        { key: "Mod-=", run: () => { setSize(1); return true; } }, { key: "Mod-+", run: () => { setSize(1); return true; } },
        { key: "Mod--", run: () => { setSize(-1); return true; } },
      ]),
      formatKeymap(), basicSetup, markdown(), EditorView.lineWrapping, pasteLinks, slashMenu(entries),
      linkCompletion(() => linkEnv.current), health,
      EditorView.domEventHandlers({
        mousemove: (e, view) => {
          const hit = linkAtPoint(view, e.clientX, e.clientY, linkEnv.current.vault, health);
          setHoverLink(hit?.path ?? null);
          // problems show on a plain hover; previews need Ctrl, so typing isn't interrupted
          const fix = hit?.issue && hit.issue.kind !== "leak";
          if (!hit || !(fix || e.ctrlKey || e.metaKey)) { want(null); return; }
          want({ key: `s${hit.span.from}-${hit.span.to}`, rect: hit.rect, target: hit.span.target, heading: hit.span.heading, path: hit.path, issue: hit.issue, span: hit.span });
        },
        mouseleave: () => { want(null); setHoverLink(null); },
        // Ctrl+click a link: open it in a new tab
        mousedown: (e, view) => {
          if (!(e.ctrlKey || e.metaKey) || e.button !== 0 || !openTab.current) return false;
          const hit = linkAtPoint(view, e.clientX, e.clientY, linkEnv.current.vault, health);
          if (!hit?.path) return false;
          e.preventDefault();
          openTab.current(hit.path);
          return true;
        },
        paste: (e, view) => {
          const imgs = imagesOf(e.clipboardData);
          if (!imgs.length) return false;
          e.preventDefault();
          void putImages(view, imgs, view.state.selection.main.head);
          return true;
        },
        drop: (e, view) => {
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
          const note = e.dataTransfer?.getData(NOTE_DRAG_TYPE);
          if (note) {
            const v = linkEnv.current.vault;
            const t = v.get(note);
            if (!t) return false;
            e.preventDefault();
            const text = `[[${t.title}]]`;
            view.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.drop" });
            view.focus();
            return true;
          }
          const imgs = imagesOf(e.dataTransfer);
          if (!imgs.length) return false;
          e.preventDefault();
          void putImages(view, imgs, pos);
          return true;
        },
        dragover: (e) => { if (e.dataTransfer?.types.includes(NOTE_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "link"; return true; } return false; },
      }),
      EditorView.contentAttributes.of({ "aria-label": "Note text" }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && cardRef.current) setCard(null);
        if (!u.selectionSet && !u.docChanged) return;
        const sel = u.state.selection.main;
        places.set(linkEnv.current.path, { anchor: sel.anchor, head: sel.head, top: u.view.scrollDOM.scrollTop });
        setSelWords(sel.empty ? 0 : wordCount(u.state.sliceDoc(sel.from, sel.to)));
        const head = sel.head;
        const ln = u.state.doc.lineAt(head);
        setLine(ln.number);
        const at = linkAt(ln.text, head - ln.from);
        setCursorLink(at?.target ? linkEnv.current.vault.resolve(at.target) ?? null : null);
        const f: ToolbarState = { ...formatAt(u.state.doc.toString(), head), undo: undoDepth(u.state), redo: redoDepth(u.state) };
        const k = JSON.stringify(f);
        if (k !== fmtKey.current) { fmtKey.current = k; setFmt(f); }
      }),
    ],
  });

  // back where the note was left
  useEffect(() => {
    const v = ed.view.current, pl = places.get(p.path);
    if (!v || !pl) return;
    const len = v.state.doc.length;
    v.dispatch({ selection: { anchor: Math.min(pl.anchor, len), head: Math.min(pl.head, len) } });
    const top = pl.top;
    requestAnimationFrame(() => { v.scrollDOM.scrollTop = top; });
  }, [p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const v = ed.view.current;
    if (!v) return;
    const onScroll = () => { const q = places.get(p.path) ?? { anchor: 0, head: 0, top: 0 }; q.top = v.scrollDOM.scrollTop; places.set(p.path, q); };
    v.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    return () => v.scrollDOM.removeEventListener("scroll", onScroll);
  }, [p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const openTab = useRef(p.onOpenTab);
  openTab.current = p.onOpenTab;
  useEffect(() => { ed.view.current?.dispatch({ effects: comp.spell.reconfigure(spellExt(p.prefs.spellcheck)) }); }, [p.prefs.spellcheck]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ed.view.current?.dispatch({ effects: comp.type.reconfigure(typeExt(p.prefs.typewriter)) }); }, [p.prefs.typewriter]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ed.view.current?.dispatch({ effects: comp.dim.reconfigure(dimExt(!!p.focus)) }); }, [p.focus]);   // eslint-disable-line react-hooks/exhaustive-deps

  // tell App what's being written (for the minimap), and give it the editor
  const onWriting = useRef(p.onWriting);
  onWriting.current = p.onWriting;
  const pulse = hoverLink ?? cursorLink;
  useEffect(() => { onWriting.current?.({ text, link: pulse, line }); }, [text, pulse, line]);
  const onEditor = useRef(p.onEditor);
  onEditor.current = p.onEditor;
  useEffect(() => {
    onEditor.current?.(ed.view.current);
    return () => onEditor.current?.(null);
  }, [p.path]);   // eslint-disable-line react-hooks/exhaustive-deps

  // a note was created or renamed: links may resolve now
  useEffect(() => { ed.view.current?.dispatch({ effects: refreshLinks.of(null) }); }, [p.version]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the card's fix for a shared title: point the link at the chosen note
  const retarget = (target: string) => {
    const c = cardRef.current, v = ed.view.current;
    if (!c?.span || !v) return;
    const s = c.span;
    const text = `${s.embed ? "!" : ""}[[${target}${s.heading ? "#" + s.heading : ""}${s.display !== undefined ? "|" + s.display : ""}]]`;
    v.dispatch({ changes: { from: s.from, to: s.to, insert: text }, userEvent: "input.link" });
    setCard(null);
    v.focus();
  };
  // the preview: hovering a link shows the card too
  const previewHover = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-link], [data-missing]");
    setHoverLink(el?.dataset.link ?? null);
    if (!el) { want(null); return; }
    const r = el.getBoundingClientRect();
    const missing = el.dataset.missing;
    const issue = missing !== undefined ? ({ kind: "missing", from: 0, to: 0, target: missing, embed: false, secret: false } as LinkIssue) : undefined;
    want({ key: "p" + (el.dataset.link ?? missing) + (el.dataset.heading ?? ""), rect: { left: r.left, top: r.top, bottom: r.bottom }, target: missing ?? "", path: el.dataset.link, heading: el.dataset.heading, issue });
  };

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
      winOff("pointermove", move);
      winOff("pointerup", up);
      setDragRatio(null);
      p.onPrefs({ ...p.prefs, ratio: last });
    };
    winOn("pointermove", move);
    winOn("pointerup", up);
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
    // a task's box: tick it in the source
    if (!select && !players && t instanceof HTMLInputElement && t.type === "checkbox" && t.closest("li.task")) {
      e.preventDefault();
      const blk = t.closest<HTMLElement>("[data-line]"), v = ed.view.current;
      if (!blk || !v) return;
      const [a, b] = blk.dataset.line!.split("-").map(Number);
      const boxes = [...blk.querySelectorAll("li.task > input[type=checkbox]")];
      const doc = v.state.doc.toString();
      const ln = taskLines(doc, a, b)[boxes.indexOf(t)];
      const ch = ln ? toggleTask(doc, ln) : null;
      if (ch) v.dispatch({ changes: ch, userEvent: "input.task" });
      return;
    }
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

  // ---- the player preview (§8.5): the text being typed, as players would see it under the lens
  const [players, setPlayers] = useState(false);
  const lens = p.lens ?? {};
  const redactor = useMemo(() => (players ? new Redactor(vault, lens) : null), [players, vault, p.version, JSON.stringify(lens)]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (redactor ? stripForPlayers(vault, p.path, text, lens, redactor) : null), [redactor, text, p.path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const ctx = useMemo<MdContext>(() => ({ vault, note, onOpen: p.onOpen, gm: !players, version: p.version }), [vault, note, p.onOpen, p.version, players]);
  const words = useMemo(() => wordCount(text), [text]);
  const secret = vault.isSecret(note);

  const srcStyle = layout === "split" ? { flexBasis: `${shownRatio * 100}%` } : undefined;
  return (
    <div className={"text-view" + (p.focus ? " focus" : "")} data-testid="text-view">
      {p.tabStrip}
      <header className="tv-head">
        <div className="tv-title">
          <NoteTitle key={note.path} path={note.path} title={note.title} onRename={p.onRename} />
          <div className="note-meta">
            <span className="type-badge" style={{ background: colorOf(vault, note.type) }}>{note.type}</span>
            {secret && <span className="gm big" title="GM-only: kept out of player views and exports">GM only</span>}
            <span className="path">{note.path}</span>
          </div>
        </div>
        <div className="tv-actions">
          <span className="editor-state" data-state={ed.state} data-testid="tv-save-state">{saveLabel(ed.state)}</span>
          <span className="muted" data-testid="tv-words">{selWords ? `${selWords.toLocaleString()} of ` : ""}{words.toLocaleString()} word{words === 1 ? "" : "s"}</span>
          <div className="seg" role="group" aria-label="Editor layout">
            {LAYOUTS.map(([k, label, title]) => (
              <button key={k} className={layout === k ? "on" : ""} aria-pressed={layout === k} title={`${title} (Ctrl+E cycles)`} data-testid={"tv-layout-" + k}
                onClick={() => p.onPrefs({ ...p.prefs, layout: k })}>{label}</button>
            ))}
          </div>
          <button className={"icon" + (players ? " on" : "")} aria-pressed={players} onClick={() => setPlayers(!players)} disabled={layout === "source"}
            title={`Preview as players see this note (${p.lensLabel ?? "now"}): unrevealed secrets, comments and links to hidden notes left out`} data-testid="tv-players">👁</button>
          <ComfortMenu prefs={p.prefs} onPrefs={p.onPrefs} focus={!!p.focus} onFocus={p.onFocus} />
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
      <div ref={box} className={`tv-split layout-${layout}` + (stacked ? " stacked" : "")} style={{ ["--tv-font" as string]: p.prefs.fontSize + "px" }}>
        <div className="tv-source" style={srcStyle} hidden={layout === "preview"}>
          <div ref={ed.host} className="tv-cm" data-testid="tv-source" />
        </div>
        {layout === "split" && <div className="tv-divider" role="separator" aria-orientation={stacked ? "horizontal" : "vertical"} onPointerDown={startDrag} title="Drag to resize" />}
        <div ref={preview} className="tv-preview" hidden={layout === "source"} data-testid="tv-preview"
          onClickCapture={(e) => {
            // Ctrl+click a link in the preview: a new tab
            const el = (e.target as HTMLElement).closest<HTMLElement>("[data-link]");
            if (el?.dataset.link && (e.ctrlKey || e.metaKey) && p.onOpenTab) { e.preventDefault(); e.stopPropagation(); p.onOpenTab(el.dataset.link); }
          }}
          onClick={(e) => toSource(e, false)} onDoubleClick={(e) => toSource(e, true)} onMouseOver={previewHover} onMouseLeave={() => { want(null); setHoverLink(null); }}>
          {shown && (
            <div className="banner preview slim tv-players-banner" data-testid="tv-players-banner">
              Previewing as players ({p.lensLabel ?? "now"}){shown.hidden ? "." : `: ${shown.secrets} secret block${shown.secrets === 1 ? "" : "s"} and ${shown.comments} comment${shown.comments === 1 ? "" : "s"} left out.`}
            </div>
          )}
          {shown?.hidden
            ? <div className="tv-empty"><p>Players don't know about this note.</p></div>
            : <Markdown text={shown ? shown.body : text} ctx={ctx} lines={!shown} activeLine={layout === "split" && !shown ? line : undefined} className="md-preview" />}
        </div>
      </div>
      {card && (
        <LinkCard vault={vault} version={p.version} card={card}
          onOpen={(path) => { setCard(null); p.onOpen(path); }}
          onOpenTab={p.onOpenTab ? (path) => { setCard(null); p.onOpenTab!(path); } : undefined}
          onCreate={(name) => { setCard(null); p.onCreateNote(name, refocus); }}
          onRetarget={card.span ? retarget : undefined}
          onEnter={() => want(cardRef.current)} onLeave={() => want(null)} />
      )}
    </div>
  );
}

/** The ⚙ menu: focus mode, typewriter scrolling, spellcheck and text size. */
function ComfortMenu({ prefs, onPrefs, focus, onFocus }: { prefs: TextPrefs; onPrefs: (p: TextPrefs) => void; focus: boolean; onFocus?: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    docOn("mousedown", close);
    return () => docOff("mousedown", close);
  }, [open]);
  return (
    <div className="tv-comfort" ref={ref}>
      <button className={"icon" + (open ? " on" : "")} onClick={() => setOpen(!open)} title="Writing settings" aria-expanded={open} data-testid="tv-comfort">Aa</button>
      {open && (
        <div className="popover tv-comfort-menu" role="menu">
          {onFocus && <label><input type="checkbox" checked={focus} onChange={(e) => { onFocus(e.target.checked); setOpen(false); }} data-testid="tv-focus" /> Focus mode <span className="muted">F11</span></label>}
          <label><input type="checkbox" checked={prefs.typewriter} onChange={(e) => onPrefs({ ...prefs, typewriter: e.target.checked })} data-testid="tv-typewriter" /> Typewriter scrolling</label>
          <label><input type="checkbox" checked={prefs.spellcheck} onChange={(e) => onPrefs({ ...prefs, spellcheck: e.target.checked })} data-testid="tv-spell" /> Check spelling</label>
          <div className="tv-size">Text size
            <button className="icon" onClick={() => onPrefs({ ...prefs, fontSize: Math.max(10, prefs.fontSize - 1) })} title="Smaller (Ctrl+-)">−</button>
            <span data-testid="tv-size">{prefs.fontSize}px</span>
            <button className="icon" onClick={() => onPrefs({ ...prefs, fontSize: Math.min(28, prefs.fontSize + 1) })} title="Bigger (Ctrl+=)">+</button>
          </div>
        </div>
      )}
    </div>
  );
}
