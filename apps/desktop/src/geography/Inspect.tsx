/** What the inspector says besides one point's locality (GEOGRAPHY.md §9.3–9.10): two points side by side, an area, encounters, a hex, a description. */
import { useEffect, useMemo, useReducer, useState } from "react";
import {
  areaStats, cellAt, cellInfo, cellNote, describePlace, encounterPool, encounterIssues, formatArea, formatLength, gridOfMap, logEncounter, matchHere, rollEncounter, totalOf, travelMode, tripAlong, tripText,
  type AreaStats, type AttrValue, type Cursor, type Encounter, type Locality, type MapInfo, type MultiPoly, type Mutation, type Pt, type Vault,
} from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";

export const plain = (s: string) => s.replace(/-/g, " ");
const round = (v: number) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("en-US");
export const valueText = (vault: Vault, attr: string, v: AttrValue["value"]) => { const unit = vault.environment.attributes.get(attr)?.unit; return typeof v === "number" ? `${round(v)}${unit ? ` ${unit}` : ""}` : (Array.isArray(v) ? v : [v]).map(plain).join(", "); };
/** A share as people say it. */
export const percent = (x: number) => (x > 0 && x < 0.01 ? "<1%" : `${Math.round(x * 100)}%`);

function Title({ vault, path, onOpen }: { vault: Vault; path: string; onOpen: (p: string) => void }) {
  const n = vault.get(path);
  return <button className="link inline" onClick={() => onOpen(path)}><span className="dot" style={{ background: colorOf(vault, n?.type ?? "") }} />{n?.title ?? path}</button>;
}
/** Text with [[links]] as buttons. */
export function Linked({ vault, text, onOpen }: { vault: Vault; text: string; onOpen: (p: string) => void }) {
  return <>{text.split(/(!?\[\[[^\]]+\]\])/).map((s, i) => {
    const m = /^!?\[\[([^\]|#^]+)[^\]|]*(?:\|([^\]]+))?\]\]$/.exec(s), path = m && vault.resolve(m[1].trim());
    return !m ? s : path ? <Title key={i} vault={vault} path={path} onOpen={onOpen} /> : m[2] ?? m[1];
  })}</>;
}

// ---------- two points ----------

export function ComparePanel({ vault, version, space, a, b, cursor, onOpen }: { vault: Vault; version: number; space: string; a: Pt; b: Pt; cursor: Cursor; onOpen: (p: string) => void }) {
  const [x, y] = useMemo(() => [vault.locality(space, a, cursor), vault.locality(space, b, cursor)], [vault, version, space, a, b, cursor]);
  const units = vault.spaceDef(space).units ?? "", title = (p?: string) => (p ? vault.get(p)?.title ?? p : "");
  const near = (l: Locality) => (l.coastDistance === undefined ? "" : `${formatLength(Math.abs(l.coastDistance), units)}${l.coastDistance < 0 ? " offshore" : ""}`);
  const trips = useMemo(() => (/^(km|mi|m|ft|yd)$/.test(units) ? vault.environment.travel.modes.flatMap((m) => { const t = tripAlong(vault, space, cursor, [a, b], travelMode(vault, m.name)!, { samples: 200 }); return t.blocked.length || !t.legs.length ? [] : [`${tripText(t)} by ${m.name}`]; }) : []), [vault, version, space, a, b, cursor, units]);
  const rows: [string, string, string, boolean?][] = [
    ["region", title(x.regions[0]?.note), title(y.regions[0]?.note)], ["surface", x.surface?.value ?? "", y.surface?.value ?? ""],
    ...[...vault.environment.attributes.keys()].filter((k) => x.attrs.has(k) || y.attrs.has(k)).map((k): [string, string, string, boolean?] => [k, ...([x, y].map((l) => { const v = l.attrs.get(k); return v ? valueText(vault, k, v.value) : ""; }) as [string, string]), !!(x.attrs.get(k)?.secret || y.attrs.get(k)?.secret)]),
    ["to the coast", near(x), near(y)], ["latitude", x.latitude === undefined ? "" : `${Math.round(x.latitude)}°`, y.latitude === undefined ? "" : `${Math.round(y.latitude)}°`],
  ];
  return (
    <section className="loc-section" data-testid="compare">
      <h3>Compared</h3>
      <table className="env-compare"><thead><tr><th /><th>A</th><th>B</th></tr></thead><tbody>
        {rows.filter((r) => r[1] || r[2]).map(([k, p, q, gm]) => <tr key={k} className={p !== q ? "differs" : ""} data-testid={`compare-${k}`}><th>{k}{gm && <span className="gm">GM</span>}</th><td>{p || <span className="muted">not known</span>}</td><td>{q || <span className="muted">not known</span>}</td></tr>)}
      </tbody></table>
      <div className="muted">{formatLength(Math.hypot(b[0] - a[0], b[1] - a[1]), units)} apart in a straight line{trips.length ? ":" : ""}</div>
      {trips.map((t) => <div key={t} className="muted">{t}</div>)}
      <Only label="Found only at A" a={x} b={y} vault={vault} onOpen={onOpen} /><Only label="Found only at B" a={y} b={x} vault={vault} onOpen={onOpen} />
    </section>
  );
}
function Only({ label, a, b, vault, onOpen }: { label: string; a: Locality; b: Locality; vault: Vault; onOpen: (p: string) => void }) {
  const there = new Set(matchHere(vault, b).map((m) => m.note)), mine = matchHere(vault, a).filter((m) => !there.has(m.note));
  return mine.length ? <div>{label}: {mine.slice(0, 12).map((m, i) => <span key={m.note}>{i ? ", " : ""}<Title vault={vault} path={m.note} onOpen={onOpen} /></span>)}</div> : null;
}

// ---------- an area ----------

/** What an area is made of: bars of shares, numbers, what is found and what is inside. */
export function AreaView({ vault, s, space, cursor, onOpen, brief }: { vault: Vault; s: AreaStats; space: string; cursor: Cursor; onOpen: (p: string) => void; brief?: boolean }) {
  const units = vault.spaceDef(space).units ?? "", [all, setAll] = useState(false), pop = totalOf(vault, s.notes, "population", cursor);
  const known = [...vault.environment.attributes.keys()].filter((k) => s.values.has(k));
  const life = all ? s.life : s.life.slice(0, brief ? 6 : 12), notes = s.notes.filter((p) => vault.schemas.isA(vault.get(p)?.type ?? "", "place"));
  return (
    <div className="env-area" data-testid="area-stats">
      <div className="muted">{formatArea(s.area, units)}{s.water > 0.005 && s.land > 0.005 ? ` · ${percent(s.land)} land, ${percent(s.water)} water` : ""}{s.coast > 0 ? ` · ${formatLength(s.coast, units)} of coast` : ""}</div>
      {known.map((k) => <div key={k} className="env-shares" data-testid={`share-${k}`}>
        <span className="loc-key">{k}{s.secret.has(k) && vault.environment.attributes.get(k)?.secret && <span className="gm">GM</span>}</span>
        <div>{s.values.get(k)!.slice(0, all ? 40 : 5).map((v) => <div key={v.value} className="env-share" title={`${plain(v.value)}: ${percent(v.share)} of the area`}><span className="env-bar"><i style={{ width: `${Math.min(100, v.share * 100)}%` }} /></span><span className="num">{percent(v.share)}</span> {plain(v.value)}</div>)}
          {s.unknown.get(k)! > 0.02 && <div className="muted small">{percent(s.unknown.get(k)!)} not known</div>}</div>
      </div>)}
      {[...s.numbers].map(([k, n]) => <div key={k} className="loc-attr"><span className="loc-key">{k}</span><span>{valueText(vault, k, n.mean)} on average{n.max > n.min ? <span className="muted">, {round(n.min)} to {round(n.max)}</span> : null}</span></div>)}
      {s.life.length > 0 && <div data-testid="area-life"><span className="loc-key">Found here</span>{life.map((m) => <div key={m.note} className="loc-found"><Title vault={vault} path={m.note} onOpen={onOpen} /><span className={"abundance ab-" + m.abundance}>{m.abundance}</span><span className="muted">{percent(m.share)} of it</span></div>)}</div>}
      {notes.length > 0 && <div data-testid="area-notes"><span className="loc-key">Inside ({notes.length})</span>{pop.count > 0 && <span className="muted"> · {pop.sum.toLocaleString("en-US")} people in {pop.count} place{pop.count === 1 ? "" : "s"}</span>}<div>{notes.slice(0, all ? 200 : 12).map((p, i) => <span key={p}>{i ? ", " : ""}<Title vault={vault} path={p} onOpen={onOpen} /></span>)}{!all && notes.length > 12 ? "…" : ""}</div></div>}
      {(s.life.length > life.length || notes.length > 12 || known.some((k) => s.values.get(k)!.length > 5)) && <button className="linkish small" onClick={() => setAll(true)}>Show all</button>}
      {!known.length && !s.numbers.size && <div className="muted">Nothing is known about the land here yet.</div>}
    </div>
  );
}
export function AreaPanel({ vault, version, space, area, cursor, onOpen, onBack }: { vault: Vault; version: number; space: string; area: MultiPoly; cursor: Cursor; onOpen: (p: string) => void; onBack: () => void }) {
  const s = useMemo(() => areaStats(vault, space, cursor, area), [vault, version, space, area, cursor]);
  return (
    <aside className="note-panel locality" data-testid="area-panel" aria-label="Area">
      <div className="loc-head"><button className="linkish" onClick={onBack}>◀ Close</button><b>Area</b><span /></div>
      <div className="muted">{cursor === null ? "Timeless" : vault.calendars.format(Math.floor(cursor))}{vault.player ? " · as players know it" : ""}</div>
      <AreaView vault={vault} s={s} space={space} cursor={cursor} onOpen={onOpen} />
    </aside>
  );
}

// ---------- encounters ----------

type Logged = Encounter & { id: number; where: string; added?: boolean };
/** Rolls stay for as long as the app is open, and are written nowhere unless asked. */
const logs = new Map<string, Logged[]>();
let rollId = 0;

export function EncounterBox({ vault, version, l, cursor, root, run, onOpen, onStatus }: { vault: Vault; version: number; l: Locality; cursor: Cursor; root: string; run: (label: string, ms: Mutation[]) => Promise<boolean>; onOpen: (p: string) => void; onStatus: (t: string, k?: "error") => void }) {
  const hour = cursor === null ? 12 : (cursor - Math.floor(cursor)) * 24, dark = hour > 0 && (hour < 6 || hour >= 19);
  const [night, setNight] = useState(dark), [wild, setWild] = useState<boolean | undefined>(undefined), [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => setNight(dark), [dark]);
  const pool = useMemo(() => encounterPool(vault, l, { night, wildlife: wild }), [vault, version, l, night, wild]), total = pool.options.reduce((s, o) => s + o.weight, 0);
  const log = logs.get(root) ?? [], sessions = useMemo(() => [...vault.notes.values()].filter((n) => vault.schemas.isA(n.type, "session")).sort((a, b) => (vault.time.noteTime(b).from || 0) - (vault.time.noteTime(a).from || 0) || b.title.localeCompare(a.title, undefined, { numeric: true })), [vault, version]);
  const [chosen, setChosen] = useState(""), session = vault.get(chosen) ?? sessions[0];
  const roll = () => { const r = rollEncounter(pool, Math.random); if (!r) return; const near = l.regions[0] ? vault.get(l.regions[0].note)?.title : undefined; logs.set(root, [{ ...r, id: ++rollId, where: [near, l.season?.name, night ? "night" : "day"].filter(Boolean).join(", ") }, ...log].slice(0, 50)); again(); };
  const add = async (x: Logged) => { if (!session) return; if (await run(`Encounter in ${session.title}`, logEncounter(vault, session.path, `${x.text}${x.where ? ` (${x.where})` : ""}`))) { x.added = true; again(); onStatus(`Added to ${session.title}`); } };
  return (
    <div data-testid="encounters">
      <div className="env-row">
        <button className="primary" disabled={!(total > 0)} onClick={roll} data-testid="roll-encounter">{log.length ? "Roll again" : "Roll"}</button>
        <div className="seg" role="group" aria-label="Time of day"><button className={night ? "" : "on"} onClick={() => setNight(false)}>Day</button><button className={night ? "on" : ""} data-testid="encounter-night" onClick={() => setNight(true)}>Night</button></div>
        <label className="pick-row" title="Also the animals and monsters whose range covers this spot, by how common they are"><input type="checkbox" checked={wild ?? pool.options.some((o) => o.wild)} onChange={(e) => setWild(e.target.checked)} data-testid="encounter-wildlife" /> Local wildlife</label>
      </div>
      {log.slice(0, 5).map((x, i) => <div key={x.id} className={"env-roll" + (i ? " old" : "")} data-testid="encounter-roll"><span className="muted">d{x.die}: {x.roll}</span> <b><Linked vault={vault} text={x.text} onOpen={onOpen} /></b> <span className="muted">{x.where}</span>{session && !x.added && <button className="linkish small" onClick={() => void add(x)} title={`Write this in ${session.title}`} data-testid="log-encounter">Add to session note</button>}{x.added && <span className="muted small">added</span>}</div>)}
      {log.length > 0 && sessions.length > 1 && <label className="pick-row small">Session note <select value={session?.path} onChange={(e) => setChosen(e.target.value)}>{sessions.map((n) => <option key={n.path} value={n.path}>{n.title}</option>)}</select></label>}
      {!pool.options.length && <div className="muted">{pool.tables.length ? "No encounter in the tables here fits this time and place." : <>No encounter table holds here. A note of the type <code>encounter-table</code> with a table of encounters does.</>}</div>}
      {pool.options.length > 0 && <details><summary className="muted small">What can come up ({pool.options.length})</summary>{[...pool.options].sort((a, b) => b.weight - a.weight).map((o, i) => <div key={i} className="env-share"><span className="env-bar"><i style={{ width: `${(o.weight / total) * 100}%` }} /></span><span className="num">{percent(o.weight / total)}</span> <Linked vault={vault} text={o.text} onOpen={onOpen} /></div>)}</details>}
      {pool.tables.map((p) => <div key={p} className="muted small">From <Title vault={vault} path={p} onOpen={onOpen} />{encounterIssues(vault, vault.get(p)!).length > 0 && <span className="hint"> {encounterIssues(vault, vault.get(p)!)[0].message}</span>}</div>)}
    </div>
  );
}

// ---------- a hex ----------

export function HexBox({ vault, version, space, map, at, cursor, run, onOpen, onStatus }: { vault: Vault; version: number; space: string; map: MapInfo; at: Pt; cursor: Cursor; run?: (label: string, ms: Mutation[]) => Promise<boolean>; onOpen: (p: string) => void; onStatus: (t: string, k?: "error") => void }) {
  const g = gridOfMap(map)!, i = useMemo(() => cellInfo(vault, space, g, cellAt(g, at), cursor), [vault, version, space, g.kind, g.size, at, cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const make = async () => { const r = cellNote(vault, space, i); if ("error" in r) return onStatus(r.error, "error"); if (await run!(`Note for hex ${i.label}`, r.ms)) onOpen(r.path); };
  return (
    <div data-testid="hex">
      {[...i.attrs].map(([k, v]) => <div key={k} className="loc-attr"><span className="loc-key">{k}</span><span>{valueText(vault, k, v.value)}{typeof v.value === "string" && v.share < 0.99 ? <span className="muted"> in {percent(v.share)} of it</span> : null}</span></div>)}
      {i.water > 0 && <div className="muted">{percent(i.water)} water</div>}
      {i.notes.length > 0 && <div>In it: {i.notes.map((p, k) => <span key={p}>{k ? ", " : ""}<Title vault={vault} path={p} onOpen={onOpen} /></span>)}</div>}
      {i.own ? <div>Its note: <Title vault={vault} path={i.own} onOpen={onOpen} /></div> : run && <button onClick={() => void make()} data-testid="hex-note">Make a note for this {g.kind === "square" ? "square" : "hex"}</button>}
    </div>
  );
}

// ---------- words ----------

export function DescribeBox({ vault, version, l, self, onStatus }: { vault: Vault; version: number; l: Locality; self?: string; onStatus: (t: string) => void }) {
  const [gm, setGm] = useState(false), text = useMemo(() => describePlace(vault, l, { gm, self }), [vault, version, l, gm, self]);
  return (
    <div data-testid="describe">
      <p className="env-words">{text ? text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1") : <span className="muted">Too little is known here to describe it.</span>}</p>
      <div className="env-row">
        <button disabled={!text} onClick={() => { void navigator.clipboard?.writeText(text); onStatus("Copied the description, with its links"); }}>Copy</button>
        {!vault.player && <label className="pick-row" title="Off: only what players may read"><input type="checkbox" checked={gm} onChange={(e) => setGm(e.target.checked)} /> With secrets</label>}
      </div>
    </div>
  );
}
