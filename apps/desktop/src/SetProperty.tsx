// One property for several notes, as one undo step: from the Explorer's and the Table's selections.
import { useState } from "react";
import type { FieldDef, Mutation, NoteRecord, Vault } from "@worldbuilder/core";
import { fieldName } from "./fieldnames.ts";
import { PropertyInput } from "./PropertiesForm.tsx";
import { clickPlace, FloatingForm } from "./workspace/ask.tsx";

/** A field these notes' types have, with its values filled in from the vocabulary as the Inspector does. */
export function fieldFor(vault: Vault, notes: NoteRecord[], key: string): FieldDef | undefined {
  const f = notes.map((n) => vault.schemas.field(n.type, key)).find(Boolean);
  const from = f?.type !== "enum" ? undefined : f.valuesFrom ?? (!f.values?.length && (f.attribute || f.provides) ? f.attribute ?? f.name : undefined);
  if (!f || !from) return f;
  const voc = vault.environment;
  return { ...f, values: from === "abundance" ? voc.abundance : from === "seasons" ? (vault.calendars.default.def.seasons ?? []).map((s) => s.name) : voc.attributes.get(from)?.values ?? f.values };
}

export function SetPropertyForm({ vault, paths, initial, run, onClose }: {
  vault: Vault; paths: string[]; initial?: string; run: (label: string, ms: Mutation[]) => Promise<boolean>; onClose: () => void;
}) {
  const [{ at, doc }] = useState(clickPlace);
  const notes = paths.map((p) => vault.get(p)).filter((n): n is NoteRecord => !!n);
  const [key, setKey] = useState(initial ?? "");
  const [value, setValue] = useState<unknown>(undefined);
  const [problem, setProblem] = useState("");
  const k = key.trim(), field = k ? fieldFor(vault, notes, k) : undefined;
  const known = [...new Set(notes.flatMap((n) => [...(vault.schemas.resolve(n.type)?.fields ?? []).map((f) => f.name), ...Object.keys(n.data).filter((x) => !x.includes("@"))]))].sort();
  const have = k ? notes.filter((n) => n.data[k] !== undefined).length : 0;
  const empty = value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  if (!notes.length) return null;
  const apply = (v: unknown) => {
    if (!k) { setProblem("Say which property."); return; }
    if (/[:#@]/.test(k)) { setProblem("A property's name can't contain : # or @."); return; }
    const remove = v === undefined;
    const ms: Mutation[] = notes.filter((n) => (remove ? n.data[k] !== undefined : JSON.stringify(n.data[k]) !== JSON.stringify(v)))
      .map((n) => (remove ? { kind: "deleteProperty", path: n.path, key: k } : { kind: "setProperty", path: n.path, key: k, value: v }));
    onClose();
    const what = ms.length === 1 ? vault.get((ms[0] as { path: string }).path)!.title : `${ms.length} notes`;
    if (ms.length) void run(remove ? `Remove ${k} from ${what}` : `Set ${k} of ${what}`, ms);
  };
  /** Enter in the value sets it, too: the box takes its own Enter to finish typing. In a list it adds an item and stays there. */
  const enter = (e: React.KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement, form = t.closest("form");
    if (e.key === "Enter" && !e.shiftKey && t.matches("input")) setTimeout(() => { if (t.ownerDocument.activeElement !== t) form?.requestSubmit(); });
  };
  return (
    <FloatingForm at={at} doc={doc} label="Set a property" testid="set-property" onCancel={onClose} onOutside={() => { if (empty) onClose(); }}
      onSubmit={() => { if (empty) setProblem(k ? "Give it a value." : "Say which property."); else apply(value); }}>
      <h3>Set a property of {notes.length === 1 ? notes[0].title : `${notes.length} notes`}</h3>
      <label>Property <input value={key} list="wb-set-keys" data-testid="set-key" data-autofocus={initial ? undefined : true} spellCheck={false} aria-label="Property"
        onChange={(e) => { setKey(e.target.value); setValue(undefined); setProblem(""); }} /></label>
      <datalist id="wb-set-keys">{known.map((x) => <option key={x} value={x}>{fieldName(vault, notes[0].type, x)}</option>)}</datalist>
      {k && <div className="set-value" data-testid="set-value" onKeyDown={enter}>
        <span className="muted">Value</span>
        <PropertyInput key={k} vault={vault} note={notes[0]} k={k} value={value} field={field} cursor={null} disabled={false} ghost={empty}
          onSet={(_, v) => { setValue(v ?? undefined); setProblem(""); }} onDelete={() => setValue(undefined)} />
      </div>}
      {have > 0 && <div className="muted small">{have === notes.length ? (have === 1 ? "It has" : "All have") : `${have} of them ${have === 1 ? "has" : "have"}`} a value already; this one takes its place.</div>}
      {problem && <div className="hint" role="alert">{problem}</div>}
      <div className="modal-buttons">
        {have > 0 && <button type="button" onClick={() => apply(undefined)} data-testid="set-remove">Remove it</button>}
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary" data-testid="set-ok">Set</button>
      </div>
    </FloatingForm>
  );
}
