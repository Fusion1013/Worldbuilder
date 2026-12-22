import { useEffect, useState } from "react";
import { providedKeys, SEASONAL, WEATHER, type Hint, type NoteRecord, type Vault } from "@worldbuilder/core";

type Values = Record<string, unknown>;
const isMap = (v: unknown): v is Values => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Which property the table stands on: `seasonal`, or a `weather` by season alone. Null: the note has neither. */
export const seasonTableKey = (n: NoteRecord): string | null => (SEASONAL in n.data ? SEASONAL : isMap(n.data[WEATHER]) ? WEATHER : null);

/** What a zone is like in each season (GEOGRAPHY.md §9.7): a row per season, a column per attribute it gives, and its weather. */
export function SeasonTable({ vault, note, disabled, hints, extra, onSet, onDelete }: {
  vault: Vault; note: NoteRecord; disabled: boolean; hints: Hint[]; extra?: React.ReactNode;
  onSet: (key: string, value: unknown) => void; onDelete: (key: string) => void;
}) {
  const has = seasonTableKey(note) !== null;
  const [open, setOpen] = useState(has);
  useEffect(() => { if (has) setOpen(true); }, [has]);
  const names = (vault.calendars.default.def.seasons ?? []).map((s) => s.name), columns = providedKeys(vault, note), voc = vault.environment;
  const seasonal = isMap(note.data[SEASONAL]) ? note.data[SEASONAL] : {}, weather = isMap(note.data[WEATHER]) ? note.data[WEATHER] : {};
  // seasons the calendar doesn't have stay in sight, to be put right
  const rows = [...names, ...Object.keys({ ...seasonal, ...weather }).filter((k, i, all) => !names.some((n) => same(n, k)) && all.findIndex((x) => same(x, k)) === i)];
  const keyIn = (m: Values, season: string) => Object.keys(m).find((k) => same(k, season)) ?? season.toLowerCase();
  const write = (key: string, m: Values) => { if (Object.keys(m).length) onSet(key, m); else if (key in note.data) onDelete(key); };
  const setCell = (season: string, col: string, v: unknown) => {
    const k = keyIn(seasonal, season), { [col]: _, ...rest } = isMap(seasonal[k]) ? seasonal[k] : {}, next = v === null ? rest : { ...(isMap(seasonal[k]) ? seasonal[k] : {}), [col]: v };
    const { [k]: _old, ...others } = seasonal;
    write(SEASONAL, Object.keys(next).length ? { ...seasonal, [k]: next } : others);
  };
  const setWeather = (season: string, v: string) => {
    const k = keyIn(weather, season), { [k]: _, ...others } = weather;
    write(WEATHER, v ? { ...weather, [k]: v } : others);
  };
  const byWeather = note.data[WEATHER] === undefined || isMap(note.data[WEATHER]);
  if (!has && !names.length) return null;
  return (
    <div className={"prop-seasons" + (has ? "" : " ghost")} data-testid="season-table">
      <div className="prop-row">
        <label title="What this zone is like in each season. An empty cell keeps the plain value.">by season</label>
        <div className="prop-input">{!open && <button className="chip" disabled={disabled} onClick={() => setOpen(true)}>Set values for each season</button>}{extra}</div>
        {has ? <button className="icon" title="Remove the values by season" disabled={disabled} onClick={() => onDelete(seasonTableKey(note)!)}>×</button> : <span />}
      </div>
      {open && (
        <div className="season-scroll"><table>
          <thead><tr><th />{columns.map((c) => <th key={c.key}>{c.attr}</th>)}{byWeather && <th>weather</th>}</tr></thead>
          <tbody>{rows.map((season) => {
            const own = seasonal[keyIn(seasonal, season)], vals = isMap(own) ? own : {};
            return (
              <tr key={season}>
                <th className={names.includes(season) ? "" : "bad-text"}>{season}</th>
                {columns.map((c) => {
                  const col = c.key in vals ? c.key : c.attr in vals ? c.attr : c.key, def = voc.attributes.get(c.attr), v = vals[col], label = `${c.attr} in ${season}`;
                  const plain = note.data[c.key], usual = plain === undefined || plain === null || typeof plain === "object" ? "—" : `${String(plain)} (as always)`;
                  return <td key={c.key}>{def?.values?.length && !isMap(v) && !Array.isArray(v) ? (
                    <select value={String(v ?? "")} aria-label={label} disabled={disabled} className={v === undefined ? "unset" : ""} onChange={(e) => setCell(season, col, e.target.value || null)}>
                      <option value="">{usual}</option>
                      {v !== undefined && v !== null && !def.values.includes(String(v)) && <option value={String(v)}>{String(v)}</option>}
                      {def.values.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  ) : <Cell label={label} value={v} placeholder={usual} disabled={disabled} onSet={(t) => setCell(season, col, !t ? null : def?.type === "number" && Number.isFinite(Number(t)) ? Number(t) : Array.isArray(v) ? t.split(",").map((x) => x.trim()).filter(Boolean) : t)} />}</td>;
                })}
                {byWeather && <td className="wide"><Cell label={`weather in ${season}`} value={weather[keyIn(weather, season)]} placeholder="—" disabled={disabled} onSet={(t) => setWeather(season, t)} /></td>}
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {hints.map((h, i) => <div key={i} className="hint">{h.message}</div>)}
    </div>
  );
}

function Cell({ label, value, placeholder, disabled, onSet }: { label: string; value: unknown; placeholder: string; disabled: boolean; onSet: (t: string) => void }) {
  const text = value === undefined || value === null ? "" : Array.isArray(value) ? value.join(", ") : String(value);
  const [v, setV] = useState<string | null>(null);
  const commit = () => { if (v !== null && v.trim() !== text) onSet(v.trim()); setV(null); };
  return <input value={v ?? text} aria-label={label} placeholder={placeholder} title={text || undefined} disabled={disabled} onChange={(e) => setV(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.stopPropagation(); setV(null); } }} />;
}
