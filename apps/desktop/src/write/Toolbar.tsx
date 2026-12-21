/**
 * The Text view's toolbar (TEXT-EDITOR.md §5.1): buttons run the same commands as the keymap and
 * show as pressed when the cursor is in that formatting. Groups that don't fit fold into ⋯, which
 * opens the insert menu, since every command is there too.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { insertExternalLink, insertRule, insertTable, toggleWikiLink, wrapCodeBlock, type LineFormat } from "@worldbuilder/core";
import { block, inline, runFormat, type Transform } from "./formatting.ts";
import { filterEntries, type InsertEntry } from "./inserts.ts";
import { docOff, docOn } from "../workspace/windows.ts";

export interface ToolbarState extends LineFormat { undo: number; redo: number }
export const NO_FORMAT: ToolbarState = { marks: [], heading: 0, list: null, done: false, quote: false, callout: null, undo: 0, redo: 0 };

interface Props {
  view: () => EditorView | null;
  state: ToolbarState;
  entries: () => InsertEntry[];
}

interface Menu { query: string; x: number; y: number }

interface BtnProps { label: string; title: string; on?: boolean; act: (el: HTMLElement) => void; children: ReactNode; testid?: string; disabled?: boolean }
/** Keep the editor's focus and selection when a toolbar button is pressed. */
const keep = (e: React.MouseEvent) => e.preventDefault();
function Btn({ label, title, on, act, children, testid, disabled }: BtnProps) {
  return (
    <button type="button" className={"tb-btn" + (on ? " on" : "")} aria-label={label} aria-pressed={on === undefined ? undefined : on} title={title}
      data-testid={testid} disabled={disabled} onMouseDown={keep} onClick={(e) => act(e.currentTarget)}>{children}</button>
  );
}

export function Toolbar({ view, state, entries }: Props) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const run = (f: Transform) => { const v = view(); if (v) { runFormat(v, f); v.focus(); } };
  const openMenu = (query: string, el: HTMLElement) => { const r = el.getBoundingClientRect(); setMenu({ query, x: r.left, y: r.bottom + 2 }); };

  const m = new Set(state.marks);
  const groups: ReactNode[] = [
    <div className="tb-group" key="inline" role="group" aria-label="Text">
      <Btn label="Bold" title="Bold (Ctrl+B)" on={m.has("**")} act={() => run(inline("**"))} testid="tb-bold"><b>B</b></Btn>
      <Btn label="Italic" title="Italic (Ctrl+I)" on={m.has("*")} act={() => run(inline("*"))} testid="tb-italic"><i>I</i></Btn>
      <Btn label="Strikethrough" title="Strikethrough (Ctrl+Shift+X)" on={m.has("~~")} act={() => run(inline("~~"))}><s>S</s></Btn>
      <Btn label="Highlight" title="Highlight (Ctrl+Shift+H)" on={m.has("==")} act={() => run(inline("=="))}><mark>H</mark></Btn>
      <Btn label="Inline code" title="Inline code (Ctrl+`)" on={m.has("`")} act={() => run(inline("`"))}><code>{"</>"}</code></Btn>
    </div>,
    <div className="tb-group" key="block" role="group" aria-label="Blocks">
      <select className="tb-heading" aria-label="Heading" title="Heading (Ctrl+0 … Ctrl+6)" value={state.heading} data-testid="tb-heading"
        onChange={(e) => run(block({ heading: Number(e.target.value) }))}>
        <option value={0}>Normal</option>
        {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>Heading {n}</option>)}
      </select>
      <Btn label="Bulleted list" title="Bulleted list (Ctrl+Shift+8)" on={state.list === "bullet"} act={() => run(block("bullet"))}>•≡</Btn>
      <Btn label="Numbered list" title="Numbered list (Ctrl+Shift+7)" on={state.list === "number"} act={() => run(block("number"))}>1≡</Btn>
      <Btn label="Task" title="Task, or tick a task (Ctrl+L)" on={state.list === "task"} act={() => run(block("task"))} testid="tb-task">☑</Btn>
      <Btn label="Quote" title="Quote (Ctrl+Shift+.)" on={state.quote} act={() => run(block("quote"))}>❝</Btn>
      <Btn label="Callout" title={state.callout ? `In a ${state.callout} callout. Insert a callout or secret block` : "Callout or secret block"} on={!!state.callout} act={(el) => openMenu("callout", el)} testid="tb-callout">
        {state.callout === "secret" ? "🔒" : "▣"}▾
      </Btn>
    </div>,
    <div className="tb-group" key="insert" role="group" aria-label="Insert">
      <Btn label="Link to note" title="Link to note (Ctrl+K)" act={() => run((t, a, b) => toggleWikiLink(t, a, b))}>[[ ]]</Btn>
      <Btn label="External link" title="External link (Ctrl+Shift+K)" act={() => run(insertExternalLink)}>🔗</Btn>
      <Btn label="Image" title="Image from the vault" act={(el) => openMenu("image", el)}>🖼▾</Btn>
      <Btn label="Table" title="Table" act={() => run(insertTable)}>▦</Btn>
      <Btn label="Code block" title="Code block (Ctrl+Shift+`)" act={() => run((t, a, b) => wrapCodeBlock(t, a, b))}>{"{ }"}</Btn>
      <Btn label="Rule" title="Horizontal rule" act={() => run(insertRule)}>―</Btn>
      <Btn label="Insert" title="Insert menu (or type / at the start of an empty line)" act={(el) => openMenu("", el)} testid="tb-insert">＋</Btn>
    </div>,
    <div className="tb-group" key="history" role="group" aria-label="History">
      <Btn label="Undo" title="Undo (Ctrl+Z)" disabled={!state.undo} act={() => { const v = view(); if (v) { undo(v); v.focus(); } }} testid="tb-undo">↶</Btn>
      <Btn label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!state.redo} act={() => { const v = view(); if (v) { redo(v); v.focus(); } }} testid="tb-redo">↷</Btn>
    </div>,
  ];

  // ---- overflow: show as many groups as fit, the rest behind ⋯
  const bar = useRef<HTMLDivElement>(null);
  const widths = useRef<number[]>([]);
  const [shown, setShown] = useState(groups.length);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const fit = () => {
      const kids = [...el.querySelectorAll<HTMLElement>(":scope > .tb-group")];
      kids.forEach((k, i) => { widths.current[i] = k.offsetWidth; });
      const gap = 6, more = 34;
      const avail = el.clientWidth;
      const total = (n: number) => widths.current.slice(0, n).reduce((s, w) => s + w + gap, 0);
      let n = groups.length;
      if (total(n) > avail) while (n > 1 && total(n) + more > avail) n--;
      setShown(n);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [groups.length]);

  return (
    <div ref={bar} className="tv-toolbar" role="toolbar" aria-label="Formatting" data-testid="tv-toolbar">
      {groups.slice(0, shown)}
      {shown < groups.length && (
        <button type="button" className="tb-btn" title="More: the insert menu" aria-label="More" onMouseDown={keep} onClick={(e) => openMenu("", e.currentTarget)} data-testid="tb-more">⋯</button>
      )}
      {menu && (
        <InsertMenu entries={entries()} query={menu.query} x={menu.x} y={menu.y}
          onPick={(e) => { setMenu(null); run(e.f); }} onClose={() => { setMenu(null); view()?.focus(); }} />
      )}
    </div>
  );
}

/** The + menu: the insert entries with a filter box, keyboard-driven like the `/` menu. */
export function InsertMenu(p: { entries: InsertEntry[]; query: string; x: number; y: number; onPick: (e: InsertEntry) => void; onClose: () => void }) {
  const [q, setQ] = useState(p.query);
  const [at, setAt] = useState(0);
  const list = useMemo(() => filterEntries(p.entries, q), [p.entries, q]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) p.onClose(); };
    docOn("mousedown", down, true);
    return () => docOff("mousedown", down, true);
  }, [p]);
  useEffect(() => { box.current?.querySelector(".im-item.on")?.scrollIntoView({ block: "nearest" }); }, [at]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(list.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (list[at]) p.onPick(list[at]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); p.onClose(); }
  };
  const left = Math.min(p.x, window.innerWidth - 300);
  return (
    <div ref={box} className="insert-menu" style={{ left, top: p.y }} role="dialog" aria-label="Insert" data-testid="insert-menu">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Insert…" aria-label="Filter" />
      <div className="im-list" role="listbox">
        {list.length === 0 && <div className="muted im-none">Nothing matches.</div>}
        {list.map((e, i) => (
          <div key={e.id}>
            {(i === 0 || list[i - 1].section !== e.section) && <div className="im-section">{e.section}</div>}
            <div className={"im-item" + (i === at ? " on" : "")} role="option" aria-selected={i === at}
              onMouseEnter={() => setAt(i)} onMouseDown={(ev) => ev.preventDefault()} onClick={() => p.onPick(e)}>
              <span>{e.label}</span>{e.detail && <span className="muted">{e.detail}</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
