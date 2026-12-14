import { useEffect, useMemo, useRef, useState } from "react";
import { quickSwitch, type Vault } from "@worldbuilder/core";
import { colorOf, typeStyle } from "./mapstyle.ts";
import { builtinIconUrl } from "./icons.ts";
import { iconEntries } from "./mapstyle.ts";

/** Ctrl+O: jump to a note by title or alias. */
export function QuickSwitcher({ vault, onOpen, onClose }: { vault: Vault; onOpen: (path: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const recent = useMemo(() => [...vault.notes.values()].sort((a, b) => a.title.localeCompare(b.title)).slice(0, 30).map((note) => ({ note, matched: note.title, viaAlias: false })), [vault]);
  const hits = q.trim() ? quickSwitch(vault.notes.values(), q, 40) : recent;
  const icons = useMemo(() => new Map(iconEntries(vault).map((e) => [e.name, e.url])), [vault]);
  useEffect(() => setI(0), [q]);
  const pick = (k: number) => { const h = hits[k]; if (h) { onOpen(h.note.path); onClose(); } };
  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal switcher" role="dialog" aria-label="Quick switcher">
        <input ref={ref} value={q} placeholder="Go to a note…" aria-label="Note name"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, hits.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(i); }
            else if (e.key === "Escape") onClose();
          }} />
        <div className="switcher-list" role="listbox">
          {hits.length === 0 && <div className="muted pad">No notes match</div>}
          {hits.map((h, k) => {
            const st = typeStyle(vault, h.note.type);
            const url = (st.icon && icons.get(st.icon)) ?? builtinIconUrl("dot");
            return (
              <button key={h.note.path} role="option" aria-selected={k === i} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onClick={() => pick(k)}>
                <span className="type-icon" style={{ background: colorOf(vault, h.note.type) }}><img src={url} alt="" /></span>
                <span className="title">{h.note.title}</span>
                {h.viaAlias && <span className="sub">alias: {h.matched}</span>}
                {vault.isSecret(h.note) && <span className="gm">GM</span>}
                <span className="sub right">{h.note.type} · {h.note.folder || "/"}</span>
              </button>
            );
          })}
        </div>
        <div className="muted small pad">↑↓ to choose · Enter to open · Esc to close</div>
      </div>
    </div>
  );
}
