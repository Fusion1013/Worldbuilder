/**
 * Who knows (RELATIONS.md §10.2): the board's "Seen by" switch, and the panel for one relation that
 * keeps it secret, makes it known, marks it as only what people believe, or reveals it in a session.
 */
import { useMemo, useState } from "react";
import {
  believers, KNOWN_WORDS, knownOf, knownPlan, revealedIn, TRUTH, whySecret,
  type BoardData, type BoardEdge, type BoardSettings, type KnownChange, type Mutation, type Vault,
} from "@worldbuilder/core";

type Run = (label: string, ms: Mutation[]) => Promise<boolean>;

export function PerspectivePicker({ vault, version, data, settings, onMap, onChange }: { onMap: boolean; vault: Vault; version: number; data: BoardData; settings: BoardSettings; onChange: (patch: Partial<BoardSettings>, label: string) => void }) {
  const who = useMemo(() => believers(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = data.perspectiveError ? "?" : data.perspective;
  const extra = cur !== "?" && cur !== TRUTH && cur !== "public" && !who.includes(cur) ? [cur] : [];
  return (
    <div className="bv-seen" data-testid="board-seen">
      <label>Seen by <select value={cur} data-testid="board-perspective" onChange={(e) => {
        const v = e.target.value;
        onChange({ perspective: v === TRUTH ? undefined : v === "public" ? v : `[[${vault.resolve(vault.get(v)!.title) === v ? vault.get(v)!.title : v.replace(/\.md$/i, "")}]]` }, "Change whose view it is");
      }}>
        {cur === "?" && <option value="?" disabled>{settings.perspective}</option>}
        <option value={TRUTH}>You: the truth</option>
        <option value="public">Everyone: what people believe</option>
        {[...who, ...extra].map((p) => <option key={p} value={p}>{vault.get(p)!.title}</option>)}
      </select></label>
      {data.perspectiveError && <div className="bv-error">Seen by: {data.perspectiveError}. Showing what everyone believes.</div>}
      {cur === TRUTH && !onMap && <label className="chk" title="What is claimed or believed and isn't so, as dotted lines"><input type="checkbox" checked={settings.claims} onChange={(e) => onChange({ claims: e.target.checked }, "Claims and beliefs")} data-testid="board-claims" /> Claims that aren't true</label>}
    </div>
  );
}

const CHOICES = ["everyone", "gm", "claimed"] as const;

export function KnownEditor({ vault, edge, title, run, onOpen, onClose }: { vault: Vault; edge: BoardEdge; title: (id: string) => string; run: Run; onOpen: (path: string) => void; onClose: () => void }) {
  const r = edge.rel;
  const [draft, setDraft] = useState<{ id: string; to: KnownChange } | null>(null);
  const sessions = useMemo(() => vault.time.sessions(vault.notes.values()), [vault, edge]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return null;
  const now = knownOf(r), revealed = revealedIn(vault, r), why = whySecret(vault, r);
  const change = draft?.id === edge.id ? draft.to : null;
  const plan = change ? knownPlan(vault, r, change) : null;
  const notes = [...new Set(r.sources.flatMap((s) => (s.kind === "derived" ? [] : [s.path])))].filter((p) => vault.get(p));
  const pick = (to: KnownChange) => setDraft({ id: edge.id, to });
  return (
    <section className="bv-known" data-testid="board-known">
      <div className="rl-head"><b>Relation</b><button className="icon" onClick={onClose} aria-label="Close">×</button></div>
      <div><b>{title(edge.from)}</b> {edge.label} <b>{title(edge.to)}</b></div>
      <div className="muted small" data-testid="known-now">{KNOWN_WORDS[now]}{why ? `: ${why}` : ""}{now === "believed" ? `: ${r.beliefs.map((b) => vault.get(b)?.title).join(", ")}` : ""}.{revealed && now !== "everyone" ? ` Revealed in ${vault.get(revealed)!.title}.` : ""}</div>
      {!r.derived && <>
        <div className="bv-known-choices" role="group" aria-label="Who knows">
          {CHOICES.map((c) => <button key={c} className={(change?.who ?? now) === c ? "on" : ""} aria-pressed={(change?.who ?? now) === c} data-testid={"known-" + c}
            onClick={() => (c === now ? setDraft(null) : pick({ who: c }))}>{c === "everyone" ? "Known" : c === "gm" ? "Secret" : "Only believed"}</button>)}
        </div>
        {(change?.who ?? now) !== "everyone" && now !== "believed" && sessions.length > 0 && (
          <label title="From this session on, players see how things really are">Revealed in <select value={(change && "session" in change ? change.session : revealed) ?? ""} data-testid="known-session"
            onChange={(e) => pick({ who: change?.who ?? (now as "gm" | "claimed"), session: e.target.value || null })}>
            <option value="">not yet</option>
            {sessions.map((s) => <option key={s.path} value={s.path}>{s.title}</option>)}
          </select></label>
        )}
        {plan && <div className={plan.error ? "bv-error" : "muted small"} data-testid="known-summary">{plan.summary}</div>}
        {plan && !plan.error && <div className="rl-actions"><button onClick={() => setDraft(null)}>Cancel</button>
          <button className="primary" data-testid="known-apply" onClick={() => void run(plan.label, plan.mutations).then((ok) => { if (ok) setDraft(null); })}>Change</button></div>}
      </>}
      {notes.length > 0 && <div className="small">Written in {notes.map((p, i) => <span key={p}>{i ? ", " : ""}<button className="linkish" onClick={() => onOpen(p)}>{vault.get(p)!.title}</button></span>)}</div>}
    </section>
  );
}
