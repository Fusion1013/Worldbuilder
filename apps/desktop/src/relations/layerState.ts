/** The Map panel's Relations layer settings, kept per world like the Links settings. */
export interface RelationsLayerState {
  on: boolean;
  mode: "all" | "selected";
  /** A query; empty: every note. */
  scope: string;
  /** Kinds shown; null: every kind the relation registry defines (not plain links like "at"). */
  kinds: string[] | null;
  tint: boolean;
  bundle: boolean;
  labels: boolean;
}
export const RELATIONS_LAYER: RelationsLayerState = { on: false, mode: "all", scope: "", kinds: null, tint: false, bundle: true, labels: true };
