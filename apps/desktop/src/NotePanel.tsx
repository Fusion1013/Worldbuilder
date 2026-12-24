import { useRef, useState, type ReactNode } from "react";
import { partTypes, isLanguage, isScript, backlinkLines, formatArea, formatHa, populationFor, populationKind, servicesFor, round, formatLength, lineLength, revealsIn, shapeArea, splitNote, type Place, type Cursor, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import { NoteText } from "./NoteText.tsx";
import { NoteTitle, type RenameFn } from "./NoteTitle.tsx";
import { PropertiesForm } from "./PropertiesForm.tsx";
import { fieldName } from "./fieldnames.ts";
import { colorOf } from "./mapstyle.ts";
import { nextLabel, spanLabel } from "./timeui.ts";
import type { Tool } from "./MapEditor.tsx";
import { newVersionMutations } from "./shapeedit.ts";
import { ExpectedLine } from "./workbench/ExpectedLine.tsx";
import { FoundLine } from "./workbench/Found.tsx";
import { NoteEnvironment } from "./geography/NoteEnvironment.tsx";
import { NoteInfluences } from "./almanac/Influences.tsx";
import { NoteSpeaks } from "./language/People.tsx";
import { HandoutDialog, NoteScript } from "./language/Script.tsx";
import { MissingLink, NoteRelations } from "./NoteRelations.tsx";
import { NotePortals } from "./planes/Portals.tsx";
import { store } from "./workspace/prefs.ts";
import { useWs } from "./workspace/store.ts";
import { EchoSection } from "./planes/Echo.tsx";

interface Props {
  vault: Vault;
  version: number;
  path: string;
  onOpen: (path: string) => void;
  onShowOnMap: (path: string, at?: Place) => void;
  /** Open the timeline at this note and flash it. */
  onShowOnTimeline?: (path: string) => void;
  onOpenSpace: (space: string) => void;
  onOpenMap: (mapPath: string) => void;
  onSetProperty: (path: string, key: string, value: unknown) => void;
  onDeleteProperty: (path: string, key: string) => void;
  /** Open the Text view on the note, at a line of its text. */
  onWrite?: (path: string, line?: number) => void;
  onTrash: (path: string) => void;
  /** Keep the note from players, or not. */
  onHide?: (path: string, on: boolean) => void;
  onRename?: RenameFn;
  /** Make the note a broken link leads to. */
  onCreateLinked?: (target: string) => void;
  cursor: Cursor;
  onCursor: (t: Cursor) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onStatus?: (text: string, kind?: "error") => void;
  /** The space the map shows (new shapes are drawn there). */
  mapSpace: string;
  tool: Tool;
  onTool: (t: Tool) => void;
  /** Open the battle view (or its setup) for a history note. */
  onOpenBattle?: (path: string) => void;
  onEditLanguage?: (path: string) => void;
  /** Preview as players saw things at this session. */
  onPreviewAt?: (sessionPath: string) => void;
  /** Range layers shown on the map. */
  ranges?: string[];
  onRanges?: (paths: string[]) => void;
  /** Pick a where clause for this note's field from the map. */
  onPickWhere?: (key: string) => void;
  /** Back to the Features panel (edit mode). */
  onBack?: () => void;
  /** Only the sections that aren't text (battle, reveals, timeline, shape), for the Text view's sidebar. */
  sectionsOnly?: boolean;
  /** Open a board note in a Graph panel (RELATIONS.md §5). */
  onOpenBoard?: (path: string) => void;
  /** Open a board around this note ("Show relations"). */
  onShowRelations?: (path: string) => void;
  /** Open the population calculator on this note (POPULATION.md §11). */
  onOpenCalc?: (path: string) => void;
  /** Show the settlement's hinterland rings on the map. */
  onShowRings?: (path: string) => void;
  /** Open the Workbench at what the text says. */
  onFromText?: () => void;
}

const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim() : "");
const mentions = (v: unknown, path: string, vault: Vault) => (Array.isArray(v) ? v : [v]).some((x) => typeof x === "string" && vault.resolve(linkName(x)) === path);

type SectionId = "properties" | "links" | "timeline" | "text" | "more";
type Folds = Partial<Record<SectionId, boolean>>;
const SECTIONS: Record<SectionId, string> = { properties: "Properties", links: "Relations and links", timeline: "Timeline", text: "Text", more: "More" };

/** A section of the Inspector that folds away; which ones are folded is remembered. `plain`: just what's in it. */
function Fold({ id, plain, folds, onFold, children }: { id: SectionId; plain?: boolean; folds: Folds; onFold: (id: SectionId, folded: boolean) => void; children: ReactNode }) {
  if (plain) return <>{children}</>;
  return (
    <div className={"np-sec" + (folds[id] ? " folded" : "")} data-sec={id} data-testid={"np-" + id}>
      <h3 className="np-head"><button className="linkish" aria-expanded={!folds[id]} onClick={() => onFold(id, !folds[id])}>{folds[id] ? "▸" : "▾"} {SECTIONS[id]}</button></h3>
      <div className="np-body">{children}</div>
    </div>
  );
}

/** The sections by name, at the top while the note scrolls. */
function SectionLinks({ onGo, has }: { onGo: (id: SectionId) => void; has: (id: SectionId) => boolean }) {
  const short: [SectionId, string][] = [["properties", "Properties"], ["links", "Links"], ["timeline", "Timeline"], ["text", "Text"]];
  return <nav className="np-links" aria-label="Sections of this note" data-testid="np-links">{short.filter(([id]) => has(id)).map(([id, label]) => <button key={id} className="linkish" onClick={() => onGo(id)}>{label}</button>)}</nav>;
}

export function NotePanel(p: Props) {
  const { vault } = p;
  const edits = useWs((w) => w.historyEdits);
  const note = vault.get(p.path), [sheet, setSheet] = useState<string>();
  const [folds, setFolds] = useState(() => store.get<Folds>("wb.inspector.folds", {}));
  const box = useRef<HTMLElement>(null);
  if (!note) {
    return <aside className="note-panel"><div className="empty">This note isn't in the vault any more. It was deleted, renamed or undone.</div></aside>;
  }
  const body = splitNote(note.text).body;
  const scenario = vault.scenarioFor(note);
  const secret = vault.isSecret(note);
  const secretWhy = note.data.secret === true ? "secret: true" : `in a secret folder (${vault.config.secretFolders.find((f) => note.path.startsWith(f + "/"))}/)`;
  const childSpaces = vault.spacesAnchoredAt(note.path);
  // reveals: a secret becomes known to players from a session on
  const sessions = vault.time.sessions(vault.notes.values());
  const revealed = note.data["revealed-in"];
  const revealedTo = typeof revealed === "string" ? vault.resolve(linkName(revealed)) : undefined;
  const isSession = vault.schemas.isA(note.type, "session");
  const reveals = isSession ? revealsIn(vault, note) : [];
  const secretCallouts = (body.match(/^\s*>\s*\[!secret\]/gim) ?? []).length;
  const reveal = (sp: string) => {
    const sn = vault.get(sp);
    if (sn) void p.run(`Reveal ${note.title} in ${sn.title}`, [{ kind: "setProperty", path: note.path, key: "revealed-in", value: `[[${sn.title}]]` }]);
  };
  const isMap = note.type === "map", isText = vault.schemas.isA(note.type, "text");
  // the note's own timeline: its span, dated changes, and history it takes part in
  const nt = vault.time.noteTime(note);
  const changes = vault.time.changesOf(note);
  const history: { n: NoteRecord; how: string }[] = vault.backlinks(note.path)
    .filter((b) => vault.time.noteTime(b).history && vault.time.noteTime(b).dated)
    .map((b) => ({ n: b, how: mentions(b.data.participants, note.path, vault) ? "took part" : mentions(b.data.at, note.path, vault) ? "here" : mentions(b.data["part-of"], note.path, vault) ? "part of this" : mentions(b.data.stops, note.path, vault) || mentions(b.data.places, note.path, vault) ? "passed through" : "mentions" }))
    .sort((a, b) => vault.time.noteTime(a.n).from - vault.time.noteTime(b.n).from);
  const placeNow = vault.time.placeAt(note, p.cursor);
  const jump = (t: number) => p.onCursor(t);
  // what can be added here: a change of one of its values, and history it took part in
  const schema = vault.schemas.resolve(note.type), isPlace = vault.schemas.isA(note.type, "place"), isHistory = vault.schemas.isA(note.type, "event") || isSession;
  const who = vault.schemas.field("event", "participants")?.target, canAct = ["character", "faction"].some((t) => vault.schemas.isA(note.type, t)) || !!who?.some((t) => vault.schemas.isA(note.type, t));
  const canRecord = !note.errors.length && (isPlace || canAct || isHistory || !!schema?.dates || !!schema?.fields.some((f) => f.temporal));
  // a part begins within what it is part of: at the cursor when that is there, else where the whole begins
  const eventDay = isHistory && Number.isFinite(nt.from) && (p.cursor === null || !vault.time.exists(note, p.cursor)) ? nt.from : p.cursor ?? vault.present() ?? 0;
  const eventHere = () => edits.create({ from: vault.calendars.fc(Math.floor(eventDay), "day"),
    suggest: isHistory ? partTypes(vault, note.type) : ["event", "battle", "war", "journey"].filter((t) => vault.schemas.has(t)), props: isPlace ? { at: `[[${note.title}]]` } : isHistory ? { "part-of": `[[${note.title}]]` } : { participants: [`[[${note.title}]]`] } });
  const endSession = () => { const day = Math.floor(p.cursor!); void edits.move(`End ${note.title} on ${vault.calendars.format(day)}`, [{ kind: "setProperty", path: note.path, key: "fc-end", value: vault.calendars.fc(day, "day", nt.calendar) }]); };
  const hasTime = nt.dated || nt.recurring || changes.length > 0 || history.length > 0 || canRecord;
  const folding = { folds, onFold: (id: SectionId, folded: boolean) => { const f = { ...folds, [id]: folded }; setFolds(f); store.set("wb.inspector.folds", f); } };
  const go = (id: SectionId) => {
    if (folds[id]) folding.onFold(id, false);
    setTimeout(() => box.current?.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "start" }), 0);
  };
  // shape: the one in force at the cursor, and the regions this place is in
  const canShape = vault.schemas.isA(note.type, "place") || !!vault.schemas.field(note.type, "shape");
  const shape = vault.shapeAt(note, p.cursor);
  const shapeIssues = vault.shapeProblems(note);
  const shapeKeys = Object.keys(note.data).filter((k) => k === "shape" || k.startsWith("shape@"));
  const shapeDated = shapeKeys.some((k) => k.startsWith("shape@"));
  const containing = canShape ? vault.regionsContaining(note, p.cursor) : [];
  const tool = p.tool;
  const editingThis = (tool.kind === "edit-shape" || tool.kind === "draw") && tool.path === note.path;
  const newVersion = async () => {
    if (p.cursor === null) return;
    const ms = newVersionMutations(vault, note, p.cursor);
    if (typeof ms === "string") { p.onStatus?.(ms, "error"); return; }
    if (await p.run(`New border for ${note.title} from ${vault.calendars.format(Math.floor(p.cursor))}`, ms)) p.onTool({ kind: "edit-shape", path: note.path });
  };

  const only = p.sectionsOnly === true;
  const Box = only ? "div" : "aside";
  return (
    <Box ref={box as never} className={only ? "note-sections" : "note-panel"} data-testid={only ? "note-sections" : "note-panel"}>
      {p.onBack && <button className="linkish back-to-features" onClick={p.onBack} data-testid="back-to-features">← Features</button>}
      {!only && <header className="note-head">
        <div>
          <NoteTitle key={note.path} path={note.path} title={note.title} onRename={p.onRename} />
          <div className="note-meta">
            <span className="type-badge" style={{ background: colorOf(vault, note.type) }}>{note.type}</span>
            {secret && <span className="gm big" title={`GM-only: ${secretWhy}. Kept out of player views and exports.`}>GM only</span>}
            <span className="path">{note.path}</span>
          </div>
        </div>
        <div className="note-actions">
          {isMap && <button onClick={() => p.onOpenMap(note.path)}>Open map</button>}
          {isLanguage(vault, note) && p.onEditLanguage && <button onClick={() => p.onEditLanguage!(note.path)} data-testid="open-language">Open language editor</button>}
          {isText && <button onClick={() => setSheet(note.path)} data-testid="open-handout">Handout…</button>}
          {vault.schemas.isA(note.type, "board") && p.onOpenBoard && <button onClick={() => p.onOpenBoard!(note.path)} data-testid="open-board">Open board</button>}
          {childSpaces.map((s) => (
            <button key={s.name} onClick={() => p.onOpenSpace(s.name)} title={`Open the ${s.name} map (${s.units ?? "no units"})`}>
              Open {vault.maps(s.name)[0]?.title ?? s.name}
            </button>
          ))}
          {(note.place || placeNow) && <button onClick={() => p.onShowOnMap(note.path)}>Show on map</button>}
          {p.onHide && (note.data.secret === true || !vault.isSecret(note)) && <button onClick={() => p.onHide!(note.path, note.data.secret !== true)} title={note.data.secret === true ? "Players will see it again" : "Players don't see it, nor links to it"} data-testid="note-hide">{note.data.secret === true ? "Show to players" : "Hide from players"}</button>}
          <button className="danger" onClick={() => p.onTrash(note.path)} title="Moves the file to the vault's .trash folder">Delete</button>
        </div>
      </header>}
      {p.onOpenBattle && (scenario || ["battle", "war", "journey", "spread"].some((t) => vault.schemas.isA(note.type, t))) && (
        <section className="note-battle" data-testid="note-battle">
          {scenario?.compiled
            ? <><button className="primary" onClick={() => p.onOpenBattle!(note.path)}>⚔ Open {vault.schemas.isA(note.type, "war") ? "war" : vault.schemas.isA(note.type, "journey") ? "journey" : vault.schemas.isA(note.type, "spread") ? "spread" : "battle"} view</button>
              <span className="muted"> {scenario.compiled.s.units.length} unit{scenario.compiled.s.units.length === 1 ? "" : "s"} · {scenario.compiled.phases.length} phase{scenario.compiled.phases.length === 1 ? "" : "s"}{scenario.warnings.length ? ` · ${scenario.warnings.length} warning${scenario.warnings.length === 1 ? "" : "s"}` : ""}</span></>
            : scenario?.errors.length
              ? <><div className="hint">{scenario.errors.join("; ")}</div><button onClick={() => p.onOpenBattle!(note.path)}>Details</button></>
              : <button onClick={() => p.onOpenBattle!(note.path)} title="Units, keyframes and phases you can play like a video">⚔ Create scenario…</button>}
        </section>
      )}
      {(secret || revealed !== undefined) && (
        <section className="note-reveal" data-testid="note-reveal">
          <h3>Players</h3>
          {revealed !== undefined
            ? <div className="time-row">
                <span>Known to players from </span>
                {revealedTo ? <button className="linkish" onClick={() => p.onOpen(revealedTo)}>{vault.get(revealedTo)!.title}</button> : <span className="hint">{String(revealed)} (no such session)</span>}
                <span> on.</span>
                <button className="subtle" onClick={() => void p.run(`Hide ${note.title} from players again`, [{ kind: "deleteProperty", path: note.path, key: "revealed-in" }])}>Hide again</button>
              </div>
            : <div className="time-row">
                <span className="muted">Players don't know about this yet.</span>
                {sessions.length > 0
                  ? <select value="" aria-label="Reveal in session" data-testid="reveal-in" onChange={(e) => e.target.value && reveal(e.target.value)}>
                      <option value="">Reveal in…</option>
                      {[...sessions].reverse().map((n) => <option key={n.path} value={n.path}>{n.title}</option>)}
                    </select>
                  : <span className="muted"> Add a session note to reveal it in.</span>}
              </div>}
          {secretCallouts > 0 && <div className="muted small">{secretCallouts} secret callout{secretCallouts > 1 ? "s" : ""} in the text: reveal one by linking a session in its title, <code>&gt; [!secret] [[Session 4]]</code>.</div>}
        </section>
      )}
      {isSession && (
        <section className="note-reveal" data-testid="session-reveals">
          <h3>Revealed this session</h3>
          {reveals.length === 0 ? <div className="muted">Nothing yet. A secret note's <code>revealed-in</code> names the session it becomes known in.</div>
            : reveals.map((r) => <button key={r.path} className="link" onClick={() => p.onOpen(r.path)}><span className="dot" style={{ background: colorOf(vault, r.type) }} />{r.title}</button>)}
          {p.onPreviewAt && <div><button onClick={() => p.onPreviewAt!(note.path)} title="What players knew after this session">Preview as players saw it then</button></div>}
        </section>
      )}
      {!only && p.mapSpace && <EchoSection vault={vault} note={note} space={p.mapSpace} cursor={p.cursor} run={p.run} onOpen={p.onOpen} />}
      {!only && <NotePortals vault={vault} version={p.version} note={note} cursor={p.cursor} onOpen={p.onOpen} onJump={jump} onShowOnMap={p.onShowOnMap} onOpenMap={p.onOpenMap} mapSpace={p.mapSpace} run={p.run} />}
      {!only && <SectionLinks onGo={go} has={(id) => id !== "timeline" || hasTime} />}
      {!only && <Fold id="properties" {...folding}>
        <ExpectedLine key={note.path} vault={vault} note={note} run={p.run} />
        <FoundLine key={"found " + note.path} vault={vault} version={p.version} note={note} run={p.run} onLook={p.onFromText} />
        <PropertiesForm vault={vault} version={p.version} note={note} cursor={p.cursor} run={p.run} mapSpace={p.mapSpace} ranges={p.ranges} onRanges={p.onRanges} onPickWhere={p.onPickWhere} onOpen={p.onOpen} onCreate={p.onCreateLinked}
          onSet={(k, v) => p.onSetProperty(note.path, k, v)} onDelete={(k) => p.onDeleteProperty(note.path, k)} />
      </Fold>}
      {!only && <Fold id="links" {...folding}>
        <NoteRelations vault={vault} note={note} cursor={p.cursor} onOpen={p.onOpen} onCreate={p.onCreateLinked} onShow={p.onShowRelations} />
        <NoteLinks vault={vault} note={note} onOpen={p.onOpen} onCreate={p.onCreateLinked} />
      </Fold>}
      <Fold id="timeline" plain={only} {...folding}>
        {hasTime && (
          <section className="note-time" data-testid="note-time">
            {only && <h3>Timeline</h3>}
            {nt.dated && (
              <div className="time-row">
                <button className="linkish" disabled={!Number.isFinite(nt.from)} onClick={() => jump(nt.from)} title="Move the time cursor here">{spanLabel(vault, note)}</button>
                {p.cursor !== null && !vault.time.exists(note, p.cursor) && <span className="muted"> · not there on {vault.calendars.format(Math.floor(p.cursor))}</span>}
                {p.onShowOnTimeline && <> · <button className="linkish" onClick={() => p.onShowOnTimeline!(note.path)} title="Open the timeline at this note">Show on timeline</button></>}
              </div>
            )}
            {nt.recurring && (() => {
              const next = nextLabel(vault, note, p.cursor);
              return (
                <div className="time-row" data-testid="note-repeats">
                  <span>{spanLabel(vault, note)}</span>
                  {next ? <> · <button className="linkish" onClick={() => jump(next.day)} title="Move the time cursor there">{next.text}</button></>
                    : <span className="muted"> · {vault.time.neverOccurs(note) ? (nt.pattern ? "no year has this date" : "this never happens") : nt.pattern || vault.hints(note).every((h) => h.key !== "occurs") ? "not again" : "can't be read; see occurs"}</span>}
                  {p.onShowOnTimeline && <> · <button className="linkish" onClick={() => p.onShowOnTimeline!(note.path)} title="Open the timeline at this note">Show on timeline</button></>}
                </div>
              );
            })()}
            {nt.errors.map((e) => <div key={e} className="hint">{e}</div>)}
            {changes.map((c) => (
              <div key={c.key} className="time-row">
                <button className="linkish" onClick={() => jump(c.day)}>{vault.calendars.format(c.day, c.precision, nt.calendar)}</button>
                <span> {fieldName(vault, note.type, c.key.split("@")[0])} → {String(c.value).replace(/^\[\[|\]\]$/g, "")}</span>
                {!note.errors.length && <span className="time-tools"><button className="icon" title="Edit this change" aria-label={`Edit ${c.key}`} onClick={() => edits.setRecording({ path: note.path, key: c.key })} data-testid="change-edit">✎</button>
                  <button className="icon" title="Remove this change" aria-label={`Remove ${c.key}`} onClick={() => void p.run(`Remove ${c.key} from ${note.title}`, [{ kind: "deleteProperty", path: note.path, key: c.key }])} data-testid="change-remove">×</button></span>}
              </div>
            ))}
            {history.map(({ n, how }) => (
              <div key={n.path} className="time-row">
                <button className="linkish" onClick={() => { const t = vault.time.noteTime(n).from; if (Number.isFinite(t)) jump(t); }}>{spanLabel(vault, n)}</button>
                <button className="link" onClick={() => p.onOpen(n.path)}><span className="dot" style={{ background: colorOf(vault, n.type) }} />{n.title}</button>
                <span className="muted">{how}</span>
              </div>
            ))}
            {canRecord && <div className="time-row time-add">
              <button onClick={() => edits.setRecording({ path: note.path })} title="A value of this note that is another from a date on" data-testid="record-change">Record a change…</button>
              {(isPlace || canAct || (isHistory && !isSession)) && <button onClick={eventHere} title={isHistory ? "New history that is part of this" : isPlace ? "New history that happened here" : "New history this took part in"} data-testid="add-event">{isHistory ? "Add a part…" : isPlace ? "Add event here…" : "Add event…"}</button>}
              {isSession && <button disabled={p.cursor === null || (nt.start && p.cursor < nt.start.from)} onClick={endSession} title={p.cursor === null ? "Go to the date the party stopped at first" : nt.start && p.cursor < nt.start.from ? "The date is before the session begins" : `The party stopped on ${vault.calendars.format(Math.floor(p.cursor))}`} data-testid="end-session">End session here</button>}
            </div>}
          </section>
        )}
      </Fold>
      {!only && <Fold id="text" {...folding}>
        <NoteText vault={vault} version={p.version} note={note} onOpen={p.onOpen} onEdit={p.onWrite && ((line) => p.onWrite!(note.path, line))} />
      </Fold>}
      <Fold id="more" plain={only} {...folding}>
        <NoteEnvironment vault={vault} version={p.version} note={note} cursor={p.cursor} onOpen={p.onOpen} />
        {!only && <NoteInfluences vault={vault} version={p.version} note={note} cursor={p.cursor} onOpen={p.onOpen} onJump={jump} />}
        {p.onOpenCalc && <PopulationSection vault={vault} note={note} cursor={p.cursor} onOpenCalc={p.onOpenCalc} onShowRings={p.onShowRings} onOpen={p.onOpen} />}
        {canShape && (
          <section className="note-shape" data-testid="note-shape">
            <h3>Shape</h3>
            {shape ? (
              <div className="time-row">
                <span>{shape.shape.kind === "area" ? `Area ${formatArea(shapeArea(shape.shape), vault.spaceDef(shape.space).units ?? "")}` : `Length ${formatLength(lineLength(shape.shape.lines[0]), vault.spaceDef(shape.space).units ?? "")}`}</span>
                <span className="muted"> · {shape.path}{shapeDated ? ` (${shape.key})` : ""}{shape.space !== p.mapSpace ? ` · on the ${shape.space} map` : ""}</span>
              </div>
            ) : shapeKeys.length > 0 ? <div className="muted">No shape at this date.</div> : <div className="muted">No shape. Draw its border or course on the map.</div>}
            {shapeIssues.map((e) => <div key={e} className="hint">{e}</div>)}
            <div className="shape-actions">
              {editingThis
                ? <button className="primary" onClick={() => p.onTool({ kind: "none" })}>Done</button>
                : shape
                  ? <button disabled={shape.space !== p.mapSpace} onClick={() => p.onTool({ kind: "edit-shape", path: note.path })} title="Move, add and delete points on the map">Edit shape</button>
                  : <>
                      <button onClick={() => p.onTool({ kind: "draw", path: note.path, shape: "area" })} title="Click its border on the map">Draw area</button>
                      <button onClick={() => p.onTool({ kind: "draw", path: note.path, shape: "line" })} title="Click its course on the map (a river or road)">Draw line</button>
                    </>}
              {shape && p.cursor !== null && !editingThis && (
                <button onClick={() => void newVersion()} title="The shape changes from the time cursor's date (a border change); earlier dates keep the old one">New version from {vault.calendars.format(Math.floor(p.cursor))}</button>
              )}
              {shapeKeys.length > 0 && !editingThis && (
                <button className="danger subtle" title="Remove the shape properties (the files stay)" onClick={() => void p.run(`Remove the shape of ${note.title}`, shapeKeys.map((k) => ({ kind: "deleteProperty" as const, path: note.path, key: k })))}>Remove</button>
              )}
            </div>
            {containing.length > 0 && <div className="muted">Inside: {containing.map((r, k) => <span key={r.path}>{k ? ", " : ""}<button className="linkish" onClick={() => p.onOpen(r.path)}>{r.title}</button></span>)}</div>}
          </section>
        )}
        {!only && isScript(vault, note) && <NoteScript vault={vault} version={p.version} note={note} onEdit={vault.player || !p.onEditLanguage ? undefined : () => p.onEditLanguage!(note.path)} />}
        {!only && <NoteSpeaks vault={vault} version={p.version} note={note} cursor={p.cursor} onOpen={p.onOpen} />}
      </Fold>
      {sheet === note.path && isText && <HandoutDialog key={note.path} vault={vault} version={p.version} note={note} onClose={() => setSheet(undefined)} />}
    </Box>
  );
}

/** The population calculator's key figures for a settlement, folded (POPULATION.md §11). */
function PopulationSection({ vault, note, cursor, onOpenCalc, onShowRings, onOpen }: { vault: Vault; note: NoteRecord; cursor: Cursor; onOpenCalc: (path: string) => void; onShowRings?: (path: string) => void; onOpen?: (path: string) => void }) {
  if (populationKind(vault, note) !== "settlement") return null;
  const r = populationFor(vault, note, cursor);
  if (!(r.population > 0)) return null;
  const outer = r.rings.at(-1)!.outerKm;
  return (
    <section className="note-population" data-testid="note-population">
      <details>
        <summary><h3>Population</h3><span className="muted">{r.feasible ? `needs ${formatHa(r.total.value)}, ${round(outer, 1)} km out` : "can't be fed as set"}</span></summary>
        {r.feasible && <div className="time-row">
          <span>Arable {formatHa(r.uses.arable.value)}</span>
          {r.mode === "with-farmers" && <span className="muted"> · {Math.round(r.rural.value).toLocaleString("en-US")} farming people · {round((r.urbanShare?.value ?? 0) * 100)} % urban</span>}
          {r.mode === "farming" && <span className="muted"> · everyone farms</span>}
        </div>}
        <ServicesLine vault={vault} note={note} cursor={cursor} onOpen={onOpen} />
        {r.hints.slice(0, 2).map((h) => <div key={h} className="hint">{h}</div>)}
      </details>
      <div className="shape-actions">
        <button onClick={() => onOpenCalc(note.path)} data-testid="open-calc">Open calculator</button>
        {onShowRings && note.place && <button onClick={() => onShowRings(note.path)} data-testid="show-rings">🌾 Rings on map</button>}
      </div>
    </section>
  );
}

/** The settlement's biggest services, and where its people go for the ones it hasn't (POPULATION.md §8.2). */
function ServicesLine({ vault, note, cursor, onOpen }: { vault: Vault; note: NoteRecord; cursor: Cursor; onOpen?: (path: string) => void }) {
  const s = servicesFor(vault, note, cursor);
  const top = s.rows.filter((x) => x.unit === "businesses" && x.count > 0 && !x.secret).sort((a, b) => b.count - a.count).slice(0, 5);
  const away = new Map<string, { title: string; ids: string[] }>();
  for (const x of s.rows) if (x.count === 0 && x.servedFrom && !x.secret) { const e = away.get(x.servedFrom.path) ?? { title: x.servedFrom.title, ids: [] }; e.ids.push(x.label.toLowerCase()); away.set(x.servedFrom.path, e); }
  if (!top.length && !away.size) return null;
  return (
    <div className="time-row services-line" data-testid="note-services">
      {top.length > 0 && <div>Services: {top.map((x) => `${x.count.toLocaleString("en-US")} ${x.label.toLowerCase()}${x.count > 1 ? "s" : ""}`).join(", ")}</div>}
      {[...away].map(([path, e]) => (
        <div key={path} className="muted">Goes to {onOpen ? <button className="linkish" onClick={() => onOpen(path)}>{e.title}</button> : e.title} for {e.ids.slice(0, 4).join(", ")}{e.ids.length > 4 ? ` and ${e.ids.length - 4} more` : ""}</div>
      ))}
    </div>
  );
}

/** A note's outgoing links (with the relation their schema gives them) and its backlinks. */
/** Link syntax as it reads: [[A|b]] → b, [[A#h]] → A > h, and **, *, ` marks dropped. */
const plainLinks = (t: string) => t.replace(/!?\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b || a.replace("#", " > ")).replace(/(\*\*|__|==|~~|`)/g, "");

/** A property link that is a relation (a link field of the note's schema), listed under Relations instead. */
const isRelationLink = (vault: Vault, n: NoteRecord, source: string) => {
  if (!source.startsWith("property:")) return false;
  const key = source.slice(9).split("@")[0];
  const t = vault.schemas.field(n.type, key)?.type;
  return t === "link" || t === "links";
};

/**
 * Outgoing links and backlinks. With `context` (the Text view), each backlink shows the lines that link here.
 * Links that are relations (link fields of the schema) are left to the Relations section.
 */
export function NoteLinks({ vault, note, onOpen, onCreate, context }: { vault: Vault; note: NoteRecord; onOpen: (path: string) => void; onCreate?: (target: string) => void; context?: boolean }) {
  // outgoing links, with the relation their schema gives them
  const seen = new Set<string>();
  const outgoing = note.links.filter((l) => !l.embed && !isRelationLink(vault, note, l.source)).map((l) => {
    const key = l.source.startsWith("property:") ? l.source.slice(9) : null;
    const rel = key ? vault.schemas.field(note.type, key)?.relation ?? key : null;
    return { l, rel };
  }).filter(({ l, rel }) => { const k = l.target.toLowerCase() + "|" + rel; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.rel ? 0 : 1) - (b.rel ? 0 : 1));
  const backlinks = vault.backlinks(note.path).filter((b) => b.links.some((l) => vault.resolve(l.target) === note.path && !isRelationLink(vault, b, l.source))).map((b) => {
    const rels = b.links.filter((l) => l.source.startsWith("property:") && vault.resolve(l.target) === note.path)
      .map((l) => vault.schemas.field(b.type, l.source.slice(9))?.relation ?? l.source.slice(9));
    return { b, rel: [...new Set(rels)].join(", ") };
  });
  const lines = context ? new Map(backlinkLines(vault, note.path).map((b) => [b.path, b.lines])) : null;
  return (
    <section className={"links" + (context ? " with-context" : "")}>
      <h3>Links</h3>
      {outgoing.length === 0 && <div className="muted">None</div>}
      {outgoing.map(({ l, rel }) => {
        const t = vault.resolve(l.target);
        const label = <>{rel && <span className="rel">{rel}</span>}{l.target}</>;
        if (!t && vault.resolveAsset(l.target)) return <span key={l.target + rel} className="link file" title={vault.resolveAsset(l.target)}>{label}</span>;
        return t
          ? <button key={l.target + rel} className="link" onClick={() => onOpen(t)}>{label}</button>
          : <MissingLink key={l.target + rel} target={l.target} onCreate={onCreate}>{label}</MissingLink>;
      })}
      <h3>Backlinks</h3>
      {backlinks.length === 0 && <div className="muted">None</div>}
      {backlinks.map(({ b, rel }) => {
        const btn = (
          <button key={b.path} className="link" onClick={() => onOpen(b.path)} title={rel ? `${b.title}: ${rel} ${note.title}` : undefined}>
            {b.title}{rel && <span className="rel after">{rel}</span>}
          </button>
        );
        const ls = lines?.get(b.path);
        if (!lines) return btn;
        return (
          <div key={b.path} className="backlink" data-testid="backlink">
            {btn}
            {ls?.map((l) => <div key={l.line} className="backlink-line" title={`Line ${l.line}`}>{plainLinks(l.text)}</div>)}
          </div>
        );
      })}
    </section>
  );
}
