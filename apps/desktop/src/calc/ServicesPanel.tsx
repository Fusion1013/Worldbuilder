/**
 * The services a settlement supports (POPULATION.md §8.3): a grouped table with counts that open
 * their explanation, where the missing ones are served from, who lives here, Create notes for
 * chosen rows (through the New note dialog, one after another), and Copy as Markdown.
 */
import { useMemo, useState } from "react";
import {
  categoryLabel, countServices, servicesFor, servicesMarkdown,
  type Cursor, type Explained, type NoteRecord, type PopulationOverrides, type ServiceResult, type ServiceRow, type Vault,
} from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  note: NoteRecord | undefined;
  over: PopulationOverrides;
  /** A population typed in as a what-if. */
  population: number | null;
  onExplain: (e: Explained) => void;
  onSelect: (path: string) => void;
  onNewNote?: (r: NewNoteRequest) => void;
  onStatus?: (text: string) => void;
}

const STATUS_TEXT: Record<ServiceRow["status"], string> = { ok: "", none: "rounded to none", "below-min": "too few people", requires: "", banned: "none, by a modifier" };

export function ServicesPanel(p: Props) {
  const { vault, note } = p;
  const s: ServiceResult = useMemo(() => {
    if (note) return servicesFor(vault, note, p.cursor, p.over, p.population ?? undefined);
    const pop = p.population ?? 2500;
    const rows = countServices({ profile: vault.population, seed: "what-if", population: pop, rural: 0, requires: () => "no place to check", modifiers: [] });
    return { population: pop, rows, categories: [...new Set(rows.map((r) => r.category))], who: [], hinterland: 0, hints: [] };
  }, [vault, p.version, note, p.cursor, p.over, p.population]);   // eslint-disable-line react-hooks/exhaustive-deps

  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showNone, setShowNone] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const toggle = <T,>(set: Set<T>, v: T) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };

  const businesses = s.rows.filter((r) => r.unit === "businesses").reduce((a, r) => a + r.count, 0);
  const title = note?.title ?? "A settlement";

  const copy = async () => {
    const md = servicesMarkdown(title, s, { hideCategories: hidden, includeNone: showNone });
    let ok = false;
    try { await navigator.clipboard.writeText(md); ok = true; }
    catch {
      // where the clipboard API is refused, the older copy command still works from a click
      const ta = document.createElement("textarea");
      ta.value = md; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
    }
    p.onStatus?.(ok ? `Copied ${title}'s services as a Markdown table` : "The clipboard isn't available here");
  };
  /** One New note dialog per chosen row, each opening when the last one closes. */
  const createNotes = () => {
    if (!note || !p.onNewNote) return;
    const queue = s.rows.filter((r) => chosen.has(r.id) && r.count > 0);
    const next = (i: number) => {
      const r = queue[i];
      if (!r) { setChosen(new Set()); return; }
      p.onNewNote!({
        type: r.def.type ?? "place", folder: `${note.path.replace(/[^/]+$/, "").replace(/\/$/, "") || "Places"}/${note.title}`,
        name: `${note.title} ${r.label}`, props: { settlement: `[[${note.title}]]`, service: r.id },
        what: `${r.label.toLowerCase()} in ${note.title}${queue.length > 1 ? ` (${i + 1} of ${queue.length})` : ""}`,
        stay: true, onDone: () => next(i + 1),
      });
    };
    next(0);
  };

  return (
    <div className="services" data-testid="services">
      <div className="svc-head">
        <span><b>{businesses.toLocaleString("en-US")}</b> businesses for {s.population.toLocaleString("en-US")} people{s.hinterland ? <span className="muted"> · catchment services also count {s.hinterland.toLocaleString("en-US")} farm folk</span> : null}</span>
        <span className="svc-actions">
          <label className="small"><input type="checkbox" checked={showNone} onChange={(e) => setShowNone(e.target.checked)} data-testid="svc-show-none" /> Show the ones it hasn't</label>
          <button onClick={() => void copy()} data-testid="svc-copy">Copy as Markdown</button>
          {note && p.onNewNote && <button disabled={!chosen.size} onClick={createNotes} data-testid="svc-create" title="Make a note for each chosen service, through the New note dialog">Create notes{chosen.size ? ` (${chosen.size})` : ""}</button>}
        </span>
      </div>
      <div className="svc-cats" role="group" aria-label="Categories">
        {s.categories.map((c) => <button key={c} className={hidden.has(c) ? "" : "on"} aria-pressed={!hidden.has(c)} onClick={() => setHidden(toggle(hidden, c))}>{categoryLabel(c)}</button>)}
      </div>
      {s.hints.length > 0 && <ul className="calc-hints">{s.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
      <div className="svc-grid">
        <table className="svc-table" data-testid="svc-table">
          <tbody>
            {s.categories.filter((c) => !hidden.has(c)).map((c) => {
              const rows = s.rows.filter((r) => r.category === c && (showNone || r.count > 0));
              if (!rows.length) return null;
              return [
                <tr key={`h-${c}`} className="svc-cat"><td colSpan={3}>{categoryLabel(c)}</td></tr>,
                ...rows.map((r) => (
                  <tr key={r.id} className={r.count ? "" : "none"} data-testid={`svc-${r.id}`}>
                    <td>
                      {note && p.onNewNote && r.count > 0 && <input type="checkbox" checked={chosen.has(r.id)} onChange={() => setChosen(toggle(chosen, r.id))} aria-label={`Choose ${r.label} for Create notes`} />}
                      {r.label}{r.secret && <span className="badge gm" title="A secret modifier changes this">GM</span>}
                    </td>
                    <td className="num"><button className="num-btn" onClick={() => p.onExplain(r.why)} title={r.why.formula}>{r.count.toLocaleString("en-US")}{r.unit !== "businesses" ? ` ${r.unit}` : ""}</button>
                      {r.count === 0 && r.expected > 0 && r.status === "none" && <span className="muted small"> ({Math.round(r.expected * 100)} % chance)</span>}
                    </td>
                    <td className="muted small">
                      {r.count === 0 && r.servedFrom ? <>from <button className="linkish" onClick={() => p.onSelect(r.servedFrom!.path)} data-testid={`served-from-${r.id}`}>{r.servedFrom.title}</button> · {Math.round(r.servedFrom.km)} km{r.status === "requires" ? ` · ${r.requiresWhy}` : ""}</>
                        : r.status === "requires" ? r.requiresWhy : STATUS_TEXT[r.status]}
                      {r.visitors.length > 0 && r.count > 0 && <span title={r.visitors.map((v) => `${v.title}: ${v.population.toLocaleString("en-US")}`).join("\n")}>also for {r.visitors.length === 1 ? r.visitors[0].title : `${r.visitors.length} places nearby`}</span>}
                    </td>
                  </tr>
                )),
              ];
            })}
          </tbody>
        </table>
        {s.who.length > 0 && (
          <div className="svc-who" data-testid="svc-who">
            <h4>Who lives here</h4>
            {s.who.map((w) => (
              <div key={w.label} className="who-row" title={w.note}>
                <span>{w.label}</span><span className="num">{w.people.toLocaleString("en-US")}</span>
                <span className="who-bar"><span style={{ width: `${Math.min(100, (w.people / Math.max(1, s.population)) * 100)}%` }} /></span>
              </div>
            ))}
            {s.hinterland > 0 && <div className="muted small">Plus about {s.hinterland.toLocaleString("en-US")} people on the farms around it, counted outside the town.</div>}
          </div>
        )}
      </div>
    </div>
  );
}
