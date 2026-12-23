import { useMemo, useState, type ReactNode } from "react";
import { environmentChecks, relationProblems, type Cursor, type HistoryIssue, type Mutation, type Pt, type ShapeIssue, type Vault } from "@worldbuilder/core";
import { issueFixes, shapeIssueId } from "./editor/checks.ts";

/** History warnings the user dismissed, per vault (they're hints, not errors). */
export const dismissedKey = (root: string) => `wb.dismissed:${root}`;
export const issueId = (i: Pick<HistoryIssue, "note" | "text"> & { kind: string }) => `${i.note.path}|${i.kind}|${i.text}`;
export function loadDismissed(root: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(dismissedKey(root)) ?? "[]")); } catch { return new Set(); }
}

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onOpen: (path: string) => void;
  onClose: () => void;
  root: string;
  onDismissed?: () => void;
  /** The space whose shapes are checked, and its issues. */
  space: string;
  shapes: ShapeIssue[];
  /** Show an issue's place on the map. */
  onShow: (at: Pt, area?: Pt[][][]) => void;
  /** Shown as a docked panel (DOCKING.md §4.1), not a dialog: no backdrop, no close button. */
  panel?: boolean;
  /** Open the Workbench, which lists what's missing rather than what's wrong. */
  onWorkbench?: () => void;
}

/** Places whose region property and the drawn region borders disagree, with one-click fixes (§7.6). */
export function RegionChecks({ vault, version, cursor, run, onOpen, onClose, root, onDismissed, space, shapes, onShow, panel, onWorkbench }: Props) {
  const issues = vault.regionChecks(cursor);
  const [dismissed, setDismissed] = useState(() => loadDismissed(root));
  const [showDismissed, setShowDismissed] = useState(false);
  const history = vault.historyChecks();
  const relations = useMemo(() => relationProblems(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<"regions" | "history" | "shapes" | "relations" | "environment">(shapes.length ? "shapes" : issues.length || !history.filter((i) => !dismissed.has(issueId(i))).length ? "regions" : "history");
  const environment = useMemo(() => (tab === "environment" ? environmentChecks(vault, space, cursor === null ? null : Math.floor(cursor)) : []), [tab, vault, version, space, cursor === null ? null : Math.floor(cursor)]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shownEnvironment = environment.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const shownRelations = relations.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const left = (list: { note: HistoryIssue["note"]; kind: string; text: string }[]) => list.filter((i) => !dismissed.has(issueId(i))).length;
  const visible = history.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const dismiss = (i: Parameters<typeof issueId>[0], on: boolean) => {
    const next = new Set(dismissed);
    if (on) next.add(issueId(i)); else next.delete(issueId(i));
    setDismissed(next);
    localStorage.setItem(dismissedKey(root), JSON.stringify([...next]));
    onDismissed?.();
  };
  const title = (p?: string) => (p ? vault.get(p)?.title ?? p : "");
  const when = cursor === null ? "timeless" : `on ${vault.calendars.format(Math.floor(cursor))}`;
  const setRegion = (path: string, key: string, region: string) =>
    run(`Set ${key} of ${title(path)} to ${title(region)}`, [{ kind: "setProperty", path, key, value: `[[${title(region)}]]` }]);
  const fixAll = () => {
    const ms: Mutation[] = issues.filter((i) => i.inside).map((i) => ({ kind: "setProperty", path: i.note.path, key: i.key, value: `[[${title(i.inside)}]]` }));
    if (ms.length) void run(`Fix the regions of ${ms.length} places`, ms);
  };
  const frame = (inner: ReactNode) => panel
    ? <div className="checks checks-panel" role="region" aria-label="Checks" data-testid="checks-panel">{inner}</div>
    : <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="modal wide checks" role="dialog" aria-label="Region checks" onKeyDown={(e) => e.key === "Escape" && onClose()}>{inner}</div>
      </div>;
  return frame(
      <>
        <header className="modal-head">{!panel && <h3>Checks</h3>}
          <div className="seg" role="tablist">
            <button role="tab" className={tab === "regions" ? "on" : ""} onClick={() => setTab("regions")}>Regions ({issues.length})</button>
            <button role="tab" className={tab === "shapes" ? "on" : ""} onClick={() => setTab("shapes")} data-testid="checks-shapes-tab">Shapes ({shapes.length})</button>
            <button role="tab" className={tab === "history" ? "on" : ""} onClick={() => setTab("history")} data-testid="checks-history-tab">History ({history.filter((i) => !dismissed.has(issueId(i))).length})</button>
            <button role="tab" className={tab === "relations" ? "on" : ""} onClick={() => setTab("relations")} data-testid="checks-relations-tab">Relations ({left(relations)})</button>
            <button role="tab" className={tab === "environment" ? "on" : ""} onClick={() => setTab("environment")} data-testid="checks-environment-tab">Environment{tab === "environment" ? ` (${left(environment)})` : ""}</button>
          </div>
          {(tab === "regions" || tab === "shapes") && <span className="muted">{when}</span>}<div className="spacer" />{onWorkbench && <button className="linkish" onClick={onWorkbench} title="Missing and unfinished notes" data-testid="checks-workbench">Workbench</button>}{!panel && <button className="icon" onClick={onClose} aria-label="Close">×</button>}</header>
        {tab === "shapes" && <>
          <p className="muted">Map features on this map: overlaps in exclusive layers, thin gaps between neighbours, outlines that cross themselves, brush noise, rivers that stop just short of a coast, places in the water. Each fix is one undo step.</p>
          {shapes.length === 0 && <div className="empty" data-testid="shapes-ok">No problems with the shapes on this map.</div>}
          {shapes.map((i) => (
            <div key={shapeIssueId(i)} className="check-row" data-testid="shape-row">
              <button className="link" onClick={() => onOpen(i.ids[0])}>{title(i.ids[0])}</button>
              <span>{i.text}</span>
              <div className="spacer" />
              <button onClick={() => onShow(i.at, i.area)} title="Show it on the map">Show</button>
              {issueFixes(vault, space, cursor, i).map((f) => (
                <button key={f.label} title={f.title} disabled={typeof f.ms === "string"} onClick={() => { if (typeof f.ms !== "string") void run(f.step, f.ms); }}>{f.label}</button>
              ))}
            </div>
          ))}
        </>}
        {tab === "environment" && <>
          <p className="muted">Things that don't fit the land: towns in the water, notes that say something else than the map does, plants and animals found nowhere or almost everywhere, journeys too fast for the ground they cross, encounter tables that can't be read. Hints: dismiss what you mean to keep.</p>
          {shownEnvironment.length === 0 && <div className="empty" data-testid="environment-ok">Nothing on this map is at odds with the land.</div>}
          {shownEnvironment.map((i) => (
            <div key={issueId(i)} className={"check-row" + (dismissed.has(issueId(i)) ? " dismissed" : "")} data-testid="environment-row">
              <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button><span>{i.text}</span><div className="spacer" />
              <button onClick={() => dismiss(i, !dismissed.has(issueId(i)))}>{dismissed.has(issueId(i)) ? "Restore" : "Dismiss"}</button>
            </div>
          ))}
          {environment.length > left(environment) && <label className="chk"><input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} /> Show dismissed ({environment.length - left(environment)})</label>}
        </>}
        {tab === "relations" && <>
          <p className="muted">Families and relations that don't add up: children older than their parents or born after them, parents too young or too old, loops, links to notes that don't exist, secrets that another note gives away. A year counts as the whole year. They're hints: dismiss the ones that are intended. The ages allowed are set under <code>checks</code> in <code>_worldbuilder/relations.yaml</code>.</p>
          {shownRelations.length === 0 && <div className="empty" data-testid="relations-ok">No problems found.</div>}
          {shownRelations.map((i) => (
            <div key={issueId(i)} className={"check-row" + (dismissed.has(issueId(i)) ? " dismissed" : "")} data-testid="relation-row">
              <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button>
              <span>{i.text}{i.related && <> · <button className="linkish" onClick={() => onOpen(i.related!)}>{title(i.related)}</button></>}</span>
              <div className="spacer" />
              {i.fix && <button onClick={() => void run(`${i.fix!.label} (${i.note.title})`, i.fix!.mutations)}>{i.fix.label}</button>}
              <button onClick={() => dismiss(i, !dismissed.has(issueId(i)))}>{dismissed.has(issueId(i)) ? "Restore" : "Dismiss"}</button>
            </div>
          ))}
          {relations.length > left(relations) && <label className="chk"><input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} /> Show dismissed ({relations.length - left(relations)})</label>}
        </>}
        {tab === "history" && <>
          <p className="muted">Contradictions in the world's history: people taking part after they died, events outside the war they belong to, someone in two places at once, armies late for their battles, broken links in scenarios. They're hints: dismiss the ones that are intended.</p>
          {visible.length === 0 && <div className="empty" data-testid="history-ok">No contradictions found.</div>}
          {visible.map((i) => (
            <div key={issueId(i)} className={"check-row" + (dismissed.has(issueId(i)) ? " dismissed" : "")} data-testid="history-row">
              <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button>
              <span>{i.text}{i.related && <> · <button className="linkish" onClick={() => onOpen(i.related!)}>{title(i.related)}</button></>}</span>
              <div className="spacer" />
              {i.fix && <button onClick={() => void run(`Set ${i.fix!.key} of ${i.note.title}`, [{ kind: "setProperty", path: i.note.path, key: i.fix!.key, value: i.fix!.value }])}>Set to {JSON.stringify(i.fix.value).replace(/^"|"$/g, "")}</button>}
              <button onClick={() => dismiss(i, !dismissed.has(issueId(i)))}>{dismissed.has(issueId(i)) ? "Restore" : "Dismiss"}</button>
            </div>
          ))}
          {history.length > left(history) && <label className="chk"><input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} /> Show dismissed ({history.filter((i) => dismissed.has(issueId(i))).length})</label>}
        </>}
        {tab === "regions" && <>
        <p className="muted">Places whose <code>region</code> property disagrees with the region borders drawn on the map. A place's region at a date is the dated value in force then.</p>
        {issues.length === 0 && <div className="empty" data-testid="checks-ok">Every place agrees with the borders.</div>}
        {issues.map((i) => (
          <div key={i.note.path} className="check-row" data-testid="check-row">
            <button className="link" onClick={() => onOpen(i.note.path)}>{i.note.title}</button>
            <span>
              {i.kind === "outside" ? <>is outside <b>{title(i.named)}</b>{i.inside ? <> and inside <b>{title(i.inside)}</b></> : " and every drawn region"}</> : <>has no region but is inside <b>{title(i.inside)}</b></>}
              {i.key !== "region" && <span className="muted"> ({i.key})</span>}
            </span>
            <div className="spacer" />
            {i.inside && <button onClick={() => void setRegion(i.note.path, i.key, i.inside!)}>Set to {title(i.inside)}</button>}
            {i.kind === "outside" && !i.inside && <button onClick={() => void run(`Remove ${i.key} from ${i.note.title}`, [{ kind: "deleteProperty", path: i.note.path, key: i.key }])}>Remove</button>}
          </div>
        ))}
        {issues.filter((i) => i.inside).length > 1 && <footer><button className="primary" onClick={fixAll}>Fix all ({issues.filter((i) => i.inside).length})</button></footer>}
        </>}
      </>
  );
}
