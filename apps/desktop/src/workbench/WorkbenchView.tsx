/** The Workbench (WORKBENCH.md §6): what the world still needs. GM only, and never built from the player vault. */
import { useDeferredValue, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { coverage, differences, fieldsByType, gaps, infoboxDifferences, namesToLink, suggestions, unfinishedNotes, wantedNotes, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import { CoverageTab } from "./CoverageTab.tsx";
import { FieldsTab } from "./FieldsTab.tsx";
import { FromTextTab } from "./FromTextTab.tsx";
import { NextTab } from "./NextTab.tsx";
import { UnfinishedTab } from "./UnfinishedTab.tsx";
import { WantedTab } from "./WantedTab.tsx";

export type WorkbenchTab = "next" | "wanted" | "unfinished" | "fields" | "text" | "coverage" | "problems";
/** The panel's own state, saved with the layout. */
export interface WorkbenchPrefs {
  tab?: WorkbenchTab;
  /** Only what the shared filter matches. */
  scoped?: boolean;
  /** Show what was marked as not needed, to take it back. */
  notNeeded?: boolean;
  /** Unfinished: group by type, list notes nothing links to, and reasons that are hidden. */
  byType?: boolean;
  unlinked?: boolean;
  hide?: string[];
  /** Fields: the field being filled in. */
  fill?: { type: string; key: string };
  /** From text: what rows are grouped by. */
  textBy?: "field" | "note";
  /** From text: facts, or names that could be links. */
  textList?: "facts" | "names";
  /** Coverage: the cell whose notes are listed. */
  cell?: { grid: "types" | "history"; row: string; column: string };
}
export interface WorkbenchProps {
  vault: Vault;
  version: number;
  /** The shared filter, or null when there is none. */
  match: ((n: NoteRecord) => boolean) | null;
  selected: string | null;
  prefs: WorkbenchPrefs;
  onPrefs: (p: WorkbenchPrefs) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** Show a note beside the list. */
  onOpen: (path: string) => void;
  /** Open a note in the Text view, at a line of its body. */
  onWrite: (path: string, line?: number) => void;
  onNewNote: (r: NewNoteRequest) => void;
  /** The Problems tab, and how many there are. */
  problems?: ReactNode;
  problemCount?: number;
}

/** Where each tab was scrolled to: opening the Text view hides this panel, and coming back shouldn't start over. */
const scrolls = new Map<string, number>();

export function WorkbenchView(p: WorkbenchProps) {
  const { vault, prefs, onPrefs } = p;
  const tab = prefs.tab ?? "next";
  const set = (x: Partial<WorkbenchPrefs>) => onPrefs({ ...prefs, ...x });
  // saving in the Text view never waits for these lists
  const version = useDeferredValue(p.version), match = useDeferredValue(p.match);
  const scope = prefs.scoped && match ? match : undefined;
  const notNeeded = !!prefs.notNeeded, unlinked = !!prefs.unlinked;
  const wanted = useMemo(() => wantedNotes(vault, { scope, notNeeded }), [vault, version, scope, notNeeded]);   // eslint-disable-line react-hooks/exhaustive-deps
  const unfinished = useMemo(() => unfinishedNotes(vault, { scope, notNeeded, unlinked }), [vault, version, scope, notNeeded, unlinked]);   // eslint-disable-line react-hooks/exhaustive-deps

  const fields = useMemo(() => (tab === "fields" ? fieldsByType(vault, scope) : []), [vault, version, scope, tab]);   // eslint-disable-line react-hooks/exhaustive-deps

  const facts = useMemo(() => suggestions(vault, { scope, rejected: notNeeded }), [vault, version, scope, notNeeded]);   // eslint-disable-line react-hooks/exhaustive-deps

  const clashes = useMemo(() => (tab === "text" ? differences(vault, { scope, rejected: notNeeded }) : []), [vault, version, scope, notNeeded, tab]);   // eslint-disable-line react-hooks/exhaustive-deps

  const boxes = useMemo(() => (tab === "text" ? infoboxDifferences(vault, { scope, rejected: notNeeded }) : []), [vault, version, scope, notNeeded, tab]);   // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => (tab === "text" ? namesToLink(vault, { scope, rejected: notNeeded }) : []), [vault, version, scope, notNeeded, tab]);   // eslint-disable-line react-hooks/exhaustive-deps

  const open = useMemo(() => (tab === "next" ? gaps(vault, scope) : null), [vault, version, scope, tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  const grid = useMemo(() => (tab === "coverage" ? coverage(vault, scope) : null), [vault, version, scope, tab]);   // eslint-disable-line react-hooks/exhaustive-deps

  const body = useRef<HTMLDivElement>(null);
  const key = `${tab}${tab === "text" && prefs.textList === "names" ? "-names" : ""}:${notNeeded}:${tab === "fields" && prefs.fill ? prefs.fill.type + ":" + prefs.fill.key : ""}`;
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = scrolls.get(key) ?? 0; }, [key]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || (e.target as HTMLElement).closest("input, select, textarea")) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".wk-main")].filter((x) => x.offsetParent !== null);
    if (!rows.length) return;
    e.preventDefault();
    const at = rows.indexOf((e.target as HTMLElement).closest<HTMLElement>(".wk-main") ?? (e.target as HTMLElement).closest(".wk-row")?.querySelector<HTMLElement>(".wk-main") as HTMLElement);
    const to = at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
    rows[to].focus();
  };
  const count = (t: WorkbenchTab, label: string, k?: number) => (
    <button role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => set({ tab: t })} data-testid={`wk-tab-${t}`}>{label}{k !== undefined && ` (${k})`}</button>
  );
  return (
    <div className="workbench" role="region" aria-label="Workbench" data-testid="workbench">
      <header>
        <div className="seg" role="tablist">
          {count("next", "Next")}
          {count("wanted", "Wanted", wanted.length)}
          {count("unfinished", "Unfinished", unfinished.length)}
          {count("fields", "Fields")}
          {count("text", "From text", facts.length)}
          {count("coverage", "Coverage")}
          {count("problems", "Problems", p.problemCount)}
        </div>
        {tab !== "problems" && <label className="chk" title={p.match ? undefined : "No filter is set: everything is listed"}>
          <input type="checkbox" checked={!!prefs.scoped} onChange={(e) => set({ scoped: e.target.checked })} data-testid="wk-scoped" /> Only notes matching the filter</label>}
        {tab !== "coverage" && tab !== "next" && tab !== "problems" && <label className="chk"><input type="checkbox" checked={notNeeded} onChange={(e) => set({ notNeeded: e.target.checked })} data-testid="wk-not-needed" /> {tab === "text" ? "Show what was rejected" : "Show what's not needed"}</label>}
      </header>
      {[...vault.workbench.errors, ...(tab === "text" ? vault.prose.errors : [])].map((e) => <div key={e} className="banner error" role="alert">{e}</div>)}
      <div className="wk-body" ref={body} onKeyDown={onKeyDown} onScroll={(e) => scrolls.set(key, e.currentTarget.scrollTop)}>
        {tab === "problems" ? p.problems : open ? <NextTab {...p} gaps={open} set={set} /> : tab === "wanted" ? <WantedTab {...p} list={wanted} /> : grid ? <CoverageTab {...p} grid={grid} set={set} /> : tab === "fields" ? <FieldsTab {...p} list={fields} scope={scope} set={set} /> : tab === "text" ? <FromTextTab {...p} list={facts} clashes={clashes} names={names} boxes={boxes} set={set} /> : <UnfinishedTab {...p} list={unfinished} set={set} />}
      </div>
    </div>
  );
}

/** A long list, a hundred rows at a time. */
export function More({ total, shown, onMore }: { total: number; shown: number; onMore: () => void }): ReactNode {
  return total > shown ? <button className="wk-more" onClick={onMore} data-testid="wk-more">Show more ({total - shown} left)</button> : null;
}
export const PAGE = 100;
