import { splitNote, type Cursor, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import { BodyEditor } from "./BodyEditor.tsx";
import { PropertiesForm } from "./PropertiesForm.tsx";
import { colorOf } from "./mapstyle.ts";
import { spanLabel } from "./timeui.ts";
import { renderDataview } from "./DataviewView.ts";

interface Props {
  vault: Vault;
  version: number;
  path: string;
  onOpen: (path: string) => void;
  onShowOnMap: (path: string) => void;
  onOpenSpace: (space: string) => void;
  onOpenMap: (mapPath: string) => void;
  onSetProperty: (path: string, key: string, value: unknown) => void;
  onDeleteProperty: (path: string, key: string) => void;
  onSaveBody: (path: string, text: string, base: string) => Promise<"ok" | "conflict" | "error">;
  onTrash: (path: string) => void;
  cursor: Cursor;
  onCursor: (t: Cursor) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
}

const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim() : "");
const mentions = (v: unknown, path: string, vault: Vault) => (Array.isArray(v) ? v : [v]).some((x) => typeof x === "string" && vault.resolve(linkName(x)) === path);

export function NotePanel(p: Props) {
  const { vault } = p;
  const note = vault.get(p.path);
  if (!note) {
    return <aside className="note-panel"><div className="empty">This note isn't in the vault any more. It was deleted, renamed or undone.</div></aside>;
  }
  const body = splitNote(note.text).body;
  const secret = vault.isSecret(note);
  const secretWhy = note.data.secret === true ? "secret: true" : `in a secret folder (${vault.config.secretFolders.find((f) => note.path.startsWith(f + "/"))}/)`;
  // outgoing links, with the relation their schema gives them
  const seen = new Set<string>();
  const outgoing = note.links.filter((l) => !l.embed).map((l) => {
    const key = l.source.startsWith("property:") ? l.source.slice(9) : null;
    const rel = key ? vault.schemas.field(note.type, key)?.relation ?? key : null;
    return { l, rel };
  }).filter(({ l, rel }) => { const k = l.target.toLowerCase() + "|" + rel; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.rel ? 0 : 1) - (b.rel ? 0 : 1));
  const backlinks = vault.backlinks(note.path).map((b) => {
    const rels = b.links.filter((l) => l.source.startsWith("property:") && vault.resolve(l.target) === note.path)
      .map((l) => vault.schemas.field(b.type, l.source.slice(9))?.relation ?? l.source.slice(9));
    return { b, rel: [...new Set(rels)].join(", ") };
  });
  const childSpaces = vault.spacesAnchoredAt(note.path);
  const isMap = note.type === "map";
  // the note's own timeline: its span, dated changes, and history it takes part in
  const nt = vault.time.noteTime(note);
  const changes = vault.time.changesOf(note);
  const history: { n: NoteRecord; how: string }[] = vault.backlinks(note.path)
    .filter((b) => vault.time.noteTime(b).history && vault.time.noteTime(b).dated)
    .map((b) => ({ n: b, how: mentions(b.data.participants, note.path, vault) ? "took part" : mentions(b.data.at, note.path, vault) ? "here" : mentions(b.data["part-of"], note.path, vault) ? "part of this" : mentions(b.data.stops, note.path, vault) || mentions(b.data.places, note.path, vault) ? "passed through" : "mentions" }))
    .sort((a, b) => vault.time.noteTime(a.n).from - vault.time.noteTime(b.n).from);
  const placeNow = vault.time.placeAt(note, p.cursor);
  const jump = (t: number) => p.onCursor(t);

  return (
    <aside className="note-panel" data-testid="note-panel">
      <header className="note-head">
        <div>
          <h2>{note.title}</h2>
          <div className="note-meta">
            <span className="type-badge" style={{ background: colorOf(vault, note.type) }}>{note.type}</span>
            {secret && <span className="gm big" title={`GM-only: ${secretWhy}. Kept out of player views and exports.`}>GM only</span>}
            <span className="path">{note.path}</span>
          </div>
        </div>
        <div className="note-actions">
          {isMap && <button onClick={() => p.onOpenMap(note.path)}>Open map</button>}
          {childSpaces.map((s) => (
            <button key={s.name} onClick={() => p.onOpenSpace(s.name)} title={`Open the ${s.name} map (${s.units ?? "no units"})`}>
              Open {vault.maps(s.name)[0]?.title ?? s.name}
            </button>
          ))}
          {(note.place || placeNow) && <button onClick={() => p.onShowOnMap(note.path)}>Show on map</button>}
          <button className="danger" onClick={() => p.onTrash(note.path)} title="Moves the file to the vault's .trash folder">Delete</button>
        </div>
      </header>
      <PropertiesForm vault={vault} version={p.version} note={note} cursor={p.cursor} run={p.run}
        onSet={(k, v) => p.onSetProperty(note.path, k, v)} onDelete={(k) => p.onDeleteProperty(note.path, k)} />
      <BodyEditor path={note.path} body={body} onSave={p.onSaveBody}
        dataview={(q, js) => renderDataview(vault, note, q, js, p.onOpen)} dataviewVersion={p.version} />
      {(nt.dated || changes.length > 0 || history.length > 0) && (
        <section className="note-time" data-testid="note-time">
          <h3>Timeline</h3>
          {nt.dated && (
            <div className="time-row">
              <button className="linkish" disabled={!Number.isFinite(nt.from)} onClick={() => jump(nt.from)} title="Move the time cursor here">{spanLabel(vault, note)}</button>
              {p.cursor !== null && !vault.time.exists(note, p.cursor) && <span className="muted"> · not there on {vault.calendars.format(Math.floor(p.cursor))}</span>}
            </div>
          )}
          {nt.errors.map((e) => <div key={e} className="hint">{e}</div>)}
          {changes.map((c) => (
            <div key={c.key} className="time-row">
              <button className="linkish" onClick={() => jump(c.day)}>{vault.calendars.format(c.day, c.precision, nt.calendar)}</button>
              <span> {c.key.split("@")[0]} → {String(c.value).replace(/^\[\[|\]\]$/g, "")}</span>
            </div>
          ))}
          {history.map(({ n, how }) => (
            <div key={n.path} className="time-row">
              <button className="linkish" onClick={() => { const t = vault.time.noteTime(n).from; if (Number.isFinite(t)) jump(t); }}>{spanLabel(vault, n)}</button>
              <button className="link" onClick={() => p.onOpen(n.path)}><span className="dot" style={{ background: colorOf(vault, n.type) }} />{n.title}</button>
              <span className="muted">{how}</span>
            </div>
          ))}
        </section>
      )}
      <section className="links">
        <h3>Links</h3>
        {outgoing.length === 0 && <div className="muted">None</div>}
        {outgoing.map(({ l, rel }) => {
          const t = vault.resolve(l.target);
          const label = <>{rel && <span className="rel">{rel}</span>}{l.target}</>;
          return t
            ? <button key={l.target + rel} className="link" onClick={() => p.onOpen(t)}>{label}</button>
            : <span key={l.target + rel} className="link unresolved" title="No note with this name yet">{label}</span>;
        })}
        <h3>Backlinks</h3>
        {backlinks.length === 0 && <div className="muted">None</div>}
        {backlinks.map(({ b, rel }) => (
          <button key={b.path} className="link" onClick={() => p.onOpen(b.path)} title={rel ? `${b.title}: ${rel} ${note.title}` : undefined}>
            {b.title}{rel && <span className="rel after">{rel}</span>}
          </button>
        ))}
      </section>
    </aside>
  );
}
