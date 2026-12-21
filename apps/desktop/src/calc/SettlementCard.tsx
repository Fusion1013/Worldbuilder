/**
 * The settlement card (POPULATION.md §10.2): a `wb-population` code block in a note body shows a
 * settlement's key numbers in Worldbuilder's reading view, and stays a plain code block in Obsidian.
 *
 *     ```wb-population
 *     note: [[Greyford]]      (optional: the note the block is in)
 *     at: 1030                (optional: the present)
 *     ```
 */
import { useMemo } from "react";
import { formatHa, populationFor, populationKind, round, servicesFor, tradeFor, type NoteRecord, type Vault } from "@worldbuilder/core";

export function parseCardBlock(code: string): { note?: string; at?: string } {
  const out: { note?: string; at?: string } = {};
  for (const raw of code.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(note|at)\s*:\s*(.+)$/i.exec(line);
    if (m) out[m[1].toLowerCase() as "note" | "at"] = m[2].trim().replace(/^"|"$/g, "");
    else if (/^\[\[.+\]\]$/.test(line)) out.note = line;
  }
  if (out.note) out.note = out.note.replace(/^\[\[|\]\]$/g, "").replace(/\|.*$/, "");
  return out;
}

export function SettlementCard({ vault, note, code, onOpen, version }: { vault: Vault; note: NoteRecord; code: string; onOpen: (path: string) => void; version?: number }) {
  const spec = parseCardBlock(code);
  const path = spec.note ? vault.resolveLoose(spec.note) : note.path;
  const n = path ? vault.get(path) : undefined;
  const parsed = spec.at ? vault.calendars.parse(spec.at) : null;
  const t = parsed && !("error" in parsed) ? parsed.from : vault.present();
  const data = useMemo(() => {
    if (!n || populationKind(vault, n) !== "settlement") return null;
    const r = populationFor(vault, n, t);
    const sv = servicesFor(vault, n, t);
    const trade = t !== null ? tradeFor(vault, n, t) : null;
    const top = sv.rows.filter((x) => x.unit === "businesses" && x.count > 0).sort((a, b) => b.count - a.count).slice(0, 5);
    return { r, top, trade, businesses: sv.rows.filter((x) => x.unit === "businesses").reduce((a, x) => a + x.count, 0) };
  }, [vault, version, n, t]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!n) return <pre className="md-code" title="wb-population: no such note"><code>{code}</code></pre>;
  if (!data) return <div className="wb-card muted">{n.title} isn't a settlement the population calculator can open.</div>;
  const { r, top, trade, businesses } = data;
  const fmt = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString("en-US") : "—");
  const node = trade?.node;
  return (
    <div className="wb-card" data-testid="wb-population-card">
      <div className="wb-card-head">
        <button className="linkish" onClick={() => onOpen(n.path)}><b>{n.title}</b></button>
        <span className="muted small">{t !== null ? vault.calendars.format(Math.floor(t), "year") : "no date"} · {r.mode === "farming" ? "everyone farms" : r.mode === "with-farmers" ? "a town and its farmers" : "town only"}</span>
      </div>
      <div className="wb-card-grid">
        <div><span className="muted">People</span><b>{fmt(r.population)}</b></div>
        <div><span className="muted">Hinterland</span><b>{formatHa(r.total.value)}</b>{r.feasible && <span className="muted"> to {round(r.rings.at(-1)!.outerKm, 1)} km</span>}</div>
        <div><span className="muted">Farming for it</span><b>{r.mode === "with-farmers" ? fmt(r.rural.value) : "—"}</b></div>
        <div><span className="muted">Businesses</span><b>{fmt(businesses)}</b></div>
        {node && node.need > 0 && <div><span className="muted">Imports</span><b>{round(node.importShare * 100)} % of its grain</b><span className="muted">{trade!.flowsIn.length ? ` via ${trade!.flowsIn.map((f) => vault.get(f.from)?.title).join(", ")}` : " (none arrive)"}</span></div>}
      </div>
      {top.length > 0 && <div className="small muted">{top.map((x) => `${x.count} ${x.label.toLowerCase()}${x.count > 1 && !/s$/.test(x.label) ? "s" : ""}`).join(" · ")}</div>}
    </div>
  );
}
