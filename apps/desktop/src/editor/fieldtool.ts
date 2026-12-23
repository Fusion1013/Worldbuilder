/** The field brush (GEOGRAPHY.md §3.3): raise, lower, set, smooth, roughen or erase a field such as elevation. One stroke is one undo step. */
import { fieldAttr, fieldNotes, fieldSpace, fieldState, fieldWrite, formatLength, paintField, sampleField, type FieldOp, type NoteRecord, type Pt } from "@worldbuilder/core";
import { maskArea } from "./layers.ts";
import { brushRadius } from "./painttools.ts";
import type { ToolCtx, ToolImpl } from "./tool.ts";

export const FIELD_OP_LABELS: Record<FieldOp, { label: string; title: string }> = {
  raise: { label: "Raise", title: "Add to what is there (Alt lowers)" }, lower: { label: "Lower", title: "Take from what is there (Alt raises)" }, set: { label: "Set to", title: "Paint this value" },
  smooth: { label: "Smooth", title: "Even out" }, noise: { label: "Roughen", title: "Uneven ground" }, erase: { label: "Erase", title: "Back to not known" },
};
/** The fields of this map, and the one being painted: the chosen one, or the only one. */
export const fieldsHere = (c: Pick<ToolCtx, "vault" | "space">): NoteRecord[] => fieldNotes(c.vault).filter((n) => fieldSpace(c.vault, n) === c.space);
export function paintedField(c: ToolCtx): NoteRecord | undefined { const fs = fieldsHere(c); return fs.find((n) => n.path === c.session.field.note) ?? fs[0]; }
/** Masks as the paint tools have them, with the field brush's own choice. */
export const fieldMask = (c: ToolCtx) => maskArea({ ...c, session: { ...c.session, paint: { ...c.session.paint, mask: c.session.field.mask } } });

export const fieldBrushTool: ToolImpl = {
  down(e, c) {
    const n = paintedField(c);
    if (!n) { c.status("No field on this map yet: choose what to paint in the options bar and press New field", "error"); return true; }
    const s = fieldState(c.vault, n, c.editCursor);
    if (!s.painted || !s.grid) { c.status(s.error ? `${n.title} ${s.error}` : `${n.title} is a picture: press Make paintable in the options bar first`, "error"); return true; }
    try { c.container.setPointerCapture(e.pointerId); } catch { /* a pointer the browser doesn't track */ }
    c.session.stroke = { pts: [e.pt], pressure: [0.5], subtract: e.alt, lastPx: e.px };
    c.refresh();
    return true;
  },
  move(e, c) {
    const st = c.session.stroke, n = paintedField(c), g = n && fieldState(c.vault, n, c.editCursor).grid;
    const v = g && sampleField(g, e.pt), now = v === undefined ? "" : String(Math.round(v));
    if (now !== c.session.field.here) { c.session.field.here = now; c.refresh(); }
    if (!st || st.lastPx.distanceTo(e.px) < 3) return;
    st.pts.push(e.pt); st.lastPx = e.px;
    c.refresh();
  },
  async up(_e, c) {
    const st = c.session.stroke, n = paintedField(c), f = c.session.field;
    c.session.stroke = null;
    c.refresh();
    const s = n && fieldState(c.vault, n, c.editCursor);
    if (!st || !n || !s?.grid || !s.painted) return;
    const op: FieldOp = st.subtract && f.op === "raise" ? "lower" : st.subtract && f.op === "lower" ? "raise" : f.op;
    const g = paintField(s.grid, st.pts, { op, radius: brushRadius(c), amount: f.amount, mask: fieldMask(c).area ?? undefined });
    if (g) await c.run(`${FIELD_OP_LABELS[op].label.replace(" to", "")} ${fieldAttr(n)} in ${n.title}`, fieldWrite(c.vault, n, c.editCursor, g));
    else c.status(op === "smooth" || op === "noise" || op === "erase" ? "There is nothing painted here yet" : "That changed nothing here");
  },
  key(e, c) {
    const o = c.session.paint;
    if (e.key === "[" || e.key === "]") { o.size = Math.max(4, Math.min(400, Math.round(o.size * (e.key === "]" ? 1.25 : 0.8)))); c.refresh(); return true; }
    if (e.key === "Escape" && c.session.stroke) { c.session.stroke = null; c.refresh(); return true; }
    return false;
  },
  hint(c) {
    const n = paintedField(c), attr = n && fieldAttr(n), unit = attr ? c.vault.environment.attributes.get(attr)?.unit ?? "" : "", units = c.vault.spaceDef(c.space).units ?? "";
    return `Drag to paint${attr ? ` ${attr}` : ""}${c.session.field.here ? ` · here ${Number(c.session.field.here).toLocaleString("en-US")} ${unit}` : ""} · brush ${formatLength(brushRadius(c) * 2, units)} · [ and ] size · Esc leaves a stroke`;
  },
  overlay(c, d) {
    const st = c.session.stroke;
    if (st) d.line(st.pts.length > 1 ? st.pts : [st.pts[0], [st.pts[0][0] + 1e-6, st.pts[0][1]] as Pt], { color: c.session.field.op === "erase" ? "#e5484d" : "#ffd166", weight: c.session.paint.size, opacity: 0.35, lineCap: "round", lineJoin: "round" });
  },
};
