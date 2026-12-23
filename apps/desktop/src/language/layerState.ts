import type { AtlasTheme, LabelNames, SpeechMode, SpeechRole } from "@worldbuilder/core";

/** The Map panel's Languages layer settings, kept per world like the Relations settings. */
export interface LanguagesLayerState {
  on: boolean;
  mode: SpeechMode;
  /** Native speech, or one of the languages people use besides it. */
  role: SpeechRole;
  /** One language on its own, darker where more people speak it. */
  only: string | null;
  labels: boolean;
  /** Towns that list their own languages, as rings. */
  towns: boolean;
  /** Colour areas by a word, a sound… instead of by language. */
  theme: AtlasTheme | null;
  /** Lines where these change. */
  lines: AtlasTheme[];
  arcs: "none" | "family" | "borrowing";
  /** Place names on the map: `title`, `local`, or a language's path. Works without the layer. */
  names: string;
  /** Names a language lacks are fitted to its sounds. */
  fit: boolean;
}
export const labelNames = (s: LanguagesLayerState): LabelNames => (s.names === "title" || s.names === "local" ? { by: s.names } : { by: s.names, fit: s.fit });
export const LANGUAGES_LAYER: LanguagesLayerState = { on: false, mode: "dominant", role: "native", only: null, labels: true, towns: true, theme: null, lines: [], arcs: "none", names: "title", fit: false };

export const ROLE_LABELS: Record<SpeechRole, string> = { native: "Native", vernacular: "Vernacular", official: "Official", trade: "Trade", liturgical: "Liturgical", literary: "Literary", secret: "Secret" };
/** What can be chosen: the vernacular is counted with native speech. */
export const LAYER_ROLES: SpeechRole[] = ["native", "official", "trade", "liturgical", "literary", "secret"];
