/**
 * The fill tool (MAP-EDITOR.md §6.3): the closed face around a point, bounded by the other features
 * of the layer, the mask (coastlines) and the view. It works with boolean operations rather than by
 * polygonizing lines: the face is the part of the bounds that no feature owns, cut where the point is.
 */
import { difference, inPoly, intersection, union, type MultiPoly, type Pt } from "../geometry.ts";
import { boxPoly, type PaintFeature } from "./paint.ts";

export interface FillInput {
  at: Pt;
  active: PaintFeature;
  neighbours: PaintFeature[];
  /** The view (plus a margin), in space units: fill never goes past it. */
  view: [number, number, number, number];
  /** The mask: the face stops at its edge (a coastline). */
  mask?: MultiPoly | null;
  /** Extra borders (rivers, as thin areas). */
  barriers?: MultiPoly;
}

export interface FillResult {
  /** The face to add (empty: nothing to fill). */
  face: MultiPoly;
  /** The face reaches the view's edge: it isn't closed, and fills only what is in view. */
  leaks: boolean;
  /** The point is inside this neighbour: the face is (the masked part of) that feature. */
  from?: string;
  /** Why nothing was filled. */
  reason?: "inside-active" | "outside-mask" | "empty";
}

export function fillFace(i: FillInput): FillResult {
  const { at } = i;
  if (i.active.shape.some((p) => inPoly(at, p))) return { face: [], leaks: false, reason: "inside-active" };
  let bounds = boxPoly(i.view);
  if (i.mask) bounds = intersection(bounds, i.mask);
  if (i.barriers?.length) bounds = difference(bounds, i.barriers);
  if (!bounds.some((p) => inPoly(at, p))) return { face: [], leaks: false, reason: "outside-mask" };
  // inside a neighbour: that feature's part around the point
  const owner = i.neighbours.find((n) => n.shape.some((p) => inPoly(at, p)));
  const region = owner ? intersection(owner.shape, bounds) : difference(bounds, union([i.active.shape, ...i.neighbours.map((n) => n.shape)].filter((m) => m.length)));
  const part = region.find((p) => inPoly(at, p));
  if (!part) return { face: [], leaks: false, reason: "empty" };
  return { face: [part], leaks: touchesBox(part[0], i.view), from: owner?.id };
}

function touchesBox(ring: Pt[], v: [number, number, number, number]): boolean {
  const [x0, y0, x1, y1] = v, eps = Math.max(x1 - x0, y1 - y0) * 1e-9;
  return ring.some((q) => Math.abs(q[0] - x0) <= eps || Math.abs(q[0] - x1) <= eps || Math.abs(q[1] - y0) <= eps || Math.abs(q[1] - y1) <= eps);
}

