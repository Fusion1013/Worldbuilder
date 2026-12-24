// The panel registry (DOCKING.md §4.2): every region of the workspace as a panel kind.
// DockLayout hands them to dockview; dock.ts places them and layouts.ts holds the built-in arrangements.
import type { ComponentType } from "react";
import { AlmanacPanel } from "./panels/AlmanacPanel.tsx";
import { BattlePanel } from "./panels/BattlePanel.tsx";
import { ChecksPanel } from "./panels/ChecksPanel.tsx";
import { HistoryPanel } from "./panels/HistoryPanel.tsx";
import { CalculatorsPanel } from "./panels/CalculatorsPanel.tsx";
import { ExplorerPanel } from "./panels/ExplorerPanel.tsx";
import { FeaturesPanelHost } from "./panels/FeaturesPanelHost.tsx";
import { GraphPanel } from "./panels/GraphPanel.tsx";
import { InspectorPanel } from "./panels/InspectorPanel.tsx";
import { LocalityPanelHost } from "./panels/LocalityPanelHost.tsx";
import { LanguagesPanel } from "./panels/LanguagesPanel.tsx";
import { LanguageEditorPanel } from "./panels/LanguageEditorPanel.tsx";
import { MapPanel } from "./panels/MapPanel.tsx";
import { OutlinePanel } from "./panels/OutlinePanel.tsx";
import { TablePanel } from "./panels/TablePanel.tsx";
import { TextPanel } from "./panels/TextPanel.tsx";
import { TimelinePanel } from "./panels/TimelinePanel.tsx";
import { WorkbenchPanel } from "./panels/WorkbenchPanel.tsx";

export { kindOf } from "./layouts.ts";

/** What a panel gets: its id, and its own state, which is saved with the layout (a locked note, a table's columns). */
export interface PanelProps {
  id: string;
  params: Record<string, unknown>;
  setParams(p: Record<string, unknown>): void;
  /** The tab's title, for panels whose title says what they show ("Map: Varn"). */
  setTitle(t: string): void;
}

/** Where Reveal opens a panel that isn't open (used from Phase 11b). */
export type Placement = { side: "left" | "center" | "right" | "bottom" } | { tabWith: string };

export interface PanelKind {
  kind: string;
  title: string;
  icon: string;
  /** What it is for, in a few words (the Window menu, the command palette). */
  about?: string;
  /** Several may be open: the menus offer "New <kind>" (§4.1). */
  multi: boolean;
  /** Shows a placeholder while previewing as a player. */
  gmOnly?: boolean;
  defaultPlacement: Placement;
  /** Stays mounted while its tab is hidden (Map and Text: they're costly to rebuild). */
  keepAlive: boolean;
  /** The narrowest its group may be made with a splitter (§6.2). */
  minWidth?: number;
  /** Reads what it shares with other panels from the workspace store, and its own state from `params`. */
  component: ComponentType<PanelProps>;
}

const k = (kind: string, title: string, icon: string, rest: Partial<PanelKind> & { component: ComponentType<PanelProps>; defaultPlacement: Placement }): PanelKind =>
  ({ kind, title, icon, multi: false, keepAlive: false, ...rest });

const ABOUT: Record<string, string> = {
  explorer: "Every note, by folder or type, and search", map: "Places, borders and what happens there", timeline: "Events, reigns and lives, in lanes",
  table: "Notes of one type, in columns", graph: "Who and what is related", text: "Write in a note", outline: "The note's headings, links and mentions while you write",
  inspector: "The selected note: properties, text, links", almanac: "The day's sky, weather and events", languages: "The languages of a place or person",
  language: "Words, sounds and grammar of a language", calculators: "Population, farmland and services", workbench: "What's unfinished, missing or wrong, and what only the text says",
  checks: "Borders and dates that disagree", history: "Every change, and undoing one", features: "The shapes on the map, and their order", locality: "What is known about one point",
};

export const PANELS: Record<string, PanelKind> = Object.fromEntries([
  k("explorer", "Explorer", "📁", { component: ExplorerPanel, defaultPlacement: { side: "left" }, minWidth: 160 }),
  k("map", "Map", "🗺", { component: MapPanel, defaultPlacement: { side: "center" }, multi: true, keepAlive: true, minWidth: 240 }),
  // one Timeline and one Text: they share the time cursor and the note tabs, so a second would be a copy
  k("timeline", "Timeline", "⏱", { component: TimelinePanel, defaultPlacement: { side: "bottom" } }),
  k("table", "Table", "▦", { component: TablePanel, defaultPlacement: { tabWith: "map" }, multi: true }),
  k("graph", "Graph", "🕸", { component: GraphPanel, defaultPlacement: { tabWith: "map" }, multi: true }),
  k("calculators", "Calculators", "🧮", { component: CalculatorsPanel, defaultPlacement: { tabWith: "map" }, gmOnly: true }),
  k("workbench", "Workbench", "🛠", { component: WorkbenchPanel, defaultPlacement: { tabWith: "map" }, gmOnly: true, minWidth: 300 }),
  k("almanac", "Almanac", "🌙", { component: AlmanacPanel, defaultPlacement: { tabWith: "map" }, gmOnly: true, minWidth: 300 }),
  k("languages", "Languages", "🗣", { component: LanguagesPanel, defaultPlacement: { tabWith: "inspector" }, minWidth: 280 }),
  k("language", "Language editor", "🔤", { component: LanguageEditorPanel, defaultPlacement: { tabWith: "map" }, gmOnly: true, minWidth: 320 }),
  k("text", "Text", "✎", { component: TextPanel, defaultPlacement: { tabWith: "map" }, keepAlive: true }),
  k("inspector", "Inspector", "ℹ", { component: InspectorPanel, defaultPlacement: { side: "right" }, multi: true, minWidth: 260 }),
  k("features", "Map features", "◆", { component: FeaturesPanelHost, defaultPlacement: { tabWith: "inspector" }, gmOnly: true, minWidth: 260 }),
  k("locality", "Locality", "⌖", { component: LocalityPanelHost, defaultPlacement: { tabWith: "inspector" }, minWidth: 260 }),
  k("outline", "Writing sidebar", "☰", { component: OutlinePanel, defaultPlacement: { tabWith: "inspector" }, minWidth: 260 }),
  k("battle", "Battle", "⚔", { component: BattlePanel, defaultPlacement: { side: "center" } }),
  k("checks", "Checks", "✓", { component: ChecksPanel, defaultPlacement: { tabWith: "inspector" }, gmOnly: true, minWidth: 300 }),
  k("history", "Edit history", "⟲", { component: HistoryPanel, defaultPlacement: { tabWith: "inspector" }, gmOnly: true, minWidth: 220 }),
].map((p) => [p.kind, { ...p, about: ABOUT[p.kind] }]));

/** The Window menu's groups. The Battle view opens from a battle's note, so it isn't here. */
export const PANEL_GROUPS: [string, string[]][] = [
  ["Explore", ["explorer", "map", "timeline", "table", "graph"]],
  ["Write", ["text", "outline", "inspector"]],
  ["World", ["almanac", "languages", "language", "calculators"]],
  ["Improve", ["workbench", "history"]],
  ["Map tools", ["features", "locality"]],
];
