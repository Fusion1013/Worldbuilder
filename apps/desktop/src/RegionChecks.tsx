import { type Cursor, type Mutation, type Vault } from "@worldbuilder/core";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onOpen: (path: string) => void;
  onClose: () => void;
}

/** Places whose region property and the drawn region borders disagree, with one-click fixes (§7.6). */
export function RegionChecks({ vault, cursor, run, onOpen, onClose }: Props) {
  const issues = vault.regionChecks(cursor);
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
        <header className="modal-head"><h3>Region checks</h3><span className="muted">{when}</span><div className="spacer" /><button className="icon" onClick={onClose} aria-label="Close">×</button></header>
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
      </div>
    </div>
  );
}
