import { useEffect, useRef, useState } from "react";
import { BAD_NAME, useEscape } from "./util.ts";

export interface NewNoteRequest {
  space?: string; x?: number; y?: number;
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
  onCreate: (path: string, name: string, type: string) => void;
  onCancel: () => void;
}

export function NewNoteDialog({ request, types, exists, templateFor, isMap, onCreate, onCancel }: Props) {
  useEscape(onCancel);
  const placed = request.x !== undefined;
  const [name, setName] = useState(request.name ?? "");
  const [type, setType] = useState(request.type ?? (placed ? (types.includes("city") ? "city" : "place") : "note"));
  const template = templateFor(type.trim());
  const [folder, setFolder] = useState(request.folder ?? (placed ? "Places" : ""));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const clean = name.trim();
  const path = (folder.trim().replace(/^\/+|\/+$/g, "") ? folder.trim().replace(/^\/+|\/+$/g, "") + "/" : "") + clean + ".md";
  const error = !clean ? "" : BAD_NAME.test(clean) ? "Names can't contain \\ / : * ? \" < > | # ^ [ ]" : exists(path) ? "A note with this name is already in that folder" : "";
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (clean && !error) onCreate(path, clean, type.trim() || "note"); };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form className="modal" onSubmit={submit} aria-label="New note">
        <h3>New note{placed ? ` at ${request.x}, ${request.y}` : ""}{request.what ? ` ${request.what}` : ""}</h3>
        <label>Name<input ref={ref} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Type<input value={type} onChange={(e) => setType(e.target.value)} list="wb-types" /></label>
        <datalist id="wb-types">{types.map((t) => <option key={t} value={t} />)}</datalist>
        <label>Folder<input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="(vault root)" /></label>
        {isMap?.(type.trim())
          ? <div className="muted">A map gets its own space and a frame (bounds) that takes the image's size when you pick its image</div>
          : placed && <div className="muted">Map space: {request.space}</div>}
        {template && <div className="muted">Uses the template {template}</div>}
        {error && <div className="banner error">{error}</div>}
        <div className="modal-buttons">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary" disabled={!clean || !!error}>Create</button>
        </div>
      </form>
    </div>
  );
}
