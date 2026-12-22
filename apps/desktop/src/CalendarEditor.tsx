import { useMemo, useState } from "react";
import { parseDocument } from "yaml";
import { Calendar, CALENDARS_FOLDER, GREGORIAN, mergeCalendarium, nextFull, seasonAt, shiftForFull, slug, writeCalendarText, type CalendarDef, type MoonDef, type Mutation, type SeasonDef, type Vault } from "@worldbuilder/core";
import { useEscape } from "./util.ts";

interface Props {
  vault: Vault;
  version: number;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onClose: () => void;
  onStatus: (text: string, kind?: "error") => void;
}

const CONFIG = "_worldbuilder/config.yaml";
const pathOf = (id: string) => `${CALENDARS_FOLDER}/${id}.yaml`;
const clone = (d: CalendarDef): CalendarDef => JSON.parse(JSON.stringify(d));
const numOr = (s: string, d?: number) => (s.trim() === "" || isNaN(Number(s)) ? d : Number(s));

/**
 * Calendars of the world (`_worldbuilder/calendars/*.yaml`): edit months, weeks, leap days, eras,
 * seasons and moons with a live year preview; import from Calendarium, and re-import when it changed.
 * Saving is one undoable step that rewrites only the keys that changed.
 */
export function CalendarEditor({ vault, version, run, onClose, onStatus }: Props) {
  useEscape(onClose);
  const list = vault.calendars.list;
  const defaultId = vault.calendars.default.id;
  const [sel, setSel] = useState<string | null>(list.find((c) => c.id === defaultId && vault.fileText(pathOf(c.id)) !== null)?.id ?? list[0]?.id ?? null);
  const saved = useMemo(() => list.find((c) => c.id === sel)?.def, [list, sel, version]);
  const [draft, setDraft] = useState<CalendarDef | null>(() => (saved ? clone(saved) : null));
  const [draftFor, setDraftFor] = useState(sel);
  if (draftFor !== sel) { setDraftFor(sel); setDraft(saved ? clone(saved) : null); }
  const [year, setYear] = useState(() => (vault.present() !== null ? vault.calendars.default.fromWorld(vault.present()!).year : 1));
  const imports = vault.calendariumCalendars();
  const drift = new Set(vault.calendarDrift().map((d) => d.id));

  const check = useMemo(() => { if (!draft) return { cal: null, error: null }; try { return { cal: new Calendar(draft), error: null }; } catch (e) { return { cal: null, error: (e as Error).message }; } }, [draft]);
  const dirty = !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved);
  const isFile = sel !== null && vault.fileText(pathOf(sel)) !== null;
  const up = (patch: Partial<CalendarDef>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  /** After a write, show what the file now says: an old draft would undo it with the next Save. */
  const reload = (id: string) => { const d = vault.calendars.list.find((c) => c.id === id)?.def; if (d && id === sel) setDraft(clone(d)); };

  const save = async () => {
    if (!draft || !sel || check.error) return;
    const path = pathOf(sel);
    const prev = vault.fileText(path);
    const ok = await run(`Edit calendar ${draft.name}`, [{ kind: "setText", path, text: writeCalendarText(prev, draft), baseText: prev }]);
    if (ok) { reload(sel); onStatus(`Saved ${path}`); }
  };
  const create = async (def: CalendarDef, label: string) => {
    let id = slug(def.id || def.name), k = 2;
    while (vault.fileText(pathOf(id)) !== null) id = `${slug(def.name)}-${k++}`;
    const d = { ...def, id };
    const ms: Mutation[] = [{ kind: "setText", path: pathOf(id), text: writeCalendarText(null, d), baseText: null }];
    if (!vault.calendars.list.some((c) => vault.fileText(pathOf(c.id)) !== null)) ms.push(setDefaultMutation(vault, id));   // the first calendar becomes the default
    if (await run(label, ms)) { setSel(id); onStatus(`Created ${pathOf(id)}`); }
  };
  const reimport = async (id: string) => {
    const cur = list.find((c) => c.id === id)?.def;
    const src = imports.find((i) => i.def.importedFrom === cur?.importedFrom);
    if (!cur || !src) return;
    const prev = vault.fileText(pathOf(id));
    const d = mergeCalendarium(cur, src.def, src.hash);
    if (await run(`Re-import ${cur.name} from Calendarium`, [{ kind: "setText", path: pathOf(id), text: writeCalendarText(prev, d), baseText: prev }])) { reload(id); onStatus(`Updated ${cur.name} from Calendarium`); }
  };

  /** Full moons are shown from the world's present on, or from the start of the previewed year. */
  const fullFrom = (cal: Calendar) => vault.present() ?? cal.daysBeforeYear(year) + (cal.def.epochOffset ?? 0);

  // ---- preview of one year
  const preview = check.cal && draft ? yearPreview(check.cal, year) : null;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide calendar-editor" role="dialog" aria-label="Calendars">
        <div className="cal-side">
          <h3>Calendars</h3>
          {list.map((c) => {
            const file = vault.fileText(pathOf(c.id)) !== null;
            return (
              <button key={c.id} className={"cal-item" + (c.id === sel ? " on" : "")} onClick={() => setSel(c.id)} disabled={!file} title={file ? pathOf(c.id) : "Built in (no calendar files yet)"}>
                {c.name}{c.id === defaultId && <span className="badge">default</span>}{drift.has(c.id) && <span className="badge warn">changed in Calendarium</span>}
              </button>
            );
          })}
          <div className="cal-new">
            <button onClick={() => void create({ ...clone(GREGORIAN), id: "gregorian", name: "Gregorian" }, "Add Gregorian calendar")}>+ Gregorian</button>
            <button onClick={() => void create({ id: "new-calendar", name: "New calendar", months: [{ name: "First month", length: 30 }, { name: "Second month", length: 30 }], weekdays: ["Oneday", "Twoday", "Threeday", "Fourday", "Fiveday"], epochName: "" }, "Add calendar")}>+ Blank</button>
          </div>
          <h3>Calendarium</h3>
          {!vault.calendarium && <div className="muted">No Calendarium settings in this vault (.obsidian/plugins/calendarium).</div>}
          {imports.map(({ def, hash }) => {
            const already = list.find((c) => c.def.importedFrom === def.importedFrom);
            return (
              <div key={def.importedFrom} className="cal-import">
                <span>{def.name}</span>
                {already
                  ? (already.def.importHash !== hash ? <button disabled={dirty && already.id === sel} title={dirty && already.id === sel ? "Save or revert your changes first" : "Take months, week, leap days, eras and moons from Calendarium; the rest stays"} onClick={() => void reimport(already.id)}>Re-import</button> : <span className="muted">imported</span>)
                  : <button onClick={() => void create({ ...def, importHash: hash }, `Import ${def.name} from Calendarium`)}>Import</button>}
              </div>
            );
          })}
        </div>

        <div className="cal-main">
          {!draft && <div className="empty">No calendar files yet. The world uses a built-in Gregorian calendar until you add or import one.</div>}
          {draft && (
            <>
              <div className="cal-head">
                <label>Name<input value={draft.name} onChange={(e) => up({ name: e.target.value })} /></label>
                <label title='Written after years: "1040 AE"'>Epoch<input value={draft.epochName ?? ""} onChange={(e) => up({ epochName: e.target.value || undefined })} /></label>
                <label title="Hours per day">Day hours<input value={draft.dayHours ?? ""} onChange={(e) => up({ dayHours: numOr(e.target.value) })} /></label>
                {sel !== defaultId && isFile && <button onClick={() => void run(`Make ${draft.name} the default calendar`, [setDefaultMutation(vault, sel!)])}>Make default</button>}
              </div>
              {sel !== defaultId && (
                <label className="cal-align" title="This date in this calendar is that date in the default calendar">Lines up: <input value={draft.aligns?.date ?? ""} placeholder="5000-01-01" onChange={(e) => up({ aligns: { date: e.target.value, default: draft.aligns?.default ?? "" } })} />
                  is <input value={draft.aligns?.default ?? ""} placeholder="0412-01-01" onChange={(e) => up({ aligns: { date: draft.aligns?.date ?? "", default: e.target.value } })} /> in {vault.calendars.default.name}</label>
              )}
              <div className="cal-grid">
                <section>
                  <h4>Months</h4>
                  <table className="cal-table">
                    <thead><tr><th>Name</th><th>Days</th><th title="Days outside the week (festivals)">Intercalary</th><th title="Only every N years">Every</th><th /></tr></thead>
                    <tbody>
                      {draft.months.map((m, i) => (
                        <tr key={i}>
                          <td><input value={m.name} aria-label={`Month ${i + 1} name`} onChange={(e) => up({ months: draft.months.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} /></td>
                          <td><input value={m.length} className="num" aria-label={`Month ${i + 1} days`} onChange={(e) => up({ months: draft.months.map((x, k) => (k === i ? { ...x, length: numOr(e.target.value, 0)! } : x)) })} /></td>
                          <td><input type="checkbox" checked={!!m.intercalary} onChange={(e) => up({ months: draft.months.map((x, k) => (k === i ? { ...x, intercalary: e.target.checked || undefined } : x)) })} /></td>
                          <td><input value={m.interval ?? ""} className="num" onChange={(e) => up({ months: draft.months.map((x, k) => (k === i ? { ...x, interval: numOr(e.target.value) } : x)) })} /></td>
                          <td>
                            <button className="icon" title="Move up" disabled={i === 0} onClick={() => { const ms = [...draft.months]; [ms[i - 1], ms[i]] = [ms[i], ms[i - 1]]; const at = <T extends { month: number }>(x: T): T => ({ ...x, month: x.month === i ? i - 1 : x.month === i - 1 ? i : x.month }); up({ months: ms, leapDays: draft.leapDays?.map(at), seasons: draft.seasons?.map(at) }); }}>↑</button>
                            <button className="icon" title="Remove month" disabled={draft.months.length < 2} onClick={() => up({ months: draft.months.filter((_, k) => k !== i), leapDays: draft.leapDays?.filter((l) => l.month !== i).map((l) => ({ ...l, month: l.month > i ? l.month - 1 : l.month })), seasons: draft.seasons?.map((s) => ({ ...s, month: Math.min(s.month > i ? s.month - 1 : s.month, draft.months.length - 2) })) })}>×</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <button onClick={() => up({ months: [...draft.months, { name: `Month ${draft.months.length + 1}`, length: 30 }] })}>+ Month</button>
                  <h4>Week</h4>
                  <input className="wide" value={(draft.weekdays ?? []).join(", ")} placeholder="Moonday, Towerday, …" aria-label="Weekdays"
                    onChange={(e) => up({ weekdays: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
                  <h4>Leap days</h4>
                  {(draft.leapDays ?? []).map((l, i) => (
                    <div key={i} className="cal-row">
                      <input value={l.name} aria-label="Leap day name" onChange={(e) => up({ leapDays: draft.leapDays!.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
                      in <select value={l.month} onChange={(e) => up({ leapDays: draft.leapDays!.map((x, k) => (k === i ? { ...x, month: Number(e.target.value) } : x)) })}>
                        {draft.months.map((m, k) => <option key={k} value={k}>{m.name}</option>)}
                      </select>
                      every <input className="num" value={l.conditions.find((c) => !c.exclusive)?.interval ?? ""} onChange={(e) => up({ leapDays: draft.leapDays!.map((x, k) => (k === i ? { ...x, conditions: setCond(x.conditions, false, numOr(e.target.value)) } : x)) })} />
                      except every <input className="num" value={l.conditions.find((c) => c.exclusive)?.interval ?? ""} onChange={(e) => up({ leapDays: draft.leapDays!.map((x, k) => (k === i ? { ...x, conditions: setCond(x.conditions, true, numOr(e.target.value)) } : x)) })} />
                      <button className="icon" title="Remove leap day" onClick={() => up({ leapDays: draft.leapDays!.filter((_, k) => k !== i) })}>×</button>
                    </div>
                  ))}
                  <button onClick={() => up({ leapDays: [...(draft.leapDays ?? []), { name: "Leap day", month: 0, conditions: [{ interval: 4 }] }] })}>+ Leap day</button>
                </section>
                <section>
                  <h4>Eras</h4>
                  {(draft.eras ?? []).map((er, i) => (
                    <div key={i} className="cal-row">
                      <input value={er.name} aria-label="Era name" onChange={(e) => up({ eras: draft.eras!.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
                      <input className="num" value={er.abbr ?? ""} placeholder="abbr" onChange={(e) => up({ eras: draft.eras!.map((x, k) => (k === i ? { ...x, abbr: e.target.value || undefined } : x)) })} />
                      from <input className="num" value={er.fromYear > -1e8 ? er.fromYear : ""} onChange={(e) => up({ eras: draft.eras!.map((x, k) => (k === i ? { ...x, fromYear: numOr(e.target.value, -1e9)! } : x)) })} />
                      to <input className="num" value={er.toYear ?? ""} onChange={(e) => up({ eras: draft.eras!.map((x, k) => (k === i ? { ...x, toYear: numOr(e.target.value) } : x)) })} />
                      <button className="icon" title="Remove era" onClick={() => up({ eras: draft.eras!.filter((_, k) => k !== i) })}>×</button>
                    </div>
                  ))}
                  <button onClick={() => up({ eras: [...(draft.eras ?? []), { name: "New era", fromYear: year }] })}>+ Era</button>
                  <h4>Seasons</h4>
                  {(draft.seasons ?? []).map((s, i) => {
                    const set = (patch: Partial<SeasonDef>) => up({ seasons: draft.seasons!.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
                    return (
                      <div key={i} className="cal-row cal-season" data-testid="season-row">
                        <input value={s.name} aria-label="Season name" onChange={(e) => set({ name: e.target.value })} />
                        <input type="color" value={seasonColor(draft, s)} aria-label={`${s.name} color`} onChange={(e) => set({ color: e.target.value })} />
                        <button className="icon" title="Remove season" onClick={() => up({ seasons: draft.seasons!.filter((_, k) => k !== i) })}>×</button>
                        <span className="cal-break" />
                        from <select value={s.month} aria-label={`${s.name} starts in`} onChange={(e) => set({ month: Number(e.target.value) })}>
                          {draft.months.map((m, k) => <option key={k} value={k}>{m.name}</option>)}
                        </select>
                        <input className="num" value={s.day ?? ""} placeholder="1" aria-label={`${s.name} starts on day`} onChange={(e) => { const d = numOr(e.target.value); set({ day: d && d > 1 ? Math.floor(d) : undefined }); }} />
                      </div>
                    );
                  })}
                  <button title="A season lasts until the next one starts" onClick={() => up({ seasons: [...(draft.seasons ?? []), nextSeason(draft)] })}>+ Season</button>
                  {!!draft.seasons?.length && (
                    <label className="chk" title="Places south of a map's equator have the season half a year away. The equator is set per space in config.yaml.">
                      <input type="checkbox" checked={draft.southernSeasons === "opposite"} onChange={(e) => up({ southernSeasons: e.target.checked ? "opposite" : undefined })} /> Opposite seasons south of the equator
                    </label>
                  )}
                  <h4>Moons</h4>
                  {(draft.moons ?? []).map((m, i) => (
                    <div key={i} className="cal-row">
                      <input value={m.name} aria-label="Moon name" onChange={(e) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
                      cycle <input className="num" value={m.cycle} onChange={(e) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, cycle: numOr(e.target.value, 0)! } : x)) })} /> days
                      {check.cal && m.cycle > 0 && <FullOn cal={check.cal} moon={m} from={fullFrom(check.cal)} onShift={(shift) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, shift } : x)) })} />}
                      <input type="color" value={m.color ?? "#cccccc"} onChange={(e) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, color: e.target.value } : x)) })} />
                      <button className="icon" title="Remove moon" onClick={() => up({ moons: draft.moons!.filter((_, k) => k !== i) })}>×</button>
                    </div>
                  ))}
                  <button onClick={() => up({ moons: [...(draft.moons ?? []), { name: "Moon", cycle: 28 }] })}>+ Moon</button>
                </section>
              </div>
              <div className="cal-preview">
                <div className="cal-preview-head">
                  <button className="icon" onClick={() => setYear(year - 1)} aria-label="Previous year">‹</button>
                  <input className="num" value={year} aria-label="Preview year" onChange={(e) => setYear(numOr(e.target.value, year)!)} />
                  <button className="icon" onClick={() => setYear(year + 1)} aria-label="Next year">›</button>
                  {check.cal && <span className="muted">{check.cal.daysInYear(year)} days{check.cal.era(year) ? ` · ${check.cal.era(year)!.name}` : ""} · a year averages {Math.round(check.cal.meanYear * 1000) / 1000} days</span>}
                </div>
                {check.error && <div className="banner error slim">{check.error}</div>}
                {preview && (
                  <div className="cal-months" data-testid="calendar-preview">
                    {preview.map((m) => (
                      <div key={m.name} className={"cal-month" + (m.intercalary ? " inter" : "")}>
                        <div className="cal-month-name">{m.name} <span className="muted">{m.days}</span></div>
                        <div className="cal-days" style={{ gridTemplateColumns: `repeat(${Math.max(1, m.week)}, 1fr)` }}>
                          {Array.from({ length: m.lead }, (_, k) => <span key={"l" + k} />)}
                          {Array.from({ length: m.days }, (_, k) => <span key={k} className={m.extra.includes(k + 1) ? "leap" : ""} title={m.seasons[k]?.name} style={m.seasons[k] ? { boxShadow: `inset 0 -2px ${seasonColor(draft, m.seasons[k]!)}` } : undefined}>{k + 1}</span>)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
          <div className="modal-buttons">
            {draft && dirty && <button onClick={() => setDraft(saved ? clone(saved) : null)}>Revert</button>}
            <button onClick={onClose}>Close</button>
            {draft && <button className="primary" disabled={!dirty || !!check.error || !isFile} onClick={() => void save()}>Save</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** "full on 1378-02-24": the next full moon, and a way to put one on a date. */
function FullOn({ cal, moon, from, onShift }: { cal: Calendar; moon: MoonDef; from: number; onShift: (shift: number | undefined) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const day = nextFull(cal, moon, from);
  const fc = (t: number) => cal.format({ date: cal.fromWorld(t), precision: "day" });
  const commit = () => {
    const s = typed?.trim();
    if (!s || s === fc(day)) { setTyped(null); setError(null); return; }
    const r = cal.parse(s);
    if (!r.ok) { setError(r.error); return; }
    if (!("value" in r) || r.value.precision !== "day") { setError("a full moon needs one day, like " + fc(day)); return; }
    onShift(shiftForFull(cal, moon, cal.toWorld(r.value.date)));
    setTyped(null); setError(null);
  };
  return (
    <label title={error ?? `${cal.formatLong(cal.fromWorld(day))}. Type a date to make this moon full on it.`}>full on <input className={"cal-full" + (error ? " bad" : "")} aria-label={`${moon.name} is full on`} aria-invalid={!!error}
      value={typed ?? fc(day)} onFocus={() => setTyped(fc(day))} onChange={(e) => { setTyped(e.target.value); setError(null); }} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { e.stopPropagation(); setTyped(null); setError(null); } }} />
      {error && <span className="query-error" role="alert">{error}</span>}</label>
  );
}

function setCond(cs: CalendarDef["leapDays"] extends (infer L)[] | undefined ? L extends { conditions: infer C } ? C : never : never, exclusive: boolean, v: number | undefined) {
  const rest = cs.filter((c) => !!c.exclusive !== exclusive);
  return v ? [...rest, { interval: v, exclusive: exclusive || undefined }] : rest;
}

const SEASON_COLORS = ["#a8c5da", "#8cb369", "#f4a259", "#bc6c25", "#b28dce", "#5fb3b3"];
const seasonColor = (d: CalendarDef, s: SeasonDef) => s.color ?? SEASON_COLORS[Math.max(0, (d.seasons ?? []).findIndex((x) => x.name === s.name)) % SEASON_COLORS.length];
/** A new season, a quarter of the year after the last one in the list. */
function nextSeason(d: CalendarDef): SeasonDef {
  const n = d.seasons?.length ?? 0, last = d.seasons?.[n - 1];
  return { name: `Season ${n + 1}`, month: last ? (last.month + Math.max(1, Math.round(d.months.length / 4))) % d.months.length : 0, color: SEASON_COLORS[n % SEASON_COLORS.length] };
}

function setDefaultMutation(vault: Vault, id: string): Mutation {
  const prev = vault.fileText(CONFIG);
  const doc = parseDocument(prev ?? "");
  doc.set("default-calendar", id);
  return { kind: "setText", path: CONFIG, text: doc.toString({ lineWidth: 0 }), baseText: prev };
}

/** Each month of a year: length, where its first day falls in the week, and its leap days. */
function yearPreview(cal: Calendar, year: number) {
  const out: { name: string; days: number; lead: number; week: number; intercalary: boolean; extra: number[]; seasons: (SeasonDef | undefined)[] }[] = [];
  const week = cal.def.weekdays?.length ?? 7;
  for (let m = 0; m < cal.def.months.length; m++) {
    if (!cal.monthExists(m, year)) continue;
    const md = cal.def.months[m];
    const days = cal.daysInMonth(m, year);
    let lead = 0;
    if (!md.intercalary && cal.def.weekdays?.length && days > 0) {
      const wd = cal.weekday(cal.toWorld({ year, month: m, day: 1 }));
      lead = Math.max(0, cal.def.weekdays.indexOf(wd ?? ""));
    }
    const extra: number[] = [];
    for (let d = md.length + 1; d <= days; d++) extra.push(d);
    out.push({ name: md.name, days, lead, week: md.intercalary ? Math.min(week, Math.max(1, days)) : week, intercalary: !!md.intercalary, extra, seasons: Array.from({ length: days }, (_, k) => seasonAt(cal, cal.toWorld({ year, month: m, day: k + 1 }))) });
  }
  return out;
}
