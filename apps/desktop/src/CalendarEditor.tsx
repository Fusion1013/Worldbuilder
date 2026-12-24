import { WorldWindow, type WorldSection } from "./WorldWindow.tsx";
import { useMemo, useState } from "react";
import { parseDocument } from "yaml";
import { Calendar, CALENDARS_FOLDER, GREGORIAN, hasMonth, mergeCalendarium, monthLayout, nextFull, planetReturns, planetSpan, seasonAt, shiftForBrightest, shiftForFull, slug, writeCalendarText, DEFAULT_NODES, measuredRates, skyErrors, startFor, type DoubleEclipseDef, type EclipseDef, type Rate, type CalendarDef, type MoonDef, type PlanetDef, type Mutation, type SeasonDef, type Vault } from "@worldbuilder/core";
import { defaultSeasonColor, seasonColor } from "./timeui.ts";
import { InfluenceEditor, type InfluenceDraft } from "./almanac/InfluenceEditor.tsx";
import { useUnsaved } from "./Unsaved.tsx";

interface Props {
  vault: Vault;
  version: number;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onClose: () => void;
  onGo: (s: WorldSection) => void;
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
export function CalendarEditor({ vault, version, run, onClose, onGo, onStatus }: Props) {
  const list = vault.calendars.list;
  const defaultId = vault.calendars.default.id;
  const [sel, setSel] = useState<string | null>(list.find((c) => c.id === defaultId && vault.fileText(pathOf(c.id)) !== null)?.id ?? list[0]?.id ?? null);
  const saved = useMemo(() => list.find((c) => c.id === sel)?.def, [list, sel, version]);
  const [draft, setDraft] = useState<CalendarDef | null>(() => (saved ? clone(saved) : null));
  const [draftFor, setDraftFor] = useState(sel);
  if (draftFor !== sel) { setDraftFor(sel); setDraft(saved ? clone(saved) : null); }
  const [year, setYear] = useState(() => (vault.present() !== null ? vault.calendars.default.fromWorld(vault.present()!).year : 1));
  const [influences, setInfluences] = useState(false);
  const imports = vault.calendariumCalendars();
  const drift = new Set(vault.calendarDrift().map((d) => d.id));

  const check = useMemo(() => { if (!draft) return { cal: null, error: null }; try { return { cal: new Calendar(draft), error: null }; } catch (e) { return { cal: null, error: (e as Error).message }; } }, [draft]);
  const sky = useMemo(() => (check.cal ? skyErrors(check.cal) : []), [check.cal]);
  const rates = useMemo(() => (check.cal ? measuredRates(check.cal) : []), [check.cal]);
  const dirty = !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved);
  const isFile = sel !== null && vault.fileText(pathOf(sel)) !== null;
  const up = (patch: Partial<CalendarDef>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  /** After a write, show what the file now says: an old draft would undo it with the next Save. */
  const reload = (id: string) => { const d = vault.calendars.list.find((c) => c.id === id)?.def; if (d && id === sel) setDraft(clone(d)); };

  const save = async (): Promise<boolean> => {
    if (!draft || !sel || check.error) return false;
    const path = pathOf(sel);
    const prev = vault.fileText(path);
    const ok = await run(`Edit calendar ${draft.name}`, [{ kind: "setText", path, text: writeCalendarText(prev, draft), baseText: prev }]);
    if (ok) { reload(sel); onStatus(`Saved ${path}`); }
    return ok;
  };
  // the influences keep their own draft; this window asks about it
  const [inf, setInf] = useState<InfluenceDraft | null>(null);
  const { guard, prompt, outside } = useUnsaved(influences
    ? { dirty: !!inf?.dirty, canSave: !!inf?.canSave, what: "the influences", save: () => inf!.save(), onClose }
    : { dirty, canSave: !check.error && isFile, what: draft?.name ?? "the calendar", save, onClose });
  const create = (def: CalendarDef, label: string) => guard(() => void createNow(def, label));
  const createNow = async (def: CalendarDef, label: string) => {
    let id = slug(def.id || def.name), k = 2;
    while (vault.fileText(pathOf(id)) !== null) id = `${slug(def.name)}-${k++}`;
    const d = { ...def, id };
    const ms: Mutation[] = [{ kind: "setText", path: pathOf(id), text: writeCalendarText(null, d), baseText: null }];
    if (!vault.calendars.list.some((c) => vault.fileText(pathOf(c.id)) !== null)) ms.push(setDefaultMutation(vault, id));   // the first calendar becomes the default
    if (await run(label, ms)) { setSel(id); setInfluences(false); onStatus(`Created ${pathOf(id)}`); }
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
  const cal = check.cal;
  const preview = cal && draft ? cal.def.months.map((_, m) => m).filter((m) => hasMonth(cal, year, m)).map((m) => monthLayout(cal, year, m)) : null;

  return (
    <WorldWindow at="calendars" onGo={(x) => guard(() => onGo(x))} onClose={() => guard(onClose)} outside={outside} prompt={prompt}
      saving={influences ? <>
        {inf?.missing && <span className="query-error" role="alert">Each influence needs a name and a condition</span>}
        <div className="spacer" />
        {inf?.dirty && <button onClick={() => inf.revert()}>Revert</button>}
        <button className="primary" disabled={!inf?.dirty || !inf.canSave} onClick={() => void inf!.save()}>Save</button>
      </> : <>
        <div className="spacer" />
        {draft && dirty && <button onClick={() => setDraft(saved ? clone(saved) : null)}>Revert</button>}
        <button className="primary" disabled={!draft || !dirty || !!check.error || !isFile} onClick={() => void save()}>Save</button>
      </>}>
      <div className="calendar-editor">
        <div className="cal-side">
          <h3>Calendars</h3>
          {list.map((c) => {
            const file = vault.fileText(pathOf(c.id)) !== null;
            return (
              <button key={c.id} className={"cal-item" + (c.id === sel && !influences ? " on" : "")} onClick={() => { if (c.id !== sel || influences) guard(() => { setSel(c.id); setInfluences(false); setDraft((d) => (c.id === sel && saved ? clone(saved) : d)); }); }} disabled={!file} title={file ? pathOf(c.id) : "Built in (no calendar files yet)"}>
                {c.name}{c.id === defaultId && <span className="badge">default</span>}{drift.has(c.id) && <span className="badge warn">changed in Calendarium</span>}
              </button>
            );
          })}
          <div className="cal-new">
            <button onClick={() => create({ ...clone(GREGORIAN), id: "gregorian", name: "Gregorian" }, "Add Gregorian calendar")}>+ Gregorian</button>
            <button onClick={() => create({ id: "new-calendar", name: "New calendar", months: [{ name: "First month", length: 30 }, { name: "Second month", length: 30 }], weekdays: ["Oneday", "Twoday", "Threeday", "Fourday", "Fiveday"], epochName: "" }, "Add calendar")}>+ Blank</button>
          </div>
          <h3>The sky</h3>
          <button className={"cal-item" + (influences ? " on" : "")} onClick={() => { if (!influences) guard(() => { setDraft(saved ? clone(saved) : null); setInfluences(true); }); }}>Influences{vault.sky.influences.length > 0 && <span className="badge">{vault.sky.influences.length}</span>}</button>
          <h3>Calendarium</h3>
          {!vault.calendarium && <div className="muted">No Calendarium settings in this vault (.obsidian/plugins/calendarium).</div>}
          {imports.map(({ def, hash }) => {
            const already = list.find((c) => c.def.importedFrom === def.importedFrom);
            return (
              <div key={def.importedFrom} className="cal-import">
                <span>{def.name}</span>
                {already
                  ? (already.def.importHash !== hash ? <button disabled={dirty && already.id === sel} title={dirty && already.id === sel ? "Save or revert your changes first" : "Take months, week, leap days, eras and moons from Calendarium; the rest stays"} onClick={() => void reimport(already.id)}>Re-import</button> : <span className="muted">imported</span>)
                  : <button onClick={() => create({ ...def, importHash: hash }, `Import ${def.name} from Calendarium`)}>Import</button>}
              </div>
            );
          })}
        </div>

        {influences ? <div className="cal-main"><InfluenceEditor vault={vault} version={version} run={run} onStatus={onStatus} onDraft={setInf} /></div> : <div className="cal-main">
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
                      <input value={m.name} aria-label="Moon name" onChange={(e) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)), doubleEclipses: draft.doubleEclipses?.map((x) => ({ ...x, moons: x.moons.map((y) => (y === m.name ? e.target.value : y)) })) })} />
                      cycle <input className="num" value={m.cycle} onChange={(e) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, cycle: numOr(e.target.value, 0)! } : x)) })} /> days
                      {check.cal && m.cycle > 0 && <SkyDate cal={check.cal} name={m.name} what="full" day={nextFull(check.cal, m, fullFrom(check.cal))} onDay={(t) => shiftForFull(check.cal!, m, t)} onShift={(shift) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, shift } : x)) })} />}
                      <input type="color" value={m.color ?? "#cccccc"} onChange={(e) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, color: e.target.value } : x)) })} />
                      <button className="icon" title="Remove moon" onClick={() => up({ moons: draft.moons!.filter((_, k) => k !== i) })}>×</button>
                      <span className="cal-break" />
                      <MoonEclipses cal={check.cal} moon={m} rates={rates} onSet={(patch) => up({ moons: draft.moons!.map((x, k) => (k === i ? { ...x, ...patch } : x)) })} />
                    </div>
                  ))}
                  <button onClick={() => up({ moons: [...(draft.moons ?? []), { name: "Moon", cycle: 28 }] })}>+ Moon</button>
                  {((draft.moons?.length ?? 0) > 1 || !!draft.doubleEclipses?.length) && <>
                    <h4>Double eclipses</h4>
                    {(draft.doubleEclipses ?? []).map((x, i) => {
                      const set = (patch: Partial<DoubleEclipseDef>) => up({ doubleEclipses: draft.doubleEclipses!.map((y, k) => (k === i ? { ...y, ...patch } : y)) });
                      const pick = (at: number) => <select value={x.moons[at] ?? ""} aria-label={at ? "Second moon" : "First moon"} onChange={(e) => set({ moons: x.moons.map((y, k) => (k === at ? e.target.value : y)) })}>
                        {!draft.moons?.some((m) => m.name === x.moons[at]) && <option value={x.moons[at] ?? ""}>{x.moons[at] ?? "choose"}</option>}
                        {(draft.moons ?? []).map((m) => <option key={m.name}>{m.name}</option>)}
                      </select>;
                      return (
                        <div key={i} className="cal-row" data-testid="double-row">
                          <input value={x.name} aria-label="Double eclipse name" onChange={(e) => set({ name: e.target.value })} />
                          <button className="icon" title="Remove double eclipse" onClick={() => up({ doubleEclipses: draft.doubleEclipses!.filter((_, k) => k !== i) })}>×</button>
                          <span className="cal-break" />
                          {pick(0)} and {pick(1)} <Every label={`${x.name} every`} value={x.every} got={rates.find((r) => r.kind === "double" && r.name === x.name)?.every} onSet={(v) => v && set({ every: v })} />
                        </div>
                      );
                    })}
                    <button title="Both moons in front of the sun at once" onClick={() => up({ doubleEclipses: [...(draft.doubleEclipses ?? []), { name: "Double eclipse", moons: draft.moons!.slice(0, 2).map((m) => m.name), every: 30 }] })}>+ Double eclipse</button>
                  </>}
                  <Planets key={sel} cal={check.cal} from={check.cal ? fullFrom(check.cal) : 0} planets={draft.planets ?? []} onSet={(planets) => up({ planets: planets.length ? planets : undefined })} />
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
                {sky.map((e) => <div key={e} className="banner error slim">{e}</div>)}
                {preview && (
                  <div className="cal-months" data-testid="calendar-preview">
                    {preview.map((m) => (
                      <div key={m.month} className={"cal-month" + (m.intercalary ? " inter" : "")}>
                        <div className="cal-month-name">{m.name} <span className="muted">{m.days}</span></div>
                        <div className="cal-days" style={{ gridTemplateColumns: `repeat(${m.columns}, 1fr)` }}>
                          {m.rows.flatMap((r, i) => r.cells.map((d, k) => {
                            const s = d === null ? undefined : seasonAt(check.cal!, m.from + d - 1);
                            return <span key={`${i}/${k}`} className={d !== null && d > draft!.months[m.month].length ? "leap" : ""} title={s?.name} style={s ? { boxShadow: `inset 0 -2px ${seasonColor(draft!, s)}` } : undefined}>{d}</span>;
                          }))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>}
      </div>
    </WorldWindow>
  );
}

/** "full on 1378-02-24": the next day a moon is full (or a planet at its brightest), and a way to put it on a date. */
function SkyDate({ cal, name, what, day, onDay, onShift }: { cal: Calendar; name: string; what: string; day: number; onDay: (t: number) => number | undefined; onShift: (shift: number | undefined) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fc = (t: number) => cal.format({ date: cal.fromWorld(t), precision: "day" });
  const commit = () => {
    const s = typed?.trim();
    if (!s || s === fc(day)) { setTyped(null); setError(null); return; }
    const r = cal.parse(s);
    if (!r.ok) { setError(r.error); return; }
    if (!("value" in r) || r.value.precision !== "day") { setError("this needs one day, like " + fc(day)); return; }
    onShift(onDay(cal.toWorld(r.value.date)));
    setTyped(null); setError(null);
  };
  return (
    <label title={error ?? `${cal.formatLong(cal.fromWorld(day))}. Type a date to make ${name} ${what} on it.`}>{what} on <input className={"cal-full" + (error ? " bad" : "")} aria-label={`${name} is ${what} on`} aria-invalid={!!error}
      value={typed ?? fc(day)} onFocus={() => setTyped(fc(day))} onChange={(e) => { setTyped(e.target.value); setError(null); }} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { e.stopPropagation(); setTyped(null); setError(null); } }} />
      {error && <span className="query-error" role="alert">{error}</span>}</label>
  );
}

/** The planets: how often each comes back, a day it is at its brightest, and a sum to find the first from two distances. */
function Planets({ cal, from, planets, onSet }: { cal: Calendar | null; from: number; planets: PlanetDef[]; onSet: (p: PlanetDef[]) => void }) {
  const [home, setHome] = useState(""), [far, setFar] = useState<Record<number, string>>({});
  const set = (i: number, patch: Partial<PlanetDef>) => onSet(planets.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const found = (i: number) => (cal ? planetReturns(cal.meanYear, Number(home), Number(far[i] ?? "")) : undefined);
  return <>
    <h4>Planets</h4>
    {planets.map((p, i) => {
      const r = found(i), days = r === undefined ? undefined : Math.round(r * 10) / 10;
      return (
        <div key={i} className="cal-row" data-testid="planet-row">
          <input value={p.name} aria-label="Planet name" onChange={(e) => set(i, { name: e.target.value })} />
          returns every <input className={"num" + (p.returns > 0 ? "" : " bad")} aria-label={`${p.name} returns every`} title="Days between two times it is at its brightest" value={p.returns || ""} onChange={(e) => set(i, { returns: numOr(e.target.value, 0)! })} /> days
          {cal && p.returns > 0 && <SkyDate cal={cal} name={p.name} what="brightest" day={planetSpan(cal, p, "brightest", from).middle} onDay={(t) => shiftForBrightest(cal, p, t)} onShift={(shift) => set(i, { shift })} />}
          <input type="color" aria-label={`${p.name} color`} value={p.color ?? "#cccccc"} onChange={(e) => set(i, { color: e.target.value })} />
          <button className="icon" title="Remove planet" onClick={() => { onSet(planets.filter((_, k) => k !== i)); setFar({}); }}>×</button>
          <span className="cal-break" />
          <details className="cal-eclipses" data-testid="planet-more">
            <summary>From its distance, and note</summary>
            <div>
              <span>this world is <input className="num" aria-label="This world's distance from the sun" placeholder="1" value={home} onChange={(e) => setHome(e.target.value)} /> from the sun, {p.name} <input className="num" aria-label={`${p.name} distance from the sun`} value={far[i] ?? ""} onChange={(e) => setFar({ ...far, [i]: e.target.value })} /> (in the same unit)</span>
              {days !== undefined ? <span role="status">It returns every {days} days. {days !== p.returns && <button onClick={() => set(i, { returns: days })}>Use it</button>}</span>
                : Number(home) > 0 && Number(far[i]) > 0 && <span className="muted">As far as this world: it never comes nearer or goes behind the sun.</span>}
              <label>note <input value={p.note ?? ""} placeholder="[[Cosmology#Planet]]" aria-label={`${p.name} note`} onChange={(e) => set(i, { note: e.target.value || undefined })} /></label>
            </div>
          </details>
        </div>
      );
    })}
    <button onClick={() => onSet([...planets, { name: "Planet", returns: 400 }])}>+ Planet</button>
  </>;
}

/** "3 a year" and "0.33" are the same: years from one to the next. */
const everyText = (y: number) => (y < 1 && Math.abs(1 / y - Math.round(1 / y)) < 0.01 ? `${Math.round(1 / y)} a year` : String(Math.round(y * 100) / 100));
function parseEvery(s: string): number | undefined | null {
  const t = s.trim().toLowerCase().replace(/^every\s+/, "");
  if (!t) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(?:(a|per)\s+year|years?|y)?$/.exec(t);
  const n = m ? Number(m[1]) : 0;
  return !m || n <= 0 ? null : m[2] ? Math.round(1e4 / n) / 1e4 : n;
}
/** How often, in years or "3 a year", with what the settings really give beside it. */
function Every({ label, value, got, onSet }: { label: string; value?: number; got?: number; onSet: (v: number | undefined) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const commit = () => { if (text === null) return; const v = parseEvery(text); if (v === null) { setBad(true); return; } setBad(false); setText(null); if (v !== value) onSet(v); };
  return (
    <span className="cal-every">{value && everyText(value).includes("a year") ? "" : "every "}<input className={"num" + (bad ? " bad" : "")} aria-label={label} aria-invalid={bad} title={bad ? 'A number of years, or like "3 a year"' : 'Average years from one to the next, or like "3 a year"'} placeholder="never" value={text ?? (value ? everyText(value) : "")}
      onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { e.stopPropagation(); setText(null); setBad(false); } }} />
      {value && !everyText(value).includes("a year") ? " years" : ""}{bad && <span className="query-error" role="alert">a number of years, or "3 a year"</span>}
      {value !== undefined && got !== undefined && <span className="muted" title="Counted over 5,000 years"> (gives {!Number.isFinite(got) ? "none" : everyText(value).includes("a year") ? `${(1 / got).toFixed(1)} a year` : got.toFixed(got < 1 ? 2 : 1)})</span>}</span>
  );
}

/** A moon's note, how often it has eclipses, and a date to fit them to. */
function MoonEclipses({ cal, moon, rates, onSet }: { cal: Calendar | null; moon: MoonDef; rates: Rate[]; onSet: (patch: Partial<MoonDef>) => void }) {
  const e = moon.eclipses, [what, setWhat] = useState<"lunar" | "solar">("lunar"), [date, setDate] = useState(""), [said, setSaid] = useState<{ text: string; near?: number } | null>(null);
  const set = (patch: Partial<EclipseDef>) => { const n = { ...e, ...patch }; onSet({ eclipses: Object.values(n).some((x) => x !== undefined) ? n : undefined }); };
  const rate = (w: "solar" | "lunar", s: "total" | "partial") => (
    <label>{s} {w} <Every label={`${moon.name} ${s} ${w} eclipse every`} value={e?.[w]?.[s]} got={rates.find((r) => r.moon === moon.name && r.kind === `${s}-${w}`)?.every}
      onSet={(v) => { const r = { ...e?.[w], [s]: v }; set({ [w]: r.total || r.partial ? r : undefined }); }} /></label>
  );
  const has = (w: "solar" | "lunar") => !!(e?.[w]?.total || e?.[w]?.partial);
  const fit = (t: number) => {
    const r = startFor(cal!, moon, what, t);
    if ("nearest" in r) { setSaid({ text: `${moon.name} isn't ${what === "lunar" ? "full" : "new"} then. Nearest: `, near: r.nearest }); return; }
    set({ start: r.start });
    setSaid({ text: `There is one on ${cal!.formatLong(cal!.fromWorld(t))} now. The others moved with it.` });
  };
  const go = () => {
    const r = cal!.parse(date.trim());
    if (!r.ok) setSaid({ text: r.error });
    else if (!("value" in r) || r.value.precision !== "day") setSaid({ text: "an eclipse needs one day" });
    else fit(cal!.toWorld(r.value.date));
  };
  return (
    <details className="cal-eclipses" data-testid="moon-eclipses">
      <summary>Eclipses and note{has("solar") || has("lunar") ? "" : " (none)"}</summary>
      <div>{rate("solar", "total")}{rate("solar", "partial")}{rate("lunar", "total")}{rate("lunar", "partial")}
        <label title="Years for the pattern of eclipses to go round. Earth's moon takes 18.6.">pattern of <input className="num" aria-label={`${moon.name} pattern years`} value={e?.nodes ?? ""} placeholder={String(DEFAULT_NODES)} onChange={(x) => set({ nodes: numOr(x.target.value) })} /> years</label>
        {cal && (has("solar") || has("lunar")) && <div className="cal-fit">Make a <select value={what} aria-label={`${moon.name} eclipse kind`} onChange={(x) => { setWhat(x.target.value as "lunar" | "solar"); setSaid(null); }}><option value="lunar">lunar</option><option value="solar">solar</option></select> one happen on
          <input className="cal-full" value={date} placeholder="a date" aria-label={`${moon.name} eclipse on`} onChange={(x) => { setDate(x.target.value); setSaid(null); }} onKeyDown={(x) => { if (x.key === "Enter") go(); }} />
          <button disabled={!date.trim() || !has(what)} title={has(what) ? "Moves the whole pattern, so it can fit one date" : `Set how often ${what} eclipses happen first`} onClick={go}>Fit</button>
          {said && <span role="status">{said.text}{said.near !== undefined && <button className="linkish" onClick={() => { const t = said.near!; setDate(cal.format({ date: cal.fromWorld(t), precision: "day" })); fit(t); }}>{cal.formatLong(cal.fromWorld(said.near))}</button>}</span>}</div>}
        <label>note <input value={moon.note ?? ""} placeholder="[[Cosmology#Moon]]" aria-label={`${moon.name} note`} onChange={(x) => onSet({ note: x.target.value || undefined })} /></label>
      </div>
    </details>
  );
}

function setCond(cs: CalendarDef["leapDays"] extends (infer L)[] | undefined ? L extends { conditions: infer C } ? C : never : never, exclusive: boolean, v: number | undefined) {
  const rest = cs.filter((c) => !!c.exclusive !== exclusive);
  return v ? [...rest, { interval: v, exclusive: exclusive || undefined }] : rest;
}

/** A new season, a quarter of the year after the last one in the list. */
function nextSeason(d: CalendarDef): SeasonDef {
  const n = d.seasons?.length ?? 0, last = d.seasons?.[n - 1];
  return { name: `Season ${n + 1}`, month: last ? (last.month + Math.max(1, Math.round(d.months.length / 4))) % d.months.length : 0, color: defaultSeasonColor(n) };
}

function setDefaultMutation(vault: Vault, id: string): Mutation {
  const prev = vault.fileText(CONFIG);
  const doc = parseDocument(prev ?? "");
  doc.set("default-calendar", id);
  return { kind: "setText", path: CONFIG, text: doc.toString({ lineWidth: 0 }), baseText: prev };
}

/** Each month of a year: length, where its first day falls in the week, and its leap days. */
