/** The letters of a script, and a sheet to draw them on (LANGUAGES.md §7.2). */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  directionOf, DIRECTIONS, GLYPH_LINE, GLYPH_SHEET, GLYPH_TOP, glyphSvg, inventGlyphs, INVENTED, languageScripts, languagesIn, lettersMissing, lettersOf, lexicon, makeFont, mainSpelling, newScriptMutations, PLACES_IN_WORD, readFont, readSvg, scriptFile, scriptMutations, scriptsOf, strokePath, writeIn,
  type Direction, type Glyph, type GlyphSet, type Mutation, type P2, type PlaceInWord, type Stroke,
} from "@worldbuilder/core";
import { download } from "../battle/common.ts";
import { TextField } from "./fields.tsx";
import type { TabProps } from "./LanguageEditor.tsx";
import { ScriptText } from "./Script.tsx";

const SNAP = 25, HOLD = 26;
type Tool = "line" | "free" | "move";
const TOOLS: Record<Tool, [string, string]> = { line: ["Lines", "Click from point to point. Enter, a double click or a click on the last point ends the line."], free: ["Freehand", "Draw while holding the button down."], move: ["Change", "Drag points to move them. Click a line to choose it."] };

/** Fewer points along what a hand drew. */
const thin = (p: P2[]): P2[] => { const out = [p[0]]; for (const q of p.slice(1)) { const l = out[out.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 70) out.push(q); } const end = p[p.length - 1]; if (out.length > 1 && Math.hypot(end[0] - out[out.length - 1][0], end[1] - out[out.length - 1][1]) < 35) out.pop(); if (out[out.length - 1] !== end) out.push(end); return out; };

/** The sheet for one letter. */
function Sheet({ g, pen, onChange }: { g: Glyph; pen: number; onChange: (label: string, change: Partial<Glyph>) => void }) {
  const svg = useRef<SVGSVGElement>(null), [tool, setTool] = useState<Tool>("line"), [snap, setSnap] = useState(true), [now, setNow] = useState<P2[]>([]), [at, setAt] = useState<P2>(), [on, setOn] = useState<number>(), [move, setMove] = useState<{ s: number; p: number; to: P2 }>();
  const strokes = g.strokes ?? [], wide = Math.max(g.width, 300);
  useEffect(() => { setNow([]); setOn(undefined); setMove(undefined); }, [g.name, tool]);
  const point = (e: RPointerEvent, round = snap): P2 => { const m = svg.current!.getScreenCTM()!.inverse(), q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m), r = (n: number) => (round ? Math.round(n / SNAP) * SNAP : Math.round(n)); return [Math.max(-200, Math.min(4000, r(q.x))), Math.max(0, Math.min(GLYPH_SHEET, r(q.y)))]; };
  const add = (s: Stroke) => onChange("Draw a line", { strokes: [...strokes, s], width: Math.max(g.width, Math.max(...s.points.map((p) => p[0])) + 60) });
  const finish = (points: P2[]) => { setNow([]); if (points.length) add({ points }); };
  const change = (i: number, c: Partial<Stroke>) => onChange("Change a line", { strokes: strokes.map((s, k) => { if (k !== i) return s; const n = { ...s, ...c }; if (!n.smooth) delete n.smooth; if (!n.closed) delete n.closed; return n; }) });
  const drop = () => { if (on !== undefined) { onChange("Remove a line", { strokes: strokes.filter((_, k) => k !== on) }); setOn(undefined); } };
  const down = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    svg.current!.focus();
    const q = point(e);
    if (tool === "line") { const l = now[now.length - 1]; if (l && l[0] === q[0] && l[1] === q[1]) finish(now); else setNow([...now, q]); }
    else if (tool === "free") { svg.current!.setPointerCapture(e.pointerId); setNow([point(e, false)]); }
    else {
      const raw = point(e, false), near = strokes.flatMap((s, i) => s.points.map((p, k) => ({ i, k, d: Math.hypot(p[0] - raw[0], p[1] - raw[1]) - (i === on ? 8 : 0) }))).sort((a, b) => a.d - b.d)[0];
      if (near && near.d < HOLD * 1.6) { svg.current!.setPointerCapture(e.pointerId); setOn(near.i); setMove({ s: near.i, p: near.k, to: strokes[near.i].points[near.k] }); } else setOn(undefined);
    }
  };
  const moved = (e: RPointerEvent) => { const q = point(e); setAt(q); if (tool === "free" && now.length) setNow([...now, point(e, false)]); if (move) setMove({ ...move, to: q }); };
  const up = () => {
    if (tool === "free" && now.length) { const p = thin(now); setNow([]); add(p.length > 2 ? { points: p, smooth: true } : { points: p }); }
    if (move) { const was = strokes[move.s].points[move.p]; if (was[0] !== move.to[0] || was[1] !== move.to[1]) change(move.s, { points: strokes[move.s].points.map((p, k) => (k === move.p ? move.to : p)) }); setMove(undefined); }
  };
  const shown = move ? strokes.map((s, i) => (i === move.s ? { ...s, points: s.points.map((p, k) => (k === move.p ? move.to : p)) } : s)) : strokes, sel = on !== undefined ? strokes[on] : undefined;
  return (
    <div className="glyph-sheet">
      <div className="le-line">
        <div className="seg" role="group" aria-label="How to draw">{(Object.keys(TOOLS) as Tool[]).map((t) => <button key={t} className={tool === t ? "on" : ""} aria-pressed={tool === t} title={TOOLS[t][1]} onClick={() => setTool(t)} data-testid={`glyph-${t}`}>{TOOLS[t][0]}</button>)}</div>
        <label className="chk"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Keep to the grid</label>
        <button disabled={!strokes.length} onClick={() => onChange("Remove the last line", { strokes: strokes.slice(0, -1) })}>Remove last line</button>
      </div>
      <svg ref={svg} tabIndex={0} className={`glyph-draw ${tool}`} viewBox={`-60 0 ${wide + 120} ${GLYPH_SHEET}`} role="application" aria-label={`Draw ${g.name}`} data-testid="glyph-draw"
        onPointerDown={down} onPointerMove={moved} onPointerUp={up} onPointerCancel={() => { setMove(undefined); setNow([]); }} onPointerLeave={() => setAt(undefined)}
        onKeyDown={(e) => { if (e.key === "Enter" && now.length) finish(now); else if (e.key === "Escape" && now.length) { e.stopPropagation(); setNow([]); } else if (e.key === "Backspace" && now.length) setNow(now.slice(0, -1)); else if ((e.key === "Delete" || e.key === "Backspace") && sel) drop(); else return; e.preventDefault(); }}>
        <defs><pattern id="glyph-grid" width={SNAP * 2} height={SNAP * 2} patternUnits="userSpaceOnUse"><circle cx={0} cy={0} r={2.5} fill="currentColor" opacity={0.35} /></pattern></defs>
        <rect x={-60} width={wide + 120} height={GLYPH_SHEET} fill="url(#glyph-grid)" />
        {[[GLYPH_TOP, 0.35], [450, 0.2], [GLYPH_LINE, 0.8]].map(([y, o]) => <line key={y} x1={-60} x2={wide + 60} y1={y} y2={y} stroke="var(--accent)" strokeWidth={3} opacity={o} />)}
        {[0, g.width].map((x, i) => <line key={i} x1={x} x2={x} y1={0} y2={GLYPH_SHEET} stroke="var(--accent)" strokeWidth={3} strokeDasharray="14 14" opacity={0.6} />)}
        <g dangerouslySetInnerHTML={{ __html: glyphSvg({ ...g, strokes: shown }, pen) }} pointerEvents="none" />
        {tool === "move" && shown.map((s, i) => <g key={i}><path d={strokePath(s)} fill="none" stroke="transparent" strokeWidth={Math.max(pen, 60)} onPointerDown={() => setTimeout(() => setOn(i))} />{s.points.map((p, k) => <circle key={k} cx={p[0]} cy={p[1]} r={HOLD / 1.6} className={"glyph-dot" + (on === i ? " on" : "")} pointerEvents="none" />)}</g>)}
        {now.length > 0 && <path d={strokePath({ points: tool === "line" && at ? [...now, at] : now })} fill="none" stroke="var(--accent)" strokeWidth={pen} strokeLinecap="round" strokeLinejoin="round" opacity={0.7} pointerEvents="none" />}
        {tool === "line" && at && <circle cx={at[0]} cy={at[1]} r={pen / 2} fill="var(--accent)" opacity={0.5} pointerEvents="none" />}
      </svg>
      {sel ? <div className="le-line" data-testid="glyph-stroke"><label className="chk"><input type="checkbox" checked={!!sel.smooth} disabled={sel.points.length < 3} onChange={(e) => change(on!, { smooth: e.target.checked || undefined })} /> Curved</label><label className="chk"><input type="checkbox" checked={!!sel.closed} disabled={sel.points.length < 3} onChange={(e) => change(on!, { closed: e.target.checked || undefined })} /> Closed</label><button onClick={drop}>Remove line</button></div>
        : <div className="muted small">{TOOLS[tool][1]}</div>}
    </div>
  );
}

const pickFile = (accept: string, done: (f: File) => void) => { const i = document.createElement("input"); i.type = "file"; i.accept = accept; i.onchange = () => { const f = i.files?.[0]; if (f) done(f); }; i.click(); };

export function Scripts(p: TabProps) {
  const { vault, version, path, title } = p, all = useMemo(() => scriptsOf(vault), [vault, version]), own = useMemo(() => languageScripts(vault, path, p.cursor), [vault, version, path, p.cursor]);
  const script = [p.script, own[0]].find((s) => s && all.some((n) => n.path === s)), [making, setMaking] = useState(false), [name, setName] = useState(""), [style, setStyle] = useState<keyof typeof INVENTED | "empty">("angular");
  const letters = useMemo(() => lettersOf(vault, path), [vault, version, path]), link = own.includes(script ?? "") || !script;
  const make = () => {
    const list = letters.length ? letters : [..."abcdefghijklmnopqrstuvwxyz"], glyphs: Glyph[] = style === "empty" ? list.map((x) => ({ name: x, writes: [x], width: 600 })) : inventGlyphs(list, style, Math.random), { path: at, ms } = newScriptMutations(vault, path, name.trim() || `${title} script`, { pen: style === "round" ? 55 : 70, space: 400, glyphs });
    void p.run(`New script for ${title}`, ms).then((ok) => { if (ok) { setMaking(false); setName(""); p.onScript(at); } });
  };
  const uses = script ? languagesIn(vault, script) : [];
  return (
    <div data-testid="le-scripts">
      <div className="le-line">
        {all.length > 0 && <select value={script ?? ""} aria-label="Script" onChange={(e) => p.onScript(e.target.value)} data-testid="script-pick">{!script && <option value="">Choose a script…</option>}{all.map((n) => <option key={n.path} value={n.path}>{n.title}{own.includes(n.path) ? ` (${title})` : ""}</option>)}</select>}
        {!link && script && <button onClick={() => void p.run(`${title} is written in ${vault.get(script)!.title}`, [{ kind: "setProperty", path, key: "scripts", value: [...own.map((s) => `[[${vault.get(s)!.title}]]`), `[[${vault.get(script)!.title}]]`] }])} data-testid="script-use">Write {title} in it</button>}
        {script && <button onClick={() => p.onOpen(script)}>Open its note</button>}
        <button onClick={() => setMaking(!making)} aria-expanded={making} data-testid="script-new">New script…</button>
        {uses.length > 0 && <span className="muted">Used by {uses.map((l) => vault.get(l)?.title).join(", ")}</span>}
      </div>
      {(making || !all.length) && <div className="le-line script-make" data-testid="script-make">
        <input value={name} placeholder={`${title} script`} aria-label="Name of the script" onChange={(e) => setName(e.target.value)} />
        <select value={style} aria-label="Letters to start from" onChange={(e) => setStyle(e.target.value as typeof style)} data-testid="script-style">{(Object.keys(INVENTED) as (keyof typeof INVENTED)[]).map((k) => <option key={k} value={k}>Made-up letters, {INVENTED[k]}</option>)}<option value="empty">Empty sheets</option></select>
        <button className="primary" onClick={make} data-testid="script-make-go">Make it</button>
        <span className="muted">{letters.length ? `A letter for each of ${letters.join(" ")}` : "A letter for each of a to z"}</span>
      </div>}
      {script && <Letters key={script} p={p} script={script} />}
    </div>
  );
}

function Letters({ p, script }: { p: TabProps; script: string }) {
  const { vault, version, path, title } = p, f = useMemo(() => scriptFile(vault, script), [vault, version, script]), { set } = f, note = vault.get(script)!, dir = directionOf(vault, script);
  const [pick, setPick] = useState<string>(), [text, setText] = useState(""), [said, setSaid] = useState(""), [adding, setAdding] = useState("");
  const g = set.glyphs.find((x) => x.name === pick) ?? set.glyphs[0], missing = useMemo(() => lettersMissing(vault, path, script), [vault, version, path, script]);
  const sample = useMemo(() => text.trim() || lexicon(vault, path).filter((w) => w.entry.pos !== "aff" && !/\s/.test(w.entry.form)).slice(0, 7).map((w) => w.entry.form).join(" "), [vault, version, path, text]), written = useMemo(() => writeIn(vault, path, script, sample), [vault, version, path, script, sample]);
  const run = (label: string, change: Partial<GlyphSet>, also: Mutation[] = []) => { const ms = scriptMutations(vault, script, change); if (typeof ms === "string") { setSaid(ms); return Promise.resolve(false); } setSaid(""); return p.run(`${label} (${note.title})`, [...ms, ...also]); };
  const put = (label: string, change: Partial<Glyph>) => { if (g) void run(`${label}: ${g.name}`, { glyphs: set.glyphs.map((x) => { if (x !== g) return x; const n = { ...x, ...change }; for (const k of ["where", "over", "fill"] as const) if (!n[k]) delete n[k]; return n; }) }); };
  const free = (n: string) => { let x = n.replace(/\s+/g, "-"), i = 2; while (set.glyphs.some((y) => y.name === x)) x = `${n}-${i++}`; return x; };
  const add = (list: string[]) => { const names: string[] = [], made = list.map((w): Glyph => { const name = names.includes(free(w)) ? `${free(w)}-b` : free(w); names.push(name); return { name, writes: [w], width: 600 }; }); if (made.length) void run(made.length === 1 ? `Add ${made[0].name}` : `Add ${made.length} letters`, { glyphs: [...set.glyphs, ...made] }).then((ok) => ok && setPick(made[0].name)); };
  const fromSvg = () => pickFile(".svg,image/svg+xml", (file) => void file.text().then((t) => { const r = readSvg(t, { top: GLYPH_TOP, bottom: GLYPH_LINE, side: 60 }); if (typeof r === "string") setSaid(r); else put("Drawing from a file", { strokes: r.strokes, fill: r.fill, width: r.width }); }));
  const fromFont = () => pickFile(".ttf,.otf,.ttc", (file) => void file.arrayBuffer().then((b) => {
    const r = readFont(new Uint8Array(b));
    if (typeof r === "string") { setSaid(r); return; }
    let n = 0;
    const glyphs = set.glyphs.map((x) => { const one = x.writes.find((w) => [...w].length === 1), l = one && r.letter(one); if (!l || !l.fill) return x; n++; const { strokes: _s, ...rest } = x; return { ...rest, ...l }; });
    if (n) void run(`${n} letters from ${r.family || file.name}`, { glyphs }).then((ok) => ok && setSaid(`${n} letters taken from ${r.family || file.name}. Whether you may share a font's letters depends on its licence.`)); else setSaid("The font has none of these letters");
  }));
  const o = p.sounds.orthographies.find((x) => x.script?.includes(note.title)), rules = () => { const ph = p.sounds.phonology!, main = mainSpelling(ph, p.sounds.orthographies), id = `script-${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`; void p.save(`How ${title} is written in ${note.title}`, { orthographies: [...(p.sounds.orthographies.length ? p.sounds.orthographies : [{ ...main, id: "latin", label: "Latin letters", default: true }]), { id, label: note.title, script: `[[${note.title}]]`, rules: main.rules }] }).then((ok) => ok && p.onScript(undefined)); };
  const mine = !p.sounds.from.orthographies || p.sounds.from.orthographies === path;
  return (
    <>
      {f.errors.map((e) => <div key={e} className="le-issue">{e}</div>)}
      {said && <div className="le-issue" role="status" data-testid="script-said">{said}</div>}
      <div className="le-line"><input className="grow" value={text} placeholder={`Try it: words of ${title}`} aria-label="Words to write" onChange={(e) => setText(e.target.value)} data-testid="script-try" /></div>
      <div className="script-sample"><ScriptText set={set} written={written} direction={dir} size={38} length={dir === "ttb" ? 220 : 620} label={sample} testid="script-sample" /></div>
      {missing.length > 0 && <div className="le-line" data-testid="script-missing"><span className="le-issue">No letter yet for {missing.slice(0, 14).map((m) => m.text).join(", ")}{missing.length > 14 ? "…" : ""}, which {title}'s words need.</span><button onClick={() => add(missing.map((m) => m.text))}>Add {missing.length === 1 ? "it" : "them"}</button></div>}
      <div className="le-cols script-cols">
        <div>
          <div className="glyph-list" role="listbox" aria-label="Letters">{set.glyphs.map((x) => <button key={x.name} role="option" aria-selected={x === g} className={x === g ? "on" : ""} title={x.writes.join(", ")} onClick={() => setPick(x.name)} data-testid={`glyph-${x.name}`}>{x.strokes?.length || x.fill ? <svg viewBox={`-40 0 ${Math.max(x.width, 200) + 80} ${GLYPH_SHEET}`} dangerouslySetInnerHTML={{ __html: glyphSvg(x, set.pen) }} /> : <span className="muted">?</span>}<small>{x.writes.join(" ") === " " ? "space" : x.writes.join(" ") || x.name}</small></button>)}</div>
          <form className="le-line" onSubmit={(e) => { e.preventDefault(); add(adding.split(/\s+/).filter(Boolean)); setAdding(""); }}><input value={adding} placeholder="th ng ka" aria-label="Letters to add" onChange={(e) => setAdding(e.target.value)} data-testid="glyph-add" /><button disabled={!adding.trim()}>Add letters</button></form>
          <h4>All letters</h4>
          <div className="le-form">
            <label><span>Direction</span><select value={dir} onChange={(e) => void p.run(`Direction of ${note.title}`, [{ kind: "setProperty", path: script, key: "direction", value: e.target.value }])} data-testid="script-direction">{(Object.keys(DIRECTIONS) as Direction[]).map((d) => <option key={d} value={d}>{DIRECTIONS[d]}</option>)}</select></label>
            <label><span>Pen</span><input key={`pen${set.pen}`} type="number" min={5} max={300} step={5} defaultValue={set.pen} onBlur={(e) => { const v = Number(e.target.value); if (v && v !== set.pen) void run("Pen", { pen: Math.max(5, Math.min(300, v)) }); }} /></label>
            <label><span>Between words</span><input key={`space${set.space}`} type="number" min={0} max={2000} step={50} defaultValue={set.space} onBlur={(e) => { const v = Number(e.target.value); if (v !== set.space && v >= 0) void run("Room between words", { space: Math.min(2000, v) }); }} /></label>
          </div>
          <div className="le-line"><button onClick={fromFont} title="Shapes for these letters out of a .ttf file" data-testid="script-from-font">Take shapes from a font…</button><button disabled={!set.glyphs.length} onClick={() => download(`${note.title}.ttf`, new Blob([makeFont(set, note.title) as BlobPart], { type: "font/ttf" }))} title="To type with it in other programs" data-testid="script-font">Download as font</button></div>
          {p.sounds.phonology && (o ? <p className="muted small">Words go into it by the rules “{o.label ?? o.id}” under Spelling.</p> : <p className="muted small">Words go into it letter by letter, as {title} is spelled. <button className="linkish" disabled={!mine} title={mine ? undefined : "Its spelling comes from the language before it. Change that under Spelling first"} onClick={rules} data-testid="script-rules">Give it rules of its own</button>, to write by sound.</p>)}
        </div>
        {g && <div>
          <h4>{g.name}</h4>
          <Sheet g={g} pen={set.pen} onChange={put} />
          <div className="le-form">
            <label><span>Writes</span><TextField label="What it writes" value={g.writes.map((w) => (w === " " ? "space" : w)).join(" ")} placeholder="a, or th, or ka" onSave={(v) => put("What it writes", { writes: v.split(/[\s,]+/).filter(Boolean).map((w) => (w === "space" ? " " : w.normalize("NFC"))) })} data-testid="glyph-writes" /></label>
            <label><span>Width</span><input key={`${g.name}${g.width}`} type="number" min={0} max={4000} step={25} defaultValue={g.width} onBlur={(e) => { const v = Number(e.target.value); if (v !== g.width && v >= 0) put("Width", { width: Math.min(4000, v) }); }} /></label>
            <label><span>Used</span><select value={g.over ? "over" : g.where ?? ""} onChange={(e) => put("Where it is used", { over: e.target.value === "over" || undefined, where: e.target.value in PLACES_IN_WORD ? (e.target.value as PlaceInWord) : undefined })} data-testid="glyph-where"><option value="">anywhere</option>{(Object.keys(PLACES_IN_WORD) as PlaceInWord[]).map((w) => <option key={w} value={w}>{PLACES_IN_WORD[w]}</option>)}<option value="over">as a mark on the letter before</option></select></label>
          </div>
          <div className="le-line"><button onClick={fromSvg} data-testid="glyph-svg">Drawing from an SVG file…</button><button onClick={() => put("Empty the sheet", { strokes: undefined, fill: undefined })} disabled={!g.strokes?.length && !g.fill}>Empty the sheet</button><button className="danger" onClick={() => void run(`Remove ${g.name}`, { glyphs: set.glyphs.filter((x) => x !== g) })}>Remove letter</button></div>
        </div>}
      </div>
    </>
  );
}
