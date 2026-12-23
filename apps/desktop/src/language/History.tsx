/** A word from its oldest form to the latest, a line for each change that touched it (LANGUAGES.md §10.3). */
import { wordHistory, type Vault } from "@worldbuilder/core";

export function when(vault: Vault, at: number | null, guessed?: boolean) { return at === null ? "" : (guessed ? "about " : "") + vault.calendars.format(Math.floor(at), "year"); }

export function History({ vault, lang, id }: { vault: Vault; lang: string; id: string }) {
  const steps = wordHistory(vault, lang, id);
  if (steps.length < 2) return null;
  return (
    <table className="le-history" data-testid="word-history"><tbody>{steps.map((s, i) => (
      <tr key={i} className={s.kind}>
        <td className="muted">{when(vault, s.at, s.guessed)}</td>
        <td><b>{s.form}</b> <span className="muted">/{s.ipa}/</span></td>
        <td className="muted">{s.kind === "change" ? <code>{s.rule!.replace(/^\[\s*[^\]]*\d[^\]]*\]\s*/, "")}</code> : s.kind === "typed" ? `as typed in ${vault.get(s.lang)?.title}` : vault.get(s.lang)?.title}</td>
      </tr>
    ))}</tbody></table>
  );
}
