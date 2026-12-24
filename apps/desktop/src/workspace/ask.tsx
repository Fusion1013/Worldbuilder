// Questions asked in the app itself, not by the browser (UX review 2 §2.5): a yes or no, or one line to
// type. They open where the user clicked, in the window they clicked in, else in the middle; what is
// typed is checked before the question closes.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { winOn } from "./windows.ts";

interface Common { title: string; /** More about it, under the title. */ text?: string; ok?: string; danger?: boolean }
export interface TextQuestion extends Common {
  value?: string; placeholder?: string;
  /** Offered while typing. */
  options?: string[];
  /** What is wrong with it, if anything. An empty answer is only taken with `optional`. */
  check?: (v: string) => string | undefined;
  optional?: boolean;
}
type Question = { id: number; at: { x: number; y: number } | null; doc: Document } & (
  | { kind: "text"; q: TextQuestion; done: (v: string | null) => void }
  | { kind: "confirm"; q: Common; done: (v: boolean) => void });

let current: Question | null = null, next = 1;
const listeners = new Set<() => void>();
const set = (q: Question | null) => { current = q; for (const f of listeners) f(); };

/** The last click, for as long as what follows can be its doing. */
let click: { x: number; y: number; at: number; doc: Document } | null = null;
const CLICK_MS = 1500;
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  winOn("pointerdown", (e) => { click = { x: e.clientX, y: e.clientY, at: Date.now(), doc: (e.target as Node | null)?.ownerDocument ?? document }; }, true);
  winOn("keydown", (e) => { const d = (e.target as Node | null)?.ownerDocument ?? document; click = { x: NaN, y: NaN, at: Date.now(), doc: d }; }, true);
}
/** Where a form that follows a click should open; null: in the middle. */
export function clickPlace(): { at: { x: number; y: number } | null; doc: Document } {
  const c = click && Date.now() - click.at < CLICK_MS && click.doc.defaultView ? click : null;
  return { at: c && Number.isFinite(c.x) ? { x: c.x, y: c.y } : null, doc: c?.doc ?? document };
}
/** Another question closes the one before it, as a no. */
const drop = () => { const q = current; if (!q) return; current = null; if (q.kind === "text") q.done(null); else q.done(false); };

/** One line to type; null when it's cancelled. */
export function askText(q: TextQuestion): Promise<string | null> {
  drop();
  return new Promise((done) => set({ id: next++, kind: "text", q, done, ...clickPlace() }));
}
/** Yes or no, for what can't be undone or closes something. */
export function askConfirm(q: Common): Promise<boolean> {
  drop();
  return new Promise((done) => set({ id: next++, kind: "confirm", q, done, ...clickPlace() }));
}

/** Rendered once, by the app. */
export function AskHost() {
  const q = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => current);
  return q && <Asked key={q.id} q={q} />;
}

function Asked({ q }: { q: Question }) {
  const text = q.kind === "text" ? q.q : null;
  const [v, setV] = useState(text?.value ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const answer = (x: string | null) => { set(null); if (q.kind === "text") q.done(x); else q.done(x !== null); };
  const submit = () => {
    const t = v.trim();
    if (text) {
      const bad = !t ? (text.optional ? undefined : "Type something first.") : text.check?.(t);
      if (bad) { setProblem(bad); return; }
    }
    answer(t);
  };
  const cancel = () => answer(null);
  return (
    <FloatingForm at={q.at} doc={q.doc} label={q.q.title} alert={q.kind === "confirm"} testid="ask"
      onOutside={() => { if (!text || v === (text.value ?? "")) cancel(); }} onCancel={cancel} onSubmit={submit}>
      <h3>{q.q.title}</h3>
      {q.q.text && <p className="muted">{q.q.text}</p>}
      {text && <>
        <input value={v} placeholder={text.placeholder} aria-label={q.q.title} aria-invalid={!!problem} data-testid="ask-input" data-autofocus spellCheck={false} list={text.options ? "wb-ask-options" : undefined}
          onChange={(e) => { setV(e.target.value); setProblem(null); }} />
        {text.options && <datalist id="wb-ask-options">{text.options.map((o) => <option key={o} value={o} />)}</datalist>}
        {problem && <div className="hint" role="alert" data-testid="ask-problem">{problem}</div>}
      </>}
      <div className="modal-buttons">
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="submit" className={q.q.danger ? "danger" : "primary"} data-testid="ask-ok" data-autofocus={text ? undefined : true}>{q.q.ok ?? "OK"}</button>
      </div>
    </FloatingForm>
  );
}

/** A small form over everything, at a point or in the middle: Enter answers, Escape cancels, Tab stays inside. */
export function FloatingForm({ at, doc, label, alert, testid, onOutside, onCancel, onSubmit, children }: {
  at: { x: number; y: number } | null; doc: Document; label: string; alert?: boolean; testid?: string;
  onOutside: () => void; onCancel: () => void; onSubmit: () => void; children: React.ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!at) return;
    const r = form.current!.getBoundingClientRect(), w = doc.defaultView ?? window;
    setPos({ x: Math.max(6, Math.min(at.x, w.innerWidth - r.width - 6)), y: Math.max(6, Math.min(at.y, w.innerHeight - r.height - 6)) });
  }, [at, doc]);
  useEffect(() => {
    const back = doc.activeElement as HTMLElement | null;
    const el = form.current!.querySelector<HTMLElement>("[data-autofocus]");
    el?.focus();
    if (el instanceof (doc.defaultView as Window & typeof globalThis).HTMLInputElement) el.select();
    return () => { if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, [doc]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();   // not the map's, the list's or the battle's keys
    if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); return; }
    if (e.key !== "Tab") return;
    const all = [...form.current!.querySelectorAll<HTMLElement>("input, select, textarea, button")].filter((x) => !(x as HTMLButtonElement).disabled && x.tabIndex >= 0);
    const to = e.shiftKey ? all[0] : all.at(-1);
    if (e.target === to) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
  };
  return createPortal(
    <div className={"ask-backdrop" + (at ? "" : " middle")} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onOutside(); } }} onContextMenu={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}>
      <form ref={form} className="modal ask" role={alert ? "alertdialog" : "dialog"} aria-modal aria-label={label} data-testid={testid} onKeyDown={onKeyDown}
        style={at ? { left: pos?.x ?? at.x, top: pos?.y ?? at.y } : undefined} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>{children}</form>
    </div>, doc.body);
}
