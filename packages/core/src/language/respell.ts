/** IPA as an English reader would say it: /ˈhla.vord/ is "HLAH-vord" (LANGUAGES.md §13.8). A rough guide, no more. */
const LONG: [string, string][] = [["aɪ", "eye"], ["ai", "eye"], ["aʊ", "ow"], ["au", "ow"], ["eɪ", "ay"], ["ei", "ay"], ["oʊ", "oh"], ["ou", "oh"], ["ɔɪ", "oy"], ["oi", "oy"], ["tʃ", "ch"], ["dʒ", "j"], ["ts", "ts"], ["dz", "dz"]];
const ONE: Record<string, string> = {
  a: "ah", ɑ: "ah", ɐ: "uh", æ: "a", e: "eh", ɛ: "eh", ə: "uh", ɜ: "ur", i: "ee", ɪ: "ih", ɨ: "ih", o: "oh", ɔ: "aw", ɒ: "o", u: "oo", ʊ: "uu", ʌ: "uh", y: "ü", ʏ: "ü", ø: "ö", œ: "ö", ɯ: "oo",
  p: "p", b: "b", t: "t", d: "d", ʈ: "t", ɖ: "d", k: "k", g: "g", ɡ: "g", q: "k", ɢ: "g", ʔ: "'", m: "m", n: "n", ɱ: "m", ɳ: "n", ɲ: "ny", ŋ: "ng", ɴ: "ng", f: "f", v: "v", ɸ: "f", β: "v", θ: "th", ð: "dh", s: "s", z: "z", ʃ: "sh", ʒ: "zh", ʂ: "sh", ʐ: "zh", ç: "hy", ʝ: "y",
  x: "kh", ɣ: "gh", χ: "kh", ʁ: "r", ħ: "h", ʕ: "'", h: "h", ɦ: "h", c: "ky", ɟ: "gy", r: "r", ɾ: "r", ɹ: "r", ʀ: "r", ɻ: "r", l: "l", ɫ: "l", ʎ: "ly", ɬ: "hl", ɮ: "zl", ɭ: "l", j: "y", w: "w", ʋ: "v", ɥ: "w", ʍ: "wh",
};
const VOWEL = /[aɑɐæeɛəɜiɪɨoɔɒuʊʌyʏøœɯ]/;
export function respell(ipa: string): string {
  const syllable = (s: string): string => {
    let out = "", i = 0;
    while (i < s.length) {
      const two = LONG.find(([k]) => s.startsWith(k, i));
      if (two) { out += two[1]; i += two[0].length; continue; }
      const c = s[i], next = s[i + 1];
      // a short vowel before a consonant in the same syllable needs no h: "hlaf" would be read as it should
      out += VOWEL.test(c) && next !== undefined && next !== "ː" && !VOWEL.test(next) && "eɛɪiɔoə".includes(c) ? ({ e: "e", ɛ: "e", ɪ: "i", i: "ee", ɔ: "o", o: "o", ə: "u" } as Record<string, string>)[c] : ONE[c] ?? (/[\p{Lu}\p{Ll}]/u.test(c) ? c : "");
      i++;
    }
    return out;
  };
  return ipa.normalize("NFD").replace(/[\u0300-\u0319\u031b-\u036f]/gu, "").split(/\s+/).map((w) => { const parts = w.replace(/ˈ/g, ".ˈ").replace(/ˌ/g, ".").split(".").filter((x) => x && x !== "ˈ"); return parts.map((p) => (p.startsWith("ˈ") && parts.length > 1 ? syllable(p.slice(1)).toUpperCase() : syllable(p.replace("ˈ", "")))).join("-"); }).join(" ");
}
