/**
 * The Map panel's Relations layer (RELATIONS.md §7.1): its settings, the chip that changes them,
 * and the overlay for one map. The settings are the panel's own, like Links.
 */
import { useMemo, useState } from "react";
import { boardData, DEFAULT_BOARD, type BoardSettings, type Cursor, type Mutation, type Vault } from "@worldbuilder/core";
import { Ico, Popover } from "../FilterBar.tsx";
import type { MapHandle } from "../mapcoords.ts";
import { MapRelations } from "./MapRelations.tsx";
import type { RelationsLayerState } from "./layerState.ts";

const kindsOf = (vault: Vault, s: RelationsLayerState) => s.kinds ?? [...vault.relations.kinds.values()].filter((k) => !k.derived).map((k) => k.id);
/** No kinds ticked means none here; on a board an empty list means all. */
const settingsOf = (vault: Vault, s: RelationsLayerState): BoardSettings => { const kinds = kindsOf(vault, s); return { ...DEFAULT_BOARD, scope: s.scope, kinds: kinds.length ? kinds : ["(none)"] }; };

export function RelationsLayer(p: {
  vault: Vault; version: number; handle: MapHandle | null; space: string; cursor: Cursor; state: RelationsLayerState; selected: string | null;
  match: Parameters<typeof boardData>[4]; onSelect: (path: string) => void; run?: (label: string, ms: Mutation[]) => Promise<boolean>;
  onPlace?: (path: string, space: string, x: number, y: number) => void; toolActive?: boolean;
}) {
  const { vault, cursor, state } = p;
  const data = useMemo(() => boardData(vault, settingsOf(vault, state), cursor, [], p.match), [vault, p.version, state, cursor, p.match]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <MapRelations vault={vault} version={p.version} handle={p.handle} space={p.space} data={data} selected={p.selected} mode={state.mode}
    tint={state.tint} bundle={state.bundle} labels={state.labels} onSelect={p.onSelect} run={p.run} onPlace={p.onPlace} toolActive={p.toolActive} />;
}

export function RelationsPanel({ vault, version, cursor, state, onChange }: { vault: Vault; version: number; cursor: Cursor; state: RelationsLayerState; onChange: (s: RelationsLayerState) => void }) {
  const set = (x: Partial<RelationsLayerState>) => onChange({ ...state, ...x });
  return (
    <div className="links-ctl">
      <label className="toggle" title="Show relations between places, and between the people and factions there"><input type="checkbox" checked={state.on} onChange={(e) => set({ on: e.target.checked })} data-testid="relations-on" /> <Ico i="🕸" l="Relations" /></label>
      <Popover label="" title="Relation options"><Options vault={vault} version={version} cursor={cursor} state={state} set={set} /></Popover>
    </div>
  );
}

function Options({ vault, version, cursor, state, set }: { vault: Vault; version: number; cursor: Cursor; state: RelationsLayerState; set: (x: Partial<RelationsLayerState>) => void }) {
  const [scope, setScope] = useState(state.scope);
  const data = useMemo(() => boardData(vault, { ...DEFAULT_BOARD, scope: state.scope }, cursor), [vault, version, state.scope, cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const on = new Set(kindsOf(vault, state));
  const cats = new Map<string, { id: string; label: string; count: number }[]>();
  for (const [id, count] of data.kindCounts) {
    const k = vault.relationGraph(data.at).kind(id);
    const cat = k?.category ?? "other";
    (cats.get(cat) ?? cats.set(cat, []).get(cat)!).push({ id, label: k?.auto ? `${k.label} (${id})` : k?.label ?? id, count });
  }
  const toggle = (ids: string[], show: boolean) => { const s = new Set(on); for (const id of ids) if (show) s.add(id); else s.delete(id); set({ kinds: [...s], on: true }); };
  const commit = () => { if (scope.trim() !== state.scope) set({ scope: scope.trim(), on: true }); };
  return (
    <>
      <div className="seg" role="group" aria-label="Which relations">
        {(["all", "selected"] as const).map((m) => <button key={m} className={state.mode === m ? "on" : ""} onClick={() => set({ mode: m, on: true })}>{m === "all" ? "All" : "Selected"}</button>)}
      </div>
      <label className="pick-row">Scope <input value={scope} placeholder="every note (a query, e.g. type = faction)" onChange={(e) => setScope(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} /></label>
      {data.scopeError && <div className="bv-error">{data.scopeError}</div>}
      <div className="pick-list" data-testid="relations-kinds">
        {[...cats].sort(([a], [b]) => a.localeCompare(b)).map(([cat, list]) => {
          const all = list.every((k) => on.has(k.id));
          return (
            <div key={cat}>
              <label className="pick-row"><input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = !all && list.some((k) => on.has(k.id)); }} onChange={() => toggle(list.map((k) => k.id), !all)} />
                <span className="dot" style={{ background: vault.relations.categories.get(cat)?.color }} /> <b>{vault.relations.categories.get(cat)?.label ?? cat}</b></label>
              {list.map((k) => <label key={k.id} className="pick-row rl-kind"><input type="checkbox" checked={on.has(k.id)} onChange={() => toggle([k.id], !on.has(k.id))} /> {k.label} <span className="muted">{k.count}</span></label>)}
            </div>
          );
        })}
      </div>
      <label className="pick-row"><input type="checkbox" checked={state.labels} onChange={(e) => set({ labels: e.target.checked })} /> Labels on lines</label>
      <label className="pick-row" title="Select a faction, ruler or realm: every territory is coloured by how its rulers stand to it"><input type="checkbox" checked={state.tint} onChange={(e) => set({ tint: e.target.checked, on: true })} data-testid="relations-tint" /> Tint territories</label>
      <label className="pick-row" title="With many lines, those that run the same way are drawn as one trunk"><input type="checkbox" checked={state.bundle} onChange={(e) => set({ bundle: e.target.checked })} /> Bundle many lines</label>
      <div className="muted small">People and factions stand where they live or rule. Click a line or a badge to see what it holds.</div>
    </>
  );
}
