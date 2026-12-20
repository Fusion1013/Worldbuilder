import { useState, type ReactElement } from "react";
import { formatArea, multiArea, shareText, type Mutation, type NoteRecord } from "@worldbuilder/core";
import { applyOp, applySplit, applySubdivide, layerOthers, opResult, OP_LABELS, PART_COLORS, subdivideParts } from "./structtools.ts";
import { versionFiles } from "./topo.ts";
import { editDateText, resolvePending, versionText } from "./write.ts";
import type { ToolCtx } from "./tool.ts";

const units = (c: ToolCtx) => c.vault.spaceDef(c.space).units ?? "";

/** "Also in other versions" and the onion skin, for tools that edit one feature's points. */
export function TimeToggles({ c, path }: { c: ToolCtx; path: string | null | undefined }) {
  const n = path ? c.vault.get(path) : undefined;
  const many = n ? versionFiles(c, n).length > 1 : false;
  if (!many) return null;
  return (
    <>
      <label className="chk" title="Make the same change in every other version of this feature that has the same points (a coast both versions follow)">
        <input type="checkbox" data-testid="other-versions" checked={c.session.otherVersions} onChange={(e) => { c.session.otherVersions = e.target.checked; c.refresh(); }} /> Also in other versions
      </label>
      <label className="chk" title="Show the previous version as a ghost, with what this one gains (green) and loses (red)">
        <input type="checkbox" data-testid="onion" checked={c.session.onion} onChange={(e) => { c.session.onion = e.target.checked; c.refresh(); }} /> Onion skin
      </label>
    </>
  );
}

/** Knife: what each part of the split becomes. */
export function SplitOptions({ c }: { c: ToolCtx }) {
  const sp = c.session.split;
  if (!sp) return <span className="muted">Knife: draw a line across a feature to split it</span>;
  const n = c.vault.get(sp.path);
  const others = layerOthers(c, sp.path);
  const upd = () => c.refresh();
  return (
    <div className="split-parts" data-testid="split-parts">
      <span>Split <b>{n?.title}</b>:</span>
      {sp.parts.map((p, i) => (
        <span key={i} className="split-part">
          <span className="dot" style={{ background: PART_COLORS[i % PART_COLORS.length] }} />{i + 1} · {formatArea(multiArea(p.polys), units(c))}
          <select value={p.to === "existing" ? `x:${p.target}` : p.to} aria-label={`Part ${i + 1}`} data-testid={`split-to-${i}`}
            onChange={(e) => { const v = e.target.value; if (v.startsWith("x:")) { p.to = "existing"; p.target = v.slice(2); } else p.to = v as "keep" | "new"; upd(); }}>
            <option value="keep">Keep in {n?.title}</option>
            <option value="new">New note</option>
            {others.length > 0 && <optgroup label="Give to">{others.map((o) => <option key={o.path} value={`x:${o.path}`}>{o.title}</option>)}</optgroup>}
          </select>
          {p.to === "new" && <input className="narrow" value={p.name} aria-label={`Name of part ${i + 1}`} onChange={(e) => { p.name = e.target.value; upd(); }} />}
        </span>
      ))}
      <button className="primary" data-testid="split-apply" onClick={() => void applySplit(c)}>Apply</button>
      <button onClick={() => { c.session.split = null; upd(); }}>Cancel</button>
    </div>
  );
}

export function SubdivideOptions({ c }: { c: ToolCtx }) {
  const t = c.tool;
  if (t.kind !== "subdivide") return null;
  const n = c.vault.get(t.path);
  const parts = subdivideParts(c).filter((p) => p.length);
  return (
    <>
      <span>Subdivide <b>{n?.title}</b>: {c.session.seeds.length} seed{c.session.seeds.length === 1 ? "" : "s"}</span>
      <span className="muted">Each part becomes a note <i>part of</i> {n?.title}</span>
      <button className="primary" disabled={parts.length < 2} data-testid="subdivide-apply" onClick={() => void applySubdivide(c)}>Create {parts.length >= 2 ? parts.length : ""} parts</button>
      <button onClick={() => { c.session.seeds = []; c.setTool({ kind: "select" }); }}>Cancel</button>
    </>
  );
}

/** Options and Apply for an operation started from the Selection card. */
export function ShapeOpOptions({ c }: { c: ToolCtx }) {
  const t = c.tool;
  if (t.kind !== "shape-op") return null;
  const n = c.vault.get(t.path);
  const o = c.session.op;
  const r = opResult(c);
  const set = (k: keyof typeof o, v: never) => { (o as Record<string, unknown>)[k] = v; c.refresh(); };
  const s = n ? c.vault.shapeAt(n, c.editCursor)?.shape : undefined;
  return (
    <>
      <span>{OP_LABELS[t.op]}: <b>{n?.title}</b></span>
      {(t.op === "smooth" || t.op === "simplify" || t.op === "roughen") && (
        <label className="opt">Strength <input type="range" min={1} max={6} value={o.strength} data-testid="op-strength" onChange={(e) => set("strength", Number(e.target.value) as never)} /></label>
      )}
      {t.op === "offset" && <label className="opt">By <input className="narrow" value={o.distance} placeholder={`± ${units(c) || "units"}`} data-testid="op-distance" onChange={(e) => set("distance", e.target.value as never)} /></label>}
      {t.op === "merge" && (
        <>
          <select value={o.mergeWith} data-testid="op-merge-with" aria-label="Merge which feature" onChange={(e) => set("mergeWith", e.target.value as never)}>
            <option value="">Merge which…</option>
            {layerOthers(c, t.path).map((x) => <option key={x.path} value={x.path}>{x.title}</option>)}
          </select>
          <select value={o.mergeKeep} aria-label="What happens to it" onChange={(e) => set("mergeKeep", e.target.value as never)}>
            <option value="drop">It keeps its note, loses its shape</option>
            <option value="part-of">It becomes part of {n?.title}</option>
          </select>
        </>
      )}
      {t.op === "convert" && s?.kind === "line" && (
        <>
          <select value={o.convertTo} aria-label="Into" onChange={(e) => set("convertTo", e.target.value as never)}>
            <option value="area">Area of a width</option>
            <option value="outline">Close the line</option>
          </select>
          {o.convertTo === "area" && <label className="opt">Width <input className="narrow" value={o.width} placeholder={units(c)} onChange={(e) => set("width", e.target.value as never)} /></label>}
        </>
      )}
      <span className={r?.error ? "error-text" : "muted"} data-testid="op-text">{r?.error ?? r?.text}</span>
      <button className="primary" disabled={!r || !!r.error} data-testid="op-apply" onClick={() => void applyOp(c)}>Apply</button>
      <button onClick={() => { c.session.opPreview = null; c.setTool({ kind: "select" }); }}>Cancel</button>
    </>
  );
}

/**
 * Notices under the options bar: the version choice an edit waits for, the offer to link new
 * versions to an event, region fixes for places an edit moved, and issues the last edit made.
 */
export function EditNotices({ c, onChecks }: { c: ToolCtx; onChecks: () => void }) {
  const s = c.session;
  const out: ReactElement[] = [];
  if (s.pending) {
    const ns = s.pending.need.map((p) => c.vault.get(p)).filter(Boolean) as NoteRecord[];
    const one = ns.length === 1;
    out.push(
      <div key="v" className="notice ask" data-testid="version-choice">
        <span>This edit changes {ns.map((n) => n.title).join(" and ")}{one ? `: change ${versionText(c, ns[0])}` : ": change the versions in force"}, or start a new version from <b>{editDateText(c)}</b>?</span>
        <button data-testid="version-change" onClick={() => void resolvePending(c, "change")}>Change {one ? versionText(c, ns[0]).replace(/^the /, "the ") : "them"}</button>
        <button className="primary" data-testid="version-new" onClick={() => void resolvePending(c, "new")}>New version from {editDateText(c)}</button>
        <button className="icon" aria-label="Cancel the edit" title="Cancel the edit" onClick={() => { s.pending = null; c.refresh(); }}>×</button>
      </div>,
    );
  }
  if (s.eventOffer) out.push(<EventOffer key="e" c={c} />);
  if (s.regionOffer) {
    const items = s.regionOffer.items;
    const title = (p: string) => c.vault.get(p)?.title ?? p;
    const setAll = (xs: typeof items) => {
      const ms: Mutation[] = xs.map((i) => ({ kind: "setProperty", path: i.path, key: i.key, value: `[[${title(i.region)}]]` }));
      void c.run(xs.length === 1 ? `Set ${xs[0].key} of ${title(xs[0].path)} to ${title(xs[0].region)}` : `Set the region of ${xs.length} places`, ms).then((ok) => { if (ok) { s.regionOffer = null; c.refresh(); } });
    };
    out.push(
      <div key="r" className="notice" data-testid="region-offer">
        <span>{items.length === 1 ? <><b>{title(items[0].path)}</b> is now inside <b>{title(items[0].region)}</b>: set its <code>{items[0].key}</code>?</> : <>{items.length} places are now inside another region: {items.map((i) => `${title(i.path)} → ${title(i.region)}`).join(", ")}</>}</span>
        <button className="primary" data-testid="region-set" onClick={() => setAll(items)}>Set{items.length > 1 ? " all" : ""}</button>
        <button onClick={() => { s.regionOffer = null; c.refresh(); }}>Ignore</button>
      </div>,
    );
  }
  if (s.envToast) out.push(<EnvToast key="env" c={c} />);
  if (s.liveIssues.length) {
    out.push(
      <div key="i" className="notice warn" data-testid="live-issues">
        <span>⚠ {s.liveIssues[0].text}{s.liveIssues.length > 1 ? ` (and ${s.liveIssues.length - 1} more)` : ""}</span>
        <button onClick={onChecks}>Checks</button>
        <button className="icon" aria-label="Dismiss" onClick={() => { s.liveIssues = []; c.refresh(); }}>×</button>
      </div>,
    );
  }
  return out.length ? <div className="edit-notices">{out}</div> : null;
}

/** Border changes as events (§8.2): link the new versions to an event's `affects`. */
function EventOffer({ c }: { c: ToolCtx }) {
  const s = c.session;
  const offer = s.eventOffer!;
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const types = c.vault.schemas.types().filter((t) => c.vault.schemas.field(t, "affects"));
  const events = [...c.vault.notes.values()].filter((n) => types.includes(n.type)).sort((a, b) => a.title.localeCompare(b.title));
  const titles = offer.paths.map((p) => c.vault.get(p)?.title ?? p);
  const links = titles.map((t) => `[[${t}]]`);
  const close = () => { s.eventOffer = null; c.refresh(); };
  const link = async () => {
    const e = c.vault.get(pick);
    if (!e) return;
    const cur = e.data.affects;
    const list = (Array.isArray(cur) ? cur : cur ? [cur] : []).map(String);
    const next = [...list, ...links.filter((l) => !list.some((x) => x.replace(/\s/g, "") === l.replace(/\s/g, "")))];
    if (await c.run(`Link the border change to ${e.title}`, [{ kind: "setProperty", path: e.path, key: "affects", value: next }])) close();
  };
  const create = async () => {
    const clean = name.trim();
    if (!clean) return;
    const type = types.includes("treaty") ? "treaty" : types[0] ?? "event";
    const path = `History/${clean}.md`;
    if (c.vault.get(path)) { c.status(`${path} already exists`, "error"); return; }
    const first = c.editCursor === null ? "" : c.vault.calendars.fc(Math.floor(c.editCursor), "day");
    const text = `---\ntype: ${type}\nfc-date: ${JSON.stringify(first)}\naffects: [${links.map((l) => JSON.stringify(l)).join(", ")}]\n---\n# ${clean}\n`;
    if (await c.run(`New event ${clean} (changes ${titles.join(", ")})`, [{ kind: "create", path, text }])) close();
  };
  return (
    <div className="notice" data-testid="event-offer">
      <span>New border{offer.paths.length > 1 ? "s" : ""} for {titles.join(" and ")} from {offer.date}. Link to an event?</span>
      <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Event" data-testid="event-pick">
        <option value="">Choose an event…</option>
        {events.map((e) => <option key={e.path} value={e.path}>{e.title}</option>)}
      </select>
      <button disabled={!pick} onClick={() => void link()} data-testid="event-link">Link</button>
      <span className="muted">or</span>
      <input className="narrow" placeholder="New event name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void create(); }} />
      <button disabled={!name.trim()} onClick={() => void create()}>Create</button>
      <button className="icon" aria-label="Not now" title="Not now" onClick={close}>×</button>
    </div>
  );
}


/**
 * The knock-on toast (MAP-EDITOR.md §8.7): "Emberwood −320 km²: Emberleaf range −12 %, 1 place moved
 * from tropical-jungle to forest". Click it for the details.
 */
function EnvToast({ c }: { c: ToolCtx }) {
  const t = c.session.envToast!;
  const units = c.vault.spaceDef(c.space).units ?? "";
  const title = (p: string) => c.vault.get(p)?.title ?? p;
  const feats = t.k.features.map((f) => `${title(f.path)} ${f.after >= f.before ? "+" : "−"}${formatArea(Math.abs(f.after - f.before), units)}`);
  const ranges = t.k.ranges.map((r) => `${title(r.path)} range ${shareText(r.before, r.after)}`);
  const moved = new Map<string, number>();
  for (const p of t.k.places) { const k = `${p.before || "none"} to ${p.after || "none"}`; moved.set(k, (moved.get(k) ?? 0) + 1); }
  const placeText = [...moved].map(([k, n]) => `${n} place${n === 1 ? "" : "s"} moved from ${k}`);
  const summary = [...ranges.slice(0, 3), ...(ranges.length > 3 ? [`${ranges.length - 3} more ranges`] : []), ...placeText].join(", ");
  return (
    <div className={"notice env-toast" + (t.open ? " open" : "")} data-testid="env-toast">
      <button className="link" aria-expanded={t.open} title="What this edit changed elsewhere (click for the details)" onClick={() => { t.open = !t.open; c.refresh(); }}>
        🌿 {feats.join(", ")}{feats.length ? ": " : ""}{summary}
      </button>
      <button className="icon" aria-label="Dismiss" onClick={() => { c.session.envToast = null; c.refresh(); }}>×</button>
      {t.open && (
        <div className="env-details" data-testid="env-details">
          {t.k.ranges.map((r) => (
            <div key={r.path} className="env-row"><b>{title(r.path)}</b><span>{formatArea(r.before, units)} → {formatArea(r.after, units)}</span><span className={r.after < r.before ? "down" : "up"}>{shareText(r.before, r.after)}</span></div>
          ))}
          {t.k.places.map((p) => (
            <div key={p.path + p.attr} className="env-row"><b>{title(p.path)}</b><span>{p.attr}: {p.before || "none"} → {p.after || "none"}</span></div>
          ))}
          <div className="muted small">Measured at the edit date in {Math.round(t.ms)} ms.</div>
        </div>
      )}
    </div>
  );
}
