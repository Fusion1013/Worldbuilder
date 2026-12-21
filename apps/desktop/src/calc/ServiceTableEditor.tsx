/**
 * The service table editor (POPULATION.md §8.1): every row of the world's table as a line of
 * inputs, edited as a draft and saved to population.yaml in one step (comments and order kept).
 */
import { useEffect, useMemo, useState } from "react";
import {
  compileWhere, editServiceTable, POPULATION_PATH, SERVED, SERVICE_UNITS,
  type Mutation, type ServiceDef, type Vault,
} from "@worldbuilder/core";

interface Props { vault: Vault; version: number; run: (label: string, ms: Mutation[]) => Promise<boolean> }

interface DraftRow { key: string; orig?: string; def: ServiceDef; deleted?: boolean }

const blank = (id: string): ServiceDef => ({ id, label: id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()), category: "trade", per: 1000, unit: "businesses", served: "local", scale: 1, modifiers: [] });
const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function ServiceTableEditor({ vault, version, run }: Props) {
  const table = vault.population.services.table;
  const fresh = () => [...table.values()].map((d) => ({ key: d.id, orig: d.id, def: { ...d } }));
  const [rows, setRows] = useState<DraftRow[]>(fresh);
  const [filter, setFilter] = useState("");
  useEffect(() => { setRows(fresh()); }, [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = useMemo(() => rows.some((r) => r.deleted || !r.orig || r.def.id !== r.orig || JSON.stringify(r.def) !== JSON.stringify(table.get(r.orig))), [rows, table]);
  const ids = rows.filter((r) => !r.deleted).map((r) => r.def.id);
  const problems = (r: DraftRow): string[] => {
    const out: string[] = [];
    if (!r.def.id) out.push("needs a name");
    else if (ids.filter((x) => x === r.def.id).length > 1) out.push("the name is used twice");
    if (!(r.def.per > 0)) out.push("people per one should be above 0");
    if (!(r.def.scale > 0)) out.push("scale should be above 0");
    if (r.def.requires) { const q = compileWhere(r.def.requires, vault); if (!q.ok) out.push(`requires: ${q.error}`); }
    return out;
  };
  const anyProblem = rows.some((r) => !r.deleted && problems(r).length);
  const set = (key: string, patch: Partial<ServiceDef>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, def: { ...r.def, ...patch } } : r)));

  const save = async () => {
    const prev = vault.fileText(POPULATION_PATH);
    const edits = rows.flatMap((r): { id: string; def: ServiceDef | null; rename?: string }[] => {
      if (r.deleted) return r.orig ? [{ id: r.orig, def: null }] : [];
      if (!r.orig) return [{ id: r.def.id, def: r.def }];
      if (r.def.id !== r.orig || JSON.stringify(r.def) !== JSON.stringify(table.get(r.orig))) return [{ id: r.orig, def: r.def, rename: r.def.id !== r.orig ? r.def.id : undefined }];
      return [];
    });
    const text = editServiceTable(prev, edits);
    await run(`Edit the service table (${edits.length} row${edits.length > 1 ? "s" : ""})`, [prev === null ? { kind: "create", path: POPULATION_PATH, text } : { kind: "setText", path: POPULATION_PATH, text, baseText: prev }]);
  };
  const shown = rows.filter((r) => !filter || `${r.def.id} ${r.def.label} ${r.def.category}`.toLowerCase().includes(filter.toLowerCase()));
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));

  return (
    <div className="svc-editor" data-testid="svc-editor">
      <div className="svc-head">
        <span className="muted">The world's service table: every settlement's counts follow it. {vault.population.starter ? "Saving creates population.yaml." : ""}</span>
        <span className="svc-actions">
          <input type="search" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter services" />
          <button onClick={() => { const key = `new-${Date.now()}`; setRows((rs) => [...rs, { key, def: blank("") }]); setFilter(""); }} data-testid="svc-add">Add a service</button>
          <button disabled={!dirty} onClick={() => setRows(fresh())}>Discard</button>
          <button className="primary" disabled={!dirty || anyProblem} onClick={() => void save()} data-testid="svc-save">Save to population.yaml</button>
        </span>
      </div>
      <table className="svc-edit-table">
        <thead>
          <tr>
            <th>Name</th><th>Label</th><th>Category</th><th title="People per business (sv), or per one person or household">People per one</th><th>Counts</th><th title="local: the settlement; catchment: plus its farmers and the villages that come here">Served</th>
            <th title="None below this many served people">Min</th><th title="count = (served / per) ^ scale">Scale</th><th title="A where-query: coast, river, magic >= 3">Requires</th><th title="Note type for Create notes">Note type</th><th />
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const pr = r.deleted ? [] : problems(r);
            return (
              <tr key={r.key} className={r.deleted ? "deleted" : pr.length ? "bad" : ""} title={pr.join("; ")} data-testid={`svc-row-${r.def.id || "new"}`}>
                <td><input value={r.def.id} disabled={r.deleted} onChange={(e) => set(r.key, { id: slug(e.target.value) || e.target.value.toLowerCase() })} aria-label="Name" /></td>
                <td><input value={r.def.label} disabled={r.deleted} onChange={(e) => set(r.key, { label: e.target.value })} aria-label="Label" /></td>
                <td><input value={r.def.category} disabled={r.deleted} onChange={(e) => set(r.key, { category: slug(e.target.value) || "other" })} aria-label="Category" list="svc-categories" /></td>
                <td><input type="number" min={1} value={r.def.per} disabled={r.deleted} onChange={(e) => set(r.key, { per: Number(e.target.value) })} aria-label="People per one" /></td>
                <td><select value={r.def.unit} disabled={r.deleted} onChange={(e) => set(r.key, { unit: e.target.value as ServiceDef["unit"] })} aria-label="Counts">{SERVICE_UNITS.map((u) => <option key={u}>{u}</option>)}</select></td>
                <td><select value={r.def.served} disabled={r.deleted} onChange={(e) => set(r.key, { served: e.target.value as ServiceDef["served"] })} aria-label="Served">{SERVED.map((u) => <option key={u}>{u}</option>)}</select></td>
                <td><input type="number" min={0} value={r.def.min ?? ""} disabled={r.deleted} onChange={(e) => set(r.key, { min: num(e.target.value) })} aria-label="Min" /></td>
                <td><input type="number" min={0.1} step={0.05} value={r.def.scale} disabled={r.deleted} onChange={(e) => set(r.key, { scale: Number(e.target.value) })} aria-label="Scale" /></td>
                <td><input value={r.def.requires ?? ""} disabled={r.deleted} onChange={(e) => set(r.key, { requires: e.target.value.trim() ? e.target.value : undefined })} aria-label="Requires" placeholder="—" /></td>
                <td><input value={r.def.type ?? ""} disabled={r.deleted} onChange={(e) => set(r.key, { type: e.target.value.trim() || undefined })} aria-label="Note type" placeholder="place" list="svc-types" /></td>
                <td><button className="subtle mini" onClick={() => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, deleted: !x.deleted } : x)))} aria-label={r.deleted ? `Keep ${r.def.id}` : `Delete ${r.def.id}`}>{r.deleted ? "↺" : "✕"}</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <datalist id="svc-categories">{[...new Set(rows.map((r) => r.def.category))].map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="svc-types">{vault.schemas.types().map((t) => <option key={t} value={t} />)}</datalist>
    </div>
  );
}
