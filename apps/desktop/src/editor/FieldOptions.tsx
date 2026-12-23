import { useState } from "react";
import { FIELD_OPS, fieldAttr, fieldState, newField, paintableCopy, type FieldOp } from "@worldbuilder/core";
import { FIELD_OP_LABELS, fieldMask, fieldsHere, paintedField } from "./fieldtool.ts";
import type { MaskKind, ToolCtx } from "./tool.ts";

/** The options bar for the field brush: which field, what a stroke does, and by how much. */
export function FieldOptions({ c }: { c: ToolCtx }) {
  const f = c.session.field, fields = fieldsHere(c), n = paintedField(c), attr = n && fieldAttr(n), s = n && fieldState(c.vault, n, c.editCursor);
  const taken = new Set(fields.map(fieldAttr)), numbers = [...c.vault.environment.attributes.values()].filter((a) => a.type === "number" && !taken.has(a.name));
  const [fresh, setFresh] = useState(""), pick = numbers.some((a) => a.name === fresh) ? fresh : numbers[0]?.name ?? "";
  const set = (x: Partial<typeof f>) => { Object.assign(f, x); c.refresh(); };
  const unit = attr ? c.vault.environment.attributes.get(attr)?.unit : undefined, mask = fieldMask(c);
  const make = async () => { const r = newField(c.vault, c.space, pick); if ("error" in r) return c.status(r.error, "error"); if (await c.run(`New field: ${pick}`, r.ms)) set({ note: r.path }); c.showField?.(pick); };
  const copy = async () => { const r = paintableCopy(c.vault, n!); if (typeof r === "string") c.status(r, "error"); else await c.run(`Make ${n!.title} paintable`, r); };
  return (
    <>
      {fields.length > 0 && <label className="opt">Field <select value={n?.path ?? ""} data-testid="field-note" onChange={(e) => { set({ note: e.target.value }); const a = fieldAttr(c.vault.get(e.target.value)!); if (a) c.showField?.(a); }}>
        {fields.map((x) => <option key={x.path} value={x.path}>{x.title} ({fieldAttr(x)})</option>)}
      </select></label>}
      {s && !s.painted && s.grid && <button onClick={() => void copy()} data-testid="field-paintable" title="Copy the picture's values to a field that can be painted. The picture stays as it is.">Make paintable</button>}
      {s?.painted && <>
        <div className="seg" role="group" aria-label="What a stroke does">{FIELD_OPS.map((o: FieldOp) => <button key={o} className={f.op === o ? "on" : ""} title={FIELD_OP_LABELS[o].title} data-testid={`field-${o}`} onClick={() => set({ op: o })}>{FIELD_OP_LABELS[o].label}</button>)}</div>
        {f.op !== "smooth" && f.op !== "erase" && <label className="opt">{f.op === "set" ? "to" : "by"} <input type="number" className="num-in" value={f.amount} aria-label="Amount" data-testid="field-amount" onChange={(e) => { const x = Number(e.target.value); if (Number.isFinite(x)) set({ amount: x }); }} /> {unit}</label>}
        <label className="opt">Size <input type="range" min={4} max={400} value={c.session.paint.size} aria-label="Brush size" onChange={(e) => { c.session.paint.size = Number(e.target.value); c.refresh(); }} /></label>
        <label className="opt" title={mask.problem ?? "Painting only happens inside this"}>On <select value={f.mask} onChange={(e) => set({ mask: e.target.value as MaskKind })}><option value="none">everything</option><option value="land">land only</option><option value="water">water only</option></select>{mask.problem && <span className="warn-text" title={mask.problem}>⚠</span>}</label>
      </>}
      {s?.error && <span className="warn-text">{s.error}</span>}
      {numbers.length > 0 && <span className="opt"><select value={pick} aria-label="Attribute of the new field" onChange={(e) => setFresh(e.target.value)}>{numbers.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}</select><button onClick={() => void make()} data-testid="field-new">New field</button></span>}
    </>
  );
}
