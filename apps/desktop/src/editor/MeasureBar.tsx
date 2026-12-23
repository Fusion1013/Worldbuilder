/** Travel times on the Measure tool (GEOGRAPHY.md §9.9): how long the measured way takes through the land, and the quickest way instead. */
import { nearestPlace, suggestRoute, travelMode, tripAlong, tripText, writeShapeFile, type Pt, type Trip } from "@worldbuilder/core";
import type { ToolCtx } from "./tool.ts";

let last: { key: string; trip: Trip } | null = null;
/** The trip along what is measured, remembered until it changes. */
export function measuredTrip(c: ToolCtx): Trip | null {
  const m = c.session.measure, mode = m.mode && travelMode(c.vault, m.mode), pts = m.done || !m.hover ? m.pts : [...m.pts, m.hover];
  if (!mode || pts.length < 2 || !/^(km|mi|m|ft|yd)$/.test(c.vault.spaceDef(c.space).units ?? "")) return null;
  const key = JSON.stringify([c.version, c.space, c.cursor, m.mode, pts]);
  if (last?.key !== key) last = { key, trip: tripAlong(c.vault, c.space, c.cursor, pts, mode, { samples: m.done ? 500 : 120 }) };
  return last.trip;
}

export function MeasureBar({ c }: { c: ToolCtx }) {
  const m = c.session.measure, modes = c.vault.environment.travel.modes, trip = measuredTrip(c), measurable = /^(km|mi|m|ft|yd)$/.test(c.vault.spaceDef(c.space).units ?? "");
  const choose = (mode: string) => { m.mode = mode; try { localStorage.setItem("wb.travel-mode", mode); } catch { /* full or disabled */ } c.refresh(); };
  const suggest = () => {
    const mode = travelMode(c.vault, m.mode ?? "");
    if (!mode || m.pts.length < 2) return;
    const r = suggestRoute(c.vault, c.space, c.cursor, m.pts[0], m.pts.at(-1)!, mode);
    if ("error" in r) return c.status(r.error, "error");
    c.session.measure = { ...m, pts: r.line, hover: undefined, done: true, suggested: true };
    c.refresh();
  };
  const keep = async () => {
    const near = (p: Pt) => { const n = nearestPlace(c.vault, c.space, p, c.cursor); return n && n.distance * c.scale() < 24 ? c.vault.get(n.note)!.title : undefined; };
    const a = near(m.pts[0]), b = near(m.pts.at(-1)!), base = a && b ? `Way from ${a} to ${b}` : "Way";
    let name = base; for (let i = 2; [...c.vault.notes.keys()].some((k) => k.toLowerCase() === `geography/${name}.md`.toLowerCase()); i++) name = `${base} ${i}`;
    const file = `${name}.geojson`.toLowerCase().replace(/[^a-z0-9.]+/g, "-");
    if (await c.run(`Keep ${name}`, [
      { kind: "create", path: `Geography/${file}`, text: writeShapeFile({ shape: { kind: "line", lines: [m.pts] }, space: c.space, props: {} }) },
      { kind: "create", path: `Geography/${name}.md`, text: `---\ntype: route\nspace: ${JSON.stringify(c.space)}\nshape: "[[${file}]]"\n---\n# ${name}\n\n${trip ? `${trip.mode[0].toUpperCase()}${trip.mode.slice(1)}, ${tripText(trip)}.\n` : ""}` },
    ])) c.select(`Geography/${name}.md`);
  };
  return (
    <div className="map-editor-ui measure-bar" data-testid="measure-bar">
      <label className="opt">Travel <select value={m.mode ?? ""} aria-label="Way of travelling" data-testid="travel-mode" disabled={!measurable} title={measurable ? "How long the way takes, by the ground it crosses" : "This map has no units of length"} onChange={(e) => choose(e.target.value)}>
        <option value="">distance only</option>
        {modes.map((x) => <option key={x.name} value={x.name}>{x.name}, {x.speed} km a day</option>)}
      </select></label>
      {trip && <span className="measure-trip" data-testid="trip">{tripText(trip)}</span>}
      {m.mode && m.pts.length > 1 && <>
        {!m.suggested && <button onClick={suggest} data-testid="suggest-route" title="The quickest way between the two ends, for this way of travelling">Suggest a route</button>}
        <button onClick={() => void keep()} data-testid="keep-route" title="Write this line as a route note. Roads speed up travel along them.">Keep as a route</button>
      </>}
    </div>
  );
}
