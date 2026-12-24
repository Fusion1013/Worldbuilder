// A small menu: a dropdown under a button, or a context menu at the pointer, with one level of submenus.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface MenuItem {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  checked?: boolean;
  hint?: string;
  title?: string;
  items?: MenuItem[];
  testid?: string;
  /** Said beside the label, for a menu of things whose names aren't enough. */
  about?: string;
  /** A heading over the items after it. */
  heading?: boolean;
}
export const SEP: MenuItem = { label: "-" };

/** The list itself, at a point on the page; closes on a click elsewhere or Escape. */
/** `doc`: the window it opens in; a tab in a pop-out opens its menu there (default: the main window). */
export function MenuList({ items, at, onClose, label, anchor, doc = anchor?.ownerDocument ?? document }: { items: MenuItem[]; at: { x: number; y: number }; onClose: () => void; label: string; anchor?: Element | null; doc?: Document }) {
  const win = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const [sub, setSub] = useState<number | null>(null);
  useLayoutEffect(() => {
    // keep it on screen
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(at.x, win.innerWidth - r.width - 4)), y: Math.max(4, Math.min(at.y, win.innerHeight - r.height - 4)) });
  }, [at.x, at.y]);
  useEffect(() => {
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const t = setTimeout(() => win.addEventListener("mousedown", off), 0);
    win.addEventListener("keydown", key, true);
    return () => { clearTimeout(t); win.removeEventListener("mousedown", off); win.removeEventListener("keydown", key, true); };
  }, [onClose, anchor, win]);
  return createPortal(
    <div ref={ref} className="wb-menu" role="menu" aria-label={label} style={{ left: pos.x, top: pos.y }}>
      {items.map((it, i) => it.label === "-" ? <div key={i} className="wb-menu-sep" role="separator" /> : it.heading ? <div key={i} className="wb-menu-head" role="presentation">{it.label}</div> : (
        <div key={i} className="wb-menu-row" onMouseEnter={() => setSub(it.items ? i : null)}>
          <button role="menuitem" disabled={it.disabled} title={it.title} data-testid={it.testid} aria-haspopup={it.items ? "menu" : undefined}
            onClick={() => { if (it.items) { setSub(i); return; } it.onClick?.(); onClose(); }}>
            <span className="wb-menu-check">{it.checked ? "✓" : ""}</span>
            <span className="wb-menu-label">{it.label}</span>
            {it.about && <span className="wb-menu-about">{it.about}</span>}
            {it.hint && <span className="wb-menu-hint">{it.hint}</span>}
            {it.items && <span className="wb-menu-hint">▸</span>}
          </button>
          {it.items && sub === i && (
            <div className="wb-menu wb-submenu" role="menu" aria-label={it.label}>
              {it.items.map((s, j) => s.label === "-" ? <div key={j} className="wb-menu-sep" /> : (
                <button key={j} role="menuitem" disabled={s.disabled} title={s.title} data-testid={s.testid} onClick={() => { s.onClick?.(); onClose(); }}>
                  <span className="wb-menu-check">{s.checked ? "✓" : ""}</span><span className="wb-menu-label">{s.label}</span>{s.hint && <span className="wb-menu-hint">{s.hint}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>,
    doc.body,
  );
}

/** A button that opens a menu below it. `items` is built when it opens. */
export function MenuButton({ label, items, title, testid, className }: { label: ReactNode; items: () => MenuItem[]; title?: string; testid?: string; className?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} className={(className ?? "") + (at ? " on" : "")} aria-expanded={!!at} aria-haspopup="menu" title={title} data-testid={testid}
        onClick={() => { if (at) { setAt(null); return; } const r = ref.current!.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>{label}</button>
      {at && <MenuList items={items()} at={at} onClose={() => setAt(null)} label={typeof label === "string" ? label : title ?? "Menu"} anchor={ref.current} />}
    </>
  );
}
