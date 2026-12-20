import { PAINT_MODES, type PaintMode } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { MASK_LABELS, activeNote, maskArea, ruleOf, shapesNow } from "./layers.ts";
import type { MaskKind, PaintOptions, SnapSource, ToolCtx } from "./tool.ts";
import { imageAt, imagesOf } from "./wand.ts";

const SNAP_SOURCES: [SnapSource, string, string][] = [
  ["layer", "Layer", "Points and edges of features in the active feature's layer"],
  ["coast", "Coasts", "Edges of landmasses, islands and water bodies"],
  ["lines", "Rivers & roads", "Rivers and routes (always on for the line brush's ends)"],
  ["markers", "Places", "Settlements and other markers"],
  ["other", "Other", "Every other visible feature"],
  ["grid", "Grid", "Grid cell centres"],
  ["panes", "Other maps", "Features and places on the other linked panes' maps, projected onto this one"],
];

const EXCLUSIVE_TEXT = (e: boolean | "siblings") => (e === "siblings" ? "exclusive among siblings" : e ? "exclusive" : "overlap layer");

/** The options bar for the paint tools: the active feature, brush, layer rule, mask and snapping. */
export function PaintOptionsBar({ c }: { c: ToolCtx }) {
  const o = c.session.paint, t = c.tool.kind;
  const set = <K extends keyof PaintOptions>(k: K, v: PaintOptions[K]) => { o[k] = v; c.refresh(); };
  const n = activeNote(c);
  const rule = n ? ruleOf(c, n.type) : null;
  const lineTool = t === "line-brush";
  const brushy = t === "brush" || t === "eraser";
  const hasGrid = !!c.info && c.info.grid !== "none" && !!c.info.gridSize;
  const mask = maskArea(c);
  const defaultMask = rule ? MASK_LABELS[rule.clipTo] : MASK_LABELS.none;

  // what can be active: features of this map (areas for the area tools, lines for the line brush), by layer
  const byLayer = new Map<string, { path: string; title: string }[]>();
  for (const { n: f, s } of shapesNow(c)) {
    if ((s.shape.kind === "line") !== lineTool) continue;
    const l = ruleOf(c, f.type).layer;
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l)!.push({ path: f.path, title: f.title });
  }
  if (n && ![...byLayer.values()].some((xs) => xs.some((x) => x.path === n.path))) {
    const l = ruleOf(c, n.type).layer;
    byLayer.set(l, [...(byLayer.get(l) ?? []), { path: n.path, title: `${n.title} (no shape yet)` }]);
  }

  return (
    <>
      {t !== "eraser" && (
        <label className="opt" title="The feature you paint into (Tab: the next feature under the pointer)">
          <span className="dot" style={{ background: n ? colorOf(c.vault, n.type) : "transparent" }} />
          Active:
          <select value={n?.path ?? ""} data-testid="active-feature" onChange={(e) => c.setActive(e.target.value || null)}>
            <option value="">(choose)</option>
            {[...byLayer].sort((a, b) => a[0].localeCompare(b[0])).map(([l, xs]) => (
              <optgroup key={l} label={l}>{xs.sort((a, b) => a.title.localeCompare(b.title)).map((x) => <option key={x.path} value={x.path}>{x.title}</option>)}</optgroup>
            ))}
          </select>
        </label>
      )}
      {rule && t !== "eraser" && !lineTool && <span className="muted" title="From the type's map.edit rules">{rule.layer} · {EXCLUSIVE_TEXT(rule.exclusive)}</span>}
      {brushy && (
        <label className="opt" title="Brush size in screen pixels ([ and ])">
          Size <input type="range" min={4} max={200} value={o.size} onChange={(e) => set("size", Number(e.target.value))} /> <span className="num">{o.size}px</span>
        </label>
      )}
      {brushy && (
        <div className="seg" role="group" aria-label="Brush shape">
          {(["round", "square", ...(hasGrid ? ["cells"] : [])] as PaintOptions["shape"][]).map((s) => (
            <button key={s} className={o.shape === s ? "on" : ""} onClick={() => set("shape", s)} title={s === "cells" ? "Whole grid cells" : undefined}>{s === "round" ? "Round" : s === "square" ? "Square" : "Cells"}</button>
          ))}
        </div>
      )}
      {t === "brush" && o.shape !== "cells" && (
        <div className="seg" role="group" aria-label="Edge">
          <button className={o.edge === "smooth" ? "on" : ""} onClick={() => set("edge", "smooth")}>Smooth</button>
          <button className={o.edge === "rough" ? "on" : ""} onClick={() => set("edge", "rough")} title="A natural, ragged edge">Rough</button>
        </div>
      )}
      {rule?.exclusive && (t === "brush" || t === "lasso" || t === "fill" || t === "wand") && (
        <label className="opt">Mode
          <select value={o.mode} data-testid="paint-mode" onChange={(e) => set("mode", e.target.value as PaintMode)}>
            {PAINT_MODES.map((m) => <option key={m.id} value={m.id} title={m.title}>{m.label}</option>)}
          </select>
        </label>
      )}
      {t !== "eraser" && !lineTool && (
        <label className="opt" title={mask.problem ?? "Painting only happens inside the mask"}>Mask
          <select value={o.mask} data-testid="paint-mask" onChange={(e) => set("mask", e.target.value as MaskKind)}>
            <option value="default">Default ({defaultMask})</option>
            {(Object.keys(MASK_LABELS) as (keyof typeof MASK_LABELS)[]).map((k) => <option key={k} value={k}>{MASK_LABELS[k]}</option>)}
          </select>
          {mask.problem && <span className="warn-text" title={mask.problem}>⚠</span>}
        </label>
      )}
      {t === "wand" && <WandOptions c={c} />}
      {t !== "fill" && t !== "wand" && (
        <label className="opt" title="How many points a stroke keeps">Detail
          <select value={o.detail} onChange={(e) => set("detail", e.target.value as PaintOptions["detail"])}>
            <option value="coarse">Coarse</option><option value="normal">Normal</option><option value="fine">Fine</option>
          </select>
        </label>
      )}
      {brushy && <label className="opt" title="With a pen tablet, pressure changes the size"><input type="checkbox" checked={o.pressure} onChange={(e) => set("pressure", e.target.checked)} /> Pressure</label>}
      {t !== "eraser" && t !== "wand" && <SnapToggles c={c} />}
    </>
  );
}

export function SnapToggles({ c }: { c: ToolCtx }) {
  const sn = c.session.snap;
  const toggle = (s: SnapSource) => { sn.sources.has(s) ? sn.sources.delete(s) : sn.sources.add(s); c.refresh(); };
  const hasGrid = !!c.info && c.info.grid !== "none";
  return (
    <span className="opt snap-opts" role="group" aria-label="Snapping">
      <button className={"icon" + (sn.on ? " on" : "")} aria-pressed={sn.on} title="Snapping (hold Ctrl to turn it off for one action)" onClick={() => { sn.on = !sn.on; c.refresh(); }}>⧉ Snap</button>
      {sn.on && SNAP_SOURCES.filter(([s]) => (s !== "grid" || hasGrid) && (s !== "panes" || !!c.others?.length)).map(([s, label, title]) => (
        <button key={s} className={"chip" + (sn.sources.has(s) ? " on" : "")} aria-pressed={sn.sources.has(s)} title={title} onClick={() => toggle(s)}>{label}</button>
      ))}
    </span>
  );
}

/** The magic wand's options: how alike colours must be, and what it selects. */
function WandOptions({ c }: { c: ToolCtx }) {
  const w = c.session.wand;
  const set = (x: Partial<typeof w>) => { Object.assign(w, x, { hover: null }); c.refresh(); };
  const im = c.session.lastPt ? imageAt(c, c.session.lastPt) : imagesOf(c)[0] ?? null;
  return (
    <>
      <label className="opt" title="How far a colour may be from the clicked one ([ and ])">
        Tolerance <input type="range" min={0} max={128} value={w.tolerance} data-testid="wand-tolerance" onChange={(e) => set({ tolerance: Number(e.target.value) })} /> <span className="num">{w.tolerance}</span>
      </label>
      <label className="opt" title="Only the region connected to the click; off: every part of that colour (a nation's islands too)">
        <input type="checkbox" checked={w.contiguous} data-testid="wand-contiguous" onChange={(e) => set({ contiguous: e.target.checked })} /> Contiguous
      </label>
      <label className="opt" title="Grow into thin dark border lines, so the outline runs along the middle of a drawn border">
        <input type="checkbox" checked={w.intoLines} onChange={(e) => set({ intoLines: e.target.checked })} /> Into border lines
      </label>
      <span className="muted" data-testid="wand-image">{im ? `${im.role === "reference" ? "Reference" : "Image"}: ${im.name}` : "No image on this map: add a reference image in Map art"}</span>
    </>
  );
}
