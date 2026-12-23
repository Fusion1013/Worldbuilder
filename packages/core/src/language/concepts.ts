/** What words are about, and meanings a language may still lack a word for (LANGUAGES.md §9.2). */
import type { LanguageSounds } from "./data.ts";
import { byLength, makeWord, seeded, tooLike, type NameWord } from "./generate.ts";
import { fieldsOf, fold, plainGloss, type Word } from "./lexicon.ts";
import { mainSpelling, spell } from "./orthography.ts";
import { pronounce, syllabify } from "./phonology.ts";

/** Semantic fields to start from; a world can use any others. */
export const FIELDS = ["body", "kinship", "people", "home", "food", "animals", "plants", "land", "water", "sea", "sky", "weather", "time", "number", "colour", "direction", "quality", "action", "motion", "mind", "feeling", "speech", "craft", "trade", "travel", "war", "rule", "law", "religion", "magic", "death", "place names"];

export interface Concept { gloss: string; pos: string; field: string; /** Other glosses that mean it. */ also: string[] }
export interface ConceptList { id: string; name: string; about: string; concepts: Concept[] }

/** `field pos: gloss=also=also, …` a line. */
const read = (text: string): Concept[] => text.trim().split("\n").flatMap((l) => {
  const m = /^\s*(.+?) (\w+): (.*)$/.exec(l)!;
  return m[3].split(", ").map((x) => { const [gloss, ...also] = x.split("="); return { gloss, pos: m[2], field: m[1], also }; });
});

const CORE = `
people pron: I=me, you=thou, we=us
people pron: this, that, who, what
quality det: not=no, all=every, many=much
number num: one, two
quality adj: big=large=great, long, small=little
people n: woman, man, person=human
animals n: fish, bird, dog=hound, louse=lice
plants n: tree, seed, leaf, root, bark
body n: skin, flesh=meat, blood, bone, fat=grease, egg, horn, tail, feather, hair, head, ear, eye, nose, mouth, tooth, tongue, claw=nail, foot, knee, hand, belly=stomach, neck, breast=breasts, heart, liver
action v: drink, eat, bite, see, hear, know, sleep, die, kill
motion v: swim, fly, walk=go, come, lie=lie down, sit, stand, give
speech v: say=speak
sky n: sun, moon, star
water n: water, rain
land n: stone=rock, sand, earth=soil=ground, mountain, path=road
sky n: cloud
home n: smoke, fire, ash=ashes
action v: burn
colour adj: red, green, yellow, white, black
time n: night
quality adj: hot=warm, cold, full, new, good, round, dry
people n: name`;
const MORE = `
people pron: he=she=it, they=them, here, there, where, when, how
quality det: some, few, other
number num: three, four, five
quality adj: wide, thick, heavy, short, narrow, thin, bad, rotten, dirty, straight, sharp, dull=blunt, smooth, wet, right=correct, near, far, old
kinship n: child, wife, husband, mother, father
animals n: animal=beast, snake, worm
plants n: forest=woods, stick, fruit, flower, grass
craft n: rope
body n: fingernail, leg, wing, guts=entrails, back
action v: suck, spit, vomit, blow, breathe, laugh, smell, think, fear=be afraid, live, fight, hunt, hit=strike, cut, split, stab, scratch, dig, swell
motion v: turn, fall, hold, squeeze, rub, wash, wipe, pull, push, throw, float, flow
craft v: tie, sew
number v: count
speech v: sing, play
weather v: freeze
water n: river, lake, sea, salt
weather n: dust, fog=mist, sky, wind, snow, ice
time n: day, year
direction adj: right side=right-hand, left=left side
direction prep: at, in=into, with
speech conj: and, if, because`;
const LISTS: [id: string, name: string, about: string, text: string][] = [
  ["core", "Core words", "About a hundred meanings nearly every language has a word for", CORE],
  ["basic", "Basic words", "Two hundred everyday meanings, the core ones among them", CORE + MORE],
  ["kinship", "Family", "Who is who at home", `
kinship n: mother, father, child, son, daughter, brother, sister, grandmother, grandfather, grandchild, aunt, uncle, cousin, nephew, niece, husband, wife, widow, widower, twin, orphan, ancestor=forefather, family, clan=kin, heir, bride, groom, in-law, foster child, bastard`],
  ["numbers", "Numbers", "To twenty, then the round ones", `
number num: zero=none, one, two, three, four, five, six, seven, eight, nine, ten, eleven, twelve, thirteen, fourteen, fifteen, sixteen, seventeen, eighteen, nineteen, twenty, thirty, forty, fifty, hundred, thousand, first, second, third, half, once, twice`],
  ["colours", "Colours", "From the commonest to the rarest", `
colour adj: white, black, red, green, yellow, blue, brown, grey=gray, purple, orange, pink, gold=golden, silver, pale=light, dark, bright`],
  ["directions", "Directions", "Where things are", `
direction n: north, south, east, west, left, right, middle=centre=center, top, bottom, edge, side
direction prep: above=over, below=under, before=in front of, behind=after, between, inside=in, outside, near, beyond, through, around, across, against, toward=to`],
  ["titles", "Titles and trades", "What people are called at court, in the temple and in the street", `
rule n: king, queen, prince, princess, emperor, lord, lady, duke, count, baron, chief=chieftain, steward, chancellor, judge, noble, commoner=peasant, slave=thrall, servant, freeman
war n: knight, captain, soldier=warrior, guard, archer, general, enemy, ally
religion n: priest, priestess, monk, prophet, god, goddess, temple, prayer, oath
magic n: wizard=mage, witch, spell, curse, ghost, demon, dragon, rune
craft n: smith, baker, miller, weaver, carpenter, mason, tanner, potter
trade n: merchant=trader, sailor, farmer, fisher=fisherman, shepherd, hunter, healer, scribe, bard, thief, beggar, innkeeper`],
  ["places", "Parts of place names", "What towns and hills are named after", `
place names n: ford, bridge, harbour=harbor=port=haven, town, village, city, farm=farmstead, fort=fortress=stronghold, castle, tower, wall, gate, market, mill, mine, church=temple, home=homestead, hall, well, crossing, road
land n: hill, mountain, valley=vale, ridge, cliff, cape=headland, island=isle, peninsula, field=meadow, plain, marsh=swamp=bog, moor=heath, cave, desert, beach=shore
water n: river, stream=brook, lake, spring, waterfall, bay, sea, mouth=estuary, pool
plants n: forest=wood, grove, oak, ash tree, pine, birch, thorn, reed
animals n: wolf, bear, raven, eagle, horse, deer=stag, ox, swan, boar
quality adj: old, new, high, low, deep, great=big, little=small, white, black, red, green, grey=gray, golden, cold, holy, dark, bright, long, broad=wide
direction adj: north=northern, south=southern, east=eastern, west=western, upper, lower`],
  ["life", "Daily life", "Food, home, work and travel", `
food n: bread, meat, milk, cheese, butter, beer=ale, wine, honey, salt, soup=stew, apple, grain=corn, flour, onion, bean, feast, hunger, oil
home n: house, door, window, roof, floor, bed, table, chair=stool, hearth, lamp, pot, bowl, cup, knife, spoon, basket, key, garden, clothes, cloak, shoe, hat, ring
craft n: iron, copper, gold, silver, wood, clay, cloth, wool, leather, glass, needle, hammer, axe, saw, rope, wheel
trade n: coin=money, price, debt, gift, scales, goods, tax
travel n: ship, boat, sail, oar, cart=wagon, horse, saddle, journey, guest, inn, map
war n: sword, spear, shield, bow, arrow, helmet, armour=armor, war, battle, peace, victory, wound, banner
animals n: cow, sheep, goat, pig, horse, chicken=hen, cat, mouse, bee, goose, wolf, bear, fox`],
  ["mind", "Mind and custom", "Feelings, beliefs and how people live together", `
feeling n: love, hate=hatred, fear, joy, anger, grief=sorrow, shame, hope, pride, courage, peace
feeling adj: happy, sad, angry, brave, tired, hungry, proud, afraid
mind n: truth, lie, dream, memory, thought, wisdom, secret, mind, reason
mind v: think, know, believe, remember, forget, want, choose, learn, teach
death n: death, grave, soul=spirit, ghost, funeral
law n: law, crime, judgement, right, promise, punishment, freedom, justice
religion n: god, prayer, sacrifice, blessing, sin, fate
speech n: word, name, story=tale, song, language=tongue, question, answer, letter, book
speech v: speak, ask, answer, call, promise, shout, whisper, sing
time n: day, night, morning, evening, week, month, year, spring, summer, autumn=fall, winter, today, tomorrow, yesterday, now`],
];
export const CONCEPT_LISTS: ConceptList[] = LISTS.map(([id, name, about, text]) => {
  const seen = new Set<string>();
  return { id, name, about, concepts: read(text).filter((c) => c.gloss && !seen.has(c.gloss) && !!seen.add(c.gloss)) };
});

const meaning = new Map<string, Concept>();
for (const l of [...CONCEPT_LISTS].reverse()) for (const c of l.concepts) for (const g of [c.gloss, ...c.also]) meaning.set(fold(g), c);
/** The field a meaning is most likely about, when a list has it. */
export function guessFields(gloss: string): string[] { for (const g of plainGloss(gloss)) { const c = meaning.get(g); if (c) return [c.field]; } return []; }

/** Which words a language has for each meaning of a list. */
export function conceptWords(words: Word[], list: ConceptList): { concept: Concept; words: Word[] }[] {
  const by = new Map<string, Word[]>();
  for (const w of words) for (const s of w.entry.senses) for (const g of plainGloss(s.gloss)) { const l = by.get(g); if (l) l.push(w); else by.set(g, [w]); }
  // "left" the direction isn't "left" the past of leave, but a gloss alone can't tell: only another part of speech with no match of its own counts
  return list.concepts.map((concept) => { const all = [...new Set([concept.gloss, ...concept.also].flatMap((g) => by.get(fold(g)) ?? []))]; const same = all.filter((w) => !w.entry.pos || w.entry.pos === concept.pos); return { concept, words: same.length ? same : all }; });
}

/** Fields in use and the usual ones, with how many words are about each; `food` counts those of `food/bread`. */
export function fieldCounts(words: Word[]): { field: string; count: number }[] {
  const m = new Map<string, number>();
  for (const w of words) for (const f of new Set(fieldsOf(w.entry).flatMap((x) => { const parts = x.split("/"); return parts.map((_, i) => parts.slice(0, i + 1).join("/")); }))) m.set(f, (m.get(f) ?? 0) + 1);
  return [...m].map(([field, count]) => ({ field, count })).sort((a, b) => a.field.localeCompare(b.field));
}

const LAST = new Set(["place names", "land", "water"]), FIRST = new Set(["place names", "land", "water", "plants", "animals", "quality", "colour", "direction", "sky"]);
const made = new WeakMap<Word[], NameWord[]>();
/** Words place names are put together from: `ford`, `hill` and `lake` can stand last, `old`, `red` and `wolf` first. Secret words stay out. */
export function nameWords(words: Word[]): NameWord[] {
  let out = made.get(words);
  if (!out) made.set(words, (out = words.flatMap(({ entry: e }) => {
    if (e.secret || e.obsolete || /[\s-]/.test(e.form) || !e.senses[0]?.gloss || (e.pos && e.pos !== "n" && e.pos !== "adj")) return [];
    const f = fieldsOf(e), last = e.pos !== "adj" && f.some((x) => LAST.has(x.split("/")[0])), first = f.some((x) => FIRST.has(x.split("/")[0]));
    return last || first ? [{ form: e.form, gloss: e.senses[0].gloss, last, first }] : [];
  })));
  return out;
}

/** Small words are said often, so they are short. */
const SMALL = new Set(["pron", "num", "prep", "conj", "det", "ptcl"]);
export interface WordSuggestion { form: string; ipa: string; /** The sounds need saying: the spelling could be read otherwise. */ word: string[] }
/** New words for a meaning: unlike the words there are. */
export function suggestWords(s: LanguageSounds, o: { pos?: string; count: number; seed: number; taken: Iterable<string> }): WordSuggestion[] {
  const p = s.phonology;
  if (!p?.inventory.length) return [];
  const rng = seeded(o.seed), spelling = mainSpelling(p, s.orthographies), used = new Set([...o.taken].map((x) => x.toLowerCase())), near = byLength(used), out: WordSuggestion[] = [];
  for (let tries = 0; out.length < o.count && tries < o.count * 40 + 200; tries++) {
    const word = makeWord(p, rng);
    if (!word) break;
    // when nothing else fits, longer words and near misses do
    if (SMALL.has(o.pos ?? "") && tries < o.count * 20 + 100 && syllabify(p, word).length > 1) continue;
    const form = spell(p, spelling, word);
    if (!form || used.has(form.toLowerCase()) || (tries < o.count * 20 + 100 && (form.length < 2 || tooLike(form.toLowerCase(), near)))) continue;
    used.add(form.toLowerCase());
    out.push({ form, ipa: pronounce(p, word), word });
  }
  return out;
}
