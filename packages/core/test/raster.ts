/**
 * A tiny rasteriser for tests and the sample world's colour-coded reference map: polygons filled by
 * scanline (even-odd, pixel centres), outlines drawn as 1-pixel lines.
 */
import type { MultiPoly, Pt } from "../src/geometry.ts";
import type { Pixels } from "../src/edit/trace.ts";

export type RGB = [number, number, number];

export function blank(width: number, height: number, bg: RGB): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
  return { width, height, data };
}

/** Space → pixel for an image covering `box` ([[x0, y0], [x1, y1]]). */
export const toPx = (box: [Pt, Pt], w: number, h: number) => (p: Pt): Pt => [((p[0] - box[0][0]) / (box[1][0] - box[0][0])) * w, ((p[1] - box[0][1]) / (box[1][1] - box[0][1])) * h];

export function fill(img: Pixels, polys: MultiPoly, px: (p: Pt) => Pt, c: RGB) {
  const { width: w, height: h, data } = img;
  const rings = polys.flatMap((p) => p.map((r) => r.map(px)));
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5, xs: number[] = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, ay] = r[j], [bx, by] = r[i];
      if ((ay > cy) !== (by > cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[k + 1] - 0.5)); x++) {
        const o = (y * w + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
      }
    }
  }
}

export function stroke(img: Pixels, polys: MultiPoly, px: (p: Pt) => Pt, c: RGB) {
  const { width: w, height: h, data } = img;
  for (const p of polys) for (const r0 of p) {
    const r = r0.map(px);
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, ay] = r[j], [bx, by] = r[i];
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
      for (let s = 0; s <= n; s++) {
        const x = Math.floor(ax + ((bx - ax) * s) / n), y = Math.floor(ay + ((by - ay) * s) / n);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const o = (y * w + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
      }
    }
  }
}
