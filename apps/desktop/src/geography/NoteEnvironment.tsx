/** The Environment section of a note (GEOGRAPHY.md §9.6): what the land is like where it is, inside its border, or around it. */
import { useMemo, useState } from "react";
import { areaStats, aroundRadius, circleArea, formatLength, typicalWeather, type Cursor, type NoteRecord, type Vault } from "@worldbuilder/core";
import { AreaView, valueText } from "./Inspect.tsx";

export function NoteEnvironment({ vault, version, note, cursor, onOpen }: { vault: Vault; version: number; note: NoteRecord; cursor: Cursor; onOpen: (p: string) => void }) {
  const place = vault.time.placeAt(note, cursor) ?? note.place, shape = vault.shapeAt(note, cursor), isArea = shape?.shape.kind === "area";
  const applies = (isArea || (!!place && !shape)) && !vault.schemas.isA(note.type, "map") && vault.environment.attributes.size > 0;
  if (!applies) return null;
  return <Section vault={vault} version={version} note={note} cursor={cursor} onOpen={onOpen} space={isArea ? shape!.space : place!.space ?? vault.defaultSpace} at={place ? [place.x, place.y] : undefined} polys={isArea ? (shape!.shape as { polys: [number, number][][][] }).polys : undefined} />;
}

function Section({ vault, version, note, cursor, onOpen, space, at, polys }: { vault: Vault; version: number; note: NoteRecord; cursor: Cursor; onOpen: (p: string) => void; space: string; at?: [number, number]; polys?: [number, number][][][] }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("wb.note-environment") !== "closed"; } catch { return true; } });
  const toggle = () => { setOpen(!open); try { localStorage.setItem("wb.note-environment", open ? "closed" : "open"); } catch { /* full or disabled */ } };
  const r = polys ? 0 : aroundRadius(vault, note.type), units = vault.spaceDef(space).units ?? "", x = at?.[0], y = at?.[1];
  const l = useMemo(() => (open && !polys && at ? vault.locality(space, at, cursor) : null), [vault, version, open, space, x, y, cursor, !!polys]);   // eslint-disable-line react-hooks/exhaustive-deps
  const s = useMemo(() => (open && (polys || (r > 0 && at)) ? areaStats(vault, space, cursor, polys ?? circleArea(at!, r), { points: 350 }) : null), [vault, version, open, space, x, y, r, polys, cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const attrs = l ? [...vault.environment.attributes.keys()].filter((k) => l.attrs.has(k)) : [], w = l && typicalWeather(vault, l);
  return (
    <section className="note-environment" data-testid="note-environment">
      <h3><button className="linkish" aria-expanded={open} onClick={toggle}>{open ? "▾" : "▸"} Environment</button></h3>
      {l && <>
        {attrs.map((k) => <div key={k} className="loc-attr"><span className="loc-key">{k}{l.attrs.get(k)!.secret && <span className="gm">GM</span>}</span><span>{valueText(vault, k, l.attrs.get(k)!.value)}{l.attrs.get(k)!.source.kind === "default" && <span className="muted"> (world default)</span>}</span></div>)}
        {w && <div className="loc-attr"><span className="loc-key">weather</span><span>{w.text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")}</span></div>}
        {!attrs.length && <div className="muted">Nothing is known about the land here yet.</div>}
      </>}
      {s && !polys && <h4>Within {formatLength(r, units)}</h4>}
      {s && <AreaView vault={vault} s={s} space={space} cursor={cursor} onOpen={onOpen} brief />}
    </section>
  );
}
