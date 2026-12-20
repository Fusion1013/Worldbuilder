import type { EditorView } from "@codemirror/view";

/**
 * Scroll sync between the source pane (CodeMirror) and the preview (blocks tagged with
 * `data-line="a-b"`, see markdown/render.tsx). Each block gives two anchors, its top and its
 * bottom, as a pair of scroll positions (source, preview); positions between anchors are
 * interpolated, so the block at the top of one pane is at the top of the other.
 */
type Anchor = [number, number];

function anchors(v: EditorView, pv: HTMLElement): Anchor[] {
  const src = v.scrollDOM;
  const doc = v.state.doc;
  // a document height (from the first line's top) as the source's scrollTop that puts it at the top
  const offset = v.documentTop - src.getBoundingClientRect().top + src.scrollTop;
  const base = pv.getBoundingClientRect().top - pv.scrollTop;
  const line = (n: number) => v.lineBlockAt(doc.line(Math.max(1, Math.min(doc.lines, n))).from);
  const out: Anchor[] = [[0, 0]];
  for (const el of pv.querySelectorAll<HTMLElement>("[data-line]")) {
    const [a, b] = el.dataset.line!.split("-").map(Number);
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    out.push([line(a).top + offset, r.top - base], [line(b).bottom + offset, r.bottom - base]);
  }
  out.push([Math.max(0, src.scrollHeight - src.clientHeight), Math.max(0, pv.scrollHeight - pv.clientHeight)]);
  // keep it increasing in both, so it can be read either way
  const mono: Anchor[] = [];
  for (const p of out) {
    const last = mono[mono.length - 1];
    if (!last || (p[0] >= last[0] && p[1] >= last[1])) mono.push(p);
  }
  return mono;
}

function interp(as: Anchor[], x: number, from: 0 | 1): number {
  const to = from === 0 ? 1 : 0;
  if (as.length < 2) return 0;
  if (x <= as[0][from]) return as[0][to];
  for (let i = 1; i < as.length; i++) {
    const a = as[i - 1], b = as[i];
    if (x <= b[from]) {
      const span = b[from] - a[from];
      return span <= 0 ? b[to] : a[to] + ((x - a[from]) / span) * (b[to] - a[to]);
    }
  }
  return as[as.length - 1][to];
}

export function syncPreviewToSource(v: EditorView, pv: HTMLElement) {
  if (!pv.clientHeight || !v.scrollDOM.clientHeight) return;
  pv.scrollTop = interp(anchors(v, pv), v.scrollDOM.scrollTop, 0);
}

export function syncSourceToPreview(v: EditorView, pv: HTMLElement) {
  if (!pv.clientHeight || !v.scrollDOM.clientHeight) return;
  v.scrollDOM.scrollTop = interp(anchors(v, pv), pv.scrollTop, 1);
}
