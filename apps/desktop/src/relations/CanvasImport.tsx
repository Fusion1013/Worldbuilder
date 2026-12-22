/**
 * Import an Obsidian canvas (RELATIONS.md §10.9): pick one, correct how it was read, see every note
 * and relation it would make, then write them in one undo step. The canvas itself isn't touched.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CARD_ROLES, GROUP_ROLES, parseCanvas, planCanvas, type Canvas, type CanvasOptions, type CanvasPlan, type Mutation, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";

const ROLE: Record<string, string> = { house: "A house", event: "A story (event)", union: "Text of the union in it", skip: "Leave out", person: "Person", faction: "Faction" };
const COLORS: [string, string][] = [["2", "orange"], ["1", "red"], ["3", "yellow"], ["4", "green"], ["5", "cyan"], ["6", "purple"], ["none", "none are"]];
const nameOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.canvas$/i, "");
type Tab = "notes" | "relations" | "left";

export function CanvasImport({ vault, version, run, onOpen, onClose }: { vault: Vault; version: number; run: (label: string, ms: Mutation[]) => Promise<boolean>; onOpen: (path: string) => void; onClose: () => void }) {
  const files = useMemo(() => [...new Set(vault.assets.values())].filter((p) => /\.canvas$/i.test(p)).sort(), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [source, setSource] = useState<{ name: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [o, setO] = useState<CanvasOptions>({});
  const [board, setBoard] = useState(true);
  const [tab, setTab] = useState<Tab>("notes");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const start = (name: string, text: string) => { setO({}); setTab("notes"); setError(null); setSource({ name, text }); };
  const open = async (path: string) => {
    try { const c = await vault.fs.read(path); if (c) start(nameOf(path), c.text); else setError(`${path} is gone`); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const canvas = useMemo<Canvas | null>(() => {
    if (!source) return null;
    const c = parseCanvas(source.text);
    return "error" in c ? null : c;
  }, [source]);
  const bad = source && !canvas ? (parseCanvas(source.text) as { error: string }).error : error;
  const plan = useMemo<CanvasPlan | null>(() => (canvas && source ? planCanvas(vault, canvas, source.name, { ...o, board: board && o.tag ? source.name : undefined }) : null), [canvas, source, vault, version, o, board]);   // eslint-disable-line react-hooks/exhaustive-deps
  const set = (x: Partial<CanvasOptions>) => setO((p) => ({ ...p, ...x }));
  const go = async () => {
    if (!plan || !source) return;
    setBusy(true);
    const ok = await run(`Import the canvas ${source.name}`, plan.mutations);
    setBusy(false);
    if (ok) { const b = plan.notes.find((n) => n.type === "board"); if (b) onOpen(b.path); onClose(); }
    else setError("Nothing was written: the vault changed or a file couldn't be saved. See the status bar.");
  };
  const made = plan?.notes.filter((n) => n.creates) ?? [], grown = plan?.notes.filter((n) => !n.creates) ?? [];
  const fresh = plan?.relations.filter((r) => !r.exists) ?? [];
  const kinds = [...vault.relations.kinds.values()].filter((k) => !k.derived && !k.auto);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !source && onClose()}>
      <div ref={box} tabIndex={-1} className="modal wide canvas-import" role="dialog" aria-label="Import a canvas" data-testid="canvas-import" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <header className="modal-head"><h3>Import a canvas{source && `: ${source.name}`}</h3><div className="spacer" /><button className="icon" onClick={onClose} aria-label="Close">×</button></header>
        <input ref={file} type="file" accept=".canvas,application/json" hidden data-testid="canvas-file" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void f.text().then((t) => start(nameOf(f.name), t)); }} />
        {bad && <div className="bv-error" role="alert">{bad}</div>}
        {!plan && <>
          <p className="muted">Turns a family tree or relation chart drawn in Obsidian Canvas into notes. You see everything it would write first, and the canvas stays as it is.</p>
          <div className="ci-files">
            {files.map((p) => <button key={p} onClick={() => void open(p)} data-testid="canvas-pick"><b>{nameOf(p)}</b> <span className="muted">{p}</span></button>)}
            {!files.length && <div className="empty">There are no canvas files in this vault.</div>}
          </div>
          <footer><button onClick={() => file.current?.click()}>Choose a file…</button></footer>
        </>}
        {plan && <>
          <div className="ci-body">
            <div className="ci-opts">
              <label>Subfolder <input value={o.folder ?? ""} placeholder="none" onChange={(e) => set({ folder: e.target.value })} data-testid="canvas-folder" title="Notes go in People, Factions, Relations and History, in this subfolder of each" /></label>
              <label>Tag new notes <input value={o.tag ?? ""} placeholder="none" onChange={(e) => set({ tag: e.target.value.trim().replace(/^#/, "") })} data-testid="canvas-tag" /></label>
              <label className="chk" title="A board shows the notes with this tag"><input type="checkbox" checked={board && !!o.tag} disabled={!o.tag} onChange={(e) => setBoard(e.target.checked)} /> Make a board of them{!o.tag && <span className="muted"> (needs a tag)</span>}</label>
              {plan.counts.unions > 0 && <label>Affairs are the unions coloured <select value={o.affair ?? "2"} onChange={(e) => set({ affair: e.target.value })}>{COLORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
              {plan.labels.length > 0 && <><h4>Lines</h4>
                {plan.labels.map((l) => (
                  <label key={l.key} className="ci-row"><span>{l.label} <span className="muted">{l.count}</span></span>
                    <select value={l.kind} onChange={(e) => set({ labels: { ...o.labels, [l.key]: e.target.value } })} data-testid="canvas-label" aria-label={`Relation for ${l.label}`}>
                      <option value="">Leave out</option>
                      {kinds.flatMap((k) => [<option key={k.id} value={k.id}>{k.label}</option>, ...(k.inverse ? [<option key={"-" + k.id} value={"-" + k.id}>{k.inverse}</option>] : [])])}
                    </select></label>
                ))}</>}
              {plan.groups.length > 0 && <><h4>Groups</h4>
                {plan.groups.map((g) => (
                  <label key={g.id} className="ci-row"><span>{g.label} <span className="muted">{g.people || ""}</span></span>
                    <select value={g.role} onChange={(e) => set({ groups: { ...o.groups, [g.id]: e.target.value as (typeof GROUP_ROLES)[number] } })} aria-label={`What ${g.label} is`} data-testid="canvas-group">{GROUP_ROLES.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></label>
                ))}</>}
              {plan.cards.length > 0 && <details><summary>Cards ({plan.cards.length})</summary>
                {plan.cards.map((c) => (
                  <label key={c.id} className="ci-row"><span>{c.title}{c.exists && <span className="muted"> has a note</span>}</span>
                    <select value={c.role} onChange={(e) => set({ cards: { ...o.cards, [c.id]: e.target.value as (typeof CARD_ROLES)[number] } })} aria-label={`What ${c.title} is`}>{CARD_ROLES.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></label>
                ))}</details>}
            </div>
            <div className="ci-plan">
              <div className="seg" role="tablist">
                <button role="tab" aria-selected={tab === "notes"} className={tab === "notes" ? "on" : ""} onClick={() => setTab("notes")}>Notes ({plan.notes.length})</button>
                <button role="tab" aria-selected={tab === "relations"} className={tab === "relations" ? "on" : ""} onClick={() => setTab("relations")}>Relations ({fresh.length} new)</button>
                <button role="tab" aria-selected={tab === "left"} className={tab === "left" ? "on" : ""} onClick={() => setTab("left")} data-testid="canvas-left-tab">To check ({plan.warnings.length + plan.skipped.length})</button>
              </div>
              <div className="ci-list" data-testid="canvas-plan">
                {tab === "notes" && <>
                  {[["New", made], ["Gains something", grown]].map(([head, list]) => (list as typeof made).length > 0 && <div key={head as string}><h4>{head as string} ({(list as typeof made).length})</h4><ul>
                    {(list as typeof made).map((n) => <li key={n.path} title={n.path}><span className="dot" style={{ background: colorOf(vault, n.type) }} /> <b>{n.title}</b> <span className="muted">{n.gains.join(" · ")}</span></li>)}</ul></div>)}
                  {plan.unchanged > 0 && <p className="muted">{plan.unchanged} note{plan.unchanged > 1 ? "s" : ""} already say{plan.unchanged > 1 ? "" : "s"} the same.</p>}
                </>}
                {tab === "relations" && <><ul>{fresh.map((r) => <li key={r.text}><span className="dot" style={{ background: vault.relations.categories.get(vault.relations.kinds.get(r.kind)?.category ?? "")?.color }} /> {r.text}</li>)}</ul>
                  {plan.relations.length > fresh.length && <p className="muted">{plan.relations.length - fresh.length} more are in the vault already.</p>}</>}
                {tab === "left" && <>
                  {plan.warnings.length > 0 && <><h4>Good to know</h4><ul>{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul></>}
                  {plan.skipped.length > 0 && <><h4>Left out</h4><ul>{plan.skipped.map((s, i) => <li key={i}>{s.text} <span className="muted">{s.why}</span></li>)}</ul></>}
                  {!plan.warnings.length && !plan.skipped.length && <div className="empty">Everything on the canvas was read.</div>}
                </>}
              </div>
            </div>
          </div>
          <footer>
            <button onClick={() => { setSource(null); setError(null); }}>Back</button><div className="spacer" />
            <span className="muted" data-testid="canvas-summary">{plan.mutations.length ? `Creates ${made.length} note${made.length === 1 ? "" : "s"}, adds to ${grown.length}` : "Nothing to import: the vault has all of it"}</span>
            <button className="primary" disabled={busy || !plan.mutations.length} onClick={() => void go()} data-testid="canvas-go">{busy ? "Importing…" : "Import"}</button>
          </footer>
        </>}
      </div>
    </div>
  );
}
