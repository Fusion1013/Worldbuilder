/**
 * Inputs for the properties form, one per kind of value (UX-REVIEW.md §4.1): a link picker with
 * completion, link chips, numbers, dates with a picker in the note's calendar, coordinates,
 * images, tag and list chips, and text that grows to several lines. Each one keeps a draft while
 * the user types and commits on Enter or blur; Esc puts the saved value back.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { linkCompletions, nextInPattern, parseRecurring, vaultTags, type Calendar, type CalDate, type Cursor, type Precision, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { LinkedText } from "./LinkedText.tsx";
import { useOutsideClose } from "./FilterBar.tsx";

export const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim() : "");
export const asLink = (s: string) => { const t = s.trim(); return !t ? "" : /^\[\[.*\]\]$/.test(t) ? t : `[[${t}]]`; };

const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") e.currentTarget.blur(); };

/**
 * A draft that follows the saved text until the user changes it. `cancel` puts the saved text
 * back and leaves the box without saving: the blur it causes would otherwise still see the old
 * draft (the state update hasn't rendered yet), so blur handlers check `cancelled()` first.
 */
function useDraft(shown: string) {
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const skip = useRef(false);
  const cancel = (el: HTMLElement) => { skip.current = true; setDraft(shown); el.blur(); };
  const cancelled = () => { const s = skip.current; skip.current = false; return s; };
  return [draft, setDraft, cancel, cancelled] as const;
}

// ---------- links ----------

/** Notes whose type fits a link field's `target`, ranked for the typed text. */
function linkHits(vault: Vault, q: string, from: string, target?: string[]) {
  const fits = (type: string) => !target?.length || target.some((t) => vault.schemas.isA(type, t));
  return linkCompletions(vault, q, { from }, 200).filter((h) => fits(h.note.type)).slice(0, 8);
}

/**
 * A text box that offers notes as you type: arrows to move, Enter or Tab to pick, Esc to close.
 * `onPick` gets the link target (the shortest text that resolves); typed text that matches no
 * note is passed as it is on Enter.
 */
export function LinkPicker({ vault, from, target, value, placeholder, disabled, label, className, onPick, onCancel, autoFocus, keepOnPick }: {
  vault: Vault; from: string; target?: string[]; value: string; placeholder?: string; disabled?: boolean; label: string; className?: string;
  onPick: (target: string) => void; onCancel?: () => void; autoFocus?: boolean;
  /** Clear the box after a pick (adding to a list) instead of showing the pick. */
  keepOnPick?: boolean;
}) {
  const [draft, setDraft, cancel, cancelled] = useDraft(value);
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const hits = useMemo(() => (open ? linkHits(vault, draft, from, target) : []), [open, vault, draft, from, target]);
  useEffect(() => setI(0), [draft]);
  const pick = (t: string) => { setOpen(false); if (keepOnPick) setDraft(""); else setDraft(t); onPick(t); };
  const commitTyped = () => { const t = draft.trim(); if (t !== value) { if (keepOnPick) { if (t) pick(t); } else onPick(t); } };
  return (
    <div className={"link-picker" + (className ? " " + className : "")}>
      <input value={draft} disabled={disabled} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} spellCheck={false}
        role="combobox" aria-expanded={open && hits.length > 0} aria-autocomplete="list"
        onChange={(e) => { setDraft(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); if (!cancelled()) commitTyped(); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && hits.length) { e.preventDefault(); setOpen(true); setI((x) => Math.min(x + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp" && hits.length) { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
          else if ((e.key === "Enter" || e.key === "Tab") && open && hits[i] && draft.trim()) { e.preventDefault(); pick(hits[i].target); }
          else if (e.key === "Enter") { e.preventDefault(); commitTyped(); setOpen(false); }
          else if (e.key === "Escape") { e.stopPropagation(); if (open && hits.length) setOpen(false); else { onCancel?.(); cancel(e.currentTarget); } }
        }} />
      {open && hits.length > 0 && (
        <div className="pick-menu" role="listbox">
          {hits.map((h, j) => (
            <button key={h.note.path} role="option" aria-selected={j === i} className={j === i ? "on" : ""} tabIndex={-1}
              onMouseDown={(e) => { e.preventDefault(); pick(h.target); }} onMouseEnter={() => setI(j)}>
              <span className="dot" style={{ background: colorOf(vault, h.note.type) }} />
              <span className="pm-title">{h.note.title}</span>
              {h.viaAlias && <span className="muted"> {h.matched}</span>}
              <span className="pm-type">{h.note.type}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One link: a picker with the linked note's type dot, an open button, and a warning when it leads nowhere. */
export function LinkInput({ vault, from, k, value, target, disabled, placeholder, onSet, onOpen, onCreate }: {
  vault: Vault; from: string; k: string; value: unknown; target?: string[]; disabled?: boolean; placeholder?: string;
  onSet: (v: unknown) => void; onOpen?: (path: string) => void; /** Make the note a broken link leads to. */ onCreate?: (target: string) => void;
}) {
  const name = linkName(value);
  const path = name ? vault.resolve(name) : undefined;
  const n = path ? vault.get(path) : undefined;
  return (
    <div className={"link-input" + (name && !n ? " unresolved" : "")}>
      <span className="dot" style={{ background: n ? colorOf(vault, n.type) : "transparent" }} title={n ? n.type : name ? "No note with this name" : undefined} />
      <LinkPicker vault={vault} from={from} target={target} value={name} disabled={disabled} label={k} placeholder={placeholder}
        onPick={(t) => onSet(t ? asLink(t) : null)} />
      {n && onOpen && <button className="icon open" title={`Open ${n.title}`} onClick={() => onOpen(n.path)}>↗</button>}
      {name && !n && !disabled && onCreate && <button className="icon open" title={`Create a note called "${name}"`} onClick={() => onCreate(name)} data-testid="create-missing">+</button>}
    </div>
  );
}

/** Several links as chips (click one to open it), with a picker to add another. */
export function LinkChips({ vault, from, k, value, target, disabled, onSet, onDelete, onOpen, onCreate }: {
  vault: Vault; from: string; k: string; value: unknown; target?: string[]; disabled?: boolean;
  onSet: (v: unknown) => void; onDelete: () => void; onOpen?: (path: string) => void; onCreate?: (target: string) => void;
}) {
  const list = (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(String);
  return (
    <div className="link-chips">
      {list.map((l, i) => {
        const p = vault.resolve(linkName(l));
        const n = p ? vault.get(p) : undefined;
        return (
          <span key={i} className={"link-chip" + (n ? "" : " unresolved")} title={n ? `${n.title} (${n.type})` : "No note with this name"}>
            <span className="dot" style={{ background: n ? colorOf(vault, n.type) : "transparent" }} />
            {n && onOpen ? <button className="chip-open" onClick={() => onOpen(n.path)}>{linkName(l)}</button>
              : !disabled && onCreate ? <button className="chip-open" title={`There's no note called "${linkName(l)}" yet. Click to create it.`} onClick={() => onCreate(linkName(l))} data-testid="create-missing">{linkName(l)}</button>
              : <span>{linkName(l)}</span>}
            {!disabled && <button className="x" title="Remove" aria-label={`Remove ${linkName(l)}`} onClick={() => { const next = list.filter((_, j) => j !== i); next.length ? onSet(next) : onDelete(); }}>×</button>}
          </span>
        );
      })}
      {!disabled && <LinkPicker vault={vault} from={from} target={target} value="" placeholder="add…" label={`Add to ${k}`} keepOnPick
        onPick={(t) => { const l = asLink(t); if (l && !list.some((x) => linkName(x).toLowerCase() === linkName(l).toLowerCase())) onSet([...list, l]); }} />}
    </div>
  );
}

// ---------- chips for tags, aliases and plain lists ----------

/** A list of short strings as chips. Tags get suggestions from the vault and lose a leading `#`. */
export function ChipList({ vault, k, value, disabled, tags, onSet, onDelete }: {
  vault: Vault; k: string; value: unknown; disabled?: boolean; tags?: boolean;
  onSet: (v: unknown) => void; onDelete: () => void;
}) {
  const list = (Array.isArray(value) ? value : typeof value === "string" && value.trim() ? value.split(/[,\s]+/).filter(Boolean) : []).map(String);
  const [add, setAdd] = useState("");
  const listId = tags ? "wb-tags" : undefined;
  const suggestions = useMemo(() => (tags ? vaultTags(vault).map((t) => t.tag).slice(0, 300) : []), [tags, vault]);
  const commitAdd = () => {
    const items = add.split(",").map((s) => (tags ? s.trim().replace(/^#/, "").replace(/\s+/g, "-") : s.trim())).filter(Boolean);
    const next = [...list, ...items.filter((x) => !list.includes(x))];
    if (items.length && next.length !== list.length) onSet(next);
    setAdd("");
  };
  return (
    <div className="link-chips">
      {list.map((t, i) => (
        <span key={i} className={"link-chip" + (tags ? " tag" : "")}>{tags ? "#" : ""}{t}
          {!disabled && <button className="x" title="Remove" aria-label={`Remove ${t}`} onClick={() => { const next = list.filter((_, j) => j !== i); next.length ? onSet(next) : onDelete(); }}>×</button>}
        </span>
      ))}
      {!disabled && <input value={add} list={listId} placeholder="add…" aria-label={`Add to ${k}`} onChange={(e) => setAdd(e.target.value)}
        onBlur={() => add.trim() && commitAdd()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") { e.preventDefault(); commitAdd(); }
          else if (e.key === "Backspace" && !add && list.length) { const next = list.slice(0, -1); next.length ? onSet(next) : onDelete(); }
          else if (e.key === "Escape") setAdd("");
        }} />}
      {listId && <datalist id={listId}>{suggestions.map((t) => <option key={t} value={t} />)}</datalist>}
    </div>
  );
}

// ---------- numbers ----------

const parseNumber = (t: string) => { const n = Number(t.trim().replace(/[,_\s]/g, "")); return t.trim() && Number.isFinite(n) ? n : undefined; };
const fmtNumber = (n: number) => (Math.abs(n) >= 10000 ? n.toLocaleString("en-US", { maximumFractionDigits: 6 }) : String(n));

/** A number: shown with thousands separators, typed freely; text that isn't a number isn't saved. */
export function NumberInput({ k, value, disabled, placeholder, onSet }: {
  k: string; value: unknown; disabled?: boolean; placeholder?: string; onSet: (v: unknown) => void;
}) {
  const raw = typeof value === "number" ? String(value) : value === null || value === undefined ? "" : String(value);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft, cancel, cancelled] = useDraft(raw);
  const bad = draft.trim() !== "" && parseNumber(draft) === undefined;
  const shown = focused ? draft : typeof value === "number" ? fmtNumber(value) : draft;
  const commit = () => {
    setFocused(false);
    if (cancelled() || draft === raw) return;
    if (!draft.trim()) { onSet(null); return; }
    const n = parseNumber(draft);
    if (n !== undefined) onSet(n);
  };
  return (
    <span className="num-input">
      <input value={shown} disabled={disabled} aria-label={k} inputMode="decimal" placeholder={placeholder} className={bad ? "bad" : ""} aria-invalid={bad}
        title={bad ? "Not a number: it won't be saved" : undefined}
        onFocus={() => setFocused(true)} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { blurOnEnter(e); if (e.key === "Escape") cancel(e.currentTarget); }} />
      {bad && <span className="bad-text small">not a number</span>}
    </span>
  );
}

// ---------- coordinates ----------

/** `[x, y]` as two number boxes. */
export function CoordsInput({ k, value, disabled, onSet }: { k: string; value: unknown; disabled?: boolean; onSet: (v: unknown) => void }) {
  const pair = Array.isArray(value) && value.length >= 2 ? value : [undefined, undefined];
  const set = (i: 0 | 1, v: unknown) => {
    if (typeof v !== "number") return;
    const next = [...pair];
    next[i] = v;
    if (typeof next[0] === "number" && typeof next[1] === "number") onSet([next[0], next[1], ...pair.slice(2)]);
  };
  return (
    <span className="coords-input">
      <span className="muted">x</span><NumberInput k={`${k} x`} value={pair[0]} disabled={disabled} onSet={(v) => set(0, v)} />
      <span className="muted">y</span><NumberInput k={`${k} y`} value={pair[1]} disabled={disabled} onSet={(v) => set(1, v)} />
    </span>
  );
}

/** A map's frame, `[[0, 0], [2330, 2100]]`, as its width and height; the corner it starts at stays. */
export function BoundsInput({ k, box, disabled, onSet }: { k: string; box: [[number, number], [number, number]]; disabled?: boolean; onSet: (v: unknown) => void }) {
  const [[x0, y0], [x1, y1]] = box, r = (n: number) => Math.round(n * 1000) / 1000;
  const set = (i: 0 | 1, v: unknown) => { if (typeof v === "number" && v > 0) onSet([[x0, y0], i === 0 ? [r(x0 + v), y1] : [x1, r(y0 + v)]]); };
  return (
    <span className="coords-input" title={x0 || y0 ? `From ${x0}, ${y0} to ${x1}, ${y1}` : undefined}>
      <span className="muted">wide</span><NumberInput k={k} value={r(x1 - x0)} disabled={disabled} onSet={(v) => set(0, v)} />
      <span className="muted">high</span><NumberInput k={`${k} height`} value={r(y1 - y0)} disabled={disabled} onSet={(v) => set(1, v)} />
    </span>
  );
}

// ---------- text ----------

/**
 * Text: a box that starts one line high and grows as the text wraps, so long values can be read
 * whole. Enter saves; Shift+Enter starts a new line. With `list` (suggestions) it's a plain input.
 */
export function TextInput({ k, value, disabled, placeholder, list, onCommit, autoFocus, onLeave }: {
  k: string; value: string; disabled?: boolean; placeholder?: string; list?: string; onCommit: (text: string) => void; autoFocus?: boolean;
  /** Runs when the box is left, saved or not. */
  onLeave?: () => void;
}) {
  const [draft, setDraft, cancel, cancelled] = useDraft(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 240) + "px"; } };
  useLayoutEffect(fit, [draft]);
  useEffect(() => {
    // the sidebar's width changes the wrapping
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const commit = () => { if (!cancelled() && draft !== value) onCommit(draft); onLeave?.(); };
  const keys = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); }
    if (e.key === "Escape") cancel(e.currentTarget);
  };
  if (list) {
    return <input value={draft} disabled={disabled} aria-label={k} placeholder={placeholder} list={list}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={keys} />;
  }
  return <textarea ref={ref} className="grow" autoFocus={autoFocus} value={draft} disabled={disabled} aria-label={k} placeholder={placeholder} rows={1}
    onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={keys} />;
}

/** Text with links in it: reads as text with links to click, and becomes a box with the text as written when it's edited. */
export function LinkTextInput({ vault, k, value, disabled, onCommit, onOpen }: { vault: Vault; k: string; value: string; disabled?: boolean; onCommit: (text: string) => void; onOpen?: (path: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (editing && !disabled) return <TextInput k={k} value={value} onCommit={onCommit} autoFocus onLeave={() => setEditing(false)} />;
  return (
    <div className={"text-shown" + (disabled ? " disabled" : "")} role="group" aria-label={k} tabIndex={disabled ? undefined : 0} title={disabled ? undefined : "Click the text to edit it"} data-testid={`shown-${k}`}
      onClick={() => { if (!disabled) setEditing(true); }} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget && !disabled) { e.preventDefault(); setEditing(true); } }}>
      <LinkedText vault={vault} text={value} onOpen={onOpen} />
    </div>
  );
}

// ---------- images ----------

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/** An image from the vault: a thumbnail, and a box that suggests the vault's image files. */
export function ImageInput({ vault, k, value, disabled, onSet }: { vault: Vault; k: string; value: unknown; disabled?: boolean; onSet: (v: unknown) => void }) {
  const text = typeof value === "string" ? value : "";
  const shown = text.replace(/^!?\[\[/, "").replace(/\]\]$/, "");
  const path = shown ? vault.resolveAsset(shown) : undefined;
  const images = useMemo(() => [...new Set([...vault.assets.values()])].filter((p) => IMAGE.test(p) && !p.startsWith("_worldbuilder/")).sort(), [vault]);
  const id = "wb-img-" + k.replace(/\W/g, "_");
  return (
    <span className={"image-input" + (shown && !path ? " unresolved" : "")}>
      {path ? <img src={vault.assetUrl(path)} alt="" className="thumb" /> : <span className="thumb empty" title={shown ? "No such image in the vault" : undefined}>{shown ? "?" : ""}</span>}
      <TextInput k={k} value={shown} disabled={disabled} list={id} placeholder="image file"
        onCommit={(t) => { const v = t.trim(); onSet(!v ? null : /^https?:/.test(v) ? v : `[[${v.split("/").pop()}]]`); }} />
      <datalist id={id}>{images.map((p) => <option key={p} value={p.split("/").pop()} label={p} />)}</datalist>
    </span>
  );
}

// ---------- dates ----------

/**
 * A date in the note's calendar: typed as `1040-03-12`, `1040-03` or `1040`, or picked from the
 * calendar's months and days. The picker writes the same text Calendarium reads.
 */
export function DateInput({ vault, k, value, cal, cursor, disabled, placeholder, onCommit }: {
  vault: Vault; k: string; value: string; cal: Calendar; cursor: Cursor; disabled?: boolean; placeholder?: string;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft, cancel, cancelled] = useDraft(value);
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const check = draft.trim() ? cal.parse(draft.trim()) : null;
  const bad = check && !check.ok;
  return (
    <span className="date-input popover-host" ref={ref}>
      <input value={draft} disabled={disabled} aria-label={k} placeholder={placeholder ?? "year-month-day"} className={bad ? "bad" : ""} aria-invalid={!!bad}
        title={bad && !check.ok ? check.error : undefined}
        onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (!cancelled() && draft !== value) onCommit(draft); }}
        onKeyDown={(e) => { blurOnEnter(e); if (e.key === "Escape") cancel(e.currentTarget); }} />
      {!disabled && <button className="icon" title="Pick a date" aria-label={`Pick a date for ${k}`} aria-expanded={open} onClick={() => setOpen(!open)}>📅</button>}
      {open && <DatePicker vault={vault} cal={cal} value={check?.ok && "value" in check ? check.value : undefined} cursor={cursor}
        repeats={k === "fc-date" || k === "fc-start" ? { text: check?.ok && "recurring" in check ? draft.trim() : undefined } : undefined} onWrite={(t) => { setDraft(t); onCommit(t); }}
        onPick={(t) => { setDraft(t); onCommit(t); setOpen(false); }} onClose={() => setOpen(false)} />}
    </span>
  );
}

function DatePicker({ vault, cal, value, cursor, repeats, onWrite, onPick, onClose }: {
  vault: Vault; cal: Calendar; value?: { date: CalDate; precision: Precision }; cursor: Cursor;
  /** The date may repeat; `text` is the repeating date it has now. */
  repeats?: { text?: string };
  /** Write a date and keep the picker open. */
  onWrite: (text: string) => void;
  onPick: (text: string) => void; onClose: () => void;
}) {
  const pattern = useMemo(() => { const p = repeats?.text ? parseRecurring(repeats.text, cal) : undefined; return p && !("error" in p) ? p : undefined; }, [repeats?.text, cal]);
  const [every, setEvery] = useState<"" | "year" | "month">(() => (!pattern ? "" : pattern.month[0] === null && pattern.month[1] === null ? "month" : "year"));
  const [span, setSpan] = useState(() => (pattern?.day && pattern.day[0] !== null && pattern.day[1] !== null ? pattern.day[1] - pattern.day[0] + 1 : 1));
  // start at the value, else the time cursor, else the calendar's first year
  const at: CalDate = value?.date ?? (cursor !== null && Number.isFinite(cursor) ? cal.fromWorld(Math.floor(cursor)) : { year: cal.def.firstYear ?? 1, month: 0, day: 1 });
  const start: CalDate = pattern ? { year: pattern.year[0] ?? at.year, month: pattern.month[0] ?? at.month, day: pattern.day?.[0] ?? 1 } : at;
  const [year, setYear] = useState(start.year);
  const [yearText, setYearText] = useState(String(start.year));
  const [month, setMonth] = useState(start.month);
  const months = cal.def.months.map((m, i) => ({ m, i })).filter(({ i }) => cal.monthExists(i, year));
  const mo = cal.monthExists(month, year) ? month : months[0]?.i ?? 0;
  const days = cal.daysInMonth(mo, year);
  const pad = (n: number) => String(n).padStart(2, "0");
  // changing a repeating date keeps the years it runs for ("[1186-*]")
  const years = repeats?.text && /^(\*|\[[^\]]*\])/.exec(repeats.text)?.[0] || "*";
  const repeating = (kind: "year" | "month", day: number | null, n = span) => {
    const to = day === null ? 0 : Math.min(day + Math.max(1, n) - 1, days);
    const d = day === null ? "" : `-${to > day ? `[${day}-${to}]` : pad(day)}`;
    return `${years}-${kind === "month" ? "*" : pad(mo + 1)}${d}`;
  };
  const write = (p: Precision, day = 1) => onPick(every ? repeating(every, p === "day" ? day : null) : cal.format({ date: { year, month: mo, day }, precision: p }));
  /** The day the date has now, repeating or not. */
  /** How exactly the date is known; a click on a day makes it a day. */
  const precision: Precision | null = value?.precision ?? null;
  const dayNow = pattern ? pattern.day?.[0] ?? null : value?.precision === "day" ? value.date.day : null;
  const setRepeats = (v: "" | "year" | "month") => {
    setEvery(v);
    if (dayNow === null) return;   // nothing to rewrite until a day is picked
    onWrite(v ? repeating(v, Math.min(dayNow, days)) : cal.format({ date: { year, month: mo, day: Math.min(dayNow, days) }, precision: "day" }));
  };
  const from = Math.floor(cursor ?? vault.present() ?? cal.daysBeforeYear(cal.def.firstYear ?? 1));
  const soon = useMemo(() => {
    const out: string[] = [];
    if (pattern) for (let t = from - 1; out.length < 3;) { const o = nextInPattern(cal, pattern, t); if (!o) break; out.push(cal.formatLong(cal.fromWorld(o.from))); t = o.from; }
    return out;
  }, [pattern, cal, from]);
  const inRange = (d: number) => !!pattern?.day && (every === "month" || pattern.month[0] === null || (mo >= pattern.month[0] && mo <= (pattern.month[1] ?? mo))) && d >= (pattern.day[0] ?? 1) && d <= (pattern.day[1] ?? days);
  const sel = value && value.date.year === year && value.date.month === mo && value.precision === "day" ? value.date.day : null;
  const step = (d: number) => {
    const list = cal.def.months.map((_, i) => i);
    let y = year, m = mo;
    for (let n = 0; n < list.length * 2; n++) {
      m += d;
      if (m < 0) { m = list.length - 1; y--; } else if (m >= list.length) { m = 0; y++; }
      if (cal.monthExists(m, y)) break;
    }
    setYear(y); setYearText(String(y)); setMonth(m);
  };
  // it opens to the left of its button; in a narrow panel that would cut it off, so it moves right
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current!, view = el.ownerDocument.defaultView!;
    let clip = el.parentElement;
    while (clip && view.getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
    const cut = (clip?.getBoundingClientRect().left ?? 0) + 6 - el.getBoundingClientRect().left;
    if (cut > 0) el.style.right = `${-cut}px`;
  }, []);
  return (
    <div ref={root} className="popover date-picker" role="dialog" aria-label={`Pick a date in ${cal.name}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="dp-head">
        <button className="icon" onClick={() => step(-1)} title="Previous month" aria-label="Previous month">‹</button>
        <select value={mo} aria-label="Month" onChange={(e) => setMonth(Number(e.target.value))}>
          {months.map(({ m, i }) => <option key={i} value={i}>{m.name}</option>)}
        </select>
        <input className="dp-year" value={yearText} aria-label="Year" inputMode="numeric"
          onChange={(e) => { setYearText(e.target.value); if (/^-?\d+$/.test(e.target.value.trim())) setYear(Number(e.target.value)); }} />
        <button className="icon" onClick={() => step(1)} title="Next month" aria-label="Next month">›</button>
      </div>
      <div className="dp-days">
        {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
          <button key={d} className={d === sel || inRange(d) ? "on" : ""} onClick={() => write("day", d)}>{d}</button>
        ))}
      </div>
      {repeats && (
        <div className="dp-repeat">
          <label>Repeats <select value={every} aria-label="Repeats" onChange={(e) => setRepeats(e.target.value as "" | "year" | "month")}>
            <option value="">never</option><option value="year">every year</option><option value="month">every month</option>
          </select></label>
          {every && <label title="A range of days in one month. For longer, or into the next month, add the property lasts.">for <input className="num" type="number" min={1} max={days} value={span} aria-label="Days in a row"
            onChange={(e) => { const n = Math.max(1, Math.min(days, Math.floor(Number(e.target.value)) || 1)); setSpan(n); if (dayNow !== null) onWrite(repeating(every, dayNow, n)); }} /> day{span === 1 ? "" : "s"}</label>}
          {every && pattern && <div className="muted small" data-testid="repeat-preview">{soon.length ? `Next: ${soon.join(" · ")}` : "It doesn't come again"}</div>}
        </div>
      )}
      <div className="dp-foot">
        {every === "year" && <button className="subtle" onClick={() => write("month")} title="The whole month, every year">{cal.def.months[mo]?.name}</button>}
        {!every && <span className="dp-precision" role="group" aria-label="How exactly the date is known">
          <button className={precision === "day" ? "on" : ""} aria-pressed={precision === "day"} onClick={() => write("day", Math.min(value?.date.day ?? 1, days))} title="The day is known" data-testid="dp-day">Day</button>
          <button className={precision === "month" ? "on" : ""} aria-pressed={precision === "month"} onClick={() => write("month")} title={`Only the month is known: ${cal.def.months[mo]?.name} ${year}`} data-testid="dp-month">Month</button>
          <button className={precision === "year" ? "on" : ""} aria-pressed={precision === "year"} onClick={() => write("year")} title={`Only the year is known: ${year}`} data-testid="dp-year">Year</button>
        </span>}
        {!every && cursor !== null && Number.isFinite(cursor) && <button className="subtle" title="The time cursor's date" onClick={() => onPick(vault.calendars.fc(Math.floor(cursor), "day", cal))}>Cursor</button>}
      </div>
      <div className="muted small">{cal.name}</div>
    </div>
  );
}
