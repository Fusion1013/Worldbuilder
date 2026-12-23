/** LIFT (LANGUAGES.md §15): the exchange format of dictionary programs such as FLEx, out and in. */
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { elements, parseXml, textOf, xmlText, type XmlNode } from "../xml.ts";
import { cleanIpa } from "./ipa.ts";
import { languageSounds } from "./data.ts";
import { guessFields } from "./concepts.ts";
import { etymologyText, partOfSpeech, PARTS_OF_SPEECH, saidOf, type Sense, type Word } from "./lexicon.ts";
import type { Draft, LineRead } from "./wordio.ts";

/** A code for a language no standard knows: `qaa-x-oldaldic`. */
export const languageCode = (title: string) => `qaa-x-${title.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "lang"}`;
/** What only this program keeps, under names of its own so that others pass it on. */
const OWN = "worldbuilder-";

export function liftText(vault: Vault, lang: VaultPath, words: Word[]): string {
  const code = languageCode(vault.get(lang)?.title ?? ""), sounds = languageSounds(vault, lang), t = xmlText;
  const form = (l: string, s: string) => `<form lang="${l}"><text>${t(s)}</text></form>`, trait = (name: string, v: string | undefined) => (v ? [`<trait name="${name}" value="${t(v)}"/>`] : []), field = (type: string, v: string | undefined) => (v ? [`<field type="${type}">${form("en", v)}</field>`] : []);
  const out = [`<?xml version="1.0" encoding="UTF-8"?>`, `<lift version="0.13" producer="Worldbuilder">`];
  for (const w of words) {
    const e = w.entry, said = saidOf(sounds, e), r = e.etymon?.from?.length === 1 ? e.etymon.from[0] : undefined, etym = etymologyText(vault, e.etymon, w.lang), from = r && /^(?:inherited|loan)\s+(.+)\s+(\S+)$/.exec(etym);
    out.push(`<entry id="${t(e.id)}">`, `  <lexical-unit>${form(code, e.form)}</lexical-unit>`);
    for (const v of e.variants ?? []) out.push(`  <variant>${form(code, v)}</variant>`);
    if (said) out.push(`  <pronunciation>${form(`${code}-fonipa`, said.ipa)}</pronunciation>`);
    if (from) out.push(`  <etymology type="${e.etymon!.kind === "loan" ? "borrowed" : "proto"}" source="${t(from[1])}">${form(code, from[2])}</etymology>`);
    if (e.notes) out.push(`  <note>${form("en", e.notes)}</note>`);
    // whether the sounds are typed or follow from the spelling
    for (const x of [...field(`${OWN}ipa`, e.ipa), ...field(`${OWN}origin`, etym), ...field(`${OWN}first-used`, e.attested), ...field(`${OWN}last-used`, e.obsolete), ...trait(`${OWN}class`, e.class), ...(e.tags ?? []).flatMap((x) => trait(`${OWN}tag`, x)), ...trait(`${OWN}secret`, e.secret ? "yes" : undefined)]) out.push(`  ${x}`);
    for (const [i, s] of (e.senses.length ? e.senses : [{ gloss: "" }] as Sense[]).entries()) {
      const pos = e.pos && (PARTS_OF_SPEECH[e.pos]?.label ?? e.pos).replace(/^./, (c) => c.toUpperCase());
      if (!pos && !s.gloss && !s.definition) continue;
      out.push(`  <sense id="${t(e.id)}_${i + 1}">`, ...(pos ? [`    <grammatical-info value="${t(pos)}"/>`] : []), ...(s.gloss ? [`    <gloss lang="en"><text>${t(s.gloss)}</text></gloss>`] : []), ...(s.definition ? [`    <definition>${form("en", s.definition)}</definition>`] : []), ...(s.fields ?? []).map((f) => `    ${trait("semantic-domain", f)[0]}`), ...trait("usage-type", s.register).map((x) => `    ${x}`), `  </sense>`);
    }
    out.push(`</entry>`);
  }
  return [...out, "</lift>", ""].join("\n");
}

export const looksLikeLift = (text: string) => /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<lift[\s>]/.test(text);
/** The words of a LIFT file, or a text saying why it can't be read. */
export function readLift(text: string): LineRead[] | string {
  const root = parseXml(text);
  if (typeof root === "string") return `The file can't be read: ${root}`;
  if (root.name !== "lift") return "This isn't a LIFT file";
  // a file from here leaves out what isn't known, so nothing is guessed
  const mine = root.attrs.producer === "Worldbuilder", forms = (n: XmlNode | undefined) => (n ? elements(n, "form").map((f) => ({ lang: f.attrs.lang ?? "", text: textOf(f).replace(/\s+/g, " ").trim().normalize("NFC") })).filter((f) => f.text) : []);
  // the words may be given in several scripts; the sounds then aren't the word
  const word = (n: XmlNode | undefined) => { const f = forms(n); return (f.find((x) => !/fonipa/i.test(x.lang)) ?? f[0])?.text; }, english = <T extends { lang: string }>(f: T[]) => f.find((x) => /^en\b/i.test(x.lang)) ?? f[0];
  return elements(root, "entry").filter((e) => !e.attrs.dateDeleted).map((e, line): LineRead => {
    const kids = (name: string) => elements(e, name), form = word(kids("lexical-unit")[0]) ?? word(kids("citation")[0]);
    if (!form) return { line, text: e.attrs.id ?? "", problem: "There is no word in the entry" };
    const field = (type: string) => { const f = kids("field").find((x) => x.attrs.type === type); return f && forms(f)[0]?.text; }, trait = (n: XmlNode, name: RegExp) => elements(n, "trait").filter((x) => name.test(x.attrs.name ?? "")).map((x) => x.attrs.value ?? "").filter(Boolean);
    const all = (function deep(n: XmlNode): XmlNode[] { return elements(n).filter((x) => x.name === "sense" || x.name === "subsense").flatMap((x) => [x, ...deep(x)]); })(e);
    const senses = all.flatMap((s): Sense[] => {
      const glosses = elements(s, "gloss").map((g) => ({ lang: g.attrs.lang ?? "", text: textOf(g).replace(/\s+/g, " ").trim() })).filter((g) => g.text), lang = english(glosses)?.lang, def = english(forms(elements(s, "definition")[0]))?.text, gloss = glosses.filter((g) => g.lang === lang).map((g) => g.text).join(", ") || (def && def.length <= 48 ? def : "");
      if (!gloss && !def) return [];
      const about = trait(s, /^semantic-domain/).map((x) => x.replace(/^[\d.]+\s*/, "").toLowerCase()).filter(Boolean), register = trait(s, /^usage-type$/)[0], fields = about.length || mine ? about : guessFields(gloss);
      return [{ gloss, ...(def && def !== gloss && { definition: def }), ...(fields.length && { fields }), ...(register && { register }) }];
    });
    const said = all.flatMap((s) => elements(s, "grammatical-info"))[0]?.attrs.value, pos = said && (partOfSpeech(said) ?? partOfSpeech(said.replace(/^(?:proper|transitive|intransitive|common)\s+|\s*\(.*$/gi, "")) ?? said.toLowerCase());
    const et = kids("etymology")[0], source = et?.attrs.source?.trim(), root = word(et), origin = field(`${OWN}origin`) ?? (root ? `${/borrow|loan/i.test(et!.attrs.type ?? "") ? "loan" : "from"} ${[source && !/^unk/i.test(source) && source, root].filter(Boolean).join(" ")}` : undefined);
    const heard = forms(kids("pronunciation")[0]), ipa = field(`${OWN}ipa`) ?? (mine ? undefined : (heard.find((x) => /fonipa/i.test(x.lang)) ?? heard[0])?.text), notes = kids("note").flatMap((n) => english(forms(n))?.text ?? []).join(" ");
    const variants = kids("variant").flatMap((v) => word(v) ?? []), tags = trait(e, new RegExp(`^${OWN}tag$`)), cls = trait(e, new RegExp(`^${OWN}class$`))[0], attested = field(`${OWN}first-used`), obsolete = field(`${OWN}last-used`);
    const draft: Draft = { form, senses, ...(variants.length && { variants }), ...(ipa && { ipa: cleanIpa(ipa.replace(/^[/[]|[/\]]$/g, "")) }), ...(pos && { pos }), ...(cls && { class: cls }), ...(origin && { etymology: origin }), ...(attested && { attested }), ...(obsolete && { obsolete }), ...(tags.length && { tags }), ...(notes && { notes }), ...(trait(e, new RegExp(`^${OWN}secret$`)).length > 0 && { secret: true }) };
    return { line, text: form, draft };
  });
}
