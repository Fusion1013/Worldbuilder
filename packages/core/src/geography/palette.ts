/** Colours and legends of thematic layers (GEOGRAPHY.md §9.2), the same on the map and in its export. */
import type { Vault } from "../vault.ts";
import { niceSteps, type Theme } from "./thematic.ts";

const HUE = { blue: "#338ced", orange: "#e76624", aqua: "#00a888", yellow: "#d28e05", magenta: "#e24d8b", green: "#0aac23", violet: "#9887ef", red: "#eb6263" };
const ORDER = [HUE.blue, HUE.orange, HUE.aqua, HUE.yellow, HUE.magenta, HUE.green, HUE.violet, HUE.red];
/** More groups than hues share this one; the legend still tells them apart one at a time. */
const REST = "#8b9097";
/** What the starting vocabulary's groups look like, so that forests are green in every world. */
const KNOWN: Record<string, string> = {
  forest: HUE.green, grassland: HUE.yellow, "desert-biome": HUE.orange, wetland: HUE.aqua, alpine: HUE.violet, ocean: HUE.blue,
  flat: HUE.yellow, rough: HUE.orange, mountains: HUE.violet, wet: HUE.aqua, ice: HUE.blue, sand: HUE.magenta,
  tropical: HUE.green, arid: HUE.orange, temperate: HUE.aqua, continental: HUE.yellow, polar: HUE.blue, highland: HUE.violet,
};
/** One hue, light to dark: from little to much. */
const RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const BELOW = ["#0e3d7e", "#2370cd", "#6aabf1", "#b6d5f8"], ABOVE = ["#f8cfcf", "#eb8a8a", "#dc3c3d", "#8f1f20"], MID = "#efefef";

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a: string, b: string, f: number) => { const x = rgb(a), y = rgb(b); return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * f).toString(16).padStart(2, "0")).join(""); };

/** A colour for every value of an attribute: a hue for each top group, and shades of it for what is under it. */
export function valueColors(vault: Vault, attr: string): Map<string, string> {
  const def = vault.environment.attributes.get(attr), out = new Map<string, string>();
  if (!def) return out;
  const kids = new Map<string | undefined, string[]>();
  for (const [v, up] of def.parents) (kids.get(up) ?? kids.set(up, []).get(up)!).push(v);
  const tops = kids.get(undefined) ?? [], used = new Set(tops.flatMap((t) => (KNOWN[t] ? [KNOWN[t]] : [])));
  const shade = (v: string, c: string, depth: number) => {
    out.set(v, c);
    const ks = kids.get(v) ?? [];
    ks.forEach((k, i) => { if (!out.has(k) && depth < 20) { const f = ks.length < 2 ? 0.25 : 0.5 - i / (ks.length - 1); shade(k, mix(c, f > 0 ? "#ffffff" : "#000000", Math.abs(f) / depth), depth + 1); } });
  };
  for (const t of tops) { let c = KNOWN[t]; if (!c) { c = ORDER.find((x) => !used.has(x)) ?? REST; used.add(c); } shade(t, c, 1); }
  return out;
}

export interface LegendRow { value: string; label: string; color: string; share: number }
/** `rows`: named values, commonest first, with their share of the places that have one. `classes`: numbers in steps, each from `from` up. */
export interface ThemeKey { title: string; unit?: string; rows?: LegendRow[]; classes?: { from: number; to: number; color: string }[]; lo?: number; hi?: number; known: number; color: (v: string | number) => string }

export const themeTitle = (theme: Theme) => (theme.kind === "attr" ? theme.attr[0].toUpperCase() + theme.attr.slice(1).replace(/-/g, " ") : theme.kind === "coverage" ? "How much is known" : "Kinds of things found");

/** The legend of a layer, from the values on its grid. */
export function themeLegend(vault: Vault, theme: Theme, values: readonly (string | number | undefined)[]): ThemeKey {
  const title = themeTitle(theme), unit = theme.kind === "attr" ? vault.environment.attributes.get(theme.attr)?.unit : undefined;
  const nums = values.filter((v): v is number => typeof v === "number"), names = new Map<string, number>();
  for (const v of values) if (typeof v === "string") names.set(v, (names.get(v) ?? 0) + 1);
  const known = values.length ? (nums.length + [...names.values()].reduce((a, b) => a + b, 0)) / values.length : 0;
  if (names.size || (theme.kind === "attr" && vault.environment.attributes.get(theme.attr)?.type === "enum")) {
    const colors = valueColors(vault, (theme as { attr: string }).attr), total = [...names.values()].reduce((a, b) => a + b, 0), color = (v: string | number) => colors.get(String(v)) ?? REST;
    return { title, known, color, rows: [...names].map(([value, n]) => ({ value, label: value.replace(/-/g, " "), color: color(value), share: n / total })).sort((a, b) => b.share - a.share || a.value.localeCompare(b.value)) };
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of nums) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (theme.kind === "coverage") { lo = 0; hi = 1; }
  if (theme.kind === "richness") lo = 0;
  if (!nums.length) return { title, unit, known, classes: [], color: () => REST };
  const cuts = hi > lo ? niceSteps(lo, hi, 6) : [lo], edges = [...new Set([...(cuts[0] > lo || !cuts.length ? [lo] : []), ...cuts.filter((c) => c < hi || hi === lo)])];
  const below = edges.filter((e) => e < 0).length, both = lo < 0 && hi > 0 && below > 0, above = edges.length - below;
  const pick = (r: string[], i: number, n: number) => r[n < 2 ? r.length >> 1 : Math.round((i / (n - 1)) * (r.length - 1))];
  const classes = edges.map((from, i) => ({ from, to: edges[i + 1] ?? hi, color: !both ? pick(RAMP, i, edges.length) : i < below ? pick(BELOW, i, below) : i === below && above > 1 ? MID : pick(ABOVE, i - below - 1, above - 1) }));
  return { title, unit, known, lo, hi, classes, color: (v) => { let c = classes[0].color; for (const k of classes) if ((v as number) >= k.from) c = k.color; return c; } };
}
