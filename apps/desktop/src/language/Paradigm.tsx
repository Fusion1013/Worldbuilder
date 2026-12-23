/** Tables of forms and glossed sentences, in the editor and in notes (LANGUAGES.md §8.3, §8.6). */
import { useMemo } from "react";
import { ScriptText } from "./Script.tsx";
import { directionOf, glossBlock, paradigmBlock, paradigmGrid, scriptFile, scriptOfText, writeTokens, type FormCell, type GlossSentence, type Paradigm, type Vault } from "@worldbuilder/core";

/** A table of forms. How each came to be is on hover; with `onCell` a click picks one. */
export function ParadigmTable({ p, onCell, on }: { p: Pick<Paradigm, "axes" | "cells">; onCell?: (c: FormCell) => void; on?: string }) {
  const g = paradigmGrid(p), down = g.across ? p.axes.slice(0, -1) : p.axes;
  const cell = (c: FormCell | undefined) => {
    if (!c) return "–";
    const title = c.typed ? `Typed for this word${c.regular ? `; the rules give ${c.regular}` : ""}` : `${c.ipa ? `/${c.ipa}/ · ` : ""}${c.how}`, text = c.form || (c.missing ? "?" : "–");
    return onCell ? <button className={`le-cell${c.typed ? " typed" : ""}${on === c.key ? " on" : ""}${c.missing ? " missing" : ""}`} title={title} onClick={() => onCell(c)} data-testid={`cell-${c.key}`}>{text}</button> : <span title={title} className={c.typed ? "le-typed" : ""}>{text}</span>;
  };
  return (
    <div className="md-table-wrap"><table className="md-table le-paradigm" data-testid="paradigm">
      <thead><tr>{down.map((a) => <th key={a.id}>{a.label}</th>)}{g.across ? g.across.values.map((v) => <th key={v.id} title={v.label}>{v.label}</th>) : <th />}</tr></thead>
      <tbody>{g.rows.map((r, i) => <tr key={i}>{r.values.map((v, k) => <th key={k} scope="row">{k < r.values.length - 1 && g.rows[i - 1]?.values.slice(0, k + 1).every((x, j) => x.id === r.values[j].id) ? "" : v.label}</th>)}{r.cells.map((c, k) => <td key={k}>{cell(c)}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

const STATE = { typed: "", made: "", differs: "The lexicon says something else now", unknown: "Not in the lexicon" } as const;
/** A sentence with what each word means under it. */
export function Sentence({ s, onWord }: { s: GlossSentence; onWord?: (id: string) => void }) {
  return (
    <div className="gloss-sentence" data-testid="gloss-sentence">
      <div className="gloss-words">{s.tokens.map((t, i) => (
        <span key={i} className={`gloss-word ${t.state}`} title={[STATE[t.state], t.should && `${t.should}`, t.pick && `${t.pick.word.entry.form} "${t.pick.word.entry.senses[0]?.gloss ?? ""}"`, t.ways.length > 1 && t.state === "made" && `${t.ways.length} ways to read it`].filter(Boolean).join(": ")}>
          <span>{t.before}{onWord && t.pick ? <button className="linkish" onClick={() => onWord(t.pick!.word.entry.id)}>{t.text}</button> : t.text}{t.after}</span>
          <span className="gloss-under">{t.gloss}{t.should && <> ≠ {t.should}</>}</span>
        </span>))}</div>
      {s.translation && <div className="gloss-free">"{s.translation}"</div>}
    </div>
  );
}

const Wrong = ({ code, say }: { code: string; say: string }) => <pre className="md-code"><code>{code}</code><div className="le-issue">{say}</div></pre>;
/** A `gloss` block in a note. */
export function GlossCard({ vault, version, note, info, code, onOpen }: { vault: Vault; version?: number; note?: string; info: string; code: string; onOpen: (path: string) => void }) {
  const b = useMemo(() => glossBlock(vault, note, info, code), [vault, version, note, info, code]);
  if (typeof b === "string") return <Wrong code={code} say={b} />;
  const script = note ? scriptOfText(vault, vault.get(note)) : undefined;
  return (
    <div className="wb-card" data-testid="gloss-card">
      <div className="wb-card-head"><button className="linkish" onClick={() => onOpen(b.lang)}><b>{vault.get(b.lang)?.title}</b></button>{b.t !== null && <span className="muted small">{vault.calendars.format(b.t, "year")}</span>}</div>
      {b.sentences.length ? b.sentences.map((s, i) => <div key={i}>{script && <ScriptText set={scriptFile(vault, script).set} written={writeTokens(vault, b.lang, script, s.tokens)} direction={directionOf(vault, script)} length={directionOf(vault, script) === "ttb" ? 260 : 600} label={s.tokens.map((t) => t.text).join(" ")} testid="gloss-script" />}<Sentence s={s} /></div>) : <div className="muted small">Write a sentence here, and below it what it means in quotes.</div>}
    </div>
  );
}
/** A `wb-paradigm` block in a note. */
export function ParadigmCard({ vault, version, note, code, onOpen }: { vault: Vault; version?: number; note?: string; code: string; onOpen: (path: string) => void }) {
  const b = useMemo(() => paradigmBlock(vault, note, code), [vault, version, note, code]);
  if (typeof b === "string") return <Wrong code={code} say={b} />;
  return (
    <div className="wb-card" data-testid="paradigm-card">
      <div className="wb-card-head"><b>{b.form}</b> <span className="muted">"{b.word.entry.senses[0]?.gloss ?? ""}"</span> <button className="linkish small" onClick={() => onOpen(b.lang)}>{vault.get(b.lang)?.title}</button></div>
      {b.tables.map((t) => <ParadigmTable key={t.table.id} p={t} />)}
    </div>
  );
}
