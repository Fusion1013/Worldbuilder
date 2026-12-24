// The line between the battlefield and its story and setup (UX review 2 §9.3): drag it, or use the arrow keys.
import { useRef, type PointerEvent } from "react";
import { store } from "../workspace/prefs.ts";

const KEY = "wb.battleSplit", LEAST = 0.18, MOST = 0.6;
/** The story's share of the width; null: as the app sets it. */
export const savedSplit = () => store.get<number | null>(KEY, null);
const clamp = (x: number) => Math.max(LEAST, Math.min(MOST, x));

export function Split({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const drag = useRef(false);
  const set = (v: number | null) => { onChange(v); store.set(KEY, v); };
  const at = (e: PointerEvent<HTMLElement>) => { const r = e.currentTarget.parentElement!.getBoundingClientRect(); return clamp((r.right - e.clientX) / r.width); };
  const now = (el: HTMLElement) => { const r = el.parentElement!.getBoundingClientRect(); return value ?? clamp((r.right - el.getBoundingClientRect().right) / r.width); };
  return (
    <div className="battle-split" role="separator" aria-orientation="vertical" aria-label="Width of the story and setup" aria-valuemin={LEAST * 100} aria-valuemax={MOST * 100} aria-valuenow={Math.round((value ?? 0.3) * 100)} tabIndex={0}
      title="Drag to resize; double-click for the usual width" data-testid="battle-split"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = true; }}
      onPointerMove={(e) => { if (drag.current) onChange(at(e)); }}
      onPointerUp={(e) => { if (drag.current) { drag.current = false; set(at(e)); } }}
      onPointerCancel={() => { drag.current = false; }}
      onDoubleClick={() => set(null)}
      onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? 0.02 : e.key === "ArrowRight" ? -0.02 : 0; if (d) { e.preventDefault(); e.stopPropagation(); set(clamp(now(e.currentTarget) + d)); } }} />
  );
}
