import { contours, gridFor, LocalityGrid, themeLegend, themeValue, type Box, type Cursor, type Pt, type ThemeKey, type Vault } from "@worldbuilder/core";
import { themeOf, type EnvironmentLayerState } from "./layerState.ts";

/** The Environment layer as one picture, for an exported map. The vault given decides what is in it: a player vault has no secrets. */
export function themePicture(vault: Vault, space: string, t: Cursor, s: EnvironmentLayerState): { href: string; box: Box; opacity: number; lines: Pt[][]; key: ThemeKey } | undefined {
  const box = vault.spaceBounds(space);
  if (!box) return undefined;
  const g = new LocalityGrid(vault, space, t === null ? null : Math.floor(t), gridFor(box, 24000)), theme = themeOf(vault, s);
  g.run();
  const values = g.cells.map((l) => (s.landOnly && l!.surface?.value === "water" ? undefined : themeValue(vault, theme, l!))), key = themeLegend(vault, theme, values), only = key.rows?.some((r) => r.value === s.only) ? s.only : null;
  const c = document.createElement("canvas"), x = c.getContext("2d")!;
  c.width = g.grid.w; c.height = g.grid.h;
  values.forEach((v, i) => { if (v === undefined || (only && v !== only)) return; x.fillStyle = key.color(v); x.fillRect(i % c.width, Math.floor(i / c.width), 1, 1); });
  return { href: c.toDataURL(), box, opacity: s.opacity, key, lines: s.contours && key.classes && key.classes.length > 1 ? key.classes.slice(1).flatMap((k) => contours(g.grid, (i) => values[i] as number | undefined, k.from)) : [] };
}
