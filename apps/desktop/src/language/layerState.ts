import type { SpeechMode, SpeechRole } from "@worldbuilder/core";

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
}
export const LANGUAGES_LAYER: LanguagesLayerState = { on: false, mode: "dominant", role: "native", only: null, labels: true, towns: true };

export const ROLE_LABELS: Record<SpeechRole, string> = { native: "Native", vernacular: "Vernacular", official: "Official", trade: "Trade", liturgical: "Liturgical", literary: "Literary", secret: "Secret" };
/** What can be chosen: the vernacular is counted with native speech. */
export const LAYER_ROLES: SpeechRole[] = ["native", "official", "trade", "liturgical", "literary", "secret"];
