import { WorldWindow, type WorldSection } from "./WorldWindow.tsx";
import { addStarterTypes, missingStarters } from "./starters.ts";
import { Fragment, useEffect, useMemo, useState } from "react";
import { FIELD_TYPES, OBSIDIAN_TYPES_PATH, planObsidianTypes, syncObsidianTypes, type TypesPlan, TYPES_FOLDER, writeSchemaText, type ClipTo, type FieldDef, type FieldType, type Mutation, type SchemaDraft, type Vault } from "@worldbuilder/core";
import { iconEntries, colorOf } from "./mapstyle.ts";
import { typeColor } from "./util.ts";
import { useUnsaved } from "./Unsaved.tsx";
import { keyWords } from "./fieldnames.ts";

interface Props {
  vault: Vault;
  version: number;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onClose: () => void;
  onGo: (s: WorldSection) => void;
  initial?: string;
}

const pathOf = (vault: Vault, type: string) => vault.schemas.byType.get(type)?.path ?? `${TYPES_FOLDER}/${type}.yaml`;
const csv = (xs?: string[]) => (xs ?? []).join(", ");
const fromCsv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function draftOf(vault: Vault, type: string): SchemaDraft {
  const s = vault.schemas.byType.get(type);
  if (!s) return { name: type[0].toUpperCase() + type.slice(1), fields: [], marker: {}, label: {}, edit: {} };
  return { name: s.name, extends: s.extends, icon: s.icon, color: s.color, template: s.template, fields: s.fields.map((f) => ({ ...f })), marker: { ...s.marker }, label: { ...s.label }, edit: { ...s.edit } };
}

/** Edit `_worldbuilder/types/*.yaml` with a form. Saving edits the YAML in place (comments survive) and can be undone. */
export function SchemaEditor({ vault, version, run, onClose, onGo, initial }: Props) {
  const used = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of vault.notes.values()) m.set(n.type, (m.get(n.type) ?? 0) + 1);
    return m;
  }, [vault, version]);
  const types = useMemo(() => [...new Set([...vault.schemas.types(), ...used.keys()])].sort(), [vault, version, used]);
  const [type, setType] = useState<string | null>(initial ?? types[0] ?? null);
  const [draft, setDraft] = useState<SchemaDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [newType, setNewType] = useState("");
  const [error, setError] = useState<string | null>(null);
  const icons = useMemo(() => iconEntries(vault), [vault, version]);
  const fileText = type ? vault.fileText(pathOf(vault, type)) : null;

  // load the selected schema; reload when its file changes on disk, unless there are unsaved edits
  useEffect(() => { if (type && !dirty) setDraft(draftOf(vault, type)); }, [type, fileText]);  // eslint-disable-line react-hooks/exhaustive-deps

  const missing = missingStarters(vault);
  const addStarters = async () => {
    const ok = await run(`Add ${missing.length} starter types`, addStarterTypes(missing));
    if (ok && type && !dirty) setDraft(draftOf(vault, type));
  };

  // what notes of the type should have (WORKBENCH.md §4.1): its own list, else the one it inherits
  const expected = draft?.expectedFields === undefined || draft.expectedFields === null ? (type && vault.schemas.resolve(type)?.expected?.fields) || [] : draft.expectedFields;
  const isExpected = (name: string) => expected.some((x) => x.includes(name));
  const without = (name: string, to?: string) => expected.map((x) => x.flatMap((y) => (y === name ? (to !== undefined ? [to] : []) : [y]))).filter((x) => x.length);
  const expect = (name: string, on: boolean) => edit({ expectedFields: on ? [...expected, [name]] : without(name) });

  const select = (t: string) => guard(() => { setDirty(false); setError(null); setType(t); setDraft(draftOf(vault, t)); });
  const edit = (patch: Partial<SchemaDraft>) => { setDraft((d) => d && { ...d, ...patch }); setDirty(true); };
  const editField = (i: number, patch: Partial<FieldDef>) => edit({
    // a renamed field stays expected
    ...(patch.name !== undefined && isExpected(draft!.fields[i].name) ? { expectedFields: without(draft!.fields[i].name, patch.name) } : {}),
    fields: draft!.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)),
  });

  const save = async (): Promise<boolean> => {
    if (!type || !draft) return false;
    const path = pathOf(vault, type);
    const prev = vault.fileText(path);
    const names = draft.fields.map((f) => f.name.trim());
    if (names.some((n) => !n)) { setError("Every field needs a name."); return false; }
    if (new Set(names).size !== names.length) { setError("Two fields have the same name."); return false; }
    if (draft.extends && draft.extends === type) { setError("A type can't extend itself."); return false; }
    const text = writeSchemaText(prev, { ...draft, fields: draft.fields.map((f) => ({ ...f, name: f.name.trim() })), ...(draft.expectedFields ? { expectedFields: draft.expectedFields.map((x) => x.map((y) => y.trim()).filter(Boolean)).filter((x) => x.length) } : {}) });
    const ok = await run(`${prev === null ? "Create" : "Edit"} the ${type} type`, [{ kind: "setText", path, text, baseText: prev }]);
    if (ok) { setDirty(false); setError(null); }
    else setError("Couldn't save: the file was changed elsewhere. Reopen the type to see the new version.");
    return ok;
  };
  const { guard, prompt, outside } = useUnsaved({ dirty, what: `the ${type} type`, save, onClose });

  const remove = async () => {
    if (!type) return;
    const path = pathOf(vault, type);
    if (vault.fileText(path) === null) return;
    if (await run(`Delete the ${type} type`, [{ kind: "trash", path }])) { setDirty(false); setDraft(draftOf(vault, type)); }
  };

  const create = () => {
    const t = newType.trim().toLowerCase().replace(/\s+/g, "-");
    if (!t || /[\\/:*?"<>|]/.test(t)) return;
    guard(() => { setNewType(""); setError(null); setDirty(true); setType(t); setDraft(draftOf(vault, t)); });
  };

  const hasFile = type ? vault.fileText(pathOf(vault, type)) !== null : false;
  const resolved = type ? vault.schemas.resolve(type) : null;
  const sizeText = typeof draft?.marker.size === "number" ? String(draft.marker.size) : draft?.marker.size ?? "";

  return (
    <WorldWindow at="types" onGo={(x) => guard(() => onGo(x))} onClose={() => guard(onClose)} outside={outside} prompt={prompt}
      tools={<>{missing.length > 0 && <button onClick={addStarters} title={missing.join(", ")}>Add starter types ({missing.length})</button>}<ObsidianSync vault={vault} version={version} /></>}
      saving={<>
        {hasFile && <button className="danger" onClick={remove} title="Notes of this type keep all their data. You can undo this.">Delete type</button>}
        <div className="spacer" />
        {dirty && type && <button onClick={() => { setDirty(false); setDraft(draftOf(vault, type)); setError(null); }}>Revert</button>}
        <button className="primary" disabled={!dirty} onClick={save}>{hasFile ? "Save" : "Create"}</button>
      </>}>
        <div className="schema-body">
          <div className="schema-list">
            {types.map((t) => (
              <button key={t} className={t === type ? "on" : ""} onClick={() => select(t)}>
                <span className="dot" style={{ background: vault.schemas.has(t) ? colorOf(vault, t) : "transparent", borderColor: colorOf(vault, t) }} />
                <span className="title">{t}</span>
                {!vault.schemas.has(t) && <span className="sub">no schema</span>}
                {used.get(t) ? <span className="count">{used.get(t)}</span> : null}
              </button>
            ))}
            <div className="new-type">
              <input placeholder="new type" value={newType} onChange={(e) => setNewType(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} aria-label="New type name" />
              <button className="icon" onClick={create} title="Create type">+</button>
            </div>
          </div>
          {type && draft ? (
            <div className="schema-form">
              <div className="muted small">{pathOf(vault, type)}{!hasFile && " (not created yet)"} · {used.get(type) ?? 0} notes{resolved && resolved.chain.length > 1 && ` · inherits from ${resolved.chain.slice(1).join(" → ")}`}</div>
              {resolved?.errors.map((e, i) => <div key={i} className="banner warn">{e}</div>)}
              <div className="form-grid">
                <label><span>Name</span><small>What the app calls this type</small><input value={draft.name} onChange={(e) => edit({ name: e.target.value })} /></label>
                <label><span>Based on</span><small>Takes over the fields and look of another type</small>
                  <select value={draft.extends ?? ""} onChange={(e) => edit({ extends: e.target.value || undefined })}>
                    <option value="">—</option>
                    {vault.schemas.types().filter((t) => t !== type).map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label><span>Colour</span><small>Its markers, dots and shapes</small>
                  <span className="row">
                    <input type="color" value={draft.color ?? (resolved?.color ?? typeColor(type)).slice(0, 7)} onChange={(e) => edit({ color: e.target.value })} />
                    {draft.color && <button className="icon" title="Use the inherited colour" onClick={() => edit({ color: undefined })}>×</button>}
                  </span>
                </label>
                <label><span>Icon</span><small>The picture in its marker</small>
                  <span className="row">
                    <select value={draft.icon ?? ""} onChange={(e) => edit({ icon: e.target.value || undefined })}>
                      <option value="">{resolved?.icon && !draft.icon ? `(inherited: ${resolved.icon})` : "—"}</option>
                      {icons.map((i) => <option key={i.name} value={i.name}>{i.name}{i.override ? " (this world)" : ""}</option>)}
                    </select>
                    <span className="type-icon" style={{ background: draft.color ?? resolved?.color ?? typeColor(type) }}>
                      {(draft.icon ?? resolved?.icon) && <img alt="" src={icons.find((i) => i.name === (draft.icon ?? resolved?.icon))?.url} />}
                    </span>
                  </span>
                </label>
                <label><span>Template</span><small>A note whose text new ones start with</small><input value={draft.template ?? ""} placeholder="Templates/City.md" onChange={(e) => edit({ template: e.target.value || undefined })} /></label>
                <label><span>Marker size</span><small>In pixels, or “by” a property</small><input value={sizeText} placeholder="7, or by population"
                  onChange={(e) => { const v = e.target.value.trim(); edit({ marker: { ...draft.marker, size: v === "" ? undefined : /^\d+(\.\d+)?$/.test(v) ? Number(v) : v } }); }} /></label>
                <label><span>Shown from zoom</span><small>Hidden when zoomed out further</small><input type="number" step={0.5} value={draft.marker.minZoom ?? ""} onChange={(e) => edit({ marker: { ...draft.marker, minZoom: e.target.value === "" ? undefined : Number(e.target.value) } })} /></label>
                <label><span>Shown up to zoom</span><small>Hidden when zoomed in further</small><input type="number" step={0.5} value={draft.marker.maxZoom ?? ""} onChange={(e) => edit({ marker: { ...draft.marker, maxZoom: e.target.value === "" ? undefined : Number(e.target.value) } })} /></label>
                <label><span>Names from zoom</span><small>Its name is written from here on</small><input type="number" step={0.5} value={draft.label.showAtZoom ?? ""} onChange={(e) => edit({ label: { showAtZoom: e.target.value === "" ? undefined : Number(e.target.value) } })} /></label>
              </div>
              <h4>Fields</h4>
              <div className="fields">
                <div className="field-row head"><span>Name</span><span>Kind</span><span>Choices, or types it links to</span><span>Relation</span><span>Both ways</span><span>GM only</span><span>Expected</span><span /></div>
                <p className="muted small">Relation: what the link means, in words. Both ways: it holds in either direction, like a marriage. GM only: players don't see it. Expected: the Workbench lists notes without it, and a new note asks for it.</p>
                {draft.fields.map((f, i) => (
                  <Fragment key={i}><div className="field-row">
                    <input value={f.name} aria-label="Field name" onChange={(e) => editField(i, { name: e.target.value })} />
                    <select value={f.type} aria-label="Field type" onChange={(e) => editField(i, { type: e.target.value as FieldType })}>
                      {FIELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    {f.type === "enum"
                      ? <input value={csv(f.values)} placeholder="a, b, c" aria-label="Values" onChange={(e) => editField(i, { values: fromCsv(e.target.value) })} />
                      : f.type === "link" || f.type === "links"
                        ? <input value={csv(f.target)} placeholder="any type" aria-label="Target types" list="wb-schema-types" onChange={(e) => editField(i, { target: fromCsv(e.target.value) })} />
                        : <span className="muted small">—</span>}
                    {f.type === "link" || f.type === "links"
                      ? <input value={f.relation ?? ""} placeholder="ruled by" aria-label="Relation" onChange={(e) => editField(i, { relation: e.target.value || undefined })} />
                      : <span />}
                    <input type="checkbox" checked={!!f.symmetric} disabled={f.type !== "links" && f.type !== "link"} aria-label="Symmetric" onChange={(e) => editField(i, { symmetric: e.target.checked || undefined })} />
                    <input type="checkbox" checked={!!f.secret} aria-label="GM-only" onChange={(e) => editField(i, { secret: e.target.checked || undefined })} />
                    <input type="checkbox" checked={isExpected(f.name)} disabled={!f.name.trim()} aria-label={`Expected: ${f.name}`} title={expected.find((x) => x.includes(f.name) && x.length > 1) ? `Or ${expected.find((x) => x.includes(f.name))!.filter((x) => x !== f.name).join(", ")}` : undefined} onChange={(e) => expect(f.name, e.target.checked)} />
                    <button className="icon" title="Remove field" onClick={() => edit({ fields: draft.fields.filter((_, j) => j !== i), ...(isExpected(f.name) ? { expectedFields: without(f.name) } : {}) })}>×</button>
                  </div>
                  <div className="field-more">
                    <input value={f.label ?? ""} placeholder={f.name ? `Shown as: ${keyWords(f.name)}` : "Shown as"} aria-label={`Shown as: ${f.name}`} title="What the app calls it" onChange={(e) => editField(i, { label: e.target.value || undefined })} />
                    <input value={f.description ?? ""} placeholder="What it's for" aria-label={`What ${f.name} is for`} title="Said in the list of fields to add, and in tooltips" onChange={(e) => editField(i, { description: e.target.value || undefined })} />
                  </div></Fragment>
                ))}
                <button onClick={() => edit({ fields: [...draft.fields, { name: "", type: "text" }] })}>Add field</button>
                {resolved && resolved.chain.length > 1 && (
                  <div className="muted small schema-inherited">Inherited fields (tick the expected ones): {(() => {
                    const names = resolved.fields.filter((f) => !draft.fields.some((d) => d.name === f.name)).map((f) => f.name);
                    return names.length ? names.map((n) => <label key={n} className="chk"><input type="checkbox" checked={isExpected(n)} aria-label={`Expected: ${n}`} onChange={(e) => expect(n, e.target.checked)} /> {n}</label>) : "none";
                  })()}</div>
                )}
              </div>
              <h4>Drawing on the map</h4>
              <div className="form-grid" data-testid="schema-editing">
                <label><span>Layer</span><small>Types in one layer share its rules, like land and lakes</small>
                  <input value={draft.edit?.layer ?? ""} placeholder={resolved?.edit?.layer ? `(inherited: ${resolved.edit.layer})` : type} onChange={(e) => edit({ edit: { ...draft.edit, layer: e.target.value || undefined } })} /></label>
                <label><span>Overlap</span><small>Exclusive: painting takes from the neighbours</small>
                  <select value={draft.edit?.exclusive === undefined ? "" : String(draft.edit.exclusive)} onChange={(e) => edit({ edit: { ...draft.edit, exclusive: e.target.value === "" ? undefined : e.target.value === "siblings" ? "siblings" : e.target.value === "true" } })}>
                    <option value="">{resolved?.edit?.exclusive !== undefined ? `(inherited: ${String(resolved.edit.exclusive)})` : "May overlap"}</option>
                    <option value="false">May overlap</option>
                    <option value="true">Exclusive</option>
                    <option value="siblings">Exclusive among siblings (same part-of)</option>
                  </select></label>
                <label><span>Paint only on</span><small>Where the brush leaves a mark</small>
                  <select value={draft.edit?.clipTo ?? ""} onChange={(e) => edit({ edit: { ...draft.edit, clipTo: (e.target.value || undefined) as ClipTo | undefined } })}>
                    <option value="">{resolved?.edit?.clipTo ? `(inherited: ${resolved.edit.clipTo})` : "Anywhere"}</option>
                    <option value="none">Anywhere</option><option value="land">Land only</option><option value="water">Water only</option><option value="parent">The parent region</option>
                  </select></label>
                <label><span>Fields on the map</span><small>Shown when a shape is selected while editing</small>
                  <input value={csv(draft.edit?.quick)} placeholder="ruler, biome" onChange={(e) => edit({ edit: { ...draft.edit, quick: fromCsv(e.target.value) } })} /></label>
              </div>
              <datalist id="wb-schema-types">{vault.schemas.types().map((t) => <option key={t} value={t} />)}</datalist>
              {error && <div className="banner error">{error}</div>}
            </div>
          ) : <div className="muted pad">Pick a type.</div>}
        </div>
    </WorldWindow>
  );
}

/** Give Obsidian the property types of these schemas (§4.6): adds keys it doesn't type yet. */
function ObsidianSync({ vault, version }: { vault: Vault; version: number }) {
  const [plan, setPlan] = useState<TypesPlan | null>(null);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let dead = false;
    void vault.fs.read(OBSIDIAN_TYPES_PATH).then((c) => { if (!dead) setPlan(planObsidianTypes(vault, c?.text ?? null)); });
    return () => { dead = true; };
  }, [open, vault, version]);
  if (vault.player) return null;
  const apply = async () => {
    const r = await syncObsidianTypes(vault);
    setDone(r.error ?? (r.written ? `Added ${r.add.length} propert${r.add.length === 1 ? "y" : "ies"} to ${OBSIDIAN_TYPES_PATH}.` : "Nothing to add."));
    setPlan(null); setOpen(false);
  };
  return (
    <div className="popover-host">
      <button onClick={() => { setOpen(!open); setDone(null); }} title={`Write property types to ${OBSIDIAN_TYPES_PATH}, so Obsidian shows number fields as numbers`} data-testid="obsidian-sync">
        Obsidian property types{done ? " ✓" : ""}
      </button>
      {done && !open && <div className="popover wide"><div>{done}</div><button onClick={() => setDone(null)}>OK</button></div>}
      {open && (
        <div className="popover wide obsidian-sync" role="dialog" aria-label="Obsidian property types">
          {!vault.config.obsidianTypes && <div className="hint">Turned off in the config (<code>obsidian-types: false</code>).</div>}
          {!plan ? <div className="muted">Reading {OBSIDIAN_TYPES_PATH}…</div>
            : plan.error ? <div className="hint">{plan.error}</div>
            : <>
                <div>{plan.add.length ? <>Adds {plan.add.length} propert{plan.add.length === 1 ? "y" : "ies"} to <code>{OBSIDIAN_TYPES_PATH}</code>. Keys Obsidian already types are left alone.</> : "Obsidian already has a type for every field."}</div>
                {plan.add.length > 0 && <div className="types-list">{plan.add.slice(0, 60).map(([k, t]) => <div key={k}><code>{k}</code> <span className="muted">{t}</span></div>)}{plan.add.length > 60 && <div className="muted">and {plan.add.length - 60} more</div>}</div>}
                {plan.differ.length > 0 && <div className="muted small">Obsidian types these differently and keeps its choice: {plan.differ.map((d) => `${d.key} (${d.obsidian}, the schema says ${d.schema})`).join("; ")}.</div>}
                {plan.conflicts.length > 0 && <div className="muted small">Typed differently by two schemas (the first wins): {plan.conflicts.map((c) => `${c.key}: ${c.types.join(" / ")}`).join("; ")}.</div>}
                <div className="modal-buttons">
                  <button onClick={() => setOpen(false)}>Cancel</button>
                  <button className="primary" disabled={!plan.add.length || !vault.config.obsidianTypes} onClick={() => void apply()} data-testid="obsidian-sync-apply">Add them</button>
                </div>
              </>}
        </div>
      )}
    </div>
  );
}
