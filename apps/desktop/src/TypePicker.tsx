// Choosing a note's type: the types there are, with their colours and icons, and an explicit step for a new one.
import { useEffect, useMemo, useState } from "react";
import { closestWord, typeNameOf, type Vault } from "@worldbuilder/core";
import { colorOf, iconEntries } from "./mapstyle.ts";

/** Every type of the vault, by schema or by use, with how many notes have it. */
export function typesOf(vault: Vault): Map<string, number> {
  const m = new Map<string, number>(vault.schemas.types().map((t) => [t, 0]));
  for (const n of vault.notes.values()) m.set(n.type, (m.get(n.type) ?? 0) + 1);
  return m;
}

/** A box that lists the types while it has the focus. `onPick` is a choice from the list, or Enter. */
export function TypePicker({ vault, value, onChange, onPick, onBlur, onCancel, disabled, label, placeholder }: {
  vault: Vault; value: string; onChange: (text: string) => void; onPick: (type: string) => void; onBlur?: () => void; onCancel?: () => void;
  disabled?: boolean; label: string; placeholder?: string;
}) {
  const [open, setOpen] = useState(false), [typed, setTyped] = useState(false), [i, setI] = useState(-1);
  const types = useMemo(() => typesOf(vault), [vault, vault.version]);
  const icons = useMemo(() => new Map(iconEntries(vault).map((x) => [x.name, x.url])), [vault, vault.version]);
  // all of them until something is typed: the box starts with the current type in it
  const q = typed ? value.trim().toLowerCase() : "";
  const hits = useMemo(() => (open ? [...types].filter(([t]) => t.toLowerCase().includes(q))
    .sort(([a, x], [b, y]) => Number(b.toLowerCase().startsWith(q)) - Number(a.toLowerCase().startsWith(q)) || (q ? y - x : 0) || a.localeCompare(b)) : []), [open, types, q]);
  useEffect(() => setI(-1), [value]);
  const pick = (t: string) => { setOpen(false); setTyped(false); onPick(t); };
  const move = (d: number, e: React.KeyboardEvent) => { if (hits.length) { e.preventDefault(); setOpen(true); setI((x) => Math.max(0, Math.min(x + d, hits.length - 1))); } };
  return (
    <div className="link-picker type-picker">
      <input value={value} disabled={disabled} placeholder={placeholder} aria-label={label} spellCheck={false} role="combobox" aria-expanded={open && hits.length > 0} aria-autocomplete="list"
        onChange={(e) => { setTyped(true); setOpen(true); onChange(e.target.value); }}
        onFocus={(e) => { setOpen(true); setTyped(false); e.currentTarget.select(); }}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setTyped(false); onBlur?.(); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { if (open) move(1, e); else setOpen(true); }
          else if (e.key === "ArrowUp") move(-1, e);
          else if (e.key === "Enter" && open && hits[i]) { e.preventDefault(); pick(hits[i][0]); }
          else if (e.key === "Enter" && onCancel) { e.preventDefault(); e.currentTarget.blur(); }
          else if (e.key === "Escape" && (open && hits.length || onCancel)) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); if (open && hits.length) setOpen(false); else { onCancel!(); e.currentTarget.blur(); } }
        }} />
      {open && hits.length > 0 && (
        <div className="pick-menu" role="listbox">
          {hits.map(([t, count], j) => {
            const icon = vault.schemas.resolve(t)?.icon, url = icon ? icons.get(icon) : undefined;
            return (
              <button key={t} type="button" role="option" aria-selected={j === i} className={j === i ? "on" : ""} tabIndex={-1}
                ref={j === i ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                onMouseDown={(e) => { e.preventDefault(); pick(t); }}>
                <span className="type-icon" style={{ background: colorOf(vault, t) }}>{url && <img alt="" src={url} />}</span>
                <span className="pm-title">{t}</span>
                {count > 0 && <span className="pm-type">{count}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Under the box, for a name that is no type yet: what was probably meant, or making it one. */
export function UnknownType({ vault, text, onPick, onCreate }: { vault: Vault; text: string; onPick: (type: string) => void; onCreate: (type: string) => void }) {
  const near = closestWord(text, [...typesOf(vault).keys()]), name = typeNameOf(text);
  // keep the focus: leaving the box would act on what is typed
  const hold = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className="unknown-type" role="alert" data-testid="unknown-type">
      <span>There is no type “{text}”.{near && <> Did you mean <button type="button" className="linkish" onMouseDown={hold} onClick={() => onPick(near)}>{near}</button>?</>}</span>
      {name ? <button type="button" onMouseDown={hold} onClick={() => onCreate(name)} data-testid="create-type">Create type “{name}”</button>
        : <span className="muted">A type's name can't contain \ / : * ? " &lt; &gt; |</span>}
    </div>
  );
}

/** The `type` property: a known type is saved when it is chosen or typed; another one only once it's created. */
export function TypeInput({ vault, value, disabled, label, onSet, onNewType }: {
  vault: Vault; value: string; disabled?: boolean; label: string; onSet: (type: string | null) => void; onNewType: (type: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const text = draft.trim(), known = !text || typesOf(vault).has(text);
  const pick = (t: string) => { setDraft(t); if (t !== value) onSet(t); };
  return (
    <div className="type-input">
      <TypePicker vault={vault} value={draft} label={label} disabled={disabled} onChange={setDraft} onPick={pick}
        onBlur={() => { if (known && text !== value) onSet(text || null); }} onCancel={() => setDraft(value)} />
      {!known && text !== value && <UnknownType vault={vault} text={text} onPick={pick} onCreate={onNewType} />}
    </div>
  );
}
