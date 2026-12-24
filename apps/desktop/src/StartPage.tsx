// What the right column shows while no note is selected (UX review 2 §1.8, §3.9): in a new world the first
// steps, then where you left off, what isn't on a map yet, what the checks found and today's questions.
import { useEffect, useMemo, useRef, useState } from "react";
import { gaps, newNoteText, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { addStarterTypes, missingStarters } from "./starters.ts";
import { unplacedNotes } from "./unplaced.ts";
import { NextTab } from "./workbench/NextTab.tsx";
import type { WorkbenchPrefs } from "./workbench/WorkbenchView.tsx";
import { clickPlace } from "./workspace/ask.tsx";
import { imageSize, MAP_BOUNDS, newMapSpace, store } from "./workspace/prefs.ts";
import { useWs } from "./workspace/store.ts";

const RECENT = 6, WAITING = 5;

/** The notes whose files changed last. */
function useEdited(vault: Vault, version: number): NoteRecord[] {
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void vault.changedLast(RECENT).then((p) => { if (live) setPaths(p); }, () => {}), 300);
    return () => { live = false; clearTimeout(t); };
  }, [vault, version]);
  return paths.map((p) => vault.get(p)).filter((n): n is NoteRecord => !!n);
}

export function StartPage() {
  const { vault, version, run, openNote, openAt, setNewNote, startPlacing, setChecksOpen, historyCount, regionIssues, shapeList, reveal, dockApi, setSwitcher, selected } = useWs();
  const edited = useEdited(vault, version);
  const waiting = useMemo(() => unplacedNotes(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = useMemo(() => gaps(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const checks = historyCount + regionIssues.length + shapeList.length;
  /** The Workbench on one of its tabs. */
  const workbench = (x: Partial<WorkbenchPrefs>) => {
    reveal("workbench", { focus: true });
    const w = dockApi.current?.getPanel("workbench");
    if (w) w.api.updateParameters({ ...w.params, workbench: { ...(w.params?.workbench as object | undefined), ...x } });
  };
  const row = (n: NoteRecord) => (
    <button className="start-note" onClick={() => openNote(n.path)} title={n.path}><span className="dot" style={{ background: colorOf(vault, n.type) }} /><span className="title">{n.title}</span> <span className="muted small">{n.type}</span></button>
  );
  return (
    <aside className="note-panel start-page" data-testid="start-page">
      <FirstSteps />
      <p className="muted">Pick a note in the list or on the map, or <button className="linkish" onClick={() => setSwitcher(true)}>go to one by name</button> (Ctrl+O).</p>
      {edited.length > 0 && <section data-testid="start-edited"><h3>Edited last</h3>{edited.map((n) => <div key={n.path} className="start-row">{row(n)}</div>)}</section>}
      {checks > 0 && <section data-testid="start-checks"><h3>Checks</h3><button className="start-note" onClick={() => setChecksOpen(true)}>⚠ {checks} {checks === 1 ? "thing" : "things"} to look at</button></section>}
      {waiting.length > 0 && <section data-testid="start-unplaced">
        <h3>Not on a map yet <span className="count">{waiting.length}</span></h3>
        {waiting.slice(0, WAITING).map((n) => <div key={n.path} className="start-row">{row(n)}<button onClick={() => startPlacing(n.path)} title={`Then click the map where ${n.title} is`}>Place</button></div>)}
        {waiting.length > WAITING && <div className="muted small">The Explorer lists all of them under Unplaced.</div>}
      </section>}
      {open.length > 0 && <section data-testid="start-questions">
        <h3>Questions for today <span className="spacer" /><button className="linkish" onClick={() => workbench({ tab: "next" })}>Workbench</button></h3>
        <NextTab vault={vault} version={version} match={null} selected={selected} prefs={{}} onPrefs={workbench} set={workbench} gaps={open} few={3} run={run} onOpen={openNote} onWrite={openAt} onNewNote={setNewNote} />
      </section>}
    </aside>
  );
}

const IMAGES = ".png,.jpg,.jpeg,.webp,.svg,.gif";

/** Four steps from an empty folder to a world with a map; each ticks itself. Gone once done, or when hidden. */
function FirstSteps() {
  const { vault, version, info, run, setPlacing, setCalendarEditor, setStatus, goMap, setSelected } = useWs();
  const key = `wb.firstSteps:${info.root}`;
  const [hidden, setHidden] = useState(() => store.get<boolean>(key, false));
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const done = useMemo(() => ({
    types: vault.schemas.has("place"),
    map: vault.maps().some((m) => m.image || m.art),
    place: [...vault.notes.values()].some((n) => n.place),
    calendar: [...vault.files.keys()].some((p) => p.startsWith("_worldbuilder/calendars/")),
  }), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const left = Object.values(done).filter((x) => !x).length;
  if (hidden || !left) return null;

  const addTypes = () => { const ts = missingStarters(vault); void run(`Add ${ts.length} starter types`, addStarterTypes(ts)); };
  /** The picture goes into Maps, with a map note framed at its size that shows it. */
  const addMap = async (f: File) => {
    const dot = f.name.lastIndexOf("."), ext = f.name.slice(dot + 1).toLowerCase();
    const base = f.name.slice(0, dot).replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim() || "Map";
    const free = (name: string) => !vault.get(`Maps/${name}.md`) && !vault.resolveAsset(`Maps/${name}.${ext}`);
    let name = base;
    for (let i = 2; !free(name); i++) name = `${base} ${i}`;
    setBusy(true);
    try {
      const image = `Maps/${name}.${ext}`;
      const err = await vault.writeAsset(image, new Uint8Array(await f.arrayBuffer()));
      if (err) { setStatus({ text: `Couldn't add the image: ${err}`, kind: "error" }); return; }
      const size = await imageSize(vault.assetUrl(image));
      // the world's own space, unless it has a map already: places go there by themselves
      const space = vault.maps().some((m) => m.space === vault.defaultSpace) ? { space: newMapSpace(vault, name) } : {};
      const path = `Maps/${name}.md`;
      if (await run(`Create the map ${name}`, [{ kind: "create", path, text: newNoteText({ type: "map", ...space, image: `[[${name}.${ext}]]`, bounds: size ? [[0, 0], [size.w, size.h]] : MAP_BOUNDS }, `# ${name}\n`) }])) { goMap(path); setSelected(null); }
    } finally { setBusy(false); }
  };
  const step = (on: boolean, text: string, about: string, label: string, testid: string, act: () => void) => (
    <li className={on ? "done" : ""} data-testid={testid}>
      <span className="tick" aria-hidden>{on ? "✓" : "○"}</span>
      <div><b>{text}</b>{on ? <span className="sr-only"> (done)</span> : <><div className="muted small">{about}</div><button onClick={act} disabled={busy}>{label}</button></>}</div>
    </li>
  );
  return (
    <section className="first-steps" data-testid="first-steps">
      <h3>First steps <span className="spacer" /><button className="linkish" onClick={() => { store.set(key, true); setHidden(true); }} title="Everything here is in the World menu and on the map too" data-testid="first-steps-hide">Hide</button></h3>
      <ol>
        {step(done.types, "Add starter types", `Places, people, events, factions and more: ${missingStarters(vault).length} kinds of note, each with its fields. You can change them later.`, "Add the types", "step-types", addTypes)}
        {step(done.map, "Add a map image", "A picture of your world. It is copied into this vault.", busy ? "Adding…" : "Choose a picture…", "step-map", () => file.current?.click())}
        {step(done.place, "Place your first note", "Name a town or a mountain, then click where it is.", "Place a note…", "step-place", () => setPlacing(clickPlace()))}
        {step(done.calendar, "Set the calendar", "Your world's months and years. Without one, dates use the Gregorian calendar.", "Calendars…", "step-calendar", () => setCalendarEditor(true))}
      </ol>
      <input ref={file} type="file" accept={IMAGES} hidden data-testid="step-map-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addMap(f); }} />
    </section>
  );
}
