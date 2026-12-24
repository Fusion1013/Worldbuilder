// Ctrl+P: everything the app can do, by name; and ?: the keys (UX review 2 §3.1). Both come from
// workspace/commands.ts.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { commands } from "./workspace/commands.ts";
import { findCommands, type Command } from "./workspace/findCommands.ts";
import { store } from "./workspace/prefs.ts";
import { useWorkspaceStore } from "./workspace/store.ts";
import { useEscape } from "./util.ts";

const RECENT = "wb.commands";

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const ws = useWorkspaceStore();
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  // where the keyboard was, to go back to
  const before = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => input.current?.focus(), []);
  const all = useMemo(() => commands(ws.getState()), [ws]);
  const recent = useMemo(() => store.get<string[]>(RECENT, []).map((id) => all.find((c) => c.id === id && c.run)).filter((c): c is Command => !!c), [all]);
  const hits = useMemo(() => (q.trim() ? findCommands(all, q) : [...recent, ...findCommands(all, "").filter((c) => !recent.includes(c))]), [all, q, recent]);
  useEffect(() => setI(0), [q]);
  useEffect(() => { void list.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" }); }, [i]);
  const close = () => { onClose(); before.current?.focus?.(); };
  const pick = (c?: Command) => {
    if (!c) return;
    store.set(RECENT, [c.id, ...store.get<string[]>(RECENT, []).filter((x) => x !== c.id)].slice(0, 6));
    close();
    c.run!();
  };
  const head = (k: number) => (q.trim() ? null : k < recent.length ? (k === 0 ? "Used lately" : null) : k === recent.length || hits[k].group !== hits[k - 1].group ? hits[k].group : null);
  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal switcher" role="dialog" aria-label="Commands" data-testid="palette">
        <input ref={input} value={q} placeholder="What do you want to do?" aria-label="Command" data-testid="palette-input" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, hits.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(hits[i]); }
            else if (e.key === "Escape") { e.stopPropagation(); close(); }
          }} />
        <div className="switcher-list" role="listbox" ref={list}>
          {hits.length === 0 && <div className="muted pad">No command has these words. Ctrl+O finds notes.</div>}
          {hits.map((c, k) => (
            <Fragment key={c.id}>
              {head(k) && <div className="muted small switcher-head" role="presentation">{head(k)}</div>}
              <button role="option" aria-selected={k === i} data-i={k} className={k === i ? "on" : ""} onMouseMove={() => setI(k)} onClick={() => pick(c)}>
                <span className="wb-menu-check">{c.checked ? "✓" : ""}</span>
                <span className="title">{c.label}</span>
                {c.about && <span className="cmd-about">{c.about}</span>}
                {c.keys ? <Keys text={c.keys} /> : q.trim() && <span className="sub right">{c.group}</span>}
              </button>
            </Fragment>
          ))}
        </div>
        <div className="muted small pad">↑↓ to choose · Enter to run · Esc to close · ? shows every key</div>
      </div>
    </div>
  );
}

const Keys = ({ text }: { text: string }) => <kbd className="keys">{text}</kbd>;

/** Every key, by what it's for. */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const ws = useWorkspaceStore();
  useEscape(onClose);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const groups = useMemo(() => {
    const m = new Map<string, Command[]>();
    for (const c of commands(ws.getState())) if (c.keys) m.set(c.group, [...(m.get(c.group) ?? []), c]);
    return [...m];
  }, [ws]);
  const where: Record<string, string> = { "Map tools": "while the map has the keyboard; most turn on in edit mode (E)", Time: "while the map or the Timeline has the keyboard", Writing: "in the Text view", Battles: "in a battle" };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} tabIndex={-1} className="modal wide shortcut-sheet" role="dialog" aria-label="Keyboard shortcuts" data-testid="shortcuts">
        <div className="modal-head"><h3>Keyboard shortcuts</h3><div className="spacer" /><button onClick={onClose} aria-label="Close">×</button></div>
        <div className="shortcut-groups">
          {groups.map(([g, list]) => (
            <section key={g}>
              <h4>{g}</h4>
              {where[g] && <div className="muted small">{where[g]}</div>}
              <dl>{list.map((c) => <div key={c.id}><dt>{c.label.replace(/^(Undo|Redo): .*/, "$1")}</dt><dd><Keys text={c.keys!} /></dd></div>)}</dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
