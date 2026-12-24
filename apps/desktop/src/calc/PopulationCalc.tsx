/**
 * The population calculator (POPULATION.md §4, §11): inputs on the left, results on the right.
 * Edits are what-ifs until saved: "Save to note" writes the flat key, "Reset" removes the note's own.
 * Every number opens its explanation (formula, inputs and sources).
 */
import { useEffect, useMemo, useState } from "react";
import { ServicesPanel } from "./ServicesPanel.tsx";
import { ServiceTableEditor } from "./ServiceTableEditor.tsx";
import { PopulationTimeline } from "./PopulationTimeline.tsx";
import { RegionPanel } from "./RegionPanel.tsx";
import { TradePanel } from "./TradePanel.tsx";
import { ChartsPanel } from "./ChartsPanel.tsx";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import {
  capacityOf, COEFFS, formatHa, haPerSquareUnit, HINTERLAND_MODES, landNeeded, noteInputs, populationKind, populationNotes,
  POPULATION_PATH, resolveCoefficients, round, shapeArea, STARTER_POPULATION,
  type Coefficient, type Cursor, type Explained, type HinterlandMode, type Mutation, type PopulationOverrides, type PopulationResult, type Source, type Vault,
} from "@worldbuilder/core";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  /** The note the app has selected; used as the subject when the calculator can open it. */
  selected: string | null;
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** Show the subject's rings on the map. */
  onShowRings?: (path: string) => void;
  onNewNote?: (r: NewNoteRequest) => void;
  onStatus?: (text: string) => void;
  onCursor?: (t: number) => void;
}

type Direction = "land" | "capacity";

const USE_COLORS: Record<string, string> = { core: "#c9a15a", gardens: "#8fb46b", arable: "#d8c26a", pasture: "#6fa27a", woodland: "#3f6e4c" };

export function fmtValue(v: number, unit?: string): string {
  if (!Number.isFinite(v)) return "—";
  switch (unit) {
    case "ha": return formatHa(v);
    case "share": return `${round(v * 100, v < 0.1 ? 1 : 0)} %`;
    case "people": case "families": return `${Math.round(v).toLocaleString("en-US")} ${unit === "people" ? "people" : "families"}`;
    case "kcal/yr": return `${Math.round(v).toLocaleString("en-US")} kcal/yr`;
    case "kg/yr": case "kg/ha": return `${Math.round(v).toLocaleString("en-US")} ${unit}`;
    case "×": return `×${round(v, 2)}`;
    default: return `${Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : round(v, 3)}${unit ? " " + unit : ""}`;
  }
}

const srcClass = (s: Source) => "src src-" + s.kind;
const srcLabel = (s: Source) => (s.kind === "note" ? "note" : s.kind === "what-if" ? "what-if" : s.kind === "built-in" ? "built-in" : s.kind === "profile" ? "profile" : s.label);

/** One explanation node and its inputs, folded. */
function Explain({ e, depth = 0 }: { e: Explained; depth?: number }) {
  const kids = e.inputs ?? [];
  const head = <>
    <span className="ex-label">{e.label}</span>
    <b className="ex-value">{fmtValue(e.value, e.unit)}</b>
    {e.source && <span className={srcClass(e.source)} title={e.source.path ? `${e.source.label} · ${e.source.path}` : e.source.label}>{srcLabel(e.source)}</span>}
    {e.secret && <span className="gm" title="Comes from a secret modifier">GM</span>}
  </>;
  if (!kids.length && !e.formula) return <div className="ex-leaf">{head}</div>;
  return (
    <details className="ex-node" open={depth < 1}>
      <summary>{head}</summary>
      {e.formula && <div className="ex-formula">= {e.formula}</div>}
      {kids.map((k, i) => <Explain key={i} e={k} depth={depth + 1} />)}
    </details>
  );
}

/** A number that opens its explanation when clicked. */
function Num({ e, onExplain, big }: { e: Explained; onExplain: (e: Explained) => void; big?: boolean }) {
  return <button className={"num" + (big ? " big" : "")} onClick={() => onExplain(e)} title="Why this number?">{fmtValue(e.value, e.unit)}</button>;
}

/** Concentric rings to scale (circle mode); the map overlay comes with phase 10b. */
function RingDiagram({ r }: { r: PopulationResult }) {
  const max = r.rings.at(-1)?.outerKm ?? 0;
  if (!r.feasible || !(max > 0)) return null;
  const S = 220, c = S / 2, k = (c - 8) / max;
  return (
    <svg className="ring-diagram" viewBox={`0 0 ${S} ${S}`} width={S} height={S} role="img" aria-label="Land use rings to scale">
      {[...r.rings].reverse().map((ring) => <circle key={ring.use} cx={c} cy={c} r={Math.max(ring.outerKm * k, 1)} fill={USE_COLORS[ring.use]} stroke="#0008" strokeWidth={0.6}><title>{`${ring.label}: ${formatHa(ring.ha)}, to ${round(ring.outerKm, 1)} km`}</title></circle>)}
      {[5, 10, 20, 40].filter((km) => km < max).map((km) => <circle key={km} cx={c} cy={c} r={km * k} fill="none" stroke="#fff6" strokeDasharray="2 3" strokeWidth={0.8} />)}
      <line x1={8} x2={8 + Math.min(max, niceKm(max)) * k} y1={S - 6} y2={S - 6} stroke="#fff" strokeWidth={1.5} />
      <text x={10} y={S - 10} fill="#fff" fontSize={10}>{niceKm(max)} km</text>
    </svg>
  );
}
const niceKm = (max: number) => [1, 2, 5, 10, 20, 50, 100].find((x) => x >= max / 3) ?? 100;

export function PopulationCalc({ vault, version, cursor, selected, onSelect, run, onShowRings, onNewNote, onStatus, onCursor }: Props) {
  const [tab, setTab] = useState<"land" | "services" | "time" | "trade" | "region" | "charts" | "table">("land");
  const subjects = useMemo(() => populationNotes(vault), [vault, version]);
  const fromSelected = selected && vault.get(selected) && populationKind(vault, vault.get(selected)!) ? selected : null;
  const [subjectRaw, setSubject] = useState<string | null>(fromSelected);
  useEffect(() => { if (fromSelected) setSubject(fromSelected); }, [fromSelected]);
  const subject = subjectRaw && vault.get(subjectRaw) ? subjectRaw : null;
  const note = subject ? vault.get(subject)! : undefined;
  const kind = note ? populationKind(vault, note) : null;
  const [over, setOver] = useState<PopulationOverrides>({});
  const [pop, setPop] = useState<number | null>(null);
  const [direction, setDirection] = useState<Direction>(kind === "region" ? "capacity" : "land");
  const [areaKm2, setAreaKm2] = useState<number | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [explain, setExplain] = useState<Explained | null>(null);
  useEffect(() => { setOver({}); setPop(null); setAreaKm2(null); setExplain(null); setDirection(kind === "region" ? "capacity" : "land"); setTab((t) => (kind === "region" && ["services", "time", "trade"].includes(t) ? "region" : kind !== "region" && t === "region" ? "land" : t)); }, [subject, kind]);

  const inputs = useMemo(() => (note ? noteInputs(vault, note, cursor) : undefined), [vault, version, note, cursor]);
  const coeffs = useMemo(() => resolveCoefficients(vault.population, inputs, over), [vault, version, inputs, over]);
  const notePop = inputs?.population;
  const population = pop ?? notePop ?? 2500;

  // land → population: an area typed in, or the subject's shape at the cursor
  const shapeHa = useMemo(() => {
    if (!note) return null;
    const s = vault.shapeAt(note, cursor);
    if (!s || s.shape.kind !== "area") return null;
    return shapeArea(s.shape) * haPerSquareUnit(vault.spaceDef(s.space).units);
  }, [vault, version, note, cursor]);
  const areaHa = areaKm2 !== null ? areaKm2 * 100 : shapeHa ?? 10000;

  const result = useMemo(() => direction === "land" ? { population, r: landNeeded(coeffs, population) } : (() => { const c = capacityOf(coeffs, areaHa); return { population: c.population, r: c.result }; })(),
    [coeffs, population, direction, areaHa]);
  // a region isn't one town: the walk to the fields doesn't apply to it
  const r = kind === "region" ? { ...result.r, hints: result.r.hints.filter((h) => !h.startsWith("The arable land reaches")) } : result.r;
  useEffect(() => { setExplain(null); }, [direction]);

  const setValue = (key: string, v: number | undefined) => setOver((o) => { const values = { ...o.values }; if (v === undefined || !Number.isFinite(v)) delete values[key]; else values[key] = v; return { ...o, values }; });
  const whatIfCount = Object.keys(over.values ?? {}).length + (["tech", "diet", "rotation", "crops", "hinterland"] as const).filter((k) => over[k] !== undefined).length + (over.modifiers?.length ? 1 : 0) + (pop !== null ? 1 : 0);

  /** The what-ifs as property writes on the subject note. */
  const saveMutations = (): Mutation[] => {
    if (!note) return [];
    const ms: Mutation[] = [];
    const set = (key: string, value: unknown) => ms.push({ kind: "setProperty", path: note.path, key, value });
    for (const [k, v] of Object.entries(over.values ?? {})) set(k, v);
    for (const k of ["tech", "diet", "rotation", "hinterland"] as const) if (over[k] !== undefined) set(k, over[k]);
    if (over.crops) {
      const ids = Object.keys(over.crops);
      if (ids.length === 1) { set("crop", ids[0]); if ("crops" in note.data) ms.push({ kind: "deleteProperty", path: note.path, key: "crops" }); }
      else set("crops", over.crops);
    }
    if (over.modifiers?.length) set("modifiers", [...new Set([...(inputs?.modifiers ?? []), ...over.modifiers])]);
    if (pop !== null) set("population", pop);
    return ms;
  };
  const saveAll = async () => { const ms = saveMutations(); if (ms.length && (await run(`Save ${ms.length} calculator value${ms.length > 1 ? "s" : ""} to ${note!.title}`, ms))) { setOver({}); setPop(null); } };
  const saveOne = async (key: string, value: unknown) => { if (note && (await run(`Set ${key} on ${note.title}`, [{ kind: "setProperty", path: note.path, key, value }]))) setValue(key, undefined); };
  const resetOne = (key: string) => note && void run(`Remove ${key} from ${note.title}`, [{ kind: "deleteProperty", path: note.path, key }]);
  const createProfile = () => void run("Create the population profile", [{ kind: "create", path: POPULATION_PATH, text: STARTER_POPULATION }]);

  const p = vault.population;
  const cropIds = coeffs.crops.map((c) => c.id);
  const cropValue = cropIds.length === 1 ? cropIds[0] : "__mix";
  const allMods = [...coeffs.modifiers];
  const yieldC = coeffs.values.get("yield")!;

  const choice = (label: string, value: string | undefined, options: [string, string][], onChange: (v: string) => void, src?: Source, testid?: string) => (
    <label className="calc-field">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value)} data-testid={testid}>
        {value === undefined && <option value="">—</option>}
        {options.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
      </select>
      {src && <span className={srcClass(src)} title={src.label}>{srcLabel(src)}</span>}
    </label>
  );

  const coeffRow = (c: Coefficient) => {
    const def = COEFFS.find((d) => d.key === c.key)!;
    const isWhatIf = c.source.kind === "what-if";
    const onNote = note && c.key in note.data;
    return (
      <div key={c.key} className="coeff-row" title={def.help}>
        <span className="coeff-label">{def.label}{def.unit && def.unit !== "×" ? <span className="muted"> ({def.unit})</span> : null}</span>
        <input type="number" step={def.step} value={round(c.base, 4)} aria-label={def.label} data-testid={`coeff-${c.key}`}
          onChange={(e) => setValue(c.key, e.target.value === "" ? undefined : Number(e.target.value))} />
        {c.steps.length > 0 && <span className="coeff-mod" title={c.steps.map((s) => `${s.text} (${s.source.label})`).join(", ")}>→ {round(c.value, 3)}</span>}
        <span className={srcClass(c.source)} title={c.source.label}>{srcLabel(c.source)}</span>
        {isWhatIf && note && <button className="subtle mini" onClick={() => void saveOne(c.key, c.base)} title={`Write ${c.key}: ${c.base} into the note`}>Save</button>}
        {isWhatIf && <button className="subtle mini" onClick={() => setValue(c.key, undefined)} title="Drop this what-if">✕</button>}
        {!isWhatIf && onNote && <button className="subtle mini" onClick={() => resetOne(c.key)} title={`Remove ${c.key} from the note; the profile's value applies again`}>Reset</button>}
      </div>
    );
  };

  return (
    <div className="calc-pop" data-testid="calc-population">
      <div className="calc-top">
        <label className="calc-field wide">
          <span>Subject</span>
          <select value={subject ?? ""} data-testid="calc-subject" onChange={(e) => { const v = e.target.value || null; setSubject(v); if (v) onSelect(v); }}>
            <option value="">No place: any number of people</option>
            {subjects.map((n) => <option key={n.path} value={n.path}>{n.title} · {n.type}</option>)}
          </select>
        </label>
        <div className="seg" role="group" aria-label="Direction">
          <button className={direction === "land" ? "on" : ""} onClick={() => setDirection("land")} data-testid="dir-land">Population → land</button>
          <button className={direction === "capacity" ? "on" : ""} onClick={() => setDirection("capacity")} data-testid="dir-capacity">Land → population</button>
        </div>
        <span className="muted">{cursor === null ? "No date" : `At ${vault.calendars.format(Math.floor(cursor))}`}</span>
        {note && kind === "settlement" && note.place && onShowRings && <button onClick={() => onShowRings(note.path)} data-testid="calc-show-rings" title="The rings on the map, as circles or over the terrain">🌾 Show on map</button>}
      </div>
      {p.errors.length > 0 && (
        <div className="banner warn slim">{p.errors.map((e) => `population.yaml: ${e}`).join(" · ")}</div>
      )}
      {p.starter && <div className="banner info slim">Using the starter profile. <button onClick={createProfile} data-testid="create-profile">Create population.yaml</button> <span className="muted">to change crops, diets, tech tiers and modifiers for this world.</span></div>}

      <div className="calc-body">
        <section className="calc-inputs">
          <h3>Inputs</h3>
          {direction === "land" ? (
            <label className="calc-field">
              <span>Population</span>
              <input type="number" min={0} step={100} value={population} data-testid="calc-population-input" onChange={(e) => setPop(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
              <span className={pop !== null ? "src src-what-if" : notePop !== undefined ? "src src-note" : "src src-built-in"}>{pop !== null ? "what-if" : notePop !== undefined ? "note" : "example"}</span>
              {pop !== null && <button className="subtle mini" onClick={() => setPop(null)}>✕</button>}
            </label>
          ) : (
            <label className="calc-field">
              <span>Usable land</span>
              <input type="number" min={0} step={10} value={round(areaHa / 100, 2)} data-testid="calc-area-input" onChange={(e) => setAreaKm2(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
              <span className="muted">km²</span>
              <span className={areaKm2 !== null ? "src src-what-if" : shapeHa !== null ? "src src-note" : "src src-built-in"}>{areaKm2 !== null ? "typed" : shapeHa !== null ? "shape" : "example"}</span>
              {areaKm2 !== null && shapeHa !== null && <button className="subtle mini" onClick={() => setAreaKm2(null)} title="Back to the note's shape">✕</button>}
            </label>
          )}
          {choice("Tech tier", coeffs.tech?.id, [...p.techs].map(([id, d]) => [id, d.label]), (v) => setOver((o) => ({ ...o, tech: v })), coeffs.tech?.source, "calc-tech")}
          {choice("Crop", cropValue, [...[...p.crops].map(([id, d]) => [id, d.label] as [string, string]), ...(cropValue === "__mix" ? [["__mix", coeffs.crops.map((c) => `${c.label} ${round(c.share * 100)} %`).join(", ")] as [string, string]] : [])],
            (v) => v !== "__mix" && setOver((o) => ({ ...o, crops: { [v]: 1 } })), coeffs.cropsSource, "calc-crop")}
          {choice("Rotation", coeffs.rotation?.id, [...p.rotations].map(([id, d]) => [id, d.label]), (v) => setOver((o) => ({ ...o, rotation: v })), coeffs.rotation?.source)}
          {choice("Diet", coeffs.diet?.id, [...p.diets].map(([id, d]) => [id, d.label]), (v) => setOver((o) => ({ ...o, diet: v })), coeffs.diet?.source)}
          {choice("Hinterland", coeffs.hinterland.mode, HINTERLAND_MODES.map((m) => [m, m === "auto" ? `auto (${r.mode})` : m === "town" ? "town only" : m === "with-farmers" ? "with its farmers" : "everyone farms"]),
            (v) => setOver((o) => ({ ...o, hinterland: v as HinterlandMode })), coeffs.hinterland.source, "calc-hinterland")}
          <label className="calc-field" title="Multiplies every crop's gross harvest: magic, soil, blessings">
            <span>Yield ×</span>
            <input type="range" min={0.25} max={4} step={0.05} value={yieldC.base} data-testid="calc-yield" onChange={(e) => setValue("yield", Number(e.target.value))} />
            <b>{round(yieldC.value, 2)}</b>
            <span className={srcClass(yieldC.source)}>{srcLabel(yieldC.source)}</span>
          </label>
          <div className="calc-field mods">
            <span>Modifiers</span>
            <div className="mod-chips">
              {allMods.map((m) => (
                <span key={m.id} className={"mod-chip" + (m.source.kind === "what-if" ? " what-if" : "")} title={`${p.modifiers.get(m.id)?.ops.map((o) => `${o.coeff} ${o.text}`).join(", ")} · ${m.source.label}`}>
                  {m.label}{m.secret && <span className="gm">GM</span>}
                  {m.source.kind === "what-if"
                    ? <button className="x" onClick={() => setOver((o) => ({ ...o, modifiers: (o.modifiers ?? []).filter((x) => x !== m.id) }))} aria-label={`Remove ${m.label}`}>✕</button>
                    : note && <button className="x" title="Remove from the note" onClick={() => void run(`Remove ${m.label} from ${note.title}`, [{ kind: "setProperty", path: note.path, key: "modifiers", value: (inputs?.modifiers ?? []).filter((x) => x !== m.id) }])} aria-label={`Remove ${m.label} from the note`}>✕</button>}
                </span>
              ))}
              <select value="" aria-label="Add a modifier" data-testid="calc-add-modifier" onChange={(e) => { const id = e.target.value; if (id) setOver((o) => ({ ...o, modifiers: [...new Set([...(o.modifiers ?? []), id])] })); }}>
                <option value="">+ modifier…</option>
                {[...p.modifiers.values()].filter((m) => !allMods.some((x) => x.id === m.id)).map((m) => <option key={m.id} value={m.id}>{m.label}{m.secret ? " (GM)" : ""}</option>)}
              </select>
            </div>
          </div>
          <button className="linkish" onClick={() => setAdvanced(!advanced)} data-testid="calc-advanced">{advanced ? "▾ Hide" : "▸ Show"} every coefficient</button>
          {advanced && (["Diet", "Crops", "Farms", "Land", "Trade", "Checks"] as const).map((g) => (
            <div key={g} className="coeff-group">
              <h4>{g}</h4>
              {g === "Crops" && coeffs.crops.length > 1 && <div className="muted small">Gross, seed, losses and energy below are the first crop's; a value set here applies to every crop.</div>}
              {COEFFS.filter((d) => d.group === g).map((d) => {
                const c = coeffs.values.get(d.key) ?? (coeffs.crops[0] && ({ gross: coeffs.crops[0].gross, seed: coeffs.crops[0].seed, losses: coeffs.crops[0].losses, "kcal-per-kg": coeffs.crops[0].kcalPerKg } as Record<string, Coefficient>)[d.key]);
                return c ? coeffRow(c) : null;
              })}
            </div>
          ))}
          {whatIfCount > 0 && (
            <div className="whatif-bar" data-testid="whatif-bar">
              <span>{whatIfCount} what-if change{whatIfCount > 1 ? "s" : ""}, not saved</span>
              {note && <button className="primary" onClick={() => void saveAll()} data-testid="whatif-save">Save to {note.title}</button>}
              <button onClick={() => { setOver({}); setPop(null); }}>Discard</button>
            </div>
          )}
        </section>

        <section className="calc-results" data-testid="calc-results">
          <div className="seg calc-tabs" role="tablist" aria-label="Results">
            <button role="tab" aria-selected={tab === "land"} className={tab === "land" ? "on" : ""} onClick={() => setTab("land")} data-testid="tab-land">Land</button>
            {kind !== "region" && direction === "land" && <button role="tab" aria-selected={tab === "services"} className={tab === "services" ? "on" : ""} onClick={() => setTab("services")} data-testid="tab-services">Services</button>}
            {kind !== "region" && note && <button role="tab" aria-selected={tab === "time"} className={tab === "time" ? "on" : ""} onClick={() => setTab("time")} data-testid="tab-time">Timeline</button>}
            {kind !== "region" && note && <button role="tab" aria-selected={tab === "trade"} className={tab === "trade" ? "on" : ""} onClick={() => setTab("trade")} data-testid="tab-trade">Trade</button>}
            {kind === "region" && note && <button role="tab" aria-selected={tab === "region"} className={tab === "region" ? "on" : ""} onClick={() => setTab("region")} data-testid="tab-region">Region</button>}
            <button role="tab" aria-selected={tab === "charts"} className={tab === "charts" ? "on" : ""} onClick={() => setTab("charts")} data-testid="tab-charts">Charts</button>
            <button role="tab" aria-selected={tab === "table"} className={tab === "table" ? "on" : ""} onClick={() => setTab("table")} data-testid="tab-table" title="Edit the world's service table">Service table</button>
          </div>
          {tab === "services" && kind !== "region" && direction === "land" ? <>
            <ServicesPanel vault={vault} version={version} cursor={cursor} note={note} over={over} population={pop} onExplain={setExplain} onSelect={onSelect} onNewNote={onNewNote} onStatus={onStatus} />
          </> : tab === "time" && kind !== "region" && note ? <PopulationTimeline vault={vault} version={version} cursor={cursor} note={note} over={over} run={run} onSelect={onSelect} onCursor={onCursor} />
          : tab === "trade" && kind !== "region" && note ? <TradePanel vault={vault} version={version} cursor={cursor} note={note} onSelect={onSelect} />
          : tab === "region" && kind === "region" && note ? <RegionPanel vault={vault} version={version} cursor={cursor} note={note} over={over} onSelect={onSelect} />
          : tab === "charts" ? <ChartsPanel vault={vault} version={version} cursor={cursor} note={note} inputs={inputs} over={over} r={r} direction={direction} population={population} areaHa={areaHa} onSelect={onSelect} />
          : tab === "table" ? <ServiceTableEditor vault={vault} version={version} run={run} /> : <>
          <h3>{direction === "land" ? "Land needed" : "Population the land can feed"}</h3>
          <div className="cards">
            {direction === "capacity" && kind === "region" && <div className="card"><span>People the land feeds</span><Num big e={r.totalFed} onExplain={setExplain} /><span className="muted">{r.urbanShare ? `${fmtValue(result.population, "people")} of them in towns` : "everyone farms"}</span></div>}
            {direction === "capacity" && kind !== "region" && <div className="card"><span>Population</span><Num big e={{ label: "Population the land can feed", value: result.population, unit: "people", formula: "usable land ÷ land needed per person (every use grows with population)", inputs: [{ label: "Usable land", value: areaHa, unit: "ha", source: { kind: areaKm2 !== null ? "what-if" : "note", label: areaKm2 !== null ? "typed in" : "the note's shape" } }, r.total] }} onExplain={setExplain} /></div>}
            <div className="card"><span>Hinterland</span><Num big e={r.total} onExplain={setExplain} /><span className="muted">{r.feasible ? `${round(r.rings.at(-1)!.outerKm, 1)} km radius` : ""}</span></div>
            <div className="card"><span>Arable</span><Num big e={r.uses.arable} onExplain={setExplain} /><span className="muted">{r.feasible ? `${formatHa(r.fallow.value)} fallow` : ""}</span></div>
            <div className="card"><span>{r.mode === "farming" ? "Farmers" : "Farming population"}</span><Num big e={r.rural} onExplain={setExplain} /><span className="muted">{r.modeWhy}</span></div>
            {r.urbanShare && <div className="card"><span>Urban share</span><Num big e={r.urbanShare} onExplain={setExplain} /><span className="muted">usual {fmtValue(coeffs.values.get("urban-min")!.value, "share")}–{fmtValue(coeffs.values.get("urban-max")!.value, "share")}</span></div>}
            {r.labor && <div className="card"><span>Field labor</span><span><Num e={r.labor.needed} onExplain={setExplain} /> of <Num e={r.labor.available} onExplain={setExplain} /></span><span className="muted">families needed / living here</span></div>}
          </div>
          {direction === "capacity" && areaKm2 === null && shapeHa !== null && <div className="muted small">The whole of {note!.title}'s shape counts as usable land here.{kind === "region" ? " The Region tab leaves out water and poor land." : ""}</div>}
          {r.hints.length > 0 && <ul className="calc-hints" data-testid="calc-hints">{r.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
          <div className="calc-land">
            <table className="land-table" data-testid="land-table">
              <thead><tr><th>Land use</th><th>Area</th><th>Share</th><th>Out to</th></tr></thead>
              <tbody>
                {r.rings.map((ring) => (
                  <tr key={ring.use}>
                    <td><span className="dot" style={{ background: USE_COLORS[ring.use] }} />{ring.label}</td>
                    <td><Num e={r.uses[ring.use]} onExplain={setExplain} /></td>
                    <td className="muted">{r.feasible && r.total.value > 0 ? `${round((ring.ha / r.total.value) * 100)} %` : "—"}</td>
                    <td className="muted">{r.feasible ? `${round(ring.outerKm, ring.outerKm < 2 ? 2 : 1)} km` : "—"}</td>
                  </tr>
                ))}
                <tr className="total"><td>Total</td><td><Num e={r.total} onExplain={setExplain} /></td><td /><td className="muted">{r.feasible ? `${round(r.rings.at(-1)!.outerKm, 1)} km` : "—"}</td></tr>
              </tbody>
            </table>
            <RingDiagram r={r} />
          </div>
          <div className="calc-facts muted">
            Grain per person <Num e={r.needKg} onExplain={setExplain} /> · net grain per ha of arable <Num e={r.netKgPerHa} onExplain={setExplain} />
            {r.surplusKg && <> · surplus per farm family <Num e={r.surplusKg} onExplain={setExplain} /></>}
            {" "}· people fed <Num e={r.totalFed} onExplain={setExplain} />
          </div>
          </>}
          <div className="calc-explain" data-testid="calc-explain">
            {explain ? <><div className="ex-head"><b>Why?</b><button className="subtle mini" onClick={() => setExplain(null)}>Close</button></div><Explain e={explain} /></>
              : <div className="muted">Click any number to see how it was worked out and where each input came from.</div>}
          </div>
        </section>
      </div>
    </div>
  );
}
