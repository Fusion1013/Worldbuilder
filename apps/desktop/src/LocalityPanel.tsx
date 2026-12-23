import { Fragment, useMemo, useState } from "react";
import {
  cellLabel, formatArea, formatLength, gridCell, historyHere, localityQueryParts, matchHere, nearbyNotes, typicalWeather, nearestPlace, isPortal, portalState, valuePath,
  languageIndex, languageProfile, type AttrSource, type AttrValue, type Cursor, type MapInfo, type Mutation, type DistMatch, type GridKind, type Pt, type Vault,
} from "@worldbuilder/core";
import { PlaceLanguages } from "./language/PlaceLanguages.tsx";
import { SpokenHere } from "./language/Spoken.tsx";
import { ComparePanel, DescribeBox, EncounterBox, HexBox } from "./geography/Inspect.tsx";
import { colorOf } from "./mapstyle.ts";
import { bleedText, portalLeads, portalText, StateMark } from "./planes/Portals.tsx";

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
  /** Distribution notes whose ranges are drawn on the map. */
  ranges: string[];
  onRanges: (paths: string[]) => void;
  /** "Pick from map": a note's where field waiting for a clause built here. */
  pick?: { path: string; key: string } | null;
  onAddClause?: (path: string, key: string, clause: string) => void;
  onCancelPick?: () => void;
  /** The second point of a comparison. */
  compare?: Pt;
  map?: MapInfo;
  /** Write to the vault (not for players). */
  run?: (label: string, ms: Mutation[]) => Promise<boolean>;
}

type SectionId = "place" | "land" | "languages" | "life" | "resources" | "hazards" | "nearby" | "history" | "query" | "hex" | "encounters" | "describe";
const FOUND_SECTIONS: { id: SectionId; label: string }[] = [{ id: "life", label: "Life" }, { id: "resources", label: "Resources" }, { id: "hazards", label: "Hazards" }];
const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or disabled */ } },
};

/** Which section lists a found note: its type's `locality.section`, else Life. */
function sectionOf(vault: Vault, m: DistMatch): SectionId {
  const s = vault.schemas.resolve(vault.get(m.note)?.type ?? "")?.locality?.section;
  return s === "resources" || s === "hazards" ? s : "life";
}
const plural = (w: string) => (/(s|sh|ch|x)$/.test(w) ? w + "es" : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + "ies" : w === "people" || w === "fungus" ? (w === "fungus" ? "fungi" : w) : w + "s");

/** The inspector's sidebar (GEOGRAPHY.md §5.2): what is true at one point, at the time cursor, with sources. */
export function LocalityPanel(p: Props) {
  const { vault, space, at, cursor } = p;
  const units = vault.spaceDef(space).units ?? "";
  const voc = vault.environment;
  const loc = useMemo(() => vault.locality(space, at, cursor), [vault, p.version, space, at, cursor]);
  const near = useMemo(() => nearestPlace(vault, space, at, cursor), [vault, p.version, space, at, cursor]);
  const nearby = useMemo(() => nearbyNotes(vault, space, at, cursor, p.radius).filter((x) => x.note !== p.note).slice(0, 12), [vault, p.version, space, at, cursor, p.radius, p.note]);
  const hist = useMemo(() => historyHere(vault, space, at, p.radius), [vault, p.version, space, at, p.radius]);
  const found = useMemo(() => matchHere(vault, loc), [vault, p.version, loc]);
  const spoken = useMemo(() => (languageIndex(vault).byPath.size ? languageProfile(vault, loc, p.note) : null), [vault, p.version, loc, p.note]);
  const weather = useMemo(() => typicalWeather(vault, loc), [vault, p.version, loc]);
  const parts = useMemo(() => localityQueryParts(vault, loc), [vault, p.version, loc]);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [open, setOpenRaw] = useState<Record<SectionId, boolean>>(() => ({ place: true, land: true, languages: true, life: true, resources: true, hazards: true, nearby: true, history: true, query: false, hex: true, encounters: true, describe: false, ...store.get(`wb.locality:${p.root}`, {}) }));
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

  const sourceText = (s: AttrSource): string => s.kind === "zone" ? title(s.note) + (s.key.startsWith("env-") ? ` (${s.key})` : "") + (s.season ? `, in ${s.season}` : "")
    : s.kind === "parent" ? `${sourceText(s.from)}, on the ${vault.maps(s.space)[0]?.title ?? s.space} map`
    : s.kind === "default" ? "world default" : s.kind === "field" ? title(s.note) : s.kind === "rule" ? `rule: ${s.name}` : s.what;
  const sourceNote = (s: AttrSource): string | null => s.kind === "zone" || s.kind === "field" ? s.note : s.kind === "parent" ? sourceNote(s.from) : null;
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

  // picking a clause for a note opens the query box
  const isOpen = (id: SectionId) => open[id] || (id === "query" && !!p.pick);
  const section = (id: SectionId, label: string, count: number | undefined, children: React.ReactNode) => (
    <section className="loc-section" data-testid={`loc-${id}`}>
      <h3><button className="linkish" onClick={() => toggle(id)} aria-expanded={isOpen(id)}>{isOpen(id) ? "▾" : "▸"} {label}{count !== undefined ? ` (${count})` : ""}</button></h3>
      {isOpen(id) && children}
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
        <div className="muted">{cursor === null ? "Timeless: every zone counts" : fmtDay(cursor)}{loc.season && <span data-testid="loc-season"> · {loc.season.name}</span>}{vault.player ? " · as players know it" : ""}</div>
      </div>

      {p.compare && <ComparePanel vault={vault} version={p.version} space={space} a={at} b={p.compare} cursor={cursor} onOpen={p.onOpen} />}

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
        {weather && <div className="loc-attr" data-testid="loc-weather"><span className="loc-key">weather{weather.secret && <span className="gm" title="GM-only: players never see this">GM</span>}</span>
          <span className="loc-val"><span>{weather.text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")}</span><span className="loc-src hl" title={`Usual weather, from ${title(weather.note)}`} onMouseEnter={() => p.onHighlight(weather.note)} onMouseLeave={() => p.onHighlight(null)} onClick={() => p.onOpen(weather.note)}>ⓘ {title(weather.note)}{weather.season ? `, in ${weather.season}` : ""}</span></span></div>}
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

      {spoken && section("languages", "Languages", undefined, <><SpokenHere vault={vault} profile={spoken} link={link} onHighlight={p.onHighlight} onOpen={p.onOpen} /><PlaceLanguages vault={vault} version={p.version} space={p.space} at={p.at} note={p.note} cursor={cursor} profile={spoken} onCursor={p.onCursor} /></>)}

      {FOUND_SECTIONS.map(({ id, label }) => {
        const mine = found.filter((m) => sectionOf(vault, m) === id);
        if (!mine.length && id !== "life") return null;
        const groupKey = (m: DistMatch) => { const g = vault.schemas.resolve(vault.get(m.note)?.type ?? "")?.locality?.groupBy; const v = g ? vault.time.valueAt(vault.get(m.note)!, g, cursor) : undefined; return typeof v === "string" ? v : ""; };
        const groups = [...new Set(mine.map(groupKey))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
        const paths = mine.map((m) => m.note);
        const allShown = paths.length > 0 && paths.every((x) => p.ranges.includes(x));
        return <Fragment key={id}>{section(id, label, mine.length, <>
          {mine.length === 0 && <div className="muted">Nothing here says it's found here. A note's <code>found-in</code> (a where-query) puts it in this list wherever the query holds; <b>Copy as query</b> below gives you one for this spot.</div>}
          {mine.length > 0 && <div className="loc-ranges"><button className="chip" data-testid={`show-ranges-${id}`} onClick={() => p.onRanges(allShown ? p.ranges.filter((x) => !paths.includes(x)) : [...new Set([...p.ranges, ...paths])])}>{allShown ? "Hide ranges" : "Show ranges"}</button></div>}
          {groups.map((g) => (
            <div key={g} className="loc-group">
              {g && <div className="loc-group-name">{plural(g)}</div>}
              {mine.filter((m) => groupKey(m) === g).map((m) => (
                <div key={m.note} className="loc-found" data-testid="loc-found">
                  {link(m.note)}
                  <span className={"abundance ab-" + m.abundance}>{m.abundance}</span>
                  <span className="loc-clause muted" title={`Matched: ${m.clause}`}>{m.clause}</span>
                </div>
              ))}
            </div>
          ))}
        </>)}</Fragment>;
      })}

      {p.map && cell && section("hex", `${p.map.grid === "square" ? "Square" : "Hex"} ${cell}`, undefined, <HexBox vault={vault} version={p.version} space={space} map={p.map} at={at} cursor={cursor} run={p.run} onOpen={p.onOpen} onStatus={p.onStatus} />)}

      {p.run && !vault.player && section("encounters", "Encounter", undefined, <EncounterBox vault={vault} version={p.version} l={loc} cursor={cursor} root={p.root} run={p.run} onOpen={p.onOpen} onStatus={p.onStatus} />)}

      {section("nearby", "Nearby", nearby.length, <>
        {nearby.length === 0 && <div className="muted">Nothing within {len(p.radius)}.</div>}
        {nearby.map((x) => <div key={x.note} className="loc-near">{link(x.note)} <span className="muted">{x.distance < 1e-6 ? "here" : `${len(x.distance)} ${x.direction}`}</span>{(() => { const n = vault.get(x.note); return n && isPortal(vault, n) ? <div className="muted" data-testid="loc-portal"><StateMark state={portalState(vault, n, cursor)} /> {portalLeads(vault, n, cursor)} · {portalText(vault, n, cursor)}{(() => { const b = bleedText(vault, n, cursor); return b ? ` · ${b}` : ""; })()}</div> : null; })()}</div>)}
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

      {section("describe", "Describe this place", undefined, <DescribeBox vault={vault} version={p.version} l={loc} self={p.note} onStatus={p.onStatus} />)}

      {(() => {
        const on = (id: string, def: boolean) => picked[id] ?? def;
        const q = parts.filter((x) => on(x.id, x.on)).map((x) => x.text).join(" and ");
        const pickNote = p.pick ? vault.get(p.pick.path) : undefined;
        return section("query", p.pick ? `Add to ${pickNote?.title ?? "note"} › ${p.pick.key}` : "Copy as query", undefined, <>
          {parts.length === 0 && <div className="muted">Nothing here to build a query from yet.</div>}
          {parts.map((x) => (
            <label key={x.id} className="pick-row"><input type="checkbox" checked={on(x.id, x.on)} onChange={(e) => setPicked({ ...picked, [x.id]: e.target.checked })} /> <code>{x.text}</code></label>
          ))}
          {q && <div className="loc-query" data-testid="loc-query"><code>{q}</code></div>}
          <div className="loc-actions">
            {p.pick && p.onAddClause && <button className="primary" disabled={!q} data-testid="add-clause" onClick={() => p.onAddClause!(p.pick!.path, p.pick!.key, q)}>Add to {pickNote?.title ?? "note"}</button>}
            <button disabled={!q} onClick={() => { void navigator.clipboard?.writeText(q); p.onStatus("Copied the query: paste it into a found-in property"); }}>Copy</button>
            {p.pick && p.onCancelPick && <button className="linkish" onClick={p.onCancelPick}>Cancel</button>}
          </div>
        </>);
      })()}

      {p.onNewNoteHere && (
        <div className="loc-actions">
          <button onClick={() => p.onNewNoteHere!(space, Number(at[0].toFixed(dp)), Number(at[1].toFixed(dp)))}>New note here</button>
        </div>
      )}
    </aside>
  );
}
