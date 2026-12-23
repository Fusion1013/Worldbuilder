/**
 * The International Phonetic Alphabet as the language tools use it (LANGUAGES.md §6.1): the sounds
 * of its charts, what each is like, and splitting a written form into sounds.
 */

export const PLACES = ["bilabial", "labiodental", "dental", "alveolar", "postalveolar", "retroflex", "palatal", "velar", "uvular", "pharyngeal", "glottal"] as const;
export const MANNERS = ["plosive", "nasal", "trill", "tap", "affricate", "fricative", "lateral fricative", "approximant", "lateral approximant"] as const;
export const HEIGHTS = ["close", "near-close", "close-mid", "mid", "open-mid", "near-open", "open"] as const;
export const BACKNESS = ["front", "central", "back"] as const;
type Place = (typeof PLACES)[number]; type Manner = (typeof MANNERS)[number]; type Height = (typeof HEIGHTS)[number]; type Backness = (typeof BACKNESS)[number];

export interface Consonant { symbol: string; kind: "consonant"; place: Place; manner: Manner; voiced: boolean }
export interface Vowel { symbol: string; kind: "vowel"; height: Height; back: Backness; round: boolean }
export type Sound = Consonant | Vowel;

// per manner, "place: voiceless voiced", with - for none
const ROWS: Record<Manner, string> = {
  plosive: "bilabial:p b,alveolar:t d,retroflex:ʈ ɖ,palatal:c ɟ,velar:k g,uvular:q ɢ,glottal:ʔ -",
  nasal: "bilabial:- m,labiodental:- ɱ,alveolar:- n,retroflex:- ɳ,palatal:- ɲ,velar:- ŋ,uvular:- ɴ",
  trill: "bilabial:- ʙ,alveolar:- r,uvular:- ʀ",
  tap: "labiodental:- ⱱ,alveolar:- ɾ,retroflex:- ɽ",
  affricate: "alveolar:ts dz,postalveolar:tʃ dʒ",
  fricative: "bilabial:ɸ β,labiodental:f v,dental:θ ð,alveolar:s z,postalveolar:ʃ ʒ,retroflex:ʂ ʐ,palatal:ç ʝ,velar:x ɣ,uvular:χ ʁ,pharyngeal:ħ ʕ,glottal:h ɦ",
  "lateral fricative": "alveolar:ɬ ɮ",
  approximant: "bilabial:ʍ w,labiodental:- ʋ,alveolar:- ɹ,retroflex:- ɻ,palatal:- j,velar:- ɰ",
  "lateral approximant": "alveolar:- l,retroflex:- ɭ,palatal:- ʎ,velar:- ʟ",
};
// per height, "front unrounded rounded, central …, back …"
const VOWELS: Record<Height, string> = {
  close: "i y,ɨ ʉ,ɯ u", "near-close": "ɪ ʏ,- -,- ʊ", "close-mid": "e ø,ɘ ɵ,ɤ o", mid: "- -,ə -,- -", "open-mid": "ɛ œ,ɜ ɞ,ʌ ɔ", "near-open": "æ -,ɐ -,- -", open: "a ɶ,- -,ɑ ɒ",
};
export const CONSONANTS: Consonant[] = MANNERS.flatMap((manner) => ROWS[manner].split(",").flatMap((c) => {
  const [place, pair] = c.split(":");
  return pair.split(" ").flatMap((symbol, i) => (symbol === "-" ? [] : [{ symbol, kind: "consonant" as const, place: place as Place, manner, voiced: i === 1 }]));
}));
export const VOWEL_CHART: Vowel[] = HEIGHTS.flatMap((height) => VOWELS[height].split(",").flatMap((c, b) => c.split(" ").flatMap((symbol, i) => (symbol === "-" ? [] : [{ symbol, kind: "vowel" as const, height, back: BACKNESS[b], round: i === 1 }]))));

const BY_SYMBOL = new Map<string, Sound>([...CONSONANTS, ...VOWEL_CHART].map((s) => [s.symbol, s]));

const LONG = "ː";
/** Marks that go with the letter before them: length, aspiration, nasality and so on. */
const isMark = (c: string) => /[ːˑʰʷʲˠˤʼⁿˡ\u0300-\u0360\u0363-\u036f]/u.test(c);
const isTie = (c: string) => c === "\u0361" || c === "\u035c";

/** One spelling for each symbol: composed letters, and a plain g and ː for their lookalikes. */
export const cleanIpa = (s: string) => s.normalize("NFC").replace(/ɡ/g, "g").replace(/(\p{Ll}\p{M}*):(?!\s*\d)/gu, `$1${LONG}`);

/**
 * Split a form into sounds. Symbols of more than one letter are taken whole when the language has them
 * (`known`) or a tie bar joins them; marks stay with their letter. Spaces, stress and syllable marks are left out.
 */
export function segment(text: string, known: Iterable<string> = []): string[] {
  const s = cleanIpa(text), long = [...known].filter((k) => [...k].length > 1).sort((a, b) => b.length - a.length), out: string[] = [];
  for (let i = 0; i < s.length; ) {
    if (/[\s.ˈˌ'\-]/.test(s[i])) { i++; continue; }
    const k = long.find((x) => s.startsWith(x, i) && !isMark(s[i + x.length] ?? "") );
    let x = k ?? String.fromCodePoint(s.codePointAt(i)!);
    i += x.length;
    while (!k && i < s.length && (isMark(s[i]) || isTie(s[i]))) {
      if (isTie(s[i])) { const c = String.fromCodePoint(s.codePointAt(i + 1) ?? 32); x += s[i] + c; i += 1 + c.length; } else x += s[i++];
    }
    out.push(x);
  }
  return out;
}

export interface SoundInfo { base?: Sound; long: boolean; nasal: boolean; /** Vowels that glide: aɪ, ei. */ glide: boolean; vowel: boolean; features: Set<string> }
const infos = new Map<string, SoundInfo>();

/** What is known of a symbol from its letters and marks. A letter that isn't in the charts has no features. */
export function soundInfo(symbol: string): SoundInfo {
  const done = infos.get(symbol);
  if (done) return done;
  const plain = [...symbol.normalize("NFC")].filter((c) => !isMark(c) && !isTie(c)).join("");
  let base = BY_SYMBOL.get(plain), glide = false, nasal = symbol.normalize("NFD").includes("\u0303");
  if (!base) { const bare = plain.normalize("NFD").replace(/\p{M}/gu, ""); base = BY_SYMBOL.get(bare); if (!base) { const v = [...bare].map((c) => BY_SYMBOL.get(c)); if (v.length > 1 && v.every((x) => x?.kind === "vowel")) { base = v[0]; glide = true; } else if (v.length > 1 && v.every((x) => x?.kind === "consonant")) base = v[0]!; } }
  const long = symbol.includes(LONG), vowel = base?.kind === "vowel" || symbol.includes("\u0329"), f = new Set<string>();
  const add = (on: boolean, ...names: string[]) => { if (on) for (const n of names) f.add(n); };
  if (base?.kind === "vowel") {
    add(true, "vowel", "syllabic", "voice", "sonorant", "continuant", base.back, base.height);
    add(base.round, "round"); add(/close$/.test(base.height), "high"); add(/open$/.test(base.height), "low"); add(base.height.includes("mid"), "mid"); add(glide, "diphthong");
  } else if (base) {
    const son = /nasal|trill|tap|approximant/.test(base.manner);
    add(true, "consonant", base.place, ...base.manner.split(" "));
    add(vowel, "syllabic"); add(base.voiced, "voice"); add(son, "sonorant"); add(!son, "obstruent"); add(!/plosive|nasal|affricate/.test(base.manner), "continuant");
    add(/labi/.test(base.place), "labial"); add(/dental$|alveolar|retroflex/.test(base.place) && base.place !== "labiodental", "coronal"); add(/palatal|velar|uvular/.test(base.place), "dorsal");
    add(/^(s|z|ʃ|ʒ|ʂ|ʐ|ts|dz|tʃ|dʒ)$/.test(base.symbol), "sibilant"); add(/^(w|j|ʍ|ɰ)$/.test(base.symbol), "glide"); add(/lateral approximant|trill|tap/.test(base.manner) || /^[ɹɻ]$/.test(base.symbol), "liquid");
    nasal ||= base.manner === "nasal";
  }
  add(long, "long"); add(nasal, "nasal"); add(symbol.includes("ʰ"), "aspirated"); add(symbol.includes("ʼ"), "ejective");
  const info = { base, long, nasal, glide, vowel, features: f };
  infos.set(symbol, info);
  return info;
}
export const isVowel = (symbol: string) => soundInfo(symbol).vowel;

/** Every feature name `[+name]` can use. */
export const FEATURES: Set<string> = new Set([...BY_SYMBOL.keys(), "aː", "ã", "pʰ", "pʼ", "ai", "n̩"].flatMap((s) => [...soundInfo(s).features]));

/** How open a sound is: syllables rise to their vowel and fall after it. */
export function sonority(symbol: string): number {
  const { vowel, features: f } = soundInfo(symbol);
  if (vowel) return 6;
  return f.has("glide") ? 5 : f.has("liquid") || f.has("approximant") ? 4 : f.has("nasal") ? 3 : f.has("fricative") ? 2 : f.has("consonant") ? 1 : 0;
}

const LIKE: Record<string, string> = {
  p: "p in spin", b: "b in bed", t: "t in stop", d: "d in dog", k: "c in scan", g: "g in go", ʔ: "the catch in uh-oh", m: "m in man", n: "n in no", ŋ: "ng in sing", ɲ: "ny in canyon",
  r: "a rolled r", ɾ: "tt in American better", ʀ: "a rolled r at the back of the throat", ts: "ts in cats", dz: "ds in beds", tʃ: "ch in church", dʒ: "j in judge",
  f: "f in fun", v: "v in van", θ: "th in thin", ð: "th in this", s: "s in sun", z: "z in zoo", ʃ: "sh in ship", ʒ: "s in vision", x: "ch in Scottish loch", ɣ: "a soft, buzzing g", χ: "a harsh ch from the back of the throat", ʁ: "r in French rouge", ç: "h in huge", h: "h in hat", ħ: "a breathy h from deep in the throat",
  ɬ: "Welsh ll", w: "w in we", ʍ: "wh in which, where it is breathed", j: "y in yes", ɹ: "r in red", l: "l in let", ʎ: "lli in million", q: "a k far back in the throat", β: "a v made with both lips", ɸ: "an f made with both lips",
  i: "ee in see", ɪ: "i in sit", y: "u in French lune", e: "é in café", ø: "eu in French peu", ɛ: "e in bed", œ: "eu in French neuf", æ: "a in cat", a: "a in Spanish casa", ɑ: "a in father", ɒ: "o in British hot", ɔ: "aw in law", o: "o in Spanish no", ʊ: "u in put", u: "oo in moon", ʌ: "u in cup", ə: "a in about", ɨ: "a dull i, further back", ɯ: "oo with spread lips", ɜ: "ir in British bird",
};
/** "like the th in thin", or what the charts call it. */
export function describeSound(symbol: string): string {
  const { base, long, nasal, glide } = soundInfo(symbol);
  if (!base) return "not in the charts: say what it is with a note";
  const marks = [long && "long", nasal && base.kind === "vowel" && "through the nose", symbol.includes("ʰ") && "with a puff of air", symbol.includes("ʷ") && "with rounded lips", symbol.includes("ʲ") && "with a y sound", symbol.includes("ʼ") && "with a sharp pop"].filter(Boolean).join(", ");
  if (glide) return "a vowel that glides" + (marks && `, ${marks}`);
  const like = LIKE[base.symbol], chart = base.kind === "vowel" ? `${base.height} ${base.back} ${base.round ? "rounded" : "unrounded"} vowel` : `${base.voiced ? "voiced" : "voiceless"} ${base.place} ${base.manner}`;
  return (like ? (/^(a|an|the|Welsh) /.test(like) && !/ in /.test(like) ? like : like.startsWith("the ") ? like : `like the ${like}`) : chart) + (marks && `, ${marks}`);
}

const ENGLISH = new Set("p b t d k g m n ŋ f v θ ð s z ʃ ʒ tʃ dʒ h w j ɹ r l i iː ɪ e ɛ æ a ɑ ɑː ɒ ɔ ɔː o ʊ u uː ʌ ə ɜ ɜː eɪ aɪ ɔɪ aʊ oʊ ei ai oi au ou".split(" "));
export const inEnglish = (symbol: string) => ENGLISH.has(symbol);

const LETTERS: Record<string, string> = {
  ʈ: "t", ɖ: "d", c: "ky", ɟ: "gy", ɢ: "g", ʔ: "'", ɱ: "m", ɳ: "n", ɲ: "ny", ŋ: "ng", ɴ: "n", ʙ: "br", ʀ: "r", ⱱ: "v", ɾ: "r", ɽ: "r", ts: "ts", dz: "dz", tʃ: "ch", dʒ: "j", ɸ: "f", β: "v", θ: "th", ð: "dh", ʃ: "sh", ʒ: "zh", ʂ: "sh", ʐ: "zh", ç: "hy", ʝ: "y", x: "kh", ɣ: "gh", χ: "kh", ʁ: "r", ħ: "h", ʕ: "'", ɦ: "h", ɬ: "lh", ɮ: "lz", ʍ: "wh", ʋ: "v", ɹ: "r", ɻ: "r", j: "y", ɰ: "w", ɭ: "l", ʎ: "ly", ʟ: "l",
  ɨ: "y", ʉ: "u", ɯ: "u", ɪ: "i", ʏ: "y", ʊ: "u", ø: "ö", ɘ: "e", ɵ: "o", ɤ: "o", ə: "e", ɛ: "e", œ: "ö", ɜ: "e", ɞ: "o", ʌ: "u", ɔ: "o", æ: "ä", ɐ: "a", ɶ: "a", ɑ: "a", ɒ: "o", y: "ü",
};
/** A plain spelling for a sound, for languages without spelling rules of their own. */
export function plainLetters(symbol: string): string {
  const bare = [...symbol].filter((c) => !isMark(c) && !isTie(c)).join(""), s = LETTERS[bare] ?? [...bare].map((c) => LETTERS[c] ?? c).join("");
  return s + (symbol.includes("ʰ") ? "h" : "") + (symbol.includes("ʷ") ? "w" : "") + (symbol.includes("ʲ") ? "y" : "") + (symbol.includes("ʼ") ? "'" : "");
}
