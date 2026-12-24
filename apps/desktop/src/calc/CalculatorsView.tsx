/** The Calculators view (POPULATION.md §11): the population calculator. A second one would add a list to choose from. */
import { type Cursor, type Mutation, type Vault } from "@worldbuilder/core";
import { PopulationCalc } from "./PopulationCalc.tsx";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  selected: string | null;
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onShowRings?: (path: string) => void;
  onNewNote?: (r: NewNoteRequest) => void;
  onStatus?: (text: string) => void;
  onCursor?: (t: number) => void;
}

export function CalculatorsView(p: Props) {
  return (
    <div className="calc-view" data-testid="calc-view">
      <PopulationCalc {...p} />
    </div>
  );
}
