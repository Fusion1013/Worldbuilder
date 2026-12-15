import { useMemo, useState } from "react";
import {
  cellLabel, formatArea, formatLength, gridCell, historyHere, nearbyNotes, nearestPlace, valuePath,
  type AttrSource, type AttrValue, type Cursor, type GridKind, type Pt, type Vault,
} from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";

interface Props {
  vault: Vault;
  version: number;
  space: string;
  at: Pt;
  /** The marker that was clicked, if any. */
  note?: string;
  cursor: Cursor;
  grid?: { kind: GridKind; size?: number };
  /** Radius for "Nearby" and "History here", in space units. */
  radius: number;
  root: string;
  /** The note that was open before: the back arrow returns to it. */
  backTitle?: string;
  onBack: () => void;
  onOpen: (path: string) => void;
  /** Outline a zone on the map (null: none). */
  onHighlight: (path: string | null) => void;
  onCursor: (t: Cursor) => void;
  onNewNoteHere?: (space: string, x: number, y: number) => void;
  onSetupEnvironment?: () => void;
  onStatus: (text: string, kind?: "error") => void;
}

type SectionId = "place" | "land" | "nearby" | "history";
const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or disabled */ } },
};

/** The inspector's sidebar (GEOGRAPHY.md §5.2): what is true at one point, at the time cursor, with sources. */
export function LocalityPanel(p: Props) {
  const { vault, space, at, cursor } = p;
  const units = vault.spaceDef(space).units ?? "";
  const voc = vault.environment;
  const loc = useMemo(() => vault.locality(space, at, cursor), [vault, p.version, space, at, cursor]);
  const near = useMemo(() => nearestPlace(vault, space, at, cursor), [vault, p.version, space, at, cursor]);
  const nearby = useMemo(() => nearbyNotes(vault, space, at, cursor, p.radius).filter((x) => x.note !== p.note).slice(0, 12), [vault, p.version, space, at, cursor, p.radius, p.note]);
  const hist = useMemo(() => historyHere(vault, space, at, p.radius), [vault, p.version, space, at, p.radius]);
  const [open, setOpenRaw] = useState<Record<SectionId, boolean>>(() => ({ place: true, land: true, nearby: true, history: true, ...store.get(`wb.locality:${p.root}`, {}) }));
  const toggle = (s: SectionId) => { const next = { ...open, [s]: !open[s] }; setOpenRaw(next); store.set(`wb.locality:${p.root}`, next); };
  const [showUnknown, setShowUnknown] = useState(false);

  const title = (path: string) => vault.get(path)?.title ?? path.split("/").pop()!.replace(/\.md$/, "");
  const link = (path: string, extra?: string) => (
    <button key={path} className="link inline" onClick={() => p.onOpen(path)} onMouseEnter={() => p.onHighlight(path)} onMouseLeave={() => p.onHighlight(null)}>
      <span className="dot" style={{ background: colorOf(vault, vault.get(path)?.type ?? "") }} />{title(path)}{extra}
    </button>
  );
  const len = (d: number) => formatLength(Math.abs(d), units);
  const fmtDay = (d: number) => (Number.isFinite(d) ? vault.calendars.format(Math.floor(d)) : "");
  const dp = units === "km" || units === "mi" ? 1 : 0;
  const cell = p.grid && p.grid.kind !== "none" && p.grid.size ? cellLabel(gridCell(p.grid.kind, p.grid.size, at)) : null;
  const marker = p.note ? vault.get(p.note) : undefined;

  // ---- attribute rows: the vocabulary's order, then anything undeclared
  const names = [...voc.attributes.keys(), ...[...loc.attrs.keys()].filter((k) => !voc.attributes.has(k)).sort()];
  const known = names.filter((k) => loc.attrs.has(k));
  const unknownAttrs = names.filter((k) => !loc.attrs.has(k) && !(vault.player && voc.attributes.get(k)?.secret));
  const onlyDefaults = known.every((k) => loc.attrs.get(k)!.source.kind === "default");

  const sourceText = (s: AttrSource): string => s.kind === "zone" ? title(s.note) + (s.key.startsWith("env-") ? ` (${s.key})` : "")
    : s.kind === "parent" ? `${sourceText(s.from)}, on the ${vault.maps(s.space)[0]?.title ?? s.space} map`
    : s.kind === "default" ? "world default" : s.what;
  const sourceNote = (s: AttrSource): string | null => s.kind === "zone" ? s.note : s.kind === "parent" ? sourceNote(s.from) : null;
  const fmtValue = (attr: string, v: AttrValue["value"]) => {
    const def = voc.attributes.get(attr);
    if (typeof v === "number") return `${Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1)}${def?.unit ? " " + def.unit : ""}`;
    return Array.isArray(v) ? v.join(", ") : v;
  };
  const row = (attr: string) => {
    const v = loc.attrs.get(attr)!;
    const src = sourceNote(v.source);
    const path = typeof v.value === "string" ? valuePath(voc, attr, v.value) : [];
    return (
      <div key={attr} className="loc-attr" data-testid={`attr-${attr}`}>
        <span className="loc-key">{attr}{v.secret && <span className="gm" title="GM-only: players never see this">GM</span>}</span>
        <span className="loc-val">
          <span title={path.length > 1 ? path.join(" › ") : undefined} className={v.unknown ? "unknown-value" : ""}>{fmtValue(attr, v.value)}</span>
          <span className={"loc-src" + (src ? " hl" : "")} title={`From ${sourceText(v.source)}`}
            onMouseEnter={() => src && p.onHighlight(src)} onMouseLeave={() => p.onHighlight(null)} onClick={() => src && p.onOpen(src)}>ⓘ {sourceText(v.source)}</span>
          {v.unknown && <span className="hint small">not in the vocabulary{v.unknown.suggestion ? `; did you mean ${v.unknown.suggestion}?` : ""}</span>}
          {v.others && v.others.length > 0 && (
            <span className="loc-also">also: {v.others.map((o, k) => {
              const on = sourceNote(o.source);
              return <span key={k}>{k ? "; " : ""}{fmtValue(attr, o.value)} <span className={on ? "loc-src hl" : "loc-src"} onMouseEnter={() => on && p.onHighlight(on)} onMouseLeave={() => p.onHighlight(null)} onClick={() => on && p.onOpen(on)}>({sourceText(o.source)})</span></span>;
            })}</span>
          )}
        </span>
      </div>
    );
  };

  // ---- the place: regions (outermost first), ruler, landmass or sea
  const regions = loc.regions.filter((r) => !r.via);
  const outer = [...loc.regions].reverse();
  const ruled = loc.regions.find((r) => r.rulerText);
  const lm = loc.landmass;
  // a river or road a long way off isn't worth a line
  const river = loc.river && loc.river.distance <= p.radius * 4 ? loc.river : undefined;
  const road = loc.road && loc.road.distance <= p.radius * 4 ? loc.road : undefined;
  // ownership is history only when it changed, or began or ended at some date
  const ownership = hist.ownership.length > 1 || hist.ownership.some((o) => Number.isFinite(o.from) || Number.isFinite(o.to)) ? hist.ownership : [];
  const onWater = loc.surface?.value === "water";

  const section = (id: SectionId, label: string, count: number | undefined, children: React.ReactNode) => (
    <section className="loc-section" data-testid={`loc-${id}`}>
      <h3><button className="linkish" onClick={() => toggle(id)} aria-expanded={open[id]}>{open[id] ? "▾" : "▸"} {label}{count !== undefined ? ` (${count})` : ""}</button></h3>
      {open[id] && children}
    </section>
  );

  return (
    <aside className="note-panel locality" data-testid="locality-panel" aria-label="Locality">
      <div className="loc-head">
        <button className="linkish" onClick={p.onBack} title={p.backTitle ? `Back to ${p.backTitle}` : "Close the locality"}>◀ {p.backTitle ?? "Close"}</button>
        <b>Locality</b>
        <button className="icon" title="Copy coordinates" onClick={() => { void navigator.clipboard?.writeText(`[${at[0].toFixed(dp)}, ${at[1].toFixed(dp)}]`); p.onStatus("Copied the coordinates"); }}>⧉</button>
      </div>
      {marker && <div className="loc-marker">{link(marker.path)} <button className="chip" onClick={() => p.onOpen(marker.path)}>Open note</button></div>}
      <div className="loc-where">
        <div>{at[0].toFixed(dp)} · {at[1].toFixed(dp)}{units ? " " + units : ""}{cell ? ` · ${p.grid!.kind === "square" ? "square" : "hex"} ${cell}` : ""}</div>
        {near && near.distance > 0 && <div>{len(near.distance)} {near.direction} of {link(near.note)}</div>}
        {near && near.distance === 0 && marker?.path !== near.note && <div>At {link(near.note)}</div>}
        <div className="muted">{cursor === null ? "Timeless: every zone counts" : fmtDay(cursor)}{vault.player ? " · as players know it" : ""}</div>
      </div>

      {section("place", "Place", undefined, <>
        {outer.length === 0 && !lm && !loc.water && <div className="muted">Not inside any region.</div>}
        {outer.length > 0 && <div className="loc-chain">{outer.map((r, k) => <span key={r.note}>{k ? " › " : ""}{link(r.note)}{r.secret && <span className="gm">GM</span>}</span>)}</div>}
        {ruled && <div>Ruled by {ruled.ruler ? link(ruled.ruler) : ruled.rulerText}{loc.regions.length > 1 && ruled !== loc.regions[0] ? <span className="muted"> ({title(ruled.note)})</span> : null}</div>}
        {lm && (
          <div data-testid="loc-landmass">{link(lm.note)} <span className="muted">· {lm.island ? "island" : "landmass"} · {formatArea(lm.area, lm.via ? vault.spaceDef(lm.via).units ?? "" : units)}{lm.via ? `, on the ${vault.maps(lm.via)[0]?.title ?? lm.via} map` : ""}</span></div>
        )}
        {onWater && <div>{loc.water ? <>{link(loc.water.note)} <span className="muted">· {loc.water.kind ?? "water"}</span></> : "Water"}{loc.coastDistance !== undefined && loc.coastDistance < 0 ? <span className="muted"> · {len(loc.coastDistance)} offshore</span> : null}</div>}
        {!onWater && loc.coastDistance !== undefined && <div className="muted">{loc.coast ? "On the coast" : `${len(loc.coastDistance)} from the coast`}</div>}
        {!loc.surface && <div className="muted">Land or water isn't known here: no landmass or water-body note covers it.</div>}
        {regions.length === 0 && loc.regions.length > 0 && <div className="muted">Regions from the {loc.regions[0].via} map, at this map's anchor.</div>}
      </>)}

      {section("land", "Land", undefined, <>
        {known.map(row)}
        {(river || road) && (
          <div className="loc-attr"><span className="loc-key">nearest</span><span className="loc-val">
            {river && <span>river {link(river.note)} {len(river.distance)}</span>}
            {river && road && " · "}
            {road && <span>road {link(road.note)} {len(road.distance)}</span>}
          </span></div>
        )}
        {loc.latitude !== undefined && <div className="loc-attr"><span className="loc-key">latitude</span><span className="loc-val">{Math.abs(loc.latitude).toFixed(0)}° {loc.latitude >= 0 ? "N" : "S"} <span className="loc-src">ⓘ space setting</span></span></div>}
        {onlyDefaults && (
          <div className="muted loc-empty" data-testid="loc-empty">
            No biome or terrain data here. Make a Biome note and draw its area, or turn the map art under the pin into one (Map art › Select › Make zone).
            {voc.starter && p.onSetupEnvironment && <> <button className="linkish" onClick={p.onSetupEnvironment}>Set up environment</button> writes the starter vocabulary to <code>_worldbuilder/environment.yaml</code> so you can edit it.</>}
          </div>
        )}
        {unknownAttrs.length > 0 && (
          <div className="muted small">
            <button className="linkish" onClick={() => setShowUnknown(!showUnknown)}>{showUnknown ? "Hide" : "Show"} unknown ({unknownAttrs.length})</button>
            {showUnknown && <div>{unknownAttrs.join(", ")}: no zone here provides them.</div>}
          </div>
        )}
        {voc.errors.length > 0 && <div className="hint">environment.yaml: {voc.errors.join("; ")}</div>}
      </>)}

      {section("nearby", "Nearby", nearby.length, <>
        {nearby.length === 0 && <div className="muted">Nothing within {len(p.radius)}.</div>}
        {nearby.map((x) => <div key={x.note} className="loc-near">{link(x.note)} <span className="muted">{x.distance < 1e-6 ? "here" : `${len(x.distance)} ${x.direction}`}</span></div>)}
      </>)}

      {section("history", "History here", hist.events.length + hist.battlefields.length + (ownership.length ? 1 : 0), <>
        {ownership.length > 0 && (
          <div className="loc-own" data-testid="loc-ownership">
            {ownership.map((o, k) => (
              <span key={k}>{k ? " → " : ""}{link(o.region)}{" "}
                <button className="linkish muted" disabled={!Number.isFinite(o.from)} onClick={() => p.onCursor(Math.floor(o.from))} title="Go to this date">
                  {Number.isFinite(o.from) ? fmtDay(o.from).split("-")[0] : ""}–{Number.isFinite(o.to) ? fmtDay(o.to).split("-")[0] : ""}
                </button>
              </span>
            ))}
          </div>
        )}
        {hist.battlefields.map((b) => <div key={b.note}>{link(b.note)} <span className="muted">· its battlefield covers this point</span></div>)}
        {hist.events.map((e) => (
          <div key={e.note} className="loc-near">
            <button className="linkish" onClick={() => p.onCursor(Math.floor(e.from))} title="Go to this date">{fmtDay(e.from)}</button> {link(e.note)}
            {e.distance > 1e-6 && <span className="muted"> {len(e.distance)} away</span>}
          </div>
        ))}
        {hist.events.length === 0 && hist.battlefields.length === 0 && ownership.length === 0 && <div className="muted">Nothing recorded within {len(p.radius)}.</div>}
      </>)}

      {p.onNewNoteHere && (
        <div className="loc-actions">
          <button onClick={() => p.onNewNoteHere!(space, Number(at[0].toFixed(dp)), Number(at[1].toFixed(dp)))}>New note here</button>
        </div>
      )}
    </aside>
  );
}
