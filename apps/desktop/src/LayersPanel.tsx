import { distributionNotes, type Vault } from "@worldbuilder/core";
import { Ico, Popover } from "./FilterBar.tsx";
import type { LayerState, LinkSettings } from "./MapView.tsx";
import { colorOf } from "./mapstyle.ts";

/** One layer per type on this map: show/hide, opacity and drawing order; plus labels. */
export function LayersPanel({ vault, types, layers, onChange }: { vault: Vault; types: [string, number][]; layers: LayerState; onChange: (l: LayerState) => void }) {
  // display order: front first (the last in `order` is drawn on top)
  const ordered = [...types].sort((a, b) => rank(b[0]) - rank(a[0]) || a[0].localeCompare(b[0]));
  function rank(t: string) { const i = layers.order.indexOf(t); return i < 0 ? -1 : i; }
  const move = (t: string, dir: -1 | 1) => {
    // rebuild a full back-to-front order from what is shown, then swap
    const backToFront = [...ordered].reverse().map(([x]) => x);
    const i = backToFront.indexOf(t), j = i - dir;
    if (j < 0 || j >= backToFront.length) return;
    [backToFront[i], backToFront[j]] = [backToFront[j], backToFront[i]];
    onChange({ ...layers, order: backToFront });
  };
  const portals = types.some(([t]) => t === "portal" || vault.schemas.isA(t, "portal"));
  const hiddenCount = types.filter(([t]) => layers.hidden.has(t)).length;
  return (
    <Popover title="Which types of place the map shows" label={<Ico i="🗂" l="Layers" n={hiddenCount ? ` (${types.length - hiddenCount}/${types.length})` : ""} />} active={hiddenCount > 0} wide>
      <label className="pick-row"><input type="checkbox" checked={layers.labels} onChange={(e) => onChange({ ...layers, labels: e.target.checked })} /> Labels</label>
      {portals && <label className="pick-row" data-testid="portals-open-only"><input type="checkbox" checked={!!layers.openOnly} onChange={(e) => onChange({ ...layers, openOnly: e.target.checked })} /> Portals: only open ones</label>}
      {portals && <label className="pick-row"><input type="checkbox" checked={!!layers.portalLinks} onChange={(e) => onChange({ ...layers, portalLinks: e.target.checked })} /> Portals: lines to the other end</label>}
      {portals && vault.environment.attributes.has("planar-bleed") && <label className="pick-row" data-testid="portals-bleed"><input type="checkbox" checked={!layers.noBleed} onChange={(e) => onChange({ ...layers, noBleed: !e.target.checked })} /> Portals: where other planes bleed through</label>}
      <div className="layer-list">
        {ordered.map(([t, c], i) => {
          const on = !layers.hidden.has(t);
          return (
            <div key={t} className="layer-row">
              <input type="checkbox" checked={on} aria-label={`Show ${t}`}
                onChange={() => { const h = new Set(layers.hidden); on ? h.add(t) : h.delete(t); onChange({ ...layers, hidden: h }); }} />
              <span className="dot" style={{ background: colorOf(vault, t) }} />
              <span className="layer-name">{t} <span className="count">{c}</span></span>
              <input type="range" min={0.1} max={1} step={0.05} value={layers.opacity[t] ?? 1} aria-label={`${t} opacity`}
                onChange={(e) => onChange({ ...layers, opacity: { ...layers.opacity, [t]: Number(e.target.value) } })} />
              <button className="icon" title="Draw above" disabled={i === 0} onClick={() => move(t, 1)}>↑</button>
              <button className="icon" title="Draw below" disabled={i === ordered.length - 1} onClick={() => move(t, -1)}>↓</button>
            </div>
          );
        })}
      </div>
      <div className="muted small">Top of the list is drawn on top.</div>
    </Popover>
  );
}

export function LinksPanel({ links, onChange }: { links: LinkSettings; onChange: (l: LinkSettings) => void }) {
  const set = (p: Partial<LinkSettings>) => onChange({ ...links, ...p });
  return (
    <div className="links-ctl">
      <label className="toggle" title="Show links between notes (L)"><input type="checkbox" checked={links.on} onChange={(e) => set({ on: e.target.checked })} /> <Ico i="🔗" l="Links" /></label>
      <Popover label="" title="Link options">
        <div className="seg" role="group" aria-label="Which links">
          {(["selected", "neighborhood", "all"] as const).map((m) => (
            <button key={m} className={links.mode === m ? "on" : ""} onClick={() => set({ mode: m, on: true })}>{m === "selected" ? "Selected" : m === "all" ? "All" : "Neighborhood"}</button>
          ))}
        </div>
        {links.mode === "neighborhood" && (
          <label className="pick-row">Hops <input type="number" min={1} max={4} value={links.hops} onChange={(e) => set({ hops: Math.max(1, Math.min(4, Number(e.target.value) || 1)) })} style={{ width: 56 }} /></label>
        )}
        <label className="pick-row"><input type="checkbox" checked={links.body} onChange={(e) => set({ body: e.target.checked })} /> Links in the text</label>
        <label className="pick-row"><input type="checkbox" checked={links.properties} onChange={(e) => set({ properties: e.target.checked })} /> Property links (relations)</label>
        <label className="pick-row"><input type="checkbox" checked={links.embeds} onChange={(e) => set({ embeds: e.target.checked })} /> Embeds</label>
        <div className="muted small">Relations are styled by their type schema. Hover a line to see it; click to open the note it comes from.</div>
      </Popover>
    </div>
  );
}

const RANGE_COLORS = ["#e76f51", "#2a9d8f", "#e9c46a", "#9b5de5", "#00bbf9", "#f15bb5", "#8ab17d", "#f4a261"];
/** A stable color per shown range (by position in the list). */
export const rangeColor = (i: number) => RANGE_COLORS[i % RANGE_COLORS.length];

/** Range layers (GEOGRAPHY.md §9.1): pick notes with a found-in and see where they're found, at the time cursor. */
export function RangesPanel({ vault, version, ranges, onChange }: { vault: Vault; version: number; ranges: string[]; onChange: (r: string[]) => void }) {
  void version;
  const notes = distributionNotes(vault);
  const shown = ranges.filter((r) => vault.get(r));
  if (!notes.length && !shown.length) return null;
  return (
    <Popover title="Where species, plants and the like are found" label={<Ico i="🐾" l="Ranges" n={shown.length ? ` (${shown.length})` : ""} />} active={shown.length > 0} wide>
      <div className="layer-list" data-testid="ranges-panel">
        {notes.map((n) => {
          const i = shown.indexOf(n.path);
          return (
            <label key={n.path} className="layer-row">
              <input type="checkbox" checked={i >= 0} aria-label={`Show the range of ${n.title}`}
                onChange={() => onChange(i >= 0 ? shown.filter((x) => x !== n.path) : [...shown, n.path])} />
              <span className="dot" style={{ background: i >= 0 ? rangeColor(i) : colorOf(vault, n.type), opacity: i >= 0 ? 1 : 0.5 }} />
              <span className="layer-name">{n.title} <span className="count">{n.type}</span></span>
            </label>
          );
        })}
      </div>
      {shown.length > 0 && <button className="linkish" onClick={() => onChange([])}>Hide all</button>}
      <div className="muted small">Ranges follow the time cursor. Paler, dashed areas are rarer.</div>
    </Popover>
  );
}
