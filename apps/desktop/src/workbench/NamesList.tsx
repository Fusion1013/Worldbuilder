/** Names in the text of notes that don't link to them yet (PROSE-TO-STRUCTURE.md §5.5). */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { leaveNameMutations, linkPlan, type Mutation, type NameToLink } from "@worldbuilder/core";
import { Said } from "./FromTextTab.tsx";
import { More, PAGE, type WorkbenchProps } from "./WorkbenchView.tsx";

export function NamesList(p: WorkbenchProps & { list: NameToLink[] }) {
  const { list, vault, run, prefs, selected, onOpen, onWrite } = p;
  const back = !!prefs.notNeeded, locked = vault.prose.errors.length > 0;
  const [limit, setLimit] = useState(PAGE);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  /** Which note is meant, for a name that several share. */
  const [meant, setMeant] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const title = (path: string) => vault.get(path)?.title ?? path;
  const type = (path: string) => { const t = vault.get(path)?.type ?? ""; return (vault.schemas.resolve(t)?.name ?? t).toLowerCase(); };
  const target = (x: NameToLink) => (x.targets.length === 1 ? x.targets[0] : meant[x.id]);
  const isOn = (x: NameToLink) => !!target(x) && (ticks[x.id] ?? !x.secret);
  const shown = list.slice(0, limit), ticked = back ? [] : shown.filter(isOn);

  // after a row goes, the keyboard is on the one that takes its place
  const box = useRef<HTMLDivElement>(null), refocus = useRef<number | null>(null);
  const mains = () => [...(box.current?.querySelectorAll<HTMLElement>(".wk-main") ?? [])];
  useEffect(() => {
    if (refocus.current === null) return;
    const rows = mains();
    rows[Math.min(refocus.current, rows.length - 1)]?.focus();
    refocus.current = null;
  }, [list]);
  const act = async (from: Element | null, label: string, ms: Mutation[]) => {
    const at = from ? mains().indexOf(from.closest(".wk-row")?.querySelector<HTMLElement>(".wk-main") as HTMLElement) : -1;
    refocus.current = at < 0 ? null : at;
    if (!(await run(label, ms))) refocus.current = null;
  };
  const link = (items: NameToLink[], from: Element | null) => {
    const plan = linkPlan(vault, items.map((x) => ({ x, to: target(x) })));
    setProblem(plan.error ?? null);
    if (!plan.error) void act(from, plan.label, plan.mutations);
  };
  const leave = (x: NameToLink, from: Element) => void act(from, back ? `List ${x.text} in ${title(x.note)} again` : `Leave ${x.text} in ${title(x.note)} as text`, leaveNameMutations(vault, x, !back));
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, x: NameToLink) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.target as HTMLElement).matches(".wk-main")) return;
    const k = e.key.toLowerCase();
    if (k === "r" && !locked) leave(x, e.currentTarget);
    else if (k === "a" && !back && target(x)) link([x], e.currentTarget);
    else if (k === " " && !back && target(x)) setTicks({ ...ticks, [x.id]: !isOn(x) });
    else return;
    e.preventDefault();
  };

  const groups = new Map<string, NameToLink[]>();
  for (const x of shown) { const l = groups.get(x.note); if (l) l.push(x); else groups.set(x.note, [x]); }
  return (
    <div ref={box} data-testid="names-to-link">
      <p className="muted">{back ? "Names you left as text. One comes back by itself when a new sentence has it." : "Names in the text of notes that don't link there yet. Only the first mention in a note becomes a link; the words stay as they are."}</p>
      {!list.length && <div className="empty" data-testid="wk-empty">{back ? "Nothing is left as text on purpose." : "Every note links to what it names."}</div>}
      {problem && <div className="banner error" role="alert">{problem}</div>}
      {[...groups].map(([path, rows]) => (
        <section key={path} className="wk-group">
          <h4><button className="linkish" onClick={() => onOpen(path)}>{title(path)}</button> <span className="muted">{rows.length}</span></h4>
          {rows.map((x) => {
            const to = target(x);
            return (
              <div key={x.id} className={"wk-row wk-fact" + (to && selected === to ? " on" : "")} data-testid="name-row" onKeyDown={(e) => onKeyDown(e, x)}>
                <div className="wk-head">
                  {!back && <input type="checkbox" checked={isOn(x)} disabled={!to} onChange={(e) => setTicks({ ...ticks, [x.id]: e.target.checked })} aria-label={`Tick ${x.text}`} tabIndex={-1} />}
                  <button className="wk-main" aria-keyshortcuts="A R Space" onClick={() => (to ? onOpen(to) : undefined)} title={to ? `Show ${to}` : undefined}><span className="wk-title">{x.targets.length === 1 ? title(x.targets[0]) : x.text}</span>{x.targets.length === 1 && <span className="muted">{type(x.targets[0])}</span>}</button>
                  {x.targets.length > 1 && !back && <select value={to ?? ""} onChange={(e) => setMeant({ ...meant, [x.id]: e.target.value })} aria-label={`Which ${x.text}?`} data-testid="name-which"><option value="" disabled>Which one?</option>{x.targets.map((t) => <option key={t} value={t}>{title(t)} ({type(t)}, {t.split("/").slice(-2, -1)[0] ?? "top folder"})</option>)}</select>}
                  <div className="wk-actions">
                    {!back && <button className="primary" disabled={!to} onClick={(e) => link([x], e.currentTarget)} data-testid="name-link">Link it</button>}
                    <button disabled={locked} onClick={(e) => leave(x, e.currentTarget)} title={back ? undefined : "It isn't that note, or it needs no link"} data-testid="name-leave">{back ? "Restore" : "Leave it"}</button>
                  </div>
                </div>
                <div className="wk-said"><button className="linkish" onClick={() => (x.line ? onWrite(x.note, x.line) : onOpen(x.note))} title={x.line ? `Open ${title(x.note)} at line ${x.line}` : "In the description"}><Said s={{ plain: x.plain, cue: x.text }} /></button>{x.count > 1 && <span className="muted"> and {x.count - 1} more</span>}</div>
                {x.secret && <div className="wk-about"><span className="wk-gm">That note is GM-only, and players can read this text.</span></div>}
              </div>
            );
          })}
        </section>
      ))}
      <More total={list.length} shown={limit} onMore={() => setLimit(limit + PAGE)} />
      {ticked.length > 0 && <div className="wk-accept"><span>{ticked.length} ticked</span><button className="primary" onClick={() => link(ticked, null)} data-testid="link-several">Link {ticked.length}</button></div>}
    </div>
  );
}
