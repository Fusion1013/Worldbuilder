/**
 * The Calculators view (POPULATION.md §11): a list of calculators on the left and the chosen one
 * beside it. Population is the first; the others are listed so the shape of the view is clear.
 */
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

const LATER = [
  ["Army supply", "How far an army can march on what it carries and forages"],
  ["Trade routes", "Profit and travel time of a caravan or a ship"],
  ["Taxes and levies", "What a region yields in coin, grain and soldiers"],
];

export function CalculatorsView(p: Props) {
  return (
    <div className="calc-view" data-testid="calc-view">
      <nav className="calc-list">
        <h3>Calculators</h3>
        <button className="calc-item on">Population<span className="muted">Land, hinterland, services and growth</span></button>
        {LATER.map(([name, what]) => <button key={name} className="calc-item" disabled title={`${what}. Not built yet.`}>{name}<span className="muted">later</span></button>)}
      </nav>
      <PopulationCalc {...p} />
    </div>
  );
}
