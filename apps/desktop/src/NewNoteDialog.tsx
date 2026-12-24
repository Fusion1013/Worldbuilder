import { useEffect, useMemo, useRef, useState } from "react";
import { expectedFields, isPlane, type Cursor, type NoteRecord, type Vault } from "@worldbuilder/core";
import { PropertyInput } from "./PropertiesForm.tsx";
import { fieldName, fieldTip } from "./fieldnames.ts";
import { OpensPicker } from "./planes/Portals.tsx";
import { NameDice } from "./language/NameDice.tsx";
import { TypePicker, UnknownType } from "./TypePicker.tsx";
import { BAD_NAME, useEscape } from "./util.ts";

export interface NewNoteRequest {
  space?: string; x?: number; y?: number;
  /** Start the text with what the place is like, when the type has no template. */
  describe?: boolean;
  /** Suggested type and folder (the timeline passes its lane's type). */
  type?: string; folder?: string;
  /** Extra properties, e.g. fc-date and fc-end from a drag on the timeline. */
  props?: Record<string, unknown>;
  /** Shown in the title: "from 1039 to 1041". */
  what?: string;
  /** The name to start with (a link's text, in the Text view). */
  name?: string;
  /** Keep the current note selected after creating (a note made from a link while writing). */
  stay?: boolean;
  /** What it probably is, when that's only a guess: offered, not filled in. */
  hint?: string;
  /** The name links use: under another name, they won't lead to the note. */
  linked?: string;
  /** Where a note of this type would go. The folder follows the type until it's typed in. */
  folderFor?: (type: string, secret: boolean) => string;
  /** Runs when the dialog closes, created or not. */
  onDone?: () => void;
}

interface Props {
  request: NewNoteRequest;
  types: string[];
  exists: (path: string) => boolean;
  templateFor: (type: string) => string | undefined;
  /** Is the type a map (or a subtype)? A map note gets its own space instead of a pin. */
  isMap?: (type: string) => boolean;
  /** For a portal: where it can lead, and when it can open. */
  vault: Vault;
  /** The date of the map: what is spoken there then names the note. */
  cursor?: Cursor;
  /** `another`: open the dialog again for the next one, with the same type and folder. Resolves to whether the note was made. */
  onCreate: (path: string, name: string, type: string, secret: boolean, props: Record<string, unknown>, newType: boolean, another?: { type: string; folder: string }) => void;
  onCancel: () => void;
}

export function NewNoteDialog({ request, types, exists, templateFor, isMap, vault, cursor = null, onCreate, onCancel }: Props) {
  useEscape(onCancel);
  const placed = request.x !== undefined;
  const [name, setName] = useState(request.name ?? "");
  const [type, setType] = useState(request.type ?? (placed ? (types.includes("city") ? "city" : "place") : "note"));
  const template = templateFor(type.trim());
  // types that were there, the one the dialog came with, and one that was just asked for
  const first = useRef(type), [newType, setNewType] = useState<string | null>(null);
  const known = !type.trim() || types.includes(type.trim()) || type.trim() === first.current || type.trim() === newType;
  const [folder, setFolder] = useState(request.folder ?? (request.folderFor?.(type.trim() || "note", request.props?.secret === true) || (placed ? "Places" : "")));
  const [secret, setSecret] = useState(request.props?.secret === true);
  const [leads, setLeads] = useState(""), [opens, setOpens] = useState("");
  const portal = !!vault && (type.trim() === "portal" || vault.schemas.isA(type.trim(), "portal"));
  const ends = useMemo(() => (portal ? [...vault.notes.values()].filter((n) => isPlane(vault, n) || vault.schemas.isA(n.type, "place")).map((n) => n.title).sort((a, b) => a.localeCompare(b)) : []), [portal, vault]);
  const ownFolder = useRef(false);
  const follow = (t: string, s: boolean) => { if (request.folderFor && !ownFolder.current) { const f = t && request.folderFor(t, s); if (f || types.includes(t)) setFolder(f || (placed ? "Places" : "")); } };
  const pickType = (t: string) => { setType(t); follow(t.trim(), secret); };
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const clean = name.trim();
  const path = (folder.trim().replace(/^\/+|\/+$/g, "") ? folder.trim().replace(/^\/+|\/+$/g, "") + "/" : "") + clean + ".md";
  const error = !clean ? "" : BAD_NAME.test(clean) ? "Names can't contain \\ / : * ? \" < > | # ^ [ ]" : exists(path) ? "A note with this name is already in that folder" : "";
  // what notes of this type should have: asked here, so it isn't looked for afterwards
  const [values, setValues] = useState<Record<string, unknown>>({});
  const asked = useMemo(() => {
    const t = type.trim(), schema = vault.schemas.resolve(t);
    return expectedFields(vault, t).filter((f) => !f.names.some((n) => n in (request.props ?? {}) || n === "coords" || (portal && (n === "leads-to" || n === "opens"))))
      .map((f) => ({ key: f.names[0], field: schema?.fields.find((x) => x.name === f.names[0]) })).filter((f) => f.field?.type !== "coords" && f.field?.type !== "shape" && f.field?.type !== "where").slice(0, 8);
  }, [vault, vault.version, type, portal, request.props]);
  const stand = useMemo(() => ({ path, title: clean, folder, hash: "", text: "", data: {}, errors: [], type: type.trim(), tags: [], aliases: [], links: [] }) as NoteRecord, [path, clean, folder, type]);
  const canAdd = !request.onDone && !request.linked && !request.stay && !isMap?.(type.trim());
  const make = (another: boolean) => {
    if (!clean || error || !known) return;
    const mine = Object.fromEntries(asked.filter((f) => values[f.key] !== undefined && values[f.key] !== null && values[f.key] !== "").map((f) => [f.key, values[f.key]]));
    onCreate(path, clean, type.trim() || "note", secret, { ...mine, ...(portal && { ...(leads.trim() && { "leads-to": `[[${leads.trim()}]]` }), ...(opens.trim() && { opens: opens.trim() }) }) }, type.trim() === newType, another ? { type: type.trim() || "note", folder } : undefined);
  };
  const submit = (e: React.FormEvent) => { e.preventDefault(); make(false); };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form className="modal" onSubmit={submit} aria-label="New note">
        <h3>New note{placed ? ` at ${request.x}, ${request.y}` : ""}{request.what ? ` ${request.what}` : ""}</h3>
        <label>Name<input ref={ref} value={name} onChange={(e) => setName(e.target.value)} /></label>
        {vault && !request.linked && !isMap?.(type.trim()) && <NameDice vault={vault} version={vault.version} cursor={cursor} type={type.trim()} place={placed ? { space: request.space ?? vault.defaultSpace, x: request.x!, y: request.y! } : undefined} props={request.props} onName={setName} />}
        <div className="field"><span>Type</span><TypePicker vault={vault} value={type} label="Type" onChange={pickType} onPick={pickType} placeholder="note" /></div>
        {!known && <UnknownType vault={vault} text={type.trim()} onPick={pickType} onCreate={(t) => { setNewType(t); pickType(t); if (!ownFolder.current && request.folderFor) setFolder(request.folder ?? (placed ? "Places" : "")); }} />}
        {newType && type.trim() === newType && <div className="muted">The type “{newType}” is created with the note. Give it fields and an icon in World ▾ → Types.</div>}
        {portal && <>
          <label>Leads to<input value={leads} onChange={(e) => setLeads(e.target.value)} placeholder="a plane or a place" list="wb-portal-ends" data-testid="new-portal-to" /></label>
          <datalist id="wb-portal-ends">{ends.map((t) => <option key={t} value={t} />)}</datalist>
          <label>Opens<OpensPicker vault={vault!} value={opens} onPick={setOpens} /></label>
        </>}
        {request.hint && type.trim() !== request.hint && <div className="muted">Perhaps a <button type="button" className="linkish" onClick={() => pickType(request.hint!)} data-testid="new-note-hint">{request.hint}</button>, by the heading it's under</div>}
        {asked.length > 0 && (
          // the fields' own buttons (pick a date, remove a chip) mustn't create the note
          <div className="new-note-fields" role="group" aria-label="What it should have" data-testid="new-note-fields" onClick={(e) => { if ((e.target as Element).closest("button")) e.preventDefault(); }}>
            {asked.map(({ key, field }) => (
              <div key={type.trim() + key} className="prop-row">
                <label title={fieldTip(key, field)}>{fieldName(vault, type.trim(), key)}</label>
                <div className="prop-input"><PropertyInput vault={vault} note={stand} k={key} value={values[key]} field={field} cursor={cursor} disabled={false} ghost={values[key] === undefined}
                  onSet={(k, v) => setValues((x) => ({ ...x, [k]: v ?? undefined }))} onDelete={(k) => setValues((x) => ({ ...x, [k]: undefined }))} /></div>
              </div>
            ))}
          </div>
        )}
        <label>Folder<input value={folder} onChange={(e) => { ownFolder.current = true; setFolder(e.target.value); }} placeholder="(vault root)" /></label>
        {isMap?.(type.trim())
          ? <div className="muted">A map gets its own space and a frame (bounds) that takes the image's size when you pick its image</div>
          : placed && <div className="muted">Map space: {request.space}</div>}
        <label className="chk"><input type="checkbox" checked={secret} onChange={(e) => { setSecret(e.target.checked); follow(type.trim(), e.target.checked); }} data-testid="new-note-secret" /> GM only: players don't see it</label>
        {request.linked && clean && clean.toLowerCase() !== request.linked.toLowerCase() && <div className="muted">Links say “{request.linked}”: under another name they won't lead here.</div>}
        {template && <div className="muted">Uses the template {template}</div>}
        {error && <div className="banner error">{error}</div>}
        <div className="modal-buttons">
          <button type="button" onClick={onCancel}>Cancel</button>
          {canAdd && <button type="button" onClick={() => make(true)} disabled={!clean || !!error || !known} title={placed ? "Create it here, then ask for the next one, which has no place yet" : "Create it, then ask for the next one"} data-testid="new-note-another">Create and add another</button>}
          <button type="submit" className="primary" disabled={!clean || !!error || !known} title={known ? undefined : "Choose a type, or create this one"}>Create</button>
        </div>
      </form>
    </div>
  );
}
