/** A word of a language in the middle of a text, with what it means on hover (LANGUAGES.md §13.4). */
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ScriptText } from "./Script.tsx";
import { drawnScript, inlineWord, scriptFile, wordCard, wordNote, writeTokens, type NoteRecord, type Vault } from "@worldbuilder/core";

export function InlineWord({ vault, version, note, lang, at, text, meaning, raw, onOpen }: {
  vault: Vault; version?: number; note?: NoteRecord; lang: string; at?: string; text: string; meaning?: string; raw: string; onOpen: (path: string) => void;
}) {
  const w = useMemo(() => inlineWord(vault, note?.path, lang, text, { at, meaning }), [vault, version, note, lang, at, text, meaning]);
  const [box, setBox] = useState<{ left: number; top: number; below: boolean }>(), el = useRef<HTMLButtonElement>(null);
  // other text in braces stays as it is
  if (!w) return <>{raw}</>;
  const title = vault.get(w.lang)?.title ?? lang, cards = w.tokens.map((t) => ({ t, c: wordCard(vault, w.lang, t, w.t) })), known = cards.filter((x) => x.c), one = w.tokens.length === 1 ? cards[0]?.c : undefined;
  // a player's copy has no lexicon, so there nothing is missing from it
  const missing = w.unknown && !vault.player ? w.tokens.filter((t) => t.state === "unknown").map((t) => t.text) : [];
  const script = box && drawnScript(vault, w.lang, w.t);
  const show = () => { const r = el.current!.getBoundingClientRect(), win = el.current!.ownerDocument.defaultView!, below = r.top < 190; setBox({ left: Math.max(8, Math.min(r.left, win.innerWidth - 300)), top: below ? r.bottom + 4 : r.top - 4, below }); };
  const open = () => { const p = known.length === 1 && known[0].t.pick ? wordNote(vault, known[0].t.pick.word) : undefined; onOpen(p?.path ?? w.lang); };
  return (
    <>
      <button ref={el} type="button" className={"lang-word" + (missing.length ? " unknown" : "")} lang={`x-${title.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 8) || "word"}`} spellCheck={false} translate="no"
        onMouseEnter={show} onMouseLeave={() => setBox(undefined)} onFocus={show} onBlur={() => setBox(undefined)} onClick={open} data-testid="lang-word" aria-label={`${w.shown}, ${title}${w.meaning ? `: ${w.meaning}` : ""}`}>{w.shown}</button>
      {box && el.current && createPortal(
        <div className="lang-card" role="tooltip" style={{ left: box.left, top: box.top, transform: box.below ? undefined : "translateY(-100%)" }} data-testid="lang-card">
          <div><b>{w.shown}</b> <span className="muted">{title}{w.t !== null && `, ${vault.calendars.format(w.t, "year")}`}</span>{one?.secret && <span className="gm">GM</span>}</div>
          {script && <div><ScriptText set={scriptFile(vault, script).set} written={writeTokens(vault, w.lang, script, w.tokens)} size={26} /></div>}
          {one?.ipa && <div className="muted">/{one.ipa}/ {one.say}</div>}
          {w.meaning && <div>{one?.pos && <i>{one.pos}</i>} “{w.meaning}”</div>}
          {!w.meaning && vault.player && <div className="muted">You don’t know what it means.</div>}
          {w.shown !== w.text && <div className="muted">Now {w.text}</div>}
          {one?.gloss && <div className="muted">{one.gloss}, from {one.form}</div>}
          {!one && known.length > 1 && <table><tbody>{cards.map(({ t, c }, i) => <tr key={i}><td><b>{t.text}</b></td><td>{c?.meaning ?? <span className="muted">?</span>}</td></tr>)}</tbody></table>}
          {one?.origin && <div className="muted">← {one.origin}</div>}
          {missing.length > 0 && <div className="le-issue">Not in the lexicon: {missing.join(", ")}</div>}
        </div>, el.current.ownerDocument.body)}
    </>
  );
}
