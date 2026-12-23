/** Small inputs the language editor is made of. */
import { useEffect, useState } from "react";

/** A text that is saved when you leave it (or press Enter), so each edit is one undo step. */
export function TextField({ value, onSave, label, area, ...rest }: { value: string; onSave: (v: string) => void; label: string; area?: number; placeholder?: string; list?: string; className?: string; "data-testid"?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => { if (text !== value) onSave(text); };
  const common = { value: text, "aria-label": label, spellCheck: false, onBlur: save, ...rest };
  return area
    ? <textarea {...common} rows={area} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setText(value); }} />
    : <input {...common} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") setText(value); }} />;
}

/** 0–10 as a slider, saved on release. */
export function Weight({ value, onSave, label }: { value: number; onSave: (v: number) => void; label: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const save = () => { if (v !== value) onSave(v); };
  return <input type="range" className="le-weight" min={0} max={10} step={0.5} value={v} aria-label={label} title={`${label}: ${v} of 10`} onChange={(e) => setV(Number(e.target.value))} onPointerUp={save} onKeyUp={save} onBlur={save} />;
}

/** The language's sounds as keys: they type into the field that has the focus. */
export function SoundKeys({ symbols, extra = [] }: { symbols: string[]; extra?: string[] }) {
  return (
    <div className="le-keys" role="group" aria-label="Type a sound into the field you are in">
      {[...symbols, ...extra].map((s) => <button key={s} type="button" tabIndex={-1} title={`Type ${s}`} onMouseDown={(e) => { e.preventDefault(); e.currentTarget.ownerDocument.execCommand("insertText", false, s); }}>{s}</button>)}
    </div>
  );
}
