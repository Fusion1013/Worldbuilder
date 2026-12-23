/** Portals (PLANES.md §6): their state in words, on their page, on the page of the plane they lead to, and what `opens` can be. */
import { useMemo } from "react";
import { isPlane, isPortal, nextOpening, openUntil, portalAt, portalSpells, portalsTo, whenChoices, type Cursor, type NoteRecord, type PortalState, type Vault } from "@worldbuilder/core";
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

/** Where it leads, for a tooltip: "→ The Emberdeep (one way)". */
export function portalLeads(vault: Vault, n: NoteRecord, cursor: Cursor): string {
  const p = portalAt(vault, n, cursor);
  return `→ ${p.to.map((x) => vault.get(x)!.title).join(" or ") || "somewhere unknown"}${p.oneWay ? " (one way)" : ""}`;
}

export const StateMark = ({ state }: { state: PortalState }) => <i className={"portal-mark pm-" + state} aria-hidden />;

/** On a portal's page: where it leads and whether it is open. Without `onJump` (players), no dates to go to. */
function PortalSection({ vault, version, note, cursor, onOpen, onJump, onShowOnMap }: SectionProps) {
  const at = dayOf(vault, cursor);
  const p = useMemo(() => portalAt(vault, note, cursor), [vault, version, note, cursor]);
  const near = useMemo(() => (onJump ? { prev: nextOpening(vault, note, at, -1), next: nextOpening(vault, note, at) } : null), [vault, version, note, at, !onJump]);
  const end = p.to.length === 1 ? p.to[0] : undefined;
  return (
    <section className="note-portal" data-testid="note-portal">
      <h3>Portal</h3>
      <div className="time-row" data-testid="portal-state"><StateMark state={p.state} /><span>{portalText(vault, note, cursor)}</span></div>
      <div className="time-row">
        <span className="muted">Leads to</span>
        {p.to.length ? p.to.map((x, i) => <span key={x}>{i > 0 && "or "}<button className="linkish" onClick={() => onOpen(x)}>{vault.get(x)!.title}</button></span>) : <span>somewhere unknown</span>}
        {p.oneWay && <span className="muted">one way</span>}
        {end && <button onClick={() => (p.far && onShowOnMap ? onShowOnMap(end) : onOpen(end))} title={p.far && onShowOnMap ? "Show the other end on its map" : "Open where it leads"} data-testid="portal-through">Go through</button>}
      </div>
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

/** On a plane's page: the portals that lead there. */
function PlaneSection({ vault, version, note, cursor, onOpen }: SectionProps) {
  const list = useMemo(() => portalsTo(vault, note.path, cursor), [vault, version, note, cursor]);
  if (!list.length) return null;
  const where = (n: NoteRecord) => { const at = typeof n.data.at === "string" ? vault.resolve(/\[\[([^\]|#]+)/.exec(n.data.at)?.[1].trim() ?? n.data.at) : undefined; return at ? vault.get(at) : undefined; };
  return (
    <section className="note-portal" data-testid="plane-portals">
      <h3>Portals</h3>
      {list.map(({ n, portal }) => {
        const at = where(n);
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

interface SectionProps { vault: Vault; version: number; note: NoteRecord; cursor: Cursor; onOpen: (path: string) => void; onJump?: (day: number) => void; onShowOnMap?: (path: string) => void }
export function NotePortals(p: SectionProps) {
  return isPortal(p.vault, p.note) ? <PortalSection {...p} /> : isPlane(p.vault, p.note) ? <PlaneSection {...p} /> : null;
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
