/** Export a board (RELATIONS.md §10.9), for the GM or for players: the players' one is built from a vault without the secrets. */
import { useEffect, useMemo, useState } from "react";
import { boardCsv, boardData, boardMermaid, boardSettings, boardSvg, gedcomOf, layoutGraphOf, playerVault, type BoardData, type BoardSettings, type Cursor, type Lens, type Positions, type Vault } from "@worldbuilder/core";
import { download } from "../battle/common.ts";
import { svgToPng } from "../battle/summary.ts";
import { colorOf } from "../mapstyle.ts";
import { useEscape } from "../util.ts";
import { layoutAsync } from "./layoutClient.ts";

interface Props { vault: Vault; version: number; boardPath: string | null; settings: BoardSettings; cursor: Cursor; pins: Positions; expanded: string[]; collapsed: string[]; match?: Parameters<typeof boardData>[4]; lens?: Lens; onClose: () => void }

export function BoardExport(p: Props) {
  useEscape(p.onClose);
  const [who, setWho] = useState<"players" | "gm">(p.lens || p.vault.player ? "players" : "gm");
  const [legend, setLegend] = useState(true);
  const [made, setMade] = useState<{ svg: string; data: BoardData; vault: Vault } | null>(null);
  const [note, setNote] = useState("");
  const name = p.boardPath ? p.vault.get(p.boardPath)?.title ?? "Board" : "All notes";
  useEffect(() => {
    let dead = false;
    setMade(null); setNote("");
    (async () => {
      const players = who === "players";
      const v = players && !p.vault.player ? await playerVault(p.vault, p.lens ?? {}) : p.vault;
      const own = p.boardPath ? v.get(p.boardPath) : undefined;
      if (players && p.boardPath && !own) { if (!dead) setNote("Players don't get this board: it, or a note it is about, is secret."); return; }
      const s: BoardSettings = players ? { ...(own ? boardSettings(own) : p.settings), perspective: undefined, claims: false } : p.settings;
      const have = (id: string) => !players || !!v.get(id);
      const data = boardData(v, s, p.cursor, p.expanded.filter(have), p.match, p.collapsed.filter(have));
      const r = await layoutAsync(layoutGraphOf(data), { layout: s.layout, pins: p.pins, valencePull: s.valencePull, yearDays: v.calendars.default.meanYear, axis: s.axis, copies: s.copies, center: data.center, seed: 1 });
      if (!dead) setMade({ svg: boardSvg(v, data, r, { title: name, labels: s.labels, legend, colors: s.colors, nodeColor: (t) => colorOf(v, t ?? "note") }), data, vault: v });
    })().catch((e) => { if (!dead) setNote(String(e?.message ?? e)); });
    return () => { dead = true; };
  }, [p.vault, p.version, p.settings, p.cursor, who, legend]);   // eslint-disable-line react-hooks/exhaustive-deps
  const url = useMemo(() => (made ? URL.createObjectURL(new Blob([made.svg], { type: "image/svg+xml" })) : null), [made]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const base = `${name}${made && made.data.at !== null ? ` ${p.vault.calendars.format(made.data.at, "year")}` : ""}${who === "players" ? " (players)" : ""}`.replace(/[\\/:*?"<>|]/g, "-");
  const text = (ext: string, type: string, s: string) => download(`${base}.${ext}`, new Blob([s], { type }));
  /** The browser's own print dialog saves a PDF. */
  const print = () => {
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;width:0;height:0;border:0";
    f.srcdoc = `<!doctype html><title>${base.replace(/[<&]/g, "")}</title><style>@page{margin:10mm;size:landscape}body{margin:0}svg{width:100%;height:auto;max-height:95vh}</style>${made!.svg}`;
    f.onload = () => { f.contentWindow!.focus(); f.contentWindow!.print(); setTimeout(() => f.remove(), 60_000); };
    document.body.append(f);
  };
  const family = made?.data.edges.some((e) => e.role === "descent" || e.role === "union");
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal wide export-dialog" role="dialog" aria-label="Export board" data-testid="board-export">
        <div className="modal-head"><h3>Export {name}</h3><div className="spacer" /><button onClick={p.onClose} aria-label="Close">×</button></div>
        <div className="export-body">
          <div className="export-opts">
            <fieldset><legend>For</legend>
              <label className="chk"><input type="radio" name="bwho" checked={who === "players"} onChange={() => setWho("players")} data-testid="board-export-players" /> Players</label>
              <label className="chk"><input type="radio" name="bwho" disabled={!!p.vault.player} checked={who === "gm"} onChange={() => setWho("gm")} data-testid="board-export-gm" /> GM (everything)</label>
              <div className="muted small">{who === "players" ? "Built from a copy with the secrets removed: secret notes and relations are not in any of these files." : "Holds what the board shows now, secrets included."}</div>
            </fieldset>
            <label className="chk"><input type="checkbox" checked={legend} onChange={(e) => setLegend(e.target.checked)} /> Legend</label>
            {note && <div className="hint" data-testid="board-export-note">{note}</div>}
            <button className="primary" disabled={!made} onClick={() => svgToPng(made!.svg).then((b) => download(`${base}.png`, b)).catch((e) => setNote(String(e?.message ?? e)))}>PNG picture</button>
            <button disabled={!made} onClick={() => text("svg", "image/svg+xml", made!.svg)} data-testid="board-export-svg">SVG picture</button>
            <button disabled={!made} onClick={print}>Print or save as PDF…</button>
            <button disabled={!made} onClick={() => text("csv", "text/csv", boardCsv(made!.vault, made!.data))} data-testid="board-export-csv">CSV: the relations as a table</button>
            <button disabled={!made} onClick={() => text("mmd", "text/plain", boardMermaid(made!.data))}>Mermaid diagram</button>
            <button disabled={!made || !family} title={family ? "For genealogy programs" : "There is no family on this board"} onClick={() => text("ged", "text/plain", gedcomOf(made!.vault, made!.data.nodes.map((n) => n.id), made!.data.perspective))} data-testid="board-export-gedcom">GEDCOM family tree</button>
          </div>
          <div className="export-preview">{!made && !note && <div className="muted">Drawing…</div>}{url && <img src={url} alt="Preview of the exported board" data-testid="board-export-preview" />}</div>
        </div>
      </div>
    </div>
  );
}
