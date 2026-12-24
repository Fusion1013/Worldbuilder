// "+ Add field": the fields a note could have but doesn't show, with a search and what each is for (UX review 2 §4.2).
import { useEffect, useRef, useState } from "react";
import type { FieldDef } from "@worldbuilder/core";
import { fieldAbout } from "./fieldnames.ts";
import { useOutsideClose } from "./FilterBar.tsx";

export interface Addable { key: string; name: string; field?: FieldDef }

export function AddField({ items, taken, onAdd }: { items: Addable[]; taken: (key: string) => boolean; onAdd: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const ref = useOutsideClose(open, () => setOpen(false)), list = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const t = q.trim(), low = t.toLowerCase();
  const rank = (x: Addable) => (x.name.toLowerCase().startsWith(low) || x.key.toLowerCase().startsWith(low) ? 0 : x.name.toLowerCase().includes(low) || x.key.toLowerCase().includes(low) ? 1 : fieldAbout(x.key, x.field).toLowerCase().includes(low) ? 2 : 9);
  const found = items.map((x) => ({ x, r: rank(x) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || a.x.name.localeCompare(b.x.name)).map((x) => x.x);
  // a property of the user's own, under a name no field has
  const own = t && !/[:#@]/.test(t) && !items.some((x) => x.key.toLowerCase() === low || x.name.toLowerCase() === low) && !taken(t) ? t : null;
  const n = found.length + (own ? 1 : 0), cur = Math.min(at, n - 1);
  useEffect(() => { list.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [cur]);
  const pick = (key: string) => { setOpen(false); setQ(""); setAt(0); onAdd(key); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((cur + (e.key === "ArrowDown" ? 1 : n - 1)) % Math.max(1, n)); }
    else if (e.key === "Enter") { e.preventDefault(); const k = found[cur]?.key ?? own; if (k) pick(k); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); button.current?.focus(); }
  };
  return (
    <div className="add-field popover-host" ref={ref}>
      <button ref={button} aria-expanded={open} onClick={() => { setOpen(!open); setQ(""); setAt(0); }} data-testid="add-field">+ Add field ▾</button>
      {open && (
        <div className="add-field-pop" role="dialog" aria-label="Add a field" data-testid="add-field-list">
          <input autoFocus type="search" value={q} placeholder="Find a field, or name a new one" aria-label="Find a field" onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={onKeyDown} />
          <div className="add-field-items" ref={list} role="listbox" aria-label="Fields">
            {found.map((x, i) => (
              <button key={x.key} role="option" aria-selected={i === cur} className={i === cur ? "on" : ""} onMouseMove={() => setAt(i)} onClick={() => pick(x.key)} title={x.key} data-key={x.key}>
                <span>{x.name}{x.field?.secret && <span className="gm">GM</span>}</span><span className="muted small">{fieldAbout(x.key, x.field)}</span>
              </button>
            ))}
            {own && <button role="option" aria-selected={cur === found.length} className={cur === found.length ? "on" : ""} onClick={() => pick(own)} data-testid="add-own">
              <span>New field “{own}”</span><span className="muted small">Not one this type of note has</span></button>}
            {!n && <div className="muted small pad">{t && taken(t) ? "This note has it already." : t ? "A name can't contain : # or @." : "This note shows every field its type has. Type a name for one of your own."}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
