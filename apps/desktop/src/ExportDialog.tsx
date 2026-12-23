/** Export the map as SVG or PNG: for the GM, or for players (built from a vault with the secrets removed). */
import { useEffect, useMemo, useState } from "react";
import { playerVault, type Box, type Cursor, type LabelNames, type Lens, type MapInfo, type Vault } from "@worldbuilder/core";
import { exportImagePaths, inlineImages, mapSvg } from "./mapexport.ts";
import { svgToPng } from "./battle/summary.ts";
import { download } from "./battle/common.ts";
import { lensLabel } from "./player/gm.tsx";
import { useEscape } from "./util.ts";

interface Props {
  vault: Vault;
  version: number;
  map: MapInfo;
  cursor: Cursor;
  /** What the map shows now, in space units. */
  view: Box | null;
  lens: Lens;
  /** The place names the map shows. */
  names: LabelNames;
  onClose: () => void;
  onStatus: (text: string, kind?: "info" | "error") => void;
}

export function ExportDialog(p: Props) {
  useEscape(p.onClose);
  const [area, setArea] = useState<"map" | "view">(p.view ? "view" : "map");
  const [who, setWho] = useState<"players" | "gm">("players");
  const [labels, setLabels] = useState(true);
  const [legend, setLegend] = useState(true);
  const [width, setWidth] = useState(1600);
  const [svg, setSvg] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let dead = false;
    setBusy(true);
    (async () => {
      const v = who === "players" ? await playerVault(p.vault, p.lens) : p.vault;
      const info = v.maps().find((m) => m.path === p.map.path);
      if (!info) { if (!dead) { setSvg(null); setNote("Players don't know about this map: it's secret, or in a secret folder."); setBusy(false); } return; }
      const { images, missing } = await inlineImages(v, exportImagePaths(v, info, p.cursor));
      const s = mapSvg({ vault: v, map: info, cursor: p.cursor, box: area === "view" && p.view ? p.view : undefined, width, labels, legend, images, names: p.names });
      if (dead) return;
      setSvg(s);
      setNote(missing.length ? `Couldn't read ${missing.join(", ")}; the map is drawn without it.` : "");
      setBusy(false);
    })().catch((e) => { if (!dead) { setSvg(null); setNote(String(e?.message ?? e)); setBusy(false); } });
    return () => { dead = true; };
  }, [p.vault, p.version, p.map.path, p.cursor, area, who, labels, legend, width, p.lens]);   // eslint-disable-line react-hooks/exhaustive-deps

  const url = useMemo(() => (svg ? URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })) : null), [svg]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const date = p.cursor === null ? "" : ` ${p.vault.calendars.fc(Math.floor(p.cursor))}`;
  const base = `${p.map.title}${date}${who === "players" ? " (players)" : ""}`.replace(/[\\/:*?"<>|]/g, "-");

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal wide export-dialog" role="dialog" aria-label="Export map" data-testid="export-dialog">
        <div className="modal-head"><h3>Export {p.map.title}</h3><div className="spacer" /><button onClick={p.onClose} aria-label="Close">×</button></div>
        <div className="export-body">
          <div className="export-opts">
            <fieldset>
              <legend>For</legend>
              <label className="chk"><input type="radio" name="who" checked={who === "players"} onChange={() => setWho("players")} data-testid="export-players" /> Players ({lensLabel(p.vault, p.lens)})</label>
              <label className="chk"><input type="radio" name="who" checked={who === "gm"} onChange={() => setWho("gm")} data-testid="export-gm" /> GM (everything)</label>
              <div className="muted small">{who === "players" ? "Built from a copy with the secrets removed: secret places, GM-only art layers and secret parts of wars are not in the file." : "Includes secret places and GM-only art."}</div>
            </fieldset>
            <fieldset>
              <legend>Area</legend>
              <label className="chk"><input type="radio" name="area" checked={area === "view"} disabled={!p.view} onChange={() => setArea("view")} /> What the map shows now</label>
              <label className="chk"><input type="radio" name="area" checked={area === "map"} onChange={() => setArea("map")} /> The whole map</label>
            </fieldset>
            <label className="chk"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Place names</label>
            <label className="chk"><input type="checkbox" checked={legend} onChange={(e) => setLegend(e.target.checked)} /> Legend</label>
            <label>Width <select value={width} onChange={(e) => setWidth(Number(e.target.value))}>
              {[1200, 1600, 2400, 3600].map((w) => <option key={w} value={w}>{w} px</option>)}
            </select></label>
            <div className="muted small">At {p.cursor === null ? "no particular time (timeless)" : p.vault.calendars.format(Math.floor(p.cursor))}: set the time bar first to export another date.</div>
            {note && <div className="hint">{note}</div>}
            <div className="modal-buttons">
              <button disabled={!svg} onClick={() => download(`${base}.svg`, new Blob([svg!], { type: "image/svg+xml" }))} data-testid="export-svg">Download SVG</button>
              <button className="primary" disabled={!svg} onClick={() => svgToPng(svg!, 1).then((b) => download(`${base}.png`, b)).catch((e) => p.onStatus(String(e?.message ?? e), "error"))}>Download PNG</button>
            </div>
          </div>
          <div className="export-preview">{busy && <div className="muted">Drawing…</div>}{url && <img src={url} alt="Preview of the exported map" data-testid="export-preview" />}</div>
        </div>
      </div>
    </div>
  );
}
