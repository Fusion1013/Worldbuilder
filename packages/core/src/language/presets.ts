/** Ready-made sounds to start from (LANGUAGES.md §6.5): the built-in ones, and the world's own in `_worldbuilder/language-presets/`. */
import type { Mutation } from "../mutations.ts";
import type { VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { parseLanguageData, PRESETS_FOLDER, writeJson, type LanguageData } from "./data.ts";
import type { NameStyle } from "./generate.ts";
import { DEFAULT_WEIGHT, type Phonology, type StressRule } from "./phonology.ts";

export interface LanguagePreset { id: string; name: string; description: string; data: LanguageData; /** The file it is in, for the world's own. */ path?: VaultPath }

/** "p t:3 k" -> sounds with weights. */
const sounds = (text: string) => text.split(/\s+/).filter(Boolean).map((x) => { const [symbol, w] = x.split(":"); return { symbol, ...(w && Number(w) !== DEFAULT_WEIGHT && { weight: Number(w) }) }; });
const names = (starts: string, ends: string, person = ""): NameStyle[] => [
  { id: "person", label: "People", kind: "person", starts: [], ends: person ? person.split(", ") : [], ...(person && { parts: 35 }), examples: [] },
  { id: "place", label: "Places", kind: "place", starts: starts ? starts.split(", ") : [], ends: ends ? ends.split(", ") : [], examples: [] },
];
interface Def { id: string; name: string; about: string; inventory: string; classes: Record<string, string>; syllables: string; words: Record<string, number>; never?: string; stress: StressRule; rules: string; names: NameStyle[] }

const DEFS: Def[] = [
  {
    id: "clipped-northern", name: "Clipped northern", about: "Short, hard words with many consonants: Varn, Hesk, Brask",
    inventory: "p:2 b:5 t:6 d:5 k:7 g:5 m:4 n:6 f:4 v:5 θ:3 s:7 h:5 r:9 l:5 w:2 j:1 a:9 e:7 i:4 o:6 u:4 aː:2 oː:2",
    classes: { S: "p t k b d g", F: "f v θ h", R: "r l", N: "m n", K: "k t d" },
    syllables: "(S:55)(R:45)V(R:35)(K:35) | s(S:30)V(N:50)(K:30) | (F:80)V(R:50)(N:30) | CVs(K:40)", words: { 1: 6, 2: 7, 3: 1 }, never: "VV tl dl nl hr# sg sb sd mt md mk ʔ", stress: "first",
    rules: "θ > th|aː > á|oː > ó|j > y|k > ck / V_#|k > k", names: names("", "ford = river crossing, hold = stronghold, mere = lake, wick = village, stead = farm", "ric, a, wen"),
  },
  {
    id: "flowing-island", name: "Flowing island", about: "Open syllables, many vowels, soft consonants: Thessa, Merrow, Loavani",
    inventory: "p:3 t:4 k:3 m:6 n:7 f:2 v:4 s:7 θ:4 l:8 r:6 h:2 j:2 a:9 e:8 i:7 o:6 u:3 aː:2 eː:2 ia:2 io:1",
    classes: { L: "l r", N: "m n" },
    syllables: "(C:85)V | CV | CV(N:20)", words: { 2: 6, 3: 7, 4: 2 }, never: "VV np nk nm mn nl nr nj mt mk ml mr mθ ms mv mf ms mh", stress: "penultimate",
    rules: "θ > th|aː > á|eː > é|j > y|k > c / _[a o u aː l r]|k > k", names: names("Porto = harbour", "mar = sea, isola = island, essa = town", "a, o, ia"),
  },
  {
    id: "clipped-desert", name: "Clipped desert", about: "Throaty consonants around a few vowels: Qadir, Zahrun, Akhmat",
    inventory: "b:5 t:5 d:5 k:4 q:5 ʔ:1 m:6 n:6 f:4 s:5 z:4 ʃ:4 x:5 ɣ:2 h:5 r:7 l:5 j:3 w:2 a:10 i:6 u:5 aː:4 iː:3 uː:2",
    classes: { L: "aː iː uː" },
    syllables: "CV(C:55) | CV | CVC", words: { 1: 1, 2: 8, 3: 4 }, never: "VV jC wC Cʔ ʔ# j# w# hC qk kq xh hx sʃ ʃs zʃ", stress: "weight",
    rules: "aː > aa|iː > ee|uː > oo|ʃ > sh|x > kh|ɣ > gh|ʔ > '|j > y", names: names("Bir = well, Al, Qasr = fortress", "abad = town, dar = house", "im, a, un"),
  },
  {
    id: "deep-forest", name: "Deep forest", about: "Liquid and airy, with soft endings: Elowen, Silvarin, Aerith",
    inventory: "p:1 b:2 t:4 d:4 k:3 g:2 m:4 n:8 f:3 v:4 θ:4 ð:2 s:5 h:2 l:10 r:8 w:4 j:2 a:8 e:9 i:7 o:5 u:2 ai:3 ei:2 iː:1",
    classes: { L: "l r", E: "n l r θ s", S: "k g t d" },
    syllables: "(C:70)V(L:25) | CV(E:60) | (S:70)(L:50)V", words: { 2: 6, 3: 6, 4: 1 }, never: "VV tl dl lr rl ʔ ðC", stress: "penultimate",
    rules: "ai > ae|ei > ei|iː > í|θ > th|ð > dh|j > y|k > c", names: names("", "las = wood, lin = pool, dor = land", "iel, wen, ion"),
  },
  {
    id: "stone-halls", name: "Stone halls", about: "Heavy and rumbling, with doubled endings: Khazdur, Thrain, Bolgrum",
    inventory: "b:6 t:4 d:7 k:6 kʰ:4 g:7 m:6 n:6 z:5 s:3 ʃ:2 θ:3 h:2 r:8 l:4 a:8 i:5 o:6 u:8 aː:1 uː:2",
    classes: { S: "b t d k g kʰ θ", R: "r l", N: "m n", E: "d g k m n r z l" },
    syllables: "(S:75)(R:35)V(E:55) | SVr(E:30) | CVN(S:15)", words: { 1: 3, 2: 8, 3: 2 }, never: "VV tl dl θl rl lr rr mg mk nb np kʰ# nm rʃ", stress: "first",
    rules: "kʰ > kh|θ > th|ʃ > sh|aː > â|uː > û", names: names("", "dûm = halls, gund = hold, barak = gate", "in, ur, a"),
  },
  {
    id: "old-court", name: "Old court", about: "Measured and formal, with clear endings: Valerius, Octana, Corvenus",
    inventory: "p:5 b:3 t:7 d:5 k:7 g:3 m:6 n:7 f:3 v:4 s:8 r:8 l:6 j:1 a:8 e:7 i:8 o:5 u:6 ia:2 iu:1 au:1",
    classes: { S: "p t k b g", R: "r l", E: "n r s l" },
    syllables: "CV | (C:80)V(E:40) | (S:80)(R:50)V", words: { 2: 5, 3: 8, 4: 3 }, never: "VV tl dl nl nr lr rl sr sb sg sd sv lk# ln", stress: "weight",
    rules: "k > c", names: names("Castra = fort, Porta = gate", "ium, ona, polis = city", "us, a, or"),
  },
  {
    id: "river-steppe", name: "River steppe", about: "Hushing sounds and clusters at the start: Vladik, Zhorin, Brezna",
    inventory: "p:4 b:5 t:5 d:5 k:7 g:4 m:5 n:7 f:1 v:7 s:6 z:5 ʃ:3 ʒ:3 ts:2 tʃ:3 x:2 r:8 l:6 j:3 a:9 e:6 i:7 o:8 u:4",
    classes: { S: "p b t d k g v z s", R: "r l v", E: "n k v r t s ʃ tʃ m" },
    syllables: "(S:85)(R:40)V | CV(E:65)", words: { 1: 1, 2: 8, 3: 5 }, never: "VV tl dl vv jC lr rl zs sz zʃ sʃ ʃs ʃʒ nʃ mk", stress: "penultimate",
    rules: "ʃ > sh|ʒ > zh|tʃ > ch|ts > ts|x > kh|j > y", names: names("Novi = new, Staro = old", "grad = town, ovo, pol = field, brod = ford", "ik, a, in"),
  },
  {
    id: "singing-hills", name: "Singing hills", about: "Short, bright syllables: Minako, Taren, Hayori",
    inventory: "p:1 b:3 t:6 d:3 k:8 g:3 m:6 n:7 s:7 z:2 ʃ:4 tʃ:2 h:5 r:6 j:4 w:2 a:9 i:8 u:5 e:5 o:7 oː:1",
    classes: {},
    syllables: "CV | (C:70)V(n:20) | CV", words: { 2: 4, 3: 8, 4: 3 }, never: "VV ji wu wi wo nr nj nn", stress: "none",
    rules: "ʃ > sh|tʃ > ch|j > y|oː > ō", names: names("", "yama = mountain, kawa = river, mura = village", "ko, ro, mi"),
  },
];

const build = (d: Def): LanguagePreset => {
  const phonology: Phonology = {
    inventory: sounds(d.inventory), classes: d.classes, syllables: d.syllables.split("|").map((x) => ({ pattern: x.trim() })), words: Object.fromEntries(Object.entries(d.words)),
    never: (d.never ?? "").split(" ").filter((x) => x && x !== "ʔ"), onsets: [], codas: [], stress: d.stress,
  };
  return { id: d.id, name: d.name, description: d.about, data: { phonology, orthographies: [{ id: "latin", label: "Latin letters", default: true, rules: d.rules.split("|") }], names: d.names } };
};
export const BUILTIN_PRESETS: LanguagePreset[] = DEFS.map(build);

/** The world's own presets, then the built-in ones. */
export function languagePresets(vault: Vault): LanguagePreset[] {
  const own = [...vault.files.keys()].filter((p) => p.startsWith(PRESETS_FOLDER + "/") && p.endsWith(".json")).sort().flatMap((path): LanguagePreset[] => {
    const { data, raw } = parseLanguageData(vault.fileText(path)), id = path.split("/").pop()!.slice(0, -5);
    return raw && (data.phonology || data.names) ? [{ id: `own:${id}`, name: typeof raw.name === "string" ? raw.name : id, description: typeof raw.description === "string" ? raw.description : "", data, path }] : [];
  });
  return [...own, ...BUILTIN_PRESETS];
}

/** Keep a language's sound as a preset (over one of the same name). */
export function presetMutations(vault: Vault, name: string, data: LanguageData, description = ""): Mutation[] {
  const path = `${PRESETS_FOLDER}/${name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "preset"}.json`;
  return [{ kind: "setText", path, text: writeJson({ format: 1, name: name.trim(), ...(description && { description }), ...data }) + "\n", baseText: vault.fileText(path) }];
}
