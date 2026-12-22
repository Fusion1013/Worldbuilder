/** Import a GEDCOM family tree (RELATIONS.md §10.9): see every note it would make, then write them in one undo step. */
import { useMemo, useRef, useState } from "react";
import { parseGedcom, planGedcom, type Mutation, type Vault } from "@worldbuilder/core";
import { useEscape } from "../util.ts";

export function GedcomImport({ vault, version, run, onClose }: { vault: Vault; version: number; run: (label: string, ms: Mutation[]) => Promise<boolean>; onClose: () => void }) {
  useEscape(onClose);
  const file = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<{ name: string; text: string } | null>(null);
  const [folder, setFolder] = useState(""), [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const read = useMemo(() => (source ? parseGedcom(source.text) : null), [source]);
  const plan = useMemo(() => (read && "records" in read ? planGedcom(vault, read.records, { folder, tag: tag.trim().replace(/^#/, "") || undefined }) : null), [read, vault, version, folder, tag]);   // eslint-disable-line react-hooks/exhaustive-deps
  const made = plan?.people.filter((x) => x.creates).length ?? 0;
  const go = async () => { setBusy(true); const ok = await run(`Import the family tree ${source!.name}`, plan!.mutations); setBusy(false); if (ok) onClose(); else setFailed(true); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !source && onClose()}>
      <div className="modal wide canvas-import" role="dialog" aria-label="Import a family tree" data-testid="gedcom-import">
        <header className="modal-head"><h3>Import a family tree{source && `: ${source.name}`}</h3><div className="spacer" /><button className="icon" onClick={onClose} aria-label="Close">×</button></header>
        <input ref={file} type="file" accept=".ged,.gedcom" hidden data-testid="gedcom-file" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void f.text().then((text) => { setFailed(false); setSource({ name: f.name.replace(/\.[^.]+$/, ""), text }); }); }} />
        {(read && "error" in read) && <div className="bv-error" role="alert">{read.error}</div>}
        {failed && <div className="bv-error" role="alert">Nothing was written: the vault changed or a file couldn't be saved.</div>}
        {!plan && <><p className="muted">Reads a GEDCOM file, which genealogy programs export. Every person becomes a character note, with parents and marriages. You see it all first.</p><footer><button className="primary" autoFocus onClick={() => file.current?.click()}>Choose a file…</button></footer></>}
        {plan && <>
          <div className="ci-body">
            <div className="ci-opts">
              <label>Subfolder of People <input value={folder} placeholder="none" onChange={(e) => setFolder(e.target.value)} data-testid="gedcom-folder" /></label>
              <label>Tag new notes <input value={tag} placeholder="none" onChange={(e) => setTag(e.target.value)} /></label>
              <h4>To check ({plan.warnings.length})</h4>
              <ul className="small">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
            <div className="ci-plan"><div className="ci-list" data-testid="gedcom-plan"><ul>{plan.people.map((n) => <li key={n.path} title={n.path}><b>{n.title}</b> {!n.creates && <span className="muted">has a note, gains </span>}<span className="muted">{n.gains.join(" · ")}</span></li>)}</ul></div></div>
          </div>
          <footer><button onClick={() => setSource(null)}>Back</button><div className="spacer" />
            <span className="muted" data-testid="gedcom-summary">{plan.mutations.length ? `Creates ${made} ${made === 1 ? "person" : "people"}, adds to ${plan.people.length - made}, ${plan.marriages} marriage${plan.marriages === 1 ? "" : "s"}` : "Nothing to import: the vault has all of it"}</span>
            <button className="primary" disabled={busy || !plan.mutations.length} onClick={() => void go()} data-testid="gedcom-go">{busy ? "Importing…" : "Import"}</button></footer>
        </>}
      </div>
    </div>
  );
}
