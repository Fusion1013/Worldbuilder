/** Words of a language in a note: a `wb-lexicon` block (LANGUAGES.md §3.2). Obsidian shows its few lines as code. */
import { useMemo } from "react";
import { COLUMN_NAMES, heardWords, lensInfo, lexiconBlock, wordCell, type Vault } from "@worldbuilder/core";

export function LexiconCard({ vault, version, note, code, onOpen }: { vault: Vault; version?: number; note?: string; code: string; onOpen: (path: string) => void }) {
  const b = useMemo(() => lexiconBlock(vault, note, code, { heard: () => heardWords(vault, lensInfo(vault, {}).sessions) }), [vault, version, note, code]);
  if (typeof b === "string") return <pre className="md-code" title={`wb-lexicon: ${b}`}><code>{code}</code><div className="le-issue">{b}</div></pre>;
  return (
    <div className="wb-card" data-testid="wb-lexicon-card">
      <div className="wb-card-head"><button className="linkish" onClick={() => onOpen(b.lang)}><b>{vault.get(b.lang)?.title}</b></button><span className="muted small">{b.words.length + b.more} word{b.words.length + b.more === 1 ? "" : "s"}</span></div>
      {b.words.length > 0 && <div className="md-table-wrap"><table className="md-table">
        <thead><tr>{b.columns.map((c) => <th key={c}>{COLUMN_NAMES[c]}</th>)}</tr></thead>
        <tbody>{b.words.map((w) => <tr key={w.entry.id}>{b.columns.map((c) => <td key={c}>{c === "form" ? <b>{wordCell(vault, b.lang, w, c)}</b> : c === "pos" ? <i>{wordCell(vault, b.lang, w, c)}</i> : wordCell(vault, b.lang, w, c)}</td>)}</tr>)}</tbody>
      </table></div>}
      {b.more > 0 && <div className="muted small">and {b.more} more</div>}
      {!b.words.length && <div className="muted small">No word fits.</div>}
    </div>
  );
}
