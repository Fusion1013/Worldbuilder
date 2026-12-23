/** Relations: a language's family, who is close to it, and what it borrowed (LANGUAGES.md §11). */
import { useMemo, useState } from "react";
import { detachDialect, dialectOf, languageGroups, languageIndex, likenessTable, saidToFollow, followWords } from "@worldbuilder/core";
import { Borrowed, FamilyChart, Pair } from "../Family.tsx";
import type { TabProps } from "../LanguageEditor.tsx";

export function RelationsTab(p: TabProps) {
  const { vault, version, cursor, path, title } = p, info = languageIndex(vault).byPath.get(path)!, of = dialectOf(vault, path), [pair, setPair] = useState<string>(), [wrong, setWrong] = useState("");
  const t = useMemo(() => likenessTable(vault, cursor), [vault, version, cursor]), groups = useMemo(() => languageGroups(vault, cursor).filter((g) => g.members.includes(path)), [vault, version, cursor, path]);
  const near = t.langs.includes(path) ? t.langs.filter((x) => x !== path).map((x) => ({ x, l: t.cell(path, x)!, said: saidToFollow(vault, path, x, cursor) })).filter((x) => x.l.shared || x.said !== undefined).sort((a, b) => (b.said ?? b.l.follow ?? 0) - (a.said ?? a.l.follow ?? 0) || (b.l.cognate ?? 0) - (a.l.cognate ?? 0)) : [];
  const detach = async () => { const ms = await detachDialect(vault, path); if (typeof ms === "string") setWrong(ms); else if (await p.run(`${title} becomes a language of its own`, ms)) setWrong(""); };
  const born = (key: string) => { const link = `[[${title}]]`; p.onNew({ type: "language", folder: path.split("/").slice(0, -1).join("/"), props: { status: "living", [key]: key === "dialect-of" ? link : [link] } }); };
  return (
    <div data-testid="le-relations">
      <div className="le-line">
        <button onClick={() => born("descends-from")} data-testid="rel-daughter">New language from it…</button>
        <button onClick={() => born("dialect-of")}>New dialect of it…</button>
        {of && <button onClick={() => void detach()} title={`It then descends from ${vault.get(of)!.title}, with its own copy of sounds, spelling, names and grammar. No word changes, and later changes to ${vault.get(of)!.title} no longer reach it.`} data-testid="rel-detach">Make it a language of its own</button>}
      </div>
      {wrong && <div className="le-issue">{wrong}</div>}
      <FamilyChart {...{ vault, version, cursor, family: info.family, mark: path, loans: true, onOpen: p.onOpen }} />
      {groups.length > 0 && <p className="muted small">In {groups.map((g, i) => <span key={g.note.path}>{i > 0 && ", "}<button className="linkish" onClick={() => p.onOpen(g.note.path)}>{g.note.title}</button></span>)}.</p>}
      <div className="le-cols">
        <div>
          <h4>Closest to {title}</h4>
          {near.length ? <table className="le-history" data-testid="rel-near"><tbody>{near.slice(0, 12).map(({ x, l, said }) => { const n = said ?? l.follow; return <tr key={x}><td><button className="linkish" aria-expanded={pair === x} onClick={() => setPair(pair === x ? undefined : x)}>{vault.get(x)!.title}</button></td><td className="muted">{l.shared ? `${l.related}% of ${l.shared} words shared${l.related! > l.cognate! ? (l.cognate ? `, ${l.related! - l.cognate}% by borrowing` : ", by borrowing") : ""}` : "no words to compare"}</td><td className="muted">{n === undefined ? "" : `its speakers follow ${followWords(n)}`}</td></tr>; })}</tbody></table> : <p className="muted">{t.langs.includes(path) ? "No other language has words for the same meanings." : `${title} has no words to compare yet.`}</p>}
          {pair && t.langs.includes(pair) && <Pair key={pair} {...{ vault, version, cursor, a: path, b: pair, by: "all" as const, run: p.run }} onWord={(lang, id) => p.onWord(id, lang)} />}
        </div>
        <div><h4>Borrowed words</h4><Borrowed {...{ vault, version, cursor, only: path, onOpen: p.onOpen }} onWord={(lang, id) => p.onWord(id, lang)} /></div>
      </div>
    </div>
  );
}
