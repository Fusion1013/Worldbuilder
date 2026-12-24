import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { isTemplate, linkCounts, quickSwitch, startNotes, type SwitcherRank, type Vault } from "@worldbuilder/core";
import { colorOf, typeStyle } from "./mapstyle.ts";
import { builtinIconUrl } from "./icons.ts";
import { iconEntries } from "./mapstyle.ts";

/** Ctrl+O: jump to a note by title or alias. `recent`: paths opened lately, the latest first. */
export function QuickSwitcher({ vault, recent, current, onOpen, onCreate, onClose }: {
  vault: Vault; recent: string[]; current?: string | null; onOpen: (path: string) => void;
  /** Make a note with the name typed, when there's none. */ onCreate?: (name: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const rank = useMemo((): SwitcherRank => ({ recent, links: linkCounts(vault), low: (n) => vault.schemas.isA(n.type, "map") || isTemplate(vault, n) }), [vault, recent]);
  // nothing typed: the notes opened lately (not the one that's open already), then the most linked
  const start = useMemo(() => startNotes([...vault.notes.values()].filter((n) => n.path !== current), rank), [vault, rank, current]);
  const name = q.trim();
  const hits = useMemo(() => (name ? quickSwitch(vault.notes.values(), name, 40, rank) : [...start.recent, ...start.linked].map((note) => ({ note, matched: note.title, viaAlias: false }))), [vault, name, rank, start]);
  const creates = !!name && !!onCreate && !hits.some((h) => h.matched.toLowerCase() === name.toLowerCase());
  const last = hits.length - 1 + (creates ? 1 : 0);
  const icons = useMemo(() => new Map(iconEntries(vault).map((e) => [e.name, e.url])), [vault]);
  useEffect(() => setI(0), [q]);
  const pick = (k: number) => { const h = hits[k]; if (h) { onOpen(h.note.path); onClose(); } else if (creates && k === hits.length) { onClose(); onCreate!(name); } };
  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal switcher" role="dialog" aria-label="Quick switcher">
        <input ref={ref} value={q} placeholder="Go to a note…" aria-label="Note name"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, last)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(i); }
            else if (e.key === "Escape") onClose();
          }} />
        <div className="switcher-list" role="listbox">
          {hits.length === 0 && !creates && <div className="muted pad">No notes match</div>}
          {hits.map((h, k) => {
            const st = typeStyle(vault, h.note.type);
            const url = (st.icon && icons.get(st.icon)) ?? builtinIconUrl("dot");
            const head = name ? null : k === 0 && start.recent.length ? "Opened lately" : k === start.recent.length ? "Most linked" : null;
            return (
              <Fragment key={h.note.path}>
              {head && <div className="muted small switcher-head" role="presentation">{head}</div>}
              <button role="option" aria-selected={k === i} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onClick={() => pick(k)}>
                <span className="type-icon" style={{ background: colorOf(vault, h.note.type) }}><img src={url} alt="" /></span>
                <span className="title">{h.note.title}</span>
                {h.viaAlias && <span className="sub">alias: {h.matched}</span>}
                {vault.isSecret(h.note) && <span className="gm">GM</span>}
                <span className="sub right">{h.note.type} · {h.note.folder || "/"}</span>
              </button>
              </Fragment>
            );
          })}
          {creates && <button role="option" aria-selected={i === hits.length} className={i === hits.length ? "on" : ""} onMouseEnter={() => setI(hits.length)} onClick={() => pick(hits.length)} data-testid="switcher-create">
            <span className="type-icon" aria-hidden>+</span><span className="title">Create “{name}”</span><span className="sub right">new note</span>
          </button>}
        </div>
        <div className="muted small pad">↑↓ to choose · Enter to open · Esc to close</div>
      </div>
    </div>
  );
}
