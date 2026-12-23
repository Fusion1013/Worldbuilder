/** Which language names a new note: what is spoken where it is, and what that language sounds like (LANGUAGES.md §13.1). */
import type { Pt } from "../geometry.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Cursor } from "../time.ts";
import type { Vault } from "../vault.ts";
import { languageSounds, type LanguageSounds } from "./data.ts";
import { canMake, stylesOf, type NameStyle } from "./generate.ts";
import { languageIndex, linkedNote } from "./languages.ts";
import { languageProfile, placeLanguages, roleGroup } from "./speech.ts";

export interface NamingLanguage { lang: VaultPath; sounds: LanguageSounds; /** Its share of the people there. */ share?: number }

const able = (vault: Vault, lang: VaultPath): LanguageSounds | undefined => {
  const s = languageSounds(vault, lang);
  return stylesOf(s).some((x) => canMake(s, x)) ? s : undefined;
};

/** Languages that can make names, by title. */
export const namingLanguages = (vault: Vault): NamingLanguage[] => [...languageIndex(vault).byPath.keys()].flatMap((lang) => { const sounds = able(vault, lang); return sounds ? [{ lang, sounds }] : []; });

type Said = { lang: VaultPath; share?: number }[];
const spokenAt = (vault: Vault, space: string, at: Pt, t: Cursor, note?: VaultPath): { native: Said; other: Said } => {
  const p = languageProfile(vault, vault.locality(space, at, t), note);
  return { native: [...p.native].sort((a, b) => b.weight - a.weight).map((x) => ({ lang: x.lang, share: x.weight })), other: p.roles.filter((r) => r.role !== "secret").flatMap((r) => r.spoken.map((x) => ({ lang: x.lang }))) };
};
/** What a note says is spoken there: at its place on a map, else in its own list, for a nation that isn't drawn yet. */
export function spokenBy(vault: Vault, n: NoteRecord, t: Cursor): { native: Said; other: Said } {
  const at = vault.time.placeAt(n, t);
  if (at) return spokenAt(vault, at.space, [at.x, at.y], t, n.path);
  const said = placeLanguages(vault, n, t).filter((x) => x.role !== "secret"), native = said.filter((x) => roleGroup(x.role) === "native");
  return { native: native.map(({ lang, share }) => ({ lang, share })).sort((a, b) => (b.share ?? 0) - (a.share ?? 0)), other: said.filter((x) => !native.includes(x)).map(({ lang }) => ({ lang })) };
}
/** The note's own answer that `find` accepts, else that of its home, region or what else it belongs to. */
function through<T>(vault: Vault, n: NoteRecord, t: Cursor, keys: string[], find: (n: NoteRecord) => T | undefined, seen = new Set<VaultPath>()): T | undefined {
  const own = find(n);
  if (own !== undefined || seen.size > 4) return own;
  seen.add(n.path);
  for (const key of keys) {
    const v = vault.time.valueAt(n, key, t), p = linkedNote(vault, Array.isArray(v) ? v[0] : v), found = p && !seen.has(p) ? through(vault, vault.get(p)!, t, keys, find, seen) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}
const makers = (vault: Vault, { native, other }: { native: Said; other: Said }): NamingLanguage[] => {
  const all = [...native, ...other];
  return all.filter((x, i) => all.findIndex((y) => y.lang === x.lang) === i).flatMap((x) => { const sounds = able(vault, x.lang); return sounds ? [{ ...x, sounds }] : []; });
};

/** What someone most likely grew up speaking: the commonest native language where they are from. */
export const nativeNear = (vault: Vault, n: NoteRecord, t: Cursor): VaultPath | undefined => through(vault, n, t, ["home", "region", "part-of", "location", "seat", "faction"], (x) => spokenBy(vault, x, t).native[0]?.lang);

/** What people there grow up speaking and can name things in, the commonest first; then its other languages. */
export const languagesAt = (vault: Vault, at: { space: string; at: Pt; t: Cursor; note?: VaultPath }): NamingLanguage[] => makers(vault, spokenAt(vault, at.space, at.at, at.t, at.note));

/** The languages of a note: where it is, else where its home, region or group is. */
export const languagesOf = (vault: Vault, n: NoteRecord, t: Cursor): NamingLanguage[] =>
  through(vault, n, t, ["home", "region", "part-of", "location", "faction"], (x) => { const l = makers(vault, spokenBy(vault, x, t)); return l.length ? l : undefined; }) ?? [];

/** The style for a note of this type: people for characters, places for places, else the first. */
export function styleFor(vault: Vault, s: LanguageSounds, type: string): NameStyle | undefined {
  const all = stylesOf(s).filter((x) => canMake(s, x)), kind = vault.schemas.isA(type, "character") ? "person" : vault.schemas.isA(type, "place") ? "place" : undefined;
  return all.find((x) => x.kind === kind) ?? all[0];
}

/** Every name in use, in lower case: titles, their first part, and aliases. */
export function takenNames(vault: Vault): Set<string> {
  const c = taken.get(vault);
  if (c?.version === vault.version) return c.names;
  const names = new Set<string>();
  for (const n of vault.notes.values()) for (const x of [n.title, n.title.split(/,| \(/)[0], ...n.aliases]) names.add(x.trim().toLowerCase());
  taken.set(vault, { version: vault.version, names });
  return names;
}
const taken = new WeakMap<Vault, { version: number; names: Set<string> }>();

/** Names already on the map where this language is the commonest: people or places to learn from. */
export function namesInUse(vault: Vault, lang: VaultPath, kind: "person" | "place", t: Cursor): string[] {
  const out = new Set<string>();
  for (const n of vault.notes.values()) {
    if (!(kind === "person" ? ["character"] : NAMED_PLACES).some((x) => vault.schemas.isA(n.type, x))) continue;
    // "Havdal, City of Pearls" is Havdal; names of several words are mostly descriptions
    const name = n.title.split(/,| \(| - /)[0].trim(), word = kind === "person" ? name.split(/\s+/).filter((w) => !TITLES.has(w.toLowerCase()))[0] : name;
    if (!word || !/^\p{Lu}[\p{L}\p{M}'’-]+$/u.test(word)) continue;
    if (mainOf(vault, n, t) === lang) out.add(word);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}
/** Kinds of place whose names tell something; a room or market is mostly called what it is. */
const NAMED_PLACES = ["city", "town", "village", "region", "island", "fortress", "river"];
const TITLES = new Set("king queen prince princess lord lady sir dame duke duchess count countess baron baroness emperor empress captain marshal general sergeant doge master mistress old young the saint father mother brother sister doctor professor high".split(" "));
const mainOf = (vault: Vault, n: NoteRecord, t: Cursor) => through(vault, n, t, ["home", "region", "part-of", "location"], (x) => spokenBy(vault, x, t).native[0]?.lang);
