/**
 * A note's relations (RELATIONS.md §9.2): every typed relation at the time cursor, from properties,
 * relationship notes and derived ones (siblings), grouped by category and read from this note's
 * side ("child of Prince Aldwin", "married to Lady Maren").
 */
import { inLaws, whySecret, type Cursor, type NoteRecord, type RelationView, type Vault } from "@worldbuilder/core";

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** Relations worth listing: typed ones. Plain property links with no schema field stay in Links. */
export function relationsOf(vault: Vault, note: NoteRecord, cursor: Cursor): RelationView[] {
  return vault.relationGraph(cursor).of(note.path).filter((r) => r.rel.category !== "link");
}

/** A link to a note that doesn't exist: a button that makes the note, where notes can be made. */
export function MissingLink({ target, onCreate, children }: { target: string; onCreate?: (target: string) => void; children?: React.ReactNode }) {
  return onCreate
    ? <button className="link unresolved" onClick={() => onCreate(target)} title={`There's no note called "${target}" yet. Click to create it.`} data-testid="create-missing"><span aria-hidden>+ </span>{children ?? target}</button>
    : <span className="link unresolved" title="No note with this name yet">{children ?? target}</span>;
}

export function NoteRelations({ vault, note, cursor, onOpen, onCreate, onShow }: { vault: Vault; note: NoteRecord; cursor: Cursor; onOpen: (path: string) => void; onCreate?: (target: string) => void; onShow?: (path: string) => void }) {
  const g = vault.relationGraph(cursor);
  const views = relationsOf(vault, note, cursor);
  const cats = [...vault.relations.categories.values()];
  const groups = new Map<string, RelationView[]>();
  for (const v of views) {
    if (!groups.has(v.rel.category)) groups.set(v.rel.category, []);
    groups.get(v.rel.category)!.push(v);
  }
  const ordered = [...groups.keys()].sort((a, b) => {
    const ia = cats.findIndex((c) => c.id === a), ib = cats.findIndex((c) => c.id === b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const year = (t: number) => vault.calendars.format(t, "year");
  const laws = inLaws(g, note.path);
  const claims = g.claims.filter((e) => e.from === note.path || e.to === note.path);
  // a relationship note: the relations it states, between whom
  if (vault.schemas.isA(note.type, "relationship")) {
    const stated = [...g.edges, ...g.claims].filter((e) => e.sources.some((x) => x.kind === "note" && x.path === note.path));
    const end = (id: string) => {
      const n = g.nodes.get(id)!;
      return n.path ? <button className="link" onClick={() => onOpen(n.path!)}>{n.title}</button> : n.placeholder ? <span className="link unresolved placeholder">{n.title}</span> : <MissingLink target={n.title} onCreate={onCreate} />;
    };
    return (
      <section className="note-time note-relations" data-testid="note-relations">
        <h3>States{cursor !== null && <span className="muted rel-when"> in {year(cursor)}</span>}</h3>
        {stated.length === 0 && <div className="muted">Nothing{cursor !== null ? " at this date" : ""}. List the members in partners, between or members, or set from and to.</div>}
        {stated.map((r) => (
          <div key={r.id} className="time-row rel-row" data-testid="relation">
            {end(r.from)}<span className="rel">{r.labelFrom}</span>{end(r.to)}
            {r.reasons.length > 0 && <span className="muted">{r.reasons.join(", ")}</span>}
            {r.valence !== undefined && <span className="muted">valence {r.valence > 0 ? "+" : ""}{r.valence}</span>}
            {!r.truth && <span className="muted" data-testid="relation-claim-text">{r.claim ? "believed, not so" : `believed by ${r.beliefs.map((b) => vault.get(b)?.title).join(", ")}`}</span>}
            {r.truth && r.beliefs.length > 0 && <span className="muted">known to {r.beliefs.map((b) => vault.get(b)?.title).join(", ")}</span>}
            {r.secret && <span className="gm">GM</span>}
          </div>
        ))}
      </section>
    );
  }
  return (
    <section className="note-time note-relations" data-testid="note-relations">
      <h3>Relations{cursor !== null && <span className="muted rel-when"> in {year(cursor)}</span>}{onShow && views.length > 0 && <button className="linkish rel-show" onClick={() => onShow(note.path)} title="A board around this note" data-testid="show-relations">Show relations</button>}</h3>
      {views.length === 0 && <div className="muted">None{cursor !== null ? " at this date" : ""}. Relations come from link properties such as parents, spouse or allies, and from relationship notes.</div>}
      {ordered.map((cat) => {
        const c = vault.relations.categories.get(cat);
        const list = groups.get(cat)!.sort((a, b) =>
          a.label.localeCompare(b.label) || (a.rel.order ?? 0) - (b.rel.order ?? 0) || a.other.title.localeCompare(b.other.title));
        return (
          <div key={cat} className="rel-group" data-testid="rel-group">
            <h4><span className="rel-dot" style={{ background: c?.color ?? "var(--muted)" }} />{c?.label ?? cat}</h4>
            {list.map((v) => {
              const r = v.rel;
              const kind = g.kind(r.kind);
              const o = v.other;
              const noteSrc = r.sources.find((s) => s.kind === "note");
              const where = r.sources.map((s) => s.kind === "property" ? `${s.key} in ${vault.get(s.path)?.title ?? s.path}` : s.kind === "note" ? `the note ${vault.get(s.path)?.title ?? s.path}` : `derived (${s.rule})`).join("; ");
              const childOrder = kind?.layout === "descent" && v.outgoing && r.order ? ordinal(r.order) + " child" : null;
              return (
                <div key={r.id} className={"time-row rel-row" + (r.derived ? " derived" : "")} data-testid="relation" title={`From ${where}`}>
                  <span className="rel">{v.backwards ? "← " : ""}{v.label}</span>
                  {o.path
                    ? <button className="link" onClick={() => onOpen(o.path!)}>{o.title}</button>
                    : o.placeholder ? <span className="link unresolved placeholder" title={`No note yet: written as text in ${vault.get(o.owner!)?.title ?? o.owner}`}>{o.title}</span>
                    : <MissingLink target={o.title} onCreate={onCreate} />}
                  {childOrder && <span className="muted">{childOrder}</span>}
                  {r.variant && <span className="muted">{r.variant}</span>}
                  {r.reasons.length > 0 && <span className="muted">{r.reasons.join(", ")}</span>}
                  {r.since !== undefined && <span className="muted">from {year(r.since)}{r.until !== undefined ? ` to ${year(r.until)}` : ""}</span>}
                  {r.secret && <span className="gm" title={`GM-only: ${whySecret(vault, r) ?? "kept out of player views and exports"}`}>GM</span>}
                  {noteSrc && noteSrc.kind === "note" && <button className="linkish rel-note" onClick={() => onOpen(noteSrc.path)} title="Open the relationship note">note</button>}
                </div>
              );
            })}
          </div>
        );
      })}
      {claims.length > 0 && (
        <div className="rel-group" data-testid="rel-claims">
          <h4><span className="rel-dot claim" />Believed, but not so</h4>
          {claims.map((r) => {
            const out = r.from === note.path, o = g.nodes.get(out ? r.to : r.from)!;
            return (
              <div key={r.id} className="time-row rel-row" data-testid="relation-claim">
                <span className="rel">{out ? r.labelFrom : r.labelTo}</span>
                {o.path ? <button className="link" onClick={() => onOpen(o.path!)}>{o.title}</button> : <span className="link unresolved placeholder">{o.title}</span>}
                <span className="muted">{r.claim ? "by everyone" : `by ${r.beliefs.map((b) => vault.get(b)?.title).join(", ")}`}</span>
                {r.secret && <span className="gm">GM</span>}
              </div>
            );
          })}
        </div>
      )}
      {laws.length > 0 && (
        <div className="rel-group" data-testid="rel-inlaws">
          <h4><span className="rel-dot" style={{ background: vault.relations.categories.get("family")?.color ?? "var(--muted)" }} />In-laws</h4>
          {laws.map((l) => (
            <div key={l.other.id} className="time-row rel-row derived" data-testid="relation" title={`Derived: through ${l.via.title}`}>
              <span className="rel">{l.label}</span>
              {l.other.path
                ? <button className="link" onClick={() => onOpen(l.other.path!)}>{l.other.title}</button>
                : <span className={"link unresolved" + (l.other.placeholder ? " placeholder" : "")}>{l.other.title}</span>}
              <span className="muted">through {l.via.title}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
