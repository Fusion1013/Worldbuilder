import { useState } from "react";
import { type Cursor, type HistoryIssue, type Mutation, type Vault } from "@worldbuilder/core";

/** History warnings the user dismissed, per vault (they're hints, not errors). */
export const dismissedKey = (root: string) => `wb.dismissed:${root}`;
export const issueId = (i: HistoryIssue) => `${i.note.path}|${i.kind}|${i.text}`;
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
}

/** Places whose region property and the drawn region borders disagree, with one-click fixes (§7.6). */
export function RegionChecks({ vault, cursor, run, onOpen, onClose, root, onDismissed }: Props) {
  const issues = vault.regionChecks(cursor);
  const [dismissed, setDismissed] = useState(() => loadDismissed(root));
  const [showDismissed, setShowDismissed] = useState(false);
  const history = vault.historyChecks();
  const visible = history.filter((i) => showDismissed || !dismissed.has(issueId(i)));
  const [tab, setTab] = useState<"regions" | "history">(issues.length || !history.filter((i) => !dismissed.has(issueId(i))).length ? "regions" : "history");
  const dismiss = (i: HistoryIssue, on: boolean) => {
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
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide checks" role="dialog" aria-label="Region checks" onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <header className="modal-head"><h3>Checks</h3>
          <div className="seg" role="tablist">
            <button role="tab" className={tab === "regions" ? "on" : ""} onClick={() => setTab("regions")}>Regions ({issues.length})</button>
            <button role="tab" className={tab === "history" ? "on" : ""} onClick={() => setTab("history")} data-testid="checks-history-tab">History ({history.filter((i) => !dismissed.has(issueId(i))).length})</button>
          </div>
          {tab === "regions" && <span className="muted">{when}</span>}<div className="spacer" /><button className="icon" onClick={onClose} aria-label="Close">×</button></header>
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
          {dismissed.size > 0 && <label className="chk"><input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} /> Show dismissed ({history.filter((i) => dismissed.has(issueId(i))).length})</label>}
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
      </div>
    </div>
  );
}
