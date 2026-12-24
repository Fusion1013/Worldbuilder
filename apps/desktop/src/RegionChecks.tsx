import { useEffect, useMemo, useState } from "react";
import { environmentChecks, relationProblems, type Cursor, type HistoryIssue, type Mutation, type Pt, type RegionIssue, type ShapeIssue, type Vault } from "@worldbuilder/core";
import { issueFixes, shapeIssueId } from "./editor/checks.ts";

/** History warnings the user dismissed, per vault (they're hints, not errors). */
export const dismissedKey = (root: string) => `wb.dismissed:${root}`;
export const issueId = (i: Pick<HistoryIssue, "note" | "text"> & { kind: string }) => `${i.note.path}|${i.kind}|${i.text}`;
export const regionIssueId = (i: RegionIssue) => `${i.note.path}|region|${i.kind}|${i.named ?? ""}|${i.inside ?? ""}`;
/** The map a place with a region issue is on. */
export const regionSpace = (vault: Vault, i: RegionIssue) => i.note.place?.space ?? vault.defaultSpace;
/** What is left to look at: on the map of a space, and in the rest of the world. Ignored ones don't count. */
export function openProblems(vault: Vault, root: string, space: string, l: { shapes: ShapeIssue[]; regions: RegionIssue[]; environment: { note: HistoryIssue["note"]; kind: string; text: string }[]; world: { note: HistoryIssue["note"]; kind: string; text: string }[] }): { here: number; world: number } {
  const d = loadDismissed(root), regions = l.regions.filter((i) => !d.has(regionIssueId(i))), here = regions.filter((i) => regionSpace(vault, i) === space).length;
  return {
    here: here + l.shapes.filter((i) => !d.has(shapeIssueId(i))).length + l.environment.filter((i) => !d.has(issueId(i))).length,
    world: regions.length - here + l.world.filter((i) => !d.has(issueId(i))).length,
  };
}
export function loadDismissed(root: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(dismissedKey(root)) ?? "[]")); } catch { return new Set(); }
}

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onOpen: (path: string) => void;
  root: string;
  onDismissed?: () => void;
  /** The space whose shapes are checked, and its issues. */
  space: string;
  shapes: ShapeIssue[];
  /** Show an issue's place on the map. */
  onShow: (at: Pt, area?: Pt[][][]) => void;
  /** Asked to show the dates (from the Timeline): a new object each time. */
  dates?: { nonce: number } | null;
}

/** The Workbench's Problems (they were a panel of their own): what is wrong on this map, then in the whole world. */
/** Places whose region property and the drawn region borders disagree, with one-click fixes (§7.6). */
export function RegionChecks({ vault, version, cursor, run, onOpen, root, onDismissed, space, shapes, onShow, dates }: Props) {
  const [dismissed, setDismissed] = useState(() => loadDismissed(root));
  const [showDismissed, setShowDismissed] = useState(false);
  const regions = vault.regionChecks(cursor), ignored = (id: string) => dismissed.has(id);
  const issues = regions.filter((i) => showDismissed || !ignored(regionIssueId(i))), openRegions = regions.filter((i) => !ignored(regionIssueId(i)));
  const listed = shapes.filter((i) => showDismissed || !ignored(shapeIssueId(i))), openShapes = shapes.filter((i) => !ignored(shapeIssueId(i)));
  const history = vault.historyChecks();
  const relations = useMemo(() => relationProblems(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<"regions" | "history" | "shapes" | "relations" | "environment">(openShapes.length ? "shapes" : openRegions.length || !history.filter((i) => !dismissed.has(issueId(i))).length ? "regions" : "history");
  useEffect(() => { if (dates && Date.now() - dates.nonce < 3000) setTab("history"); }, [dates]);
  const environment = useMemo(() => (tab === "environment" ? environmentChecks(vault, space, cursor === null ? null : Math.floor(cursor)) : []), [tab, vault, version, space, cursor === null ? null : Math.floor(cursor)]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shownEnvironment = environment.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const shownRelations = relations.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const left = (list: { note: HistoryIssue["note"]; kind: string; text: string }[]) => list.filter((i) => !dismissed.has(issueId(i))).length;
  const visible = history.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const ignore = (id: string, on: boolean) => {
    const next = new Set(dismissed);
    if (on) next.add(id); else next.delete(id);
    setDismissed(next);
    localStorage.setItem(dismissedKey(root), JSON.stringify([...next]));
    onDismissed?.();
  };
  const title = (p?: string) => (p ? vault.get(p)?.title ?? p : "");
  const when = cursor === null ? "timeless" : `on ${vault.calendars.format(Math.floor(cursor))}`;
  const setRegion = (path: string, key: string, region: string) =>
    run(`Set ${key} of ${title(path)} to ${title(region)}`, [{ kind: "setProperty", path, key, value: `[[${title(region)}]]` }]);
  const fixAll = () => {
    const ms: Mutation[] = openRegions.filter((i) => i.inside).map((i) => ({ kind: "setProperty", path: i.note.path, key: i.key, value: `[[${title(i.inside)}]]` }));
    if (ms.length) void run(`Fix the regions of ${ms.length} places`, ms);
  };
  const tabButton = (t: typeof tab, label: string, n: number | null, testid?: string) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)} data-testid={testid}>{label}{n === null ? "" : ` (${n})`}</button>;
  const ignoreButton = (id: string) => <button onClick={() => ignore(id, !ignored(id))} title={ignored(id) ? "List it again" : "It's meant to be this way: leave it out of the list and the counts"}>{ignored(id) ? "Restore" : "Ignore"}</button>;
  const showIgnored = (n: number) => n > 0 && <label className="chk"><input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} /> Show ignored ({n})</label>;
  const regionRow = (i: (typeof regions)[number]) => {
    const id = regionIssueId(i);
    return (
      <div key={id} className={"check-row" + (ignored(id) ? " dismissed" : "")} data-testid="check-row">
        <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button>
        <span>
          {i.kind === "outside" ? <>is outside <b>{title(i.named)}</b>{i.inside ? <> and inside <b>{title(i.inside)}</b></> : " and every drawn region"}</> : <>has no region but is inside <b>{title(i.inside)}</b></>}
          {i.key !== "region" && <span className="muted"> ({i.key})</span>}
        </span>
        <div className="spacer" />
        {i.inside && <button onClick={() => void setRegion(i.note.path, i.key, i.inside!)}>Set to {title(i.inside)}</button>}
        {i.kind === "outside" && !i.inside && <button onClick={() => void run(`Remove ${i.key} from ${i.note.title}`, [{ kind: "deleteProperty", path: i.note.path, key: i.key }])}>Remove</button>}
        {ignoreButton(id)}
      </div>
    );
  };
  const here = issues.filter((i) => regionSpace(vault, i) === space), away = issues.filter((i) => regionSpace(vault, i) !== space);
  return (
      <div className="checks checks-panel" role="region" aria-label="Problems" data-testid="checks-panel">
        <header className="modal-head">
          <span className="muted small">On this map</span>
          <div className="seg" role="tablist" aria-label="On this map">
            {tabButton("shapes", "Shapes", openShapes.length, "checks-shapes-tab")}
            {tabButton("regions", "Regions", openRegions.length, "checks-regions-tab")}
            {tabButton("environment", "Environment", tab === "environment" ? left(environment) : null, "checks-environment-tab")}
          </div>
          <span className="muted small">In the whole world</span>
          <div className="seg" role="tablist" aria-label="In the whole world">
            {tabButton("history", "Dates", left(history), "checks-history-tab")}
            {tabButton("relations", "Relations", left(relations), "checks-relations-tab")}
          </div>
          {(tab === "regions" || tab === "shapes") && <span className="muted">{when}</span>}</header>
        {tab === "shapes" && <>
          <p className="muted">Map features on this map: overlaps in exclusive layers, thin gaps between neighbours, outlines that cross themselves, brush noise, rivers that stop just short of a coast, places in the water. Each fix is one undo step.</p>
          {listed.length === 0 && <div className="empty" data-testid="shapes-ok">No problems with the shapes on this map.</div>}
          {listed.map((i) => (
            <div key={shapeIssueId(i)} className={"check-row" + (ignored(shapeIssueId(i)) ? " dismissed" : "")} data-testid="shape-row">
              <button className="link" onClick={() => onOpen(i.ids[0])}>{title(i.ids[0])}</button>
              <span>{i.text}</span>
              <div className="spacer" />
              <button onClick={() => onShow(i.at, i.area)} title="Show it on the map">Show</button>
              {issueFixes(vault, space, cursor, i).map((f) => (
                <button key={f.label} title={f.title} disabled={typeof f.ms === "string"} onClick={() => { if (typeof f.ms !== "string") void run(f.step, f.ms); }}>{f.label}</button>
              ))}
              {ignoreButton(shapeIssueId(i))}
            </div>
          ))}
          {showIgnored(shapes.length - openShapes.length)}
        </>}
        {tab === "environment" && <>
          <p className="muted">Things that don't fit the land: towns in the water, notes that say something else than the map does, plants and animals found nowhere or almost everywhere, journeys too fast for the ground they cross, encounter tables that can't be read. Hints: ignore what you mean to keep.</p>
          {shownEnvironment.length === 0 && <div className="empty" data-testid="environment-ok">Nothing on this map is at odds with the land.</div>}
          {shownEnvironment.map((i) => (
            <div key={issueId(i)} className={"check-row" + (dismissed.has(issueId(i)) ? " dismissed" : "")} data-testid="environment-row">
              <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button><span>{i.text}</span><div className="spacer" />
              {ignoreButton(issueId(i))}
            </div>
          ))}
          {showIgnored(environment.length - left(environment))}
        </>}
        {tab === "relations" && <>
          <p className="muted">Families and relations that don't add up: children older than their parents or born after them, parents too young or too old, loops, links to notes that don't exist, secrets that another note gives away. A year counts as the whole year. They're hints: ignore the ones that are intended. The ages allowed are set under <code>checks</code> in <code>_worldbuilder/relations.yaml</code>.</p>
          {shownRelations.length === 0 && <div className="empty" data-testid="relations-ok">No problems found.</div>}
          {shownRelations.map((i) => (
            <div key={issueId(i)} className={"check-row" + (dismissed.has(issueId(i)) ? " dismissed" : "")} data-testid="relation-row">
              <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button>
              <span>{i.text}{i.related && <> · <button className="linkish" onClick={() => onOpen(i.related!)}>{title(i.related)}</button></>}</span>
              <div className="spacer" />
              {i.fix && <button onClick={() => void run(`${i.fix!.label} (${i.note.title})`, i.fix!.mutations)}>{i.fix.label}</button>}
              {ignoreButton(issueId(i))}
            </div>
          ))}
          {showIgnored(relations.length - left(relations))}
        </>}
        {tab === "history" && <>
          <p className="muted">Contradictions in the world's history: people taking part after they died, events outside the war they belong to, someone in two places at once, armies late for their battles, broken links in scenarios. They're hints: ignore the ones that are intended.</p>
          {visible.length === 0 && <div className="empty" data-testid="history-ok">No contradictions found.</div>}
          {visible.map((i) => (
            <div key={issueId(i)} className={"check-row" + (dismissed.has(issueId(i)) ? " dismissed" : "")} data-testid="history-row">
              <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button>
              <span>{i.text}{i.related && <> · <button className="linkish" onClick={() => onOpen(i.related!)}>{title(i.related)}</button></>}</span>
              <div className="spacer" />
              {i.fix && <button onClick={() => void run(`Set ${i.fix!.key} of ${i.note.title}`, [{ kind: "setProperty", path: i.note.path, key: i.fix!.key, value: i.fix!.value }])}>Set to {JSON.stringify(i.fix.value).replace(/^"|"$/g, "")}</button>}
              {ignoreButton(issueId(i))}
            </div>
          ))}
          {showIgnored(history.length - left(history))}
        </>}
        {tab === "regions" && <>
        <p className="muted">Places whose <code>region</code> property disagrees with the region borders drawn on the map. A place's region at a date is the dated value in force then.</p>
        {issues.length === 0 && <div className="empty" data-testid="checks-ok">Every place agrees with the borders.</div>}
        {here.map(regionRow)}
        {away.length > 0 && <><h4>On other maps</h4>{away.map(regionRow)}</>}
        {openRegions.filter((i) => i.inside).length > 1 && <footer><button className="primary" onClick={fixAll}>Fix all ({openRegions.filter((i) => i.inside).length})</button></footer>}
        {showIgnored(regions.length - openRegions.length)}
        </>}
      </div>
  );
}
