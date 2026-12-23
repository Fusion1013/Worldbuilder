/** A ```wb-range block (GEOGRAPHY.md §9.12): a small map of where something is found. */
import { useMemo } from "react";
import { formatArea, rangeOf, type MultiPoly, type Vault } from "@worldbuilder/core";

const pathOf = (polys: MultiPoly) => polys.map((p) => p.map((r) => r.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join("") + "Z").join("")).join("");

export function RangeCard({ vault, version, note, code, onOpen }: { vault: Vault; version?: number; note?: string; code: string; onOpen: (path: string) => void }) {
  const b = useMemo(() => {
    const opt = Object.fromEntries(code.split(/\r?\n/).flatMap((l) => { const m = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(l); return m ? [[m[1].toLowerCase(), m[2]]] : []; })) as Record<string, string>;
    const find = (s: string) => vault.resolve(s.replace(/^!?\[\[|\]\]$/g, "").split(/[|#^]/)[0].trim()), of = opt.note ? find(opt.note) : note;
    if (!of) return `There is no note ${opt.note ?? ""}`;
    const m = opt.map ? find(opt.map) : undefined, space = m ? vault.maps().find((x) => x.path === m)?.space : vault.defaultSpace;
    if (!space) return `${opt.map} isn't a map`;
    const box = vault.spaceBounds(space);
    if (!box) return "This map has no bounds";
    let t = vault.present();
    if (opt.date) { const d = vault.calendars.parse(opt.date); if ("error" in d) return `date: ${d.error}`; t = d.from; }
    const r = rangeOf(vault, of, space, t), shapes = vault.shapesIn(space, t).filter((x) => x.s.shape.kind === "area"), area = (type: string) => shapes.filter((x) => vault.schemas.isA(x.n.type, type)).flatMap((x) => (x.s.shape as { polys: MultiPoly }).polys);
    return { of, box, r, land: area("landmass"), water: area("water-body"), units: vault.spaceDef(space).units ?? "", map: m ?? vault.maps(space)[0]?.path, when: t === null ? "" : vault.calendars.format(Math.floor(t)) };
  }, [vault, version, note, code]);
  if (typeof b === "string") return <pre className="md-code"><code>{code}</code><div className="le-issue">{b}</div></pre>;
  const [[x0, y0], [x1, y1]] = b.box, w = x1 - x0, h = y1 - y0;
  return (
    <figure className="range-card" data-testid="range-card">
      <svg viewBox={`${x0} ${y0} ${w} ${h}`} style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label={`Where ${vault.get(b.of)?.title} is found`}>
        <rect x={x0} y={y0} width={w} height={h} fill={b.land.length ? "#22384d" : "#2a2f36"} />
        {b.land.length > 0 && <path d={pathOf(b.land)} fill="#4a4f45" stroke="#8b9097" strokeWidth={w / 500} fillRule="evenodd" />}
        {b.water.length > 0 && <path d={pathOf(b.water)} fill="#22384d" fillRule="evenodd" />}
        <path d={pathOf(b.r.polys)} fill="#e76624" fillOpacity={0.75} stroke="#ffb27d" strokeWidth={w / 400} fillRule="evenodd" />
      </svg>
      <figcaption className="muted"><button className="linkish" onClick={() => onOpen(b.of)}>{vault.get(b.of)?.title}</button> {b.r.area > 0 ? `is found over ${formatArea(b.r.area, b.units)}` : "is found nowhere here"}{b.map && <> on <button className="linkish" onClick={() => onOpen(b.map!)}>{vault.get(b.map)?.title}</button></>}{b.when && `, ${b.when}`}</figcaption>
    </figure>
  );
}
