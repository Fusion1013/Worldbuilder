/**
 * A note in reading view: what players see (in the player window, or the GM's preview). The
 * vault given is a player vault, so there's nothing secret to hide here; this only renders.
 * Markdown is turned into React elements by markdown/render.tsx (never HTML), so a note can't inject markup.
 */
import { isPortal, splitNote, type Cursor, type Vault } from "@worldbuilder/core";
import { NotePortals } from "../planes/Portals.tsx";
import { NoteInfluences } from "../almanac/Influences.tsx";
import { colorOf } from "../mapstyle.ts";
import { spanLabel } from "../timeui.ts";
import { fieldName } from "../fieldnames.ts";
import { inline, Markdown, type MdContext } from "../markdown/render.tsx";

const HIDDEN_KEYS = new Set(["type", "coords", "space", "fc-date", "fc-end", "fc-start", "fc-calendar", "date-precision", "aliases", "tags", "icon", "image", "shape", "art", "scenario", "map-hidden", "bounds", "bleeds-as"]);

/** Shown in the portal's own section, or (when it opens) not at all. */
const PORTAL_KEYS = new Set(["leads-to", "exit", "one-way", "needs", "opens", "bleed-radius", "bleed-strength", "trade"]);

/** A value in words; values by season as "winter: terrain ice; summer: …". */
const valueText = (v: unknown): string => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.entries(v).map(([k, x]) => `${k}: ${x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x).map(([a, b]) => `${a.replace(/^env-/, "")} ${String(b)}`).join(", ") : String(x)}`).join("; ") : String(v));

export function ReadNote({ vault, path, cursor, onOpen, onClose }: { vault: Vault; path: string; cursor: Cursor; onOpen: (p: string) => void; onClose?: () => void }) {
  const note = vault.get(path);
  if (!note) return <aside className="note-panel read"><div className="empty">Players don't know about this note.</div></aside>;
  // the title is in the header: drop a first heading that repeats it
  const body = splitNote(note.text).body.replace(/^\s*#\s+(.+)\n?/, (m, h: string) => (h.trim().toLowerCase() === note.title.toLowerCase() ? "" : m));
  const portal = isPortal(vault, note);
  const props = Object.keys(note.data).filter((k) => !k.includes("@") && !HIDDEN_KEYS.has(k) && !(portal && PORTAL_KEYS.has(k)))
    .map((k) => [k, vault.time.valueAt(note, k, cursor)] as const).filter(([, v]) => v !== undefined && v !== null && v !== "");
  const ctx: MdContext = { vault, note, onOpen, headingShift: 1 };
  const img = typeof note.data.image === "string" ? vault.resolveAsset(note.data.image) : undefined;
  return (
    <aside className="note-panel read" data-testid="read-note">
      <header className="note-head">
        <div>
          <h2>{note.title}</h2>
          <div className="note-meta">
            <span className="type-badge" style={{ background: colorOf(vault, note.type) }}>{note.type}</span>
            {vault.time.noteTime(note).dated && <span className="muted">{spanLabel(vault, note)}</span>}
          </div>
        </div>
        {onClose && <button onClick={onClose} aria-label="Close">×</button>}
      </header>
      {img && <img className="read-image" src={vault.assetUrl(img)} alt="" />}
      <NotePortals vault={vault} version={vault.version} note={note} cursor={cursor} onOpen={onOpen} />
      {props.length > 0 && (
        <dl className="read-props">
          {props.map(([k, v]) => <div key={k}><dt title={k}>{fieldName(vault, note.type, k)}</dt><dd>{(Array.isArray(v) ? v : [v]).map((x, i) => <span key={i}>{i ? ", " : ""}{inline(valueText(x), ctx, k + i)}</span>)}</dd></div>)}
        </dl>
      )}
      <div className="read-body"><Markdown text={body} ctx={ctx} /></div>
      <NoteInfluences vault={vault} version={vault.version} note={note} cursor={cursor} onOpen={onOpen} />
    </aside>
  );
}
