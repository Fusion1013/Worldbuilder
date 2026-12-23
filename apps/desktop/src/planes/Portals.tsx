/** Portals (PLANES.md §6): their state in words, on their page, on the page of the plane they lead to, and what `opens` can be. */
import { useMemo, useState } from "react";
import { echoChoices, bleedAt, journeyPath, portalHost, waysToGet, formatLength, exitSpaces, isPlane, isPortal, planeMapPlan, planeSpaces, setSpacePlane, nextOpening, openUntil, portalAt, portalSpells, portalsTo, whenChoices, type Cursor, type Mutation, type NoteRecord, type Place, type PortalState, type Vault } from "@worldbuilder/core";
import { worldRange } from "../timeui.ts";

export const PORTAL_STATES: Record<PortalState, string> = { open: "Open", needs: "Open if", unpredictable: "Unpredictable", closed: "Closed", sometimes: "Opens at times", unknown: "Unknown", gone: "Not there" };
const DETAIL: Partial<Record<PortalState, string>> = { unpredictable: "nobody knows when it opens", unknown: "its condition can't be read", gone: "at this date" };
const plain = (s: string) => s.replace(/!?\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b || a);
const dayOf = (vault: Vault, cursor: Cursor) => Math.floor(cursor ?? vault.present() ?? worldRange(vault)[0]);

/** "Closed. Opens 24 Sahr 1378, for 4 days". Players get no dates that are still to come. */
export function portalText(vault: Vault, n: NoteRecord, cursor: Cursor): string {
  const p = portalAt(vault, n, cursor), future = !vault.player, fmt = (d: number) => vault.calendars.format(d);
  let s = p.state === "needs" ? `${PORTAL_STATES.needs}: ${plain(p.needs!)}` : PORTAL_STATES[p.state] + (DETAIL[p.state] && (future || p.state !== "unknown") ? `: ${DETAIL[p.state]}` : "");
  if (p.state === "sometimes" && future) { const r = [...new Set(portalSpells(vault, n).flatMap((x) => (x.rule.kind === "when" ? [x.rule.src] : [])))]; if (r.length) s += `: ${plain(r.join("; "))}`; }
  if (cursor !== null && future) {
    if (p.state === "open" || p.state === "needs") { const to = openUntil(vault, n, cursor); if (to !== undefined && Number.isFinite(to)) s += to === Math.floor(cursor) ? ". Closes after today" : `. Closes after ${fmt(to)}`; }
    if (p.state === "closed") {
      const next = nextOpening(vault, n, cursor), days = next ? next.to - next.from + 1 : 0;
      s += next ? `. Opens ${fmt(next.from)}${Number.isFinite(days) ? `, for ${days.toLocaleString("en-US")} day${days === 1 ? "" : "s"}` : ""}` : ". It doesn't open again";
    }
    if (p.state === "gone") { const from = vault.time.noteTime(n).from; if (from > cursor) s += `. From ${fmt(from)}`; }
  }
  return s;
}

/** What comes through round a portal's near end: "Tenebris bleeds through, strength 9, 5 km around". */
export function bleedText(vault: Vault, n: NoteRecord, cursor: Cursor): string | undefined {
  const b = bleedAt(vault, n, cursor), e = b?.near;
  if (!e || !vault.environment.attributes.has("planar-bleed")) return undefined;
  const names = e.planes.map((p) => vault.get(p)!.title);
  return `${names.join(" and ")} bleed${names.length > 1 ? "" : "s"} through${b.strength === undefined ? "" : `, strength ${b.strength}`}, ${formatLength(e.radius, vault.spaceDef(e.space).units)} around`;
}

/** Where it leads, for a tooltip: "→ The Emberdeep (one way)". */
export function portalLeads(vault: Vault, n: NoteRecord, cursor: Cursor): string {
  const p = portalAt(vault, n, cursor);
  return `→ ${p.to.map((x) => vault.get(x)!.title).join(" or ") || "somewhere unknown"}${p.oneWay ? " (one way)" : ""}`;
}

export const StateMark = ({ state }: { state: PortalState }) => <i className={"portal-mark pm-" + state} aria-hidden />;

/** On a portal's page: where it leads and whether it is open. Without `onJump` (players), no dates to go to. */
function PortalSection({ vault, version, note, cursor, onOpen, onJump, onShowOnMap, onOpenMap, mapSpace, run }: SectionProps) {
  const at = dayOf(vault, cursor);
  const p = useMemo(() => portalAt(vault, note, cursor), [vault, version, note, cursor]);
  const near = useMemo(() => (onJump ? { prev: nextOpening(vault, note, at, -1), next: nextOpening(vault, note, at) } : null), [vault, version, note, at, !onJump]);
  const bleed = bleedText(vault, note, cursor), end = p.to.length === 1 ? p.to[0] : undefined;
  const space = end && isPlane(vault, vault.get(end)!) ? exitSpaces(vault, end)[0] : undefined, map = space ? vault.maps(space)[0] : undefined;
  const back = !!p.near && !!p.far && p.far.space === mapSpace && p.near.space !== mapSpace;   // looking at the far side
  const go = () => { if (back) onShowOnMap!(note.path, p.near); else if (p.far && onShowOnMap) onShowOnMap(note.path, p.far); else if (map && onOpenMap) onOpenMap(map.path); else onOpen(end!); };
  const where = back ? "Show the near end on its map" : p.far && onShowOnMap ? "Show the other end on its map" : map && onOpenMap ? `Open ${map.title}` : "Open where it leads";
  const place = async () => {
    const [[x0, y0], [x1, y1]] = vault.spaceBounds(space!) ?? [[0, 0], [0, 0]], at = { space: space!, x: Math.round((x0 + x1) / 2), y: Math.round((y0 + y1) / 2) };
    if (await run!(`Place the exit of ${note.title}`, [{ kind: "setProperty", path: note.path, key: "exit", value: [at.x, at.y] }])) onShowOnMap?.(note.path, at);
  };
  return (
    <section className="note-portal" data-testid="note-portal">
      <h3>Portal</h3>
      <div className="time-row" data-testid="portal-state"><StateMark state={p.state} /><span>{portalText(vault, note, cursor)}</span></div>
      <div className="time-row">
        <span className="muted">Leads to</span>
        {p.to.length ? p.to.map((x, i) => <span key={x}>{i > 0 && "or "}<button className="linkish" onClick={() => onOpen(x)}>{vault.get(x)!.title}</button></span>) : <span>somewhere unknown</span>}
        {p.oneWay && <span className="muted">one way</span>}
        {end && <button onClick={go} title={where} data-testid="portal-through">{back ? "Go back" : "Go through"}</button>}
        {end && !p.far && map && run && <button onClick={() => void place()} title={`Puts its other end in the middle of ${map.title}. Drag it from there.`} data-testid="portal-exit">Place its exit</button>}
      </div>
      {bleed && <div className="muted" data-testid="portal-bleed">{bleed}</div>}
      {near && (near.prev || near.next) && (
        <div className="time-row">
          <span className="muted">Opening:</span>
          <button disabled={!near.prev} onClick={() => near.prev && onJump!(near.prev.from)} title={near.prev ? vault.calendars.format(near.prev.from) : "It never opened before"}>Previous</button>
          <button disabled={!near.next} onClick={() => near.next && onJump!(near.next.from)} title={near.next ? vault.calendars.format(near.next.from) : "It doesn't open again"}>Next</button>
        </div>
      )}
    </section>
  );
}

/** On a plane's page: its maps, and making one. */
function PlaneMaps({ vault, version, note, onOpenMap, run }: SectionProps) {
  const [form, setForm] = useState<{ title: string; w: string; h: string; units: string; echo: string } | null>(null);
  const maps = useMemo(() => planeSpaces(vault, note.path).flatMap((s) => vault.maps(s)), [vault, version, note]);
  // maps that are on no plane yet: outermost spaces only
  const loose = useMemo(() => (run ? [...new Set(vault.maps().map((m) => m.space))].filter((s) => !vault.spaceDef(s).parent && !vault.spaceDef(s).plane) : []), [vault, version, !run]);
  if (!onOpenMap || (!maps.length && !run)) return null;
  const echoes = form ? echoChoices(vault, note) : [];
  const plan = form && planeMapPlan(vault, note, { title: form.title, width: Number(form.w), height: Number(form.h), units: form.units, echoOf: form.echo || undefined });
  const create = async () => { if (plan && !("error" in plan) && await run!(`Create ${form!.title.trim()}`, plan.ms)) { setForm(null); onOpenMap(plan.path); } };
  const field = (k: "title" | "w" | "h" | "units", label: string) => <label>{label} <input value={form![k]} size={k === "title" ? 22 : 5} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} data-testid={"plane-map-" + k} /></label>;
  return (
    <section className="note-portal" data-testid="plane-maps">
      <h3>Maps</h3>
      {maps.map((m) => <div key={m.path} className="time-row"><button className="link" onClick={() => onOpenMap(m.path)}>{m.title}</button></div>)}
      {run && (form ? (
        <form className="plane-map-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
          {field("title", "Name")}
          {echoes.length > 0 && <label>Shows <select value={form.echo} onChange={(e) => setForm({ ...form, echo: e.target.value })} data-testid="plane-map-echo">
            <option value="">an empty map</option>
            {echoes.map((s) => <option key={s} value={s}>the land of {vault.maps(s)[0]?.title ?? s}</option>)}
          </select></label>}
          {form.echo ? <div className="muted">It follows that map as it changes. Towns and borders are left out.</div> : <div>{field("w", "Width")} {field("h", "Height")} {field("units", "in")}</div>}
          {plan && "error" in plan && <div className="bad-text">{plan.error}</div>}
          <div className="time-row"><button type="submit" className="primary" disabled={!plan || "error" in plan} data-testid="plane-map-create">Create</button><button type="button" onClick={() => setForm(null)}>Cancel</button></div>
        </form>
      ) : (
        <div className="time-row">
          <button onClick={() => setForm({ title: `${note.title} - Map`, w: "400", h: "300", units: vault.spaceDef(vault.defaultSpace).units ?? "km", echo: note.data.echoes ? echoChoices(vault, note)[0] ?? "" : "" })} data-testid="plane-map-new">{maps.length ? "Create another map" : "Create a map"}</button>
          {loose.length > 0 && <select value="" aria-label="Use a map that is on no plane yet" onChange={(e) => e.target.value && void run(`Put ${e.target.value} on ${note.title}`, [setSpacePlane(vault, e.target.value, note)])} data-testid="plane-map-use">
            <option value="">or one you have…</option>
            {loose.map((s) => <option key={s} value={s}>{vault.maps(s)[0]?.title ?? s}</option>)}
          </select>}
        </div>
      ))}
    </section>
  );
}

/** On a plane's page: the portals that lead there. */
function PlaneSection({ vault, version, note, cursor, onOpen }: SectionProps) {
  const list = useMemo(() => portalsTo(vault, note.path, cursor), [vault, version, note, cursor]);
  if (!list.length) return null;
  return (
    <section className="note-portal" data-testid="plane-portals">
      <h3>Portals</h3>
      {list.map(({ n, portal }) => {
        const host = portalHost(vault, n, cursor), at = host && vault.get(host);
        return (
          <div key={n.path} className="time-row">
            <StateMark state={portal.state} />
            <button className="link" onClick={() => onOpen(n.path)}>{n.title}</button>
            {at && <span className="muted">at {at.title}</span>}
            <span className="muted">{portalText(vault, n, cursor)}</span>
          </div>
        );
      })}
    </section>
  );
}

/** On a material's page: the planes it is found on, and the portals that lead there. */
function WaysSection({ vault, version, note, cursor, onOpen }: SectionProps) {
  const list = useMemo(() => waysToGet(vault, note, cursor), [vault, version, note, cursor]);
  if (!list.length) return null;
  const link = (p: string) => <button className="link" onClick={() => onOpen(p)}>{vault.get(p)!.title}</button>;
  return (
    <section className="note-portal" data-testid="note-ways">
      <h3>How to get it</h3>
      {list.map((s) => (
        <div key={s.plane} data-testid="way-plane">
          <div className="time-row"><span className="muted">Found on</span>{link(s.plane)}{s.home ? <span className="muted">the plane of your main map</span> : !s.ways.length && <span className="muted">no known portal leads there</span>}</div>
          {s.ways.map((w) => {
            const portal = vault.get(w.portal)!;
            return <div key={w.portal} className="time-row way-row"><StateMark state={w.state} />{link(w.portal)}{w.place && <><span className="muted">{w.place.how}</span>{link(w.place.note)}</>}<span className="muted">{portalText(vault, portal, cursor)}</span></div>;
          })}
        </div>
      ))}
    </section>
  );
}

/** On a journey's page: where it leaves one map for another. */
function JourneySection({ vault, version, note, cursor, onOpen }: SectionProps) {
  const list = useMemo(() => journeyPath(vault, note, cursor).crossings, [vault, version, note, cursor]);
  if (!list.length) return null;
  const link = (p: string) => <button className="link" onClick={() => onOpen(p)}>{vault.get(p)!.title}</button>;
  return (
    <section className="note-portal" data-testid="note-crossings">
      <h3>Between maps</h3>
      {list.map((c, i) => (
        <div key={i} className="time-row">
          {link(c.from)}<span className="muted">to</span>{link(c.to)}
          {c.portal ? <><span className="muted">through</span>{link(c.portal)}</> : <span className="muted">by no portal that is known</span>}
          {c.shut && !vault.player ? <span className="bad-text">{c.shut === "gone" ? "it isn't there then" : "it is closed then"}</span> : c.day !== undefined && <span className="muted">about {vault.calendars.format(Math.floor(c.day))}</span>}
        </div>
      ))}
    </section>
  );
}

interface SectionProps { vault: Vault; version: number; note: NoteRecord; cursor: Cursor; onOpen: (path: string) => void; onJump?: (day: number) => void; onShowOnMap?: (path: string, at?: Place) => void; onOpenMap?: (path: string) => void; /** The map in view. */ mapSpace?: string; run?: (label: string, ms: Mutation[]) => Promise<boolean> }
export function NotePortals(p: SectionProps) {
  return isPortal(p.vault, p.note) ? <PortalSection {...p} /> : isPlane(p.vault, p.note) ? <><PlaneSection {...p} /><PlaneMaps key={p.note.path} {...p} /></> : p.vault.schemas.isA(p.note.type, "journey") ? <JourneySection {...p} /> : <WaysSection {...p} />;
}

/** Ready-made values for `opens`; anything else is typed as a condition. */
export function OpensPicker({ vault, value, self, disabled, onPick }: { vault: Vault; value: unknown; self?: string; disabled?: boolean; onPick: (v: string) => void }) {
  const choices = useMemo(() => whenChoices(vault).filter((c) => !self || c.src !== `open [[${self}]]`), [vault, vault.version, self]);
  const groups = [...new Set(choices.map((c) => c.group))], v = typeof value === "string" ? value.trim() : "";
  const known = ["always", "never", "unpredictable"].includes(v) || choices.some((c) => c.src === v);
  return (
    <select aria-label="When it opens" data-testid="opens-picker" disabled={disabled} value={known ? v : ""} onChange={(e) => e.target.value && onPick(e.target.value)}>
      <option value="">{v ? "Its own condition" : "Always, unless you choose…"}</option>
      <option value="always">Always</option><option value="never">Never (sealed)</option><option value="unpredictable">Unpredictable</option>
      {groups.map((g) => <optgroup key={g} label={g}>{choices.filter((c) => c.group === g).map((c) => <option key={c.src} value={c.src}>{c.label}</option>)}</optgroup>)}
    </select>
  );
}
