import type { Theme, Vault } from "@worldbuilder/core";

/** The Map panel's Environment layer settings, kept per world like the Languages settings. */
export interface EnvironmentLayerState {
  on: boolean;
  /** null: the first thing there is to show. */
  theme: Theme | null;
  /** One value on its own. */
  only: string | null;
  opacity: number;
  /** Lines of equal height, for numbers. */
  contours: boolean;
  /** Leave out the water. */
  landOnly: boolean;
}
export const ENVIRONMENT_LAYER: EnvironmentLayerState = { on: false, theme: null, only: null, opacity: 0.7, contours: true, landOnly: false };

/** The theme in use: what was chosen if the world still has it, else biome, terrain or the first attribute. */
export function themeOf(vault: Vault, s: EnvironmentLayerState): Theme {
  const as = vault.environment.attributes, t = s.theme;
  if (t && (t.kind !== "attr" || as.has(t.attr))) return t;
  const attr = ["biome", "terrain", "climate"].find((a) => as.has(a)) ?? [...as.keys()][0];
  return attr ? { kind: "attr", attr } : { kind: "coverage" };
}
