/**
 * Sketches (MAP-EDITOR.md §8.6): shapes drawn before there is a note for them ("a forest here, name
 * it later"). One sidecar per map, `<map>.sketch.geojson`, linked from the map note as `sketches`. It
 * is a plain GeoJSON FeatureCollection with a `label` and an optional intended `type` per feature.
 * Sketches are GM-only: players never get the file or the link.
 */
import { parseShapeFile, writeShapeFile, type Shape } from "../geometry.ts";

export const SKETCH_KEY = "sketches";
export const isSketchPath = (p: string) => /\.sketch\.geojson$/i.test(p);

export interface Sketch {
  /** Stable within the file. */
  id: string;
  label: string;
  /** The type it is meant to become. */
  type?: string;
  shape: Shape;
}

export interface SketchFile { space?: string; sketches: Sketch[] }

export function parseSketches(text: string | null | undefined): { file: SketchFile; errors: string[] } {
  const file: SketchFile = { sketches: [] };
  const errors: string[] = [];
  if (!text || !text.trim()) return { file, errors };
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { return { file, errors: ["isn't valid JSON: " + (e as Error).message] }; }
  if (typeof raw?.properties?.space === "string") file.space = raw.properties.space;
  const feats = raw?.type === "FeatureCollection" && Array.isArray(raw.features) ? raw.features : [];
  feats.forEach((f: any, k: number) => {
    const r = parseShapeFile(JSON.stringify({ type: "Feature", properties: {}, geometry: f?.geometry }));
    if (!r.file) { errors.push(`sketch ${k + 1} ${r.error}`); return; }
    const p = f?.properties ?? {};
    const sk: Sketch = {
      id: typeof p.id === "string" && p.id ? p.id : `s${k + 1}`,
      label: typeof p.label === "string" && p.label.trim() ? p.label : `Sketch ${k + 1}`,
      shape: r.file.shape,
    };
    if (typeof p.type === "string" && p.type) sk.type = p.type;
    file.sketches.push(sk);
  });
  return { file, errors };
}

/** The file text: one feature per sketch, each written like a shape file so it diffs well. */
export function writeSketches(f: SketchFile): string {
  const feats = f.sketches.map((s) => {
    const props: Record<string, unknown> = { id: s.id, label: s.label };
    if (s.type) props.type = s.type;
    const one = writeShapeFile({ shape: s.shape, props }).trimEnd();
    // drop the shape-file `format` key: the collection carries it
    return one.replace(/"format": \d+, /, "").split("\n").map((l) => "    " + l).join("\n").trimStart();
  });
  const head = f.space ? `{ "format": 1, "space": ${JSON.stringify(f.space)} }` : `{ "format": 1 }`;
  return `{\n  "type": "FeatureCollection",\n  "properties": ${head},\n  "features": [\n    ${feats.join(",\n    ")}\n  ]\n}\n`;
}

/** A new id that no sketch in the file has. */
export function nextSketchId(f: SketchFile): string {
  let k = f.sketches.length + 1;
  const ids = new Set(f.sketches.map((s) => s.id));
  while (ids.has(`s${k}`)) k++;
  return `s${k}`;
}

/** "Sketch 3": the next free default label. */
export function nextSketchLabel(f: SketchFile, base = "Sketch"): string {
  const used = new Set(f.sketches.map((s) => s.label));
  let k = 1;
  while (used.has(`${base} ${k}`)) k++;
  return `${base} ${k}`;
}
