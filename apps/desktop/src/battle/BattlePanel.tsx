import { useEffect, useMemo, useRef, useState } from "react";
import {
  CONDITIONS, copyPreviousPhase, FORMATIONS, holdUntil, KIND_DEFAULTS, phasesFromHeadings, removeUnit, retreat, setAreaKey, setKey, setList,
  sideTotals, STATUSES, strengthSeries, UNIT_KINDS, unitAt, updateUnit, type Compiled, type NoteRecord, type Scenario, type Vault,
} from "@worldbuilder/core";
import { fmtNum, linkPath, phaseSection, plain, SIDE_COLORS } from "./common.ts";
import { PHASE_COLORS } from "./BattleBar.tsx";
import { askText } from "../workspace/ask.tsx";

type Tab = "story" | "stats" | "inspect" | "setup" | "turns";

interface Props {
  vault: Vault;
  note: NoteRecord;
  c: Compiled;
  T: number;
  setT: (T: number) => void;
  fmt: (T: number) => string;
  selected: Set<string>;
  setSelected: (s: Set<string>) => void;
  player: boolean;
  edit: boolean;
  sections: { heading: string; text: string }[];
  commit: (label: string, s: Scenario | string) => void;
  onOpen: (path: string) => void;
  onPromote: (unitId: string) => void;
  onStatus: (text: string, kind?: "info" | "error") => void;
  onCommitBorders: (areaId: string) => void;
  sideColor: (side?: string) => string;
  sideName: (side?: string) => string;
  /** Child scenarios to open (a skirmish inside this battle). */
  children: { path: string; title: string; T0: number; T1: number }[];
  onOpenChild: (path: string) => void;
}

export function BattlePanel(p: Props) {
  const { c, T, vault } = p;
  const s = c.s;
  const skirmish = c.clock.scale === "skirmish";
  const sel = [...p.selected];
  const [tab, setTab] = useState<Tab>("story");
  const lastSel = useRef("");
  useEffect(() => {
    const k = sel.join(",");
    if (k && k !== lastSel.current) setTab("inspect");
    if (!k && tab === "inspect") setTab("story");
    lastSel.current = k;
  }, [p.selected]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tabs: [Tab, string][] = [["story", "Story"], ["stats", "Statistics"], ...(sel.length ? [["inspect", sel.length > 1 ? `${sel.length} selected` : "Selected"] as [Tab, string]] : []), ...(skirmish ? [["turns", "Turns"] as [Tab, string]] : []), ...(p.edit ? [["setup", "Setup"] as [Tab, string]] : [])];
  return (
    <aside className="note-panel battle-panel">
      <div className="bp-tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === "story" && <Story {...p} />}
      {tab === "stats" && <Stats {...p} />}
      {tab === "inspect" && sel.length > 0 && <Inspector {...p} ids={sel} />}
      {tab === "turns" && skirmish && <Turns {...p} />}
      {tab === "setup" && p.edit && <Setup {...p} />}
      {tab !== "setup" && p.children.length > 0 && (
        <section className="bp-children">
          <h4>Inside this battle</h4>
          {p.children.map((ch) => (
            <button key={ch.path} className={"linkish" + (T >= ch.T0 && T <= ch.T1 ? " on" : "")} onClick={() => p.onOpenChild(ch.path)} title="Open it, at this moment">
              ⚔ {ch.title} <span className="muted">{p.fmt(Math.max(0, ch.T0))} – {p.fmt(ch.T1)}</span>
            </button>
          ))}
        </section>
      )}
      {void s}
    </aside>
  );
}

// ---------- story: the narrative follows the playhead ----------

function Story(p: Props) {
  const { c, T, note } = p;
  const phase = c.phases.find((ph) => T >= ph.T0 && T < ph.T1) ?? (T >= (c.phases.at(-1)?.T1 ?? Infinity) ? c.phases.at(-1) : undefined);
  const current = phase ? phaseSection(note, p.sections, phase.narrative, phase.name) : -1;
  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => { refs.current[current]?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [current]);
  const passed = c.moments.filter((m) => m.T <= T + 1e-9 && !(p.player && m.secret));
  const jump = (i: number) => {
    const ph = c.phases.find((x) => phaseSection(note, p.sections, x.narrative, x.name) === i);
    if (ph) p.setT(ph.T0);
  };
  return (
    <div className="bp-story">
      <div className="bp-phase">
        {phase ? <><span className="muted">PHASE {c.phases.indexOf(phase) + 1} of {c.phases.length}</span><h3 data-testid="battle-phase">{phase.name}</h3></>
          : <span className="muted">{c.phases.length ? "Before the first phase" : p.edit ? "No phases yet: add them in Setup, or from the note's headings." : "No phases."}</span>}
      </div>
      {p.sections.length === 0 && <p className="muted">The note has no headings yet. Write the battle's story under level-2 headings, one per phase, and the text follows the playhead here.</p>}
      {p.sections.map((sec, i) => (
        <section key={i} ref={(el) => { refs.current[i] = el; }} className={"bp-section" + (i === current ? " on" : "")}>
          <h4><button className="linkish" onClick={() => jump(i)} title="Jump the playhead to this phase">{sec.heading}</button></h4>
          {plain(sec.text).split(/\n{2,}/).filter(Boolean).map((para, k) => <p key={k}>{para}</p>)}
        </section>
      ))}
      {passed.length > 0 && (
        <section className="bp-moments">
          <h4>Moments</h4>
          {passed.map((m) => {
            const path = linkPath(p.vault, m.note);
            return <div key={m.id}><span className="muted">{p.fmt(m.T)}</span> {m.icon ?? "★"} {path ? <button className="linkish" onClick={() => p.onOpen(path)}>{m.text}</button> : m.text}</div>;
          })}
        </section>
      )}
    </div>
  );
}

// ---------- statistics ----------

function Stats(p: Props) {
  const { c, T } = p;
  const visible = (side: string) => !p.player || c.units.some((u) => (u.u.side ?? "") === side && !u.u.secret);
  const series = useMemo(() => strengthSeries(c, 120), [c]);
  const totals = sideTotals(c, T);
  const skirmish = c.clock.scale === "skirmish";
  const max = Math.max(1, ...series.flatMap((s) => s.points.map((q) => q[1])));
  const W = 280, H = 110;
  if (skirmish) {
    return (
      <div className="bp-stats">
        <h4>Hit points</h4>
        {c.units.filter((u) => !(p.player && u.u.secret)).map((cu) => {
          const st = unitAt(cu, T);
          const maxHp = cu.u["max-hp"] ?? cu.u.hp;
          const hp = st?.hp;
          const down = st && (st.conditions.includes("dead") || st.conditions.includes("unconscious") || (hp !== undefined && hp <= 0));
          return (
            <div key={cu.u.id} className={"bp-hp" + (down ? " down" : "")}>
              <span style={{ color: p.sideColor(cu.u.side) }}>●</span> {cu.u.name}
              {maxHp ? <span className="bar"><i style={{ width: `${Math.max(0, Math.min(100, ((hp ?? 0) / maxHp) * 100))}%` }} /></span> : null}
              <span className="muted">{hp !== undefined ? `${Math.round(hp)}${maxHp ? `/${maxHp}` : ""}` : "–"}{down ? " · down" : ""}{st?.conditions.length ? ` · ${st.conditions.join(", ")}` : ""}</span>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="bp-stats">
      <h4>Strength</h4>
      <svg width={W} height={H} className="bp-chart" role="img" aria-label="Strength per side over time">
        {c.phases.map((ph, i) => <rect key={ph.id} x={(ph.T0 / c.end) * W} width={((ph.T1 - ph.T0) / c.end) * W} y={0} height={H} fill={PHASE_COLORS[i % PHASE_COLORS.length]} opacity={0.15} />)}
        {series.filter((s) => visible(s.side)).map((s) => (
          <polyline key={s.side} fill="none" stroke={p.sideColor(s.side || undefined)} strokeWidth={2}
            points={s.points.map(([t, v]) => `${((t / c.end) * W).toFixed(1)},${(H - 4 - (v / max) * (H - 10)).toFixed(1)}`).join(" ")} />
        ))}
        <line x1={(T / c.end) * W} x2={(T / c.end) * W} y1={0} y2={H} stroke="#ffd166" strokeWidth={1.5} />
      </svg>
      <table className="bp-table">
        <thead><tr><th>Side</th><th>Now</th><th>Lost</th></tr></thead>
        <tbody>
          {totals.filter((t) => visible(t.side)).map((t) => (
            <tr key={t.side}>
              <td><span style={{ color: p.sideColor(t.side || undefined) }}>■</span> {p.sideName(t.side || undefined)}</td>
              <td>{fmtNum(t.now)}<span className="bar"><i style={{ width: `${(t.now / Math.max(1, t.start)) * 100}%`, background: p.sideColor(t.side || undefined) }} /></span></td>
              <td>{fmtNum(t.start - t.now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {typeof p.note.data.casualties === "number" && <p className="muted">The note records {fmtNum(p.note.data.casualties)} casualties in all.</p>}
    </div>
  );
}

// ---------- inspector ----------

function Inspector(p: Props & { ids: string[] }) {
  const { c, T, vault } = p;
  const s = c.s;
  if (p.ids.length === 1 && p.ids[0].startsWith("area:")) return <AreaInspector {...p} id={p.ids[0].slice(5)} />;
  const units = p.ids.map((id) => c.units.find((u) => u.u.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
  if (!units.length) return <p className="muted">Nothing selected.</p>;
  if (units.length > 1) {
    const groups = [...new Set(units.map((u) => u.u.group ?? ""))];
    return (
      <div className="bp-inspect">
        <h3>{units.length} units</h3>
        <p className="muted">{units.map((u) => u.u.name).join(", ")}</p>
        {p.edit && <>
          <label>Group <input defaultValue={groups.length === 1 ? groups[0] : ""} placeholder="e.g. Left wing" key={p.ids.join()}
            onBlur={(e) => { const g = e.target.value.trim() || undefined; let n = s; for (const u of units) n = updateUnit(n, u.u.id, { group: g }); p.commit(g ? `Group ${units.length} units as ${g}` : `Ungroup ${units.length} units`, n); }} /></label>
          <p className="muted">With record on, drag any of them on the map to move them all, keeping formation.</p>
        </>}
      </div>
    );
  }
  const cu = units[0], u = cu.u;
  const st = unitAt(cu, T);
  const keyHere = cu.keys.find((k) => Math.abs(k.T - T) < 1e-6);
  const at = p.fmt(T);
  const rec = (label: string, patch: Parameters<typeof setKey>[4]) => p.commit(`${label} of ${u.name} at ${at}`, setKey(s, c.clock, u.id, T, patch));
  const upd = (label: string, patch: Parameters<typeof updateUnit>[2]) => p.commit(`${label} of ${u.name}`, updateUnit(s, u.id, patch));
  const notePath = linkPath(vault, u.note);
  const askTime = async (title: string, def: number) => {
    const v = await askText({ title, value: p.fmt(def), check: (x) => (c.clock.parse(x) === undefined ? `"${x}" isn't a time like ${p.fmt(def)}.` : undefined) });
    return v === null ? undefined : c.clock.parse(v);
  };
  const ro = !p.edit;
  return (
    <div className="bp-inspect" key={u.id}>
      <div className="bp-unit-head">
        <i style={{ background: p.sideColor(u.side) }} />
        {ro ? <h3>{u.name}</h3> : <input className="title" defaultValue={u.name} aria-label="Unit name" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== u.name && upd("Rename", { name: e.target.value.trim() })} />}
      </div>
      <div className="muted">{st ? `${st.status}${st.moving ? ", moving" : ""} at ${at}` : `Not on the field at ${at}`}{keyHere ? " · ◆ keyframe here" : ""}</div>
      {notePath ? <button className="linkish" onClick={() => p.onOpen(notePath)}>Open note: {vault.get(notePath)?.title}</button>
        : !ro && !p.player && <button onClick={() => p.onPromote(u.id)} title="Create a note for this unit, so it can link to its commander and history">Promote to note</button>}
      <div className="bp-grid">
        <label>Side<select disabled={ro} value={u.side ?? ""} onChange={(e) => upd("Side", { side: e.target.value || undefined })}>
          <option value="">None</option>{Object.keys(s.sides).map((id) => <option key={id} value={id}>{p.sideName(id)}</option>)}</select></label>
        <label>Kind<select disabled={ro} value={u.kind ?? "infantry"} onChange={(e) => upd("Kind", { kind: e.target.value })}>
          {UNIT_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
        {!u.token && <>
          <label>Strength<input disabled={ro} type="number" key={"s" + T + u.id} defaultValue={st?.strength !== undefined ? Math.round(st.strength) : ""} onBlur={(e) => e.target.value !== "" && Math.round(st?.strength ?? -1) !== Number(e.target.value) && rec("Strength", { strength: Number(e.target.value) })} /></label>
          <label>Formation<select disabled={ro} value={u.formation?.shape ?? ""} onChange={(e) => { const f = FORMATIONS[e.target.value]; if (f) upd("Formation", { formation: { ...f, width: (u.formation?.shape === "column" || e.target.value === "column") ? f.width : (u.formation?.width ?? f.width) * (e.target.value === "wedge" ? 0.7 : 1) } }); }}>
            <option value="">custom</option>{Object.keys(FORMATIONS).map((f) => <option key={f}>{f}</option>)}</select></label>
          <label>Width (m)<input disabled={ro} type="number" key={"w" + u.formation?.width} defaultValue={u.formation?.width ?? ""} onBlur={(e) => Number(e.target.value) > 0 && upd("Frontage", { formation: { ...(u.formation ?? KIND_DEFAULTS[u.kind ?? "infantry"].formation), width: Number(e.target.value) } })} /></label>
          <label>Depth (m)<input disabled={ro} type="number" key={"d" + u.formation?.depth} defaultValue={u.formation?.depth ?? ""} onBlur={(e) => Number(e.target.value) > 0 && upd("Depth", { formation: { ...(u.formation ?? KIND_DEFAULTS[u.kind ?? "infantry"].formation), depth: Number(e.target.value) } })} /></label>
        </>}
        <label>Status<select disabled={ro} value={st?.status ?? "holding"} onChange={(e) => rec("Status", { status: e.target.value })}>
          {STATUSES.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Facing°<input disabled={ro} type="number" key={"f" + T + u.id} defaultValue={st ? Math.round(st.facing) : 0} onBlur={(e) => st && Number(e.target.value) !== Math.round(st.facing) && rec("Facing", { facing: ((Number(e.target.value) % 360) + 360) % 360 })} /></label>
        {(u.token || c.clock.scale === "skirmish") && <>
          <label>HP<input disabled={ro} type="number" key={"h" + T + u.id} defaultValue={st?.hp !== undefined ? Math.round(st.hp) : ""} onBlur={(e) => e.target.value !== "" && rec("Hit points", { hp: Number(e.target.value) })} /></label>
          <label>Max HP<input disabled={ro} type="number" defaultValue={u["max-hp"] ?? ""} onBlur={(e) => upd("Max HP", { "max-hp": e.target.value ? Number(e.target.value) : undefined })} /></label>
        </>}
        <label>Group<input disabled={ro} defaultValue={u.group ?? ""} placeholder="none" onBlur={(e) => (e.target.value.trim() || undefined) !== u.group && upd("Group", { group: e.target.value.trim() || undefined })} /></label>
        <label className="chk"><input disabled={ro} type="checkbox" checked={!!u.token} onChange={(e) => upd("Token", { token: e.target.checked || undefined })} /> Token (one figure)</label>
      </div>
      {(u.token || c.clock.scale === "skirmish") && (
        <div className="bp-conds">
          {CONDITIONS.map((k) => {
            const on = !!st?.conditions.includes(k);
            return <button key={k} disabled={ro} className={on ? "on" : ""} onClick={() => rec(on ? `Clear ${k}` : `Mark ${k}`, { conditions: on ? st!.conditions.filter((x) => x !== k) : [...(st?.conditions ?? []), k] })}>{k}</button>;
          })}
        </div>
      )}
      {!p.player && (
        <div className="bp-grid">
          <label className="chk"><input disabled={ro} type="checkbox" checked={!!u.secret} onChange={(e) => upd("Secret", { secret: e.target.checked || undefined })} /> Secret (GM only)</label>
          <label>Hidden until<input disabled={ro} defaultValue={u["secret-until"] ?? ""} placeholder={p.fmt(T)} onBlur={(e) => { const v = e.target.value.trim(); if (v && c.clock.parse(v) === undefined) { p.onStatus(`"${v}" isn't a time like ${p.fmt(T)}.`, "error"); e.target.value = u["secret-until"] ?? ""; return; } if (v !== (u["secret-until"] ?? "")) upd("Hidden until", { "secret-until": v || undefined }); }} /></label>
        </div>
      )}
      {p.edit && (
        <div className="bp-actions">
          <button disabled={!st} onClick={async () => { const t1 = await askTime(`${u.name} holds position until`, Math.min(c.end, T + (c.clock.scale === "skirmish" ? c.clock.roundLength / 60 : 60))); if (t1 !== undefined) p.commit(`${u.name} holds until ${p.fmt(t1)}`, holdUntil(s, c, u.id, T, t1)); }}>Hold until…</button>
          <button disabled={!st} onClick={async () => { const t1 = await askTime(`${u.name} retreats along the way it came, arriving at`, Math.min(c.end, T + 60)); if (t1 !== undefined) p.commit(`${u.name} retreats`, retreat(s, c, u.id, T, t1)); }}>Retreat…</button>
          {keyHere && <button onClick={() => p.commit(`Delete keyframe of ${u.name} at ${at}`, { ...s, units: s.units.map((x) => (x.id === u.id ? { ...x, track: x.track.filter((_, i) => i !== keyHere.index) } : x)) })}>Delete keyframe</button>}
          <button className="danger" onClick={() => { p.setSelected(new Set()); p.commit(`Remove ${u.name}`, removeUnit(s, u.id)); }}>Remove unit</button>
        </div>
      )}
    </div>
  );
}

const AREA_KINDS = ["weather", "fire", "smoke", "spell", "water", "control", "zone"];

function AreaInspector(p: Props & { id: string }) {
  const { c, T, vault } = p;
  const s = c.s;
  const a = s.areas.find((x) => x.id === p.id);
  const ca = c.areas.find((x) => x.a.id === p.id);
  if (!a || !ca) return <p className="muted">That area is gone.</p>;
  const ro = !p.edit;
  const upd = (label: string, patch: Partial<typeof a>) => p.commit(`${label} of ${a.label ?? a.id}`, { ...s, areas: s.areas.map((x) => (x.id === a.id ? Object.fromEntries(Object.entries({ ...x, ...patch }).filter(([, v]) => v !== undefined && v !== "")) as unknown as typeof a : x)) });
  const keyHere = ca.keys.find((k) => Math.abs(k.T - T) < 1e-6);
  const region = linkPath(vault, a.region);
  return (
    <div className="bp-inspect">
      <h3>{a.label ?? a.id}</h3>
      <div className="muted">Area · {ca.keys.length} keyframe{ca.keys.length === 1 ? "" : "s"}{keyHere ? " · ◆ keyframe here" : ""}</div>
      <div className="bp-grid">
        <label>Label<input disabled={ro} defaultValue={a.label ?? ""} onBlur={(e) => e.target.value !== (a.label ?? "") && upd("Label", { label: e.target.value })} /></label>
        <label>Kind<select disabled={ro} value={a.kind ?? "zone"} onChange={(e) => upd("Kind", { kind: e.target.value })}>{AREA_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Side<select disabled={ro} value={a.side ?? ""} onChange={(e) => upd("Side", { side: e.target.value || undefined })}><option value="">None</option>{Object.keys(s.sides).map((id) => <option key={id} value={id}>{p.sideName(id)}</option>)}</select></label>
        <label>Opacity here<input disabled={ro} type="number" step={0.1} min={0} max={1} key={"o" + T} defaultValue={keyHere ? (a.keys[keyHere.index].opacity ?? 1) : ""} placeholder="1"
          onBlur={(e) => e.target.value !== "" && p.commit(`Fade ${a.label ?? a.id} at ${p.fmt(T)}`, setAreaKey(s, c.clock, a.id, T, { opacity: Math.max(0, Math.min(1, Number(e.target.value))) }))} /></label>
        {!p.player && <label className="chk"><input disabled={ro} type="checkbox" checked={!!a.secret} onChange={(e) => upd("Secret", { secret: e.target.checked || undefined })} /> Secret</label>}
      </div>
      {(a.kind === "control" || a.region) && (
        <div className="bp-grid">
          <label>Region note<input disabled={ro} defaultValue={a.region ?? ""} placeholder="[[Aldor]]" onBlur={(e) => e.target.value !== (a.region ?? "") && upd("Region", { region: e.target.value.trim() || undefined })} /></label>
          {region && <button disabled={ro} onClick={() => p.onCommitBorders(a.id)} title="Write this area, as it is now, as a new dated border of the region note">Commit to borders</button>}
        </div>
      )}
      {p.edit && <p className="muted">With the area selected, use the Area tool on the map to redraw its shape at this time.</p>}
      {p.edit && (
        <div className="bp-actions">
          {keyHere && <button onClick={() => p.commit(`Delete area keyframe at ${p.fmt(T)}`, { ...s, areas: s.areas.map((x) => (x.id === a.id ? { ...x, keys: x.keys.filter((_, i) => i !== keyHere.index) } : x)) })}>Delete keyframe</button>}
          <button className="danger" onClick={() => { p.setSelected(new Set()); p.commit(`Remove area ${a.label ?? a.id}`, { ...s, areas: s.areas.filter((x) => x.id !== a.id) }); }}>Remove area</button>
        </div>
      )}
    </div>
  );
}

// ---------- skirmish turns ----------

function Turns(p: Props) {
  const { c, T } = p;
  const s = c.s;
  const order = (s.initiative ?? []).filter((id) => c.units.some((u) => u.u.id === id) && !(p.player && c.units.find((u) => u.u.id === id)!.u.secret));
  const turnLen = c.clock.roundLength / 60 / c.clock.turns;
  const k = Math.max(0, Math.floor(T / turnLen + 1e-6));
  const round = Math.floor(k / c.clock.turns) + 1, turn = k % c.clock.turns;
  const current = (s.initiative ?? [])[turn];
  const next = () => { p.setT((k + 1) * turnLen); const id = (s.initiative ?? [])[(turn + 1) % c.clock.turns]; if (id) p.setSelected(new Set([id])); };
  const move = (i: number, d: number) => { const list = [...(s.initiative ?? [])]; const j = i + d; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; p.commit("Reorder initiative", { ...s, initiative: list }); };
  const missing = c.units.filter((u) => !(s.initiative ?? []).includes(u.u.id));
  return (
    <div className="bp-turns">
      <div className="bp-phase"><span className="muted">ROUND</span><h3 data-testid="battle-round">{round}</h3></div>
      <ol className="bp-init">
        {order.map((id) => {
          const u = c.units.find((x) => x.u.id === id)!;
          const st = unitAt(u, T);
          const i = (s.initiative ?? []).indexOf(id);
          return (
            <li key={id} className={id === current ? "on" : ""}>
              <button className="linkish" onClick={() => p.setSelected(new Set([id]))}><span style={{ color: p.sideColor(u.u.side) }}>●</span> {u.u.name}</button>
              <span className="muted">{st?.hp !== undefined ? `${Math.round(st.hp)} hp` : ""}{st?.conditions.length ? ` · ${st.conditions.join(", ")}` : ""}</span>
              {p.edit && <span className="ord"><button onClick={() => move(i, -1)} aria-label="Earlier">↑</button><button onClick={() => move(i, 1)} aria-label="Later">↓</button></span>}
            </li>
          );
        })}
      </ol>
      <button className="primary" onClick={next} data-testid="next-turn">Next turn ▸</button>
      {p.edit && missing.length > 0 && <button onClick={() => p.commit("Add to initiative", { ...s, initiative: [...(s.initiative ?? []), ...missing.map((u) => u.u.id)] })}>Add {missing.length} missing to the order</button>}
      <p className="muted">Record on: drag the token whose turn it is; the move is saved as that turn's keyframe. Worldbuilder records what happened and doesn't enforce any game's rules.</p>
    </div>
  );
}

// ---------- setup: sides, phases, points, moments ----------

function Setup(p: Props) {
  const { c, vault } = p;
  const s = c.s;
  const set = <K extends "phases" | "pois" | "moments" | "annotations" | "camera">(label: string, key: K, list: Scenario[K]) => p.commit(label, setList(s, key, list));
  const timeOk = (v: string) => c.clock.parse(v) !== undefined;
  const sides = Object.entries(s.sides);
  const setSides = (label: string, next: Scenario["sides"]) => p.commit(label, { ...s, sides: next });
  return (
    <div className="bp-setup">
      <section>
        <h4>Sides</h4>
        {sides.map(([id, d], i) => (
          <div key={id} className="bp-row">
            <input type="color" value={d.color} onChange={(e) => setSides(`Colour of ${p.sideName(id)}`, { ...s.sides, [id]: { ...d, color: e.target.value } })} aria-label="Side colour" />
            <input defaultValue={d.faction ?? d.name ?? ""} placeholder="[[Faction]] or a name" onBlur={(e) => { const v = e.target.value.trim(); const isLink = /^\[\[.+\]\]$/.test(v); setSides("Edit side", { ...s.sides, [id]: { color: d.color, ...(isLink ? { faction: v } : v ? { name: v } : {}) } }); }} />
            <button onClick={() => { const { [id]: _, ...rest } = s.sides; void _; setSides(`Remove side ${p.sideName(id)}`, rest); }} aria-label="Remove side" disabled={c.units.some((u) => u.u.side === id)} title={c.units.some((u) => u.u.side === id) ? "Units are on this side" : "Remove"}>×</button>
            {void i}
          </div>
        ))}
        <button onClick={() => { let k = sides.length + 1; while (s.sides[`side${k}`]) k++; setSides("Add side", { ...s.sides, [`side${k}`]: { name: `Side ${k}`, color: SIDE_COLORS[sides.length % SIDE_COLORS.length] } }); }}>Add side</button>
      </section>
      <section>
        <h4>Phases</h4>
        {s.phases.map((ph, i) => (
          <div key={ph.id + i} className="bp-row phase">
            <i style={{ background: PHASE_COLORS[i % PHASE_COLORS.length] }} />
            <input defaultValue={ph.name} aria-label="Phase name" onBlur={(e) => e.target.value.trim() && e.target.value !== ph.name && set("Rename phase", "phases", s.phases.map((x, j) => (j === i ? { ...x, name: e.target.value.trim() } : x)))} />
            <input className="time" defaultValue={ph.start} aria-label="Start" onBlur={(e) => { const v = e.target.value.trim(); if (v === ph.start) return; if (!timeOk(v)) { p.onStatus(`"${v}" isn't a time like ${p.fmt(p.T)}.`, "error"); e.target.value = ph.start; return; } set(`Phase ${ph.name} starts at ${v}`, "phases", s.phases.map((x, j) => (j === i ? { ...x, start: v } : j === i - 1 && x.end === ph.start ? { ...x, end: v } : x))); }} />
            <input className="time" defaultValue={ph.end} aria-label="End" onBlur={(e) => { const v = e.target.value.trim(); if (v === ph.end) return; if (!timeOk(v)) { p.onStatus(`"${v}" isn't a time like ${p.fmt(p.T)}.`, "error"); e.target.value = ph.end; return; } set(`Phase ${ph.name} ends at ${v}`, "phases", s.phases.map((x, j) => (j === i ? { ...x, end: v } : j === i + 1 && x.start === ph.end ? { ...x, start: v } : x))); }} />
            <button onClick={() => set(`Remove phase ${ph.name}`, "phases", s.phases.filter((_, j) => j !== i))} aria-label="Remove phase">×</button>
          </div>
        ))}
        <div className="bp-actions">
          <button onClick={() => { const last = c.phases.at(-1); const t0 = last ? last.T1 : 0; const t1 = Math.min(Math.max(c.end, t0 + 60), t0 + Math.max(60, c.end / 4)); set("Add phase", "phases", [...s.phases, { id: `p${s.phases.length + 1}`, name: `Phase ${s.phases.length + 1}`, start: c.clock.format(t0), end: c.clock.format(t1) }]); }}>Add phase</button>
          <button disabled={!p.sections.length} title="One phase per heading of the note, splitting the battle evenly; adjust the times after"
            onClick={() => { p.commit("Phases from the note's headings", phasesFromHeadings(s, c.clock, s.note ?? `[[${p.note.title}]]`, p.sections.map((x) => x.heading), c.end)); }}>From note headings</button>
          <button disabled={!c.phases.some((ph) => ph.T1 <= p.T + 1e-6)} title="Every unit's state at the end of the previous phase, keyed at the playhead"
            onClick={() => p.commit(`Copy state from previous phase at ${p.fmt(p.T)}`, copyPreviousPhase(s, c, p.T))}>Copy previous phase</button>
        </div>
      </section>
      <section>
        <h4>Moments</h4>
        {s.moments.map((m, i) => (
          <div key={m.id} className="bp-row">
            <input className="time" defaultValue={m.t} aria-label="Time" onBlur={(e) => { const v = e.target.value.trim(); if (v !== m.t && timeOk(v)) set("Retime moment", "moments", s.moments.map((x, j) => (j === i ? { ...x, t: v } : x))); }} />
            <input defaultValue={m.text} aria-label="Text" onBlur={(e) => e.target.value.trim() && e.target.value !== m.text && set("Edit moment", "moments", s.moments.map((x, j) => (j === i ? { ...x, text: e.target.value.trim() } : x)))} />
            <input className="link" defaultValue={m.note ?? m.scenario ?? ""} placeholder="[[note]]" aria-label="Linked note" onBlur={(e) => { const v = e.target.value.trim(); if (v !== (m.note ?? "")) set("Link moment", "moments", s.moments.map((x, j) => (j === i ? (v ? { ...x, note: v } : (({ note: _n, ...r }) => r)(x)) : x))); }} />
            <button onClick={() => set("Remove moment", "moments", s.moments.filter((_, j) => j !== i))} aria-label="Remove moment">×</button>
          </div>
        ))}
        <p className="muted">Add moments with the Moment tool on the map, at the playhead.</p>
      </section>
      <section>
        <h4>Points of interest</h4>
        {s.pois.map((q, i) => (
          <div key={q.id} className="bp-row">
            <input defaultValue={q.name} aria-label="Name" onBlur={(e) => e.target.value !== q.name && set("Rename point", "pois", s.pois.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <button onClick={() => set("Remove point", "pois", s.pois.filter((_, j) => j !== i))} aria-label="Remove point">×</button>
          </div>
        ))}
      </section>
      <section>
        <h4>Arrows and camera</h4>
        {s.annotations.map((a, i) => (
          <div key={a.id} className="bp-row">
            <input defaultValue={a.label ?? ""} placeholder={a.kind} aria-label="Label" onBlur={(e) => e.target.value !== (a.label ?? "") && set("Label arrow", "annotations", s.annotations.map((x, j) => (j === i ? { ...x, label: e.target.value || undefined } : x)))} />
            <input className="time" defaultValue={a.from ?? ""} placeholder="from" aria-label="From" onBlur={(e) => { const v = e.target.value.trim(); if (v !== (a.from ?? "") && (!v || timeOk(v))) set("Retime arrow", "annotations", s.annotations.map((x, j) => (j === i ? { ...x, from: v || undefined } : x))); }} />
            <input className="time" defaultValue={a.to ?? ""} placeholder="to" aria-label="To" onBlur={(e) => { const v = e.target.value.trim(); if (v !== (a.to ?? "") && (!v || timeOk(v))) set("Retime arrow", "annotations", s.annotations.map((x, j) => (j === i ? { ...x, to: v || undefined } : x))); }} />
            <button onClick={() => set("Remove arrow", "annotations", s.annotations.filter((_, j) => j !== i))} aria-label="Remove arrow">×</button>
          </div>
        ))}
        <p className="muted">{s.camera.length} camera keyframe{s.camera.length === 1 ? "" : "s"}. Presentation mode follows them. {s.camera.length > 0 && <button className="linkish" onClick={() => set("Clear camera", "camera", [])}>Clear</button>}</p>
      </section>
      {void vault}
    </div>
  );
}
