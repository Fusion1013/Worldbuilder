---
title: Worldbuilder — Language editor design
status: draft
version: 0.1
date: 2026-12-21
tags: [design, languages, conlang, lexicon, map]
---

# Worldbuilder — Language editor design

> A design for a dedicated editor for the **languages of a world**: their sounds, scripts, grammar and lexicons, how words change over time, how languages descend from each other and borrow from each other, and **where on the map they are spoken**. It builds on the vault model and type schemas ([DESIGN.md §4](DESIGN.md#4-the-vault-and-file-formats)), temporal properties ([§9.4](DESIGN.md#94-temporal-properties)), secrets ([§10](DESIGN.md#10-secrets-and-player-view)), distributions and where-queries ([GEOGRAPHY.md §6–7](GEOGRAPHY.md#7-distributions)), the relation model and boards ([RELATIONS.md](RELATIONS.md)) and population figures ([POPULATION.md](POPULATION.md)).
>
> The required parts:
> 1. **Grammar**: phonology, typology, inflection paradigms and syntax notes ([§6](#6-phonology), [§8](#8-grammar)).
> 2. **Lexicons**: dictionaries with senses, etymologies, semantic fields and a word generator ([§9](#9-lexicon)).
> 3. **Word evolution**: sound changes with dates, so a word's form can be read at any point in history ([§10](#10-word-evolution)).
> 4. **Language relations and groups**: family trees, dialects, borrowing, areal groups ([§11](#11-families-groups-and-relations)).
> 5. **The map**: where languages are spoken at the time cursor, and how they relate ([§12](#12-languages-on-the-map)).
>
> [§13](#13-the-rest-of-the-world-speaks-too) connects languages to the rest of the world (names, characters, notes, player view). [§19](#19-roadmap) splits the work into phases L1–L8.

---

## 1. Goals and principles

### 1.1 Goals

- **L1. One place for a language.** Everything about a language (sounds, spelling, grammar, words, history, speakers) is reachable from one editor, and every part links to the others: a paradigm table uses the phoneme inventory; a lexicon entry shows its paradigm and its etymology.
- **L2. Languages live in time.** A language has a span, speaker areas that grow and shrink, and words whose forms change. The time cursor shows the language as it was at that date, on the map and in the lexicon.
- **L3. Derive, don't copy.** A daughter language's words are computed from its ancestor through sound changes, so fixing a proto-word or a rule updates every descendant. Hand-made exceptions stay where the author puts them.
- **L4. Languages are on the map.** Speech areas are first-class map layers, at the time cursor, colored by family, with multilingual areas, isoglosses and relations between languages drawn on the map.
- **L5. Useful at the table and in the prose.** Names generated from a language's sounds and words, hover glosses in notes, translated place names on map labels, handouts in a world's script, and a player view that only shows what the players know.
- **L6. The vault is still the database.** Language data is readable and diffable on disk, with no hidden store. Obsidian users see language notes and their prose; the structured data sits in a sidecar next to them.
- **L7. Approachable for non-linguists.** Presets and plain-language labels for everything ("words usually end in a vowel" before "open syllables"), with the full linguistic detail one click away.
- **L8. Extensible.** Rule notations, generators, paradigm engines, map renderers, importers and exporters are plug-ins behind small interfaces ([§17](#17-extensibility-architecture)).

### 1.2 Principles carried over

- **Advisory, never blocking** ([DESIGN.md §4.6](DESIGN.md#46-type-schemas)): a word that breaks the phonotactics is flagged, not refused.
- **Nothing is dropped**: unknown fields in a language sidecar, unknown rule syntax or an unknown phoneme symbol load and round-trip untouched, and show in the Consistency panel.
- **Same time rules as everything else**: `fc-date` / `fc-end`, `key@date` temporal keys, step resolution, the global time cursor.
- **Same secrets as everything else**: secret notes, secret entries, `revealed-in`.
- **Same mutation pipeline**: every edit is a `Mutation` through `Vault.apply`, one undo step with a readable label.

### 1.3 Non-goals (for the first version)

- A research-grade linguistics tool (no full feature geometry, no optimality theory, no syntax trees beyond simple bracketing).
- Speech synthesis built in. IPA playback is a later, optional plug-in ([§13.8](#138-smaller-ideas)).
- Machine translation of free text. The translation helper glosses word by word using the lexicon and paradigms; it doesn't write sentences.
- Real-time collaborative editing of a lexicon (same as DESIGN.md §1.2).
- Real-world language data. The editor is for invented languages; importing a real language's lexicon is possible through CSV but not a goal.

### 1.4 Target users

| User | Needs |
|---|---|
| **The casual worldbuilder** | "Make me names that sound Thessan." A few dozen words, one script, languages coloring the map. Presets, a word generator, no IPA required. |
| **The game master** | Place and NPC names on demand, which languages a region speaks, handouts in a script, what the players can read. |
| **The conlanger** | Full phonology, paradigms, a 3,000-word lexicon, a proto-language with five daughters derived by ordered sound changes, interlinear glossed texts. |

The editor serves all three by layering: the overview and generator are the casual path; every deeper tab is optional.

---

## 2. Concepts and glossary

| Term | Meaning |
|---|---|
| **Language** | A note of type `language` (or a type that extends it): one language, stage, dialect or proto-language. |
| **Stage** | A language at a period of its history (Old Aldic, Middle Aldic, Aldic). Each stage is its own language note, linked to the one before by `descends-from`. |
| **Proto-language** | A reconstructed or unattested ancestor (Proto-Erathic). Usually the root of a family tree, and usually where words are authored. |
| **Dialect** | A language note with `dialect-of`. Shares most data with its parent and overrides some ([§3.5](#35-dialects-and-inheritance)). |
| **Family** | All languages that descend from one proto-language, computed from `descends-from`. |
| **Group** | Any named set of languages: a branch of a family (genetic), an areal group or sprachbund (contact), or a custom set ("official languages of Aldor"). |
| **Language sidecar** | `<Language>.lang.json` next to the note: phonology, orthographies, grammar, sound changes and lexicon ([§3.2](#32-where-language-data-lives)). |
| **Phoneme** | A distinctive sound of the language, written in IPA, with features (place, manner, voice, height…). |
| **Sound class** | A named set of phonemes used in patterns and rules: `C` consonants, `V` vowels, `N` nasals, custom classes. |
| **Phonotactics** | Which syllables and sequences are allowed (`(C)(R)V(N)`), used by the generator and checks. |
| **Orthography** | A mapping from phonemes to spelling: a romanization or a native script. A language can have several. |
| **Script** | A writing system with glyphs: an alphabet, abjad, syllabary or logography, drawn from a font or SVG glyphs. |
| **Paradigm** | A table of inflected forms (noun cases × numbers, verb persons × tenses), generated by inflection rules. |
| **Entry** | One lexicon item: a headword with its forms, senses, part of speech, etymology and dates. |
| **Etymon** | The earlier word an entry comes from: an entry in an ancestor stage, a loan source, or a derivation from a root. |
| **Cognate set** | All entries across languages that descend from the same etymon. |
| **Sound change** | A dated rule that rewrites forms (`p > f / V_V`), applied to an ancestor's words to get a descendant's. |
| **Override** | A manually set form or sense in a derived language that replaces the computed one. |
| **Speech area** | Where a language is spoken at a time, with a share of speakers and a role, from where-queries, drawn areas or place properties ([§3.6](#36-where-a-language-is-spoken)). |
| **Role** | What a language is used for in an area: `native`, `vernacular`, `official`, `liturgical`, `trade`, `literary`, `secret`. |
| **Isogloss** | A line on the map separating areas that differ in one feature or word ("*bread* is *hlaf* north of here, *pann* south"). |
| **Text** | A note holding a passage in a language, with interlinear glosses and a translation ([§8.6](#86-interlinear-glossed-examples-and-texts)). |

---

## 3. Data model

### 3.1 The language note

A language is a note, so it shows in the explorer, can be linked, searched, filtered, put on a timeline and kept secret, and its prose works in Obsidian.

```markdown
---
type: language
aliases: [Aldish, "the King's tongue"]
native-name: "Aldisc"
code: ald                              # short id for glosses, lexicon refs and exports
fc-date: "0700"                        # first attested, or when it split from its ancestor
fc-end: ""                             # still spoken
descends-from: "[[Middle Aldic]]"
family: "[[Erathic languages]]"        # optional; computed from descends-from if missing
groups: ["[[Western Erathic]]", "[[Salt Coast Sprachbund]]"]
status: living                         # living | endangered | dead | extinct | revived | liturgical | constructed
speakers: 410000
speakers@0900: 180000
spoken-in:
  - "[majority native] within [[Aldor]]"
  - "[minority native] within [[The Marches]] and not within 30 of [[Duskmere]]"
  - "[trade] within 15 of [[The Salt Road]]"
official-in@0905: ["[[Aldor]]"]
scripts: ["[[Aldic runes]]", "[[Imperial letters]]"]
color: "#3d6fb6"                       # map color; defaults to a shade of the family color
lang-data: "[[Aldic.lang.json]]"
---
# Aldic

The language of Aldor and of the royal court in Varn. Descended from Middle Aldic after
the founding of Varn, it absorbed many Thessan sea words during the Salt War...

## Grammar notes

Aldic keeps four cases in pronouns but only two in nouns...

> [!secret] GM only
> The Lantern Company's cant is an Aldic dialect with a deliberately scrambled lexicon.
```

```yaml
# _worldbuilder/types/language.yaml (starter schema)
name: Language
icon: speech
color: "#3d6fb6"
dates: { start: First attested, end: Last spoken }
fields:
  native-name:  { type: text }
  code:         { type: text }
  descends-from: { type: links, target: [language], kind: descends-from, temporal: step }
  dialect-of:   { type: link,  target: [language], kind: dialect-of }
  family:       { type: link,  target: [language, language-group] }
  groups:       { type: links, target: [language-group], kind: member }
  borrows-from: { type: links, target: [language], kind: borrows-from, temporal: step }
  status:       { type: enum, values: [living, endangered, dead, extinct, revived, liturgical, constructed], temporal: step }
  speakers:     { type: number, temporal: linear }
  spoken-in:    { type: where, multiple: true, temporal: step }
  not-spoken-in: { type: where, multiple: true, temporal: step }
  official-in:  { type: links, target: [region, faction, city], temporal: step }
  scripts:      { type: links, target: [script], temporal: step }
  color:        { type: color }
  lang-data:    { type: file, extension: lang.json }
locality:
  section: people                      # the inspector lists languages under "People"
map:
  renderer: speech-area                # §12
```

Language notes keep working without a sidecar: a language with only a name, a color and `spoken-in` is already useful on the map. The sidecar is created the first time the user opens a structured tab (Phonology, Grammar, Lexicon…).

Two companion types:

- **`language-group`**: a named group that is not itself a language (a branch label like "Western Erathic", a sprachbund, a custom set). Fields: `kind: genetic | areal | political | custom`, `members` (optional; genetic groups compute members from the tree), `color`, `spoken-in` (optional, for areal groups drawn as zones).
- **`script`**: a writing system note ([§7.2](#72-scripts)).

### 3.2 Where language data lives

Structured language data is large (a lexicon can hold thousands of entries with senses and etymologies) and has a deep shape (paradigms, rule lists). Following the precedent of scenarios and map art ([DESIGN.md §4.8](DESIGN.md#48-other-sidecar-files)), it lives in a **sidecar file** next to the note:

```text
Languages/
  Aldic.md                   # the note: metadata, prose, secrets
  Aldic.lang.json            # phonology, orthographies, grammar, sound changes, lexicon
  Proto-Erathic.md
  Proto-Erathic.lang.json
  Words/
    Varn (word).md           # optional word notes (§9.6)
  Texts/
    The Founding Oath.md     # a text note with interlinear glosses (§8.6)
```

```jsonc
// Aldic.lang.json (shape; abbreviated)
{
  "format": 1,
  "language": "Aldic",                       // the owning note, for repair after renames
  "phonology": { "inventory": [...], "classes": {...}, "phonotactics": {...}, "stress": {...}, "allophony": [...] },
  "orthographies": [ { "id": "latin", "default": true, "rules": [...] }, { "id": "runes", "script": "Aldic runes", "rules": [...] } ],
  "grammar": { "typology": {...}, "categories": [...], "parts-of-speech": [...], "inflection": [...], "derivation": [...] },
  "evolution": { "from": "Middle Aldic", "changes": [...], "overrides": {...} },
  "lexicon": [
    { "id": "01HZX3…", "form": "hlaf", "pos": "n", "class": "a-stem", "senses": [{ "gloss": "bread", "fields": ["food"] }],
      "etymon": { "lang": "Middle Aldic", "entry": "01HZW1…" }, "attested": "0710" },
    …
  ]
}
```

- **Stable entry ids** (ULIDs) so etymologies, cognate sets, word notes and text glosses survive edits to the headword.
- **Diff-friendly**: pretty-printed, stable key order, one lexicon entry per line, like the other sidecars.
- **Derived data is not stored.** A daughter's sidecar holds its own rules, overrides and its own new words (coinages, loans), never the computed forms of inherited words ([§10.4](#104-derived-overrides-and-exceptions)). Computed lexicons live in the per-device cache.
- Obsidian Sync users need "Sync all other types" for `.lang.json`, as for other sidecars ([DESIGN.md §4.10](DESIGN.md#410-what-syncs-and-what-stays-on-this-device)); the same first-run notice covers it.

For Obsidian readers, the language note can embed a **generated dictionary or paradigm** with a fenced block that Worldbuilder renders and Obsidian shows as code:

````markdown
```wb-lexicon
lang: Aldic
filter: field = food
columns: [form, ipa, pos, gloss, etymology]
```
````

An **Export to Markdown** command also writes a static, readable dictionary note for people who don't use Worldbuilder ([§15](#15-import-and-export)).

### 3.3 Language stages and time

Languages change continuously, but authors think in stages. The model supports both:

- **Stages are notes**: *Proto-Erathic* (c. 0100–0400) → *Old Aldic* (0400–0700) → *Middle Aldic*… Each stage has a span and `descends-from`.
- **Sound changes have dates** ([§10.2](#102-sound-change-rules)), so the form of a word at **any** date between two stages can be computed: apply the ancestor's form plus every change dated up to T. The lexicon's time mode and hover glosses use this ([§10.6](#106-reading-a-word-at-any-date)).
- **Speech areas and speakers** are temporal (`spoken-in@0900`, `speakers@0900`), like any other property.
- A **split** happens when two notes descend from the same parent with overlapping spans: Middle Aldic → Aldic and Marcher. The split date is the earliest `fc-date` of the daughters, or set on the relation (`descends-from@0700`).
- **Death and revival**: `status@1012: extinct`, `status@1035: revived`. A dead language can keep roles (`[liturgical]`) in its speech areas.

### 3.4 Language relations

Language relations are relation kinds in the relation registry ([RELATIONS.md §3.3](RELATIONS.md#33-the-relation-registry)), so boards, the relation popover, map arcs, queries and checks work for languages with no extra code. A built-in category `linguistic` adds:

```yaml
# built in; can be overridden in _worldbuilder/relations.yaml
categories:
  linguistic: { color: "#6a4c93" }
kinds:
  descends-from:
    label: "descends from"
    inverse: "ancestor of"
    category: linguistic
    layout: descent                 # family-tree layout, with a time axis (§11.2)
    endpoints: [language, language]
  dialect-of:
    label: "dialect of"
    inverse: "has dialect"
    category: linguistic
    layout: cluster                 # dialects drawn inside their language's hull
  borrows-from:
    label: "borrows from"
    inverse: "lends to"
    category: linguistic
    weight-by: loan-count           # line width from the number of loans (computed)
    style: { dash: true }
  mixed-from:
    label: "mixed from"             # pidgins, creoles, mixed languages: several parents
    category: linguistic
    layout: descent
  substrate:
    label: "has substrate"          # an older language that left traces (place names, sounds)
    category: linguistic
    style: { dash: [2, 4] }
  intelligible-with:
    label: "understood by speakers of"
    category: linguistic
    asymmetric: true                # Aldic speakers follow Marcher better than the reverse
    value: { min: 0, max: 1 }       # 0 = not at all, 1 = fully
  member:                           # existing kind, reused for groups
```

Two kinds of relation data:

- **Authored**: `descends-from`, `dialect-of`, `mixed-from`, `substrate` and declared `borrows-from` on the language note, and an explicit `intelligible-with` on a relationship note when the author wants to set it.
- **Computed**: loan counts per pair (from lexicon etymologies), lexical similarity (shared cognates, [§11.4](#114-lexical-similarity-and-intelligibility)), an **estimated** intelligibility when none is authored, and roll-ups (two families in contact because some of their languages are).

### 3.5 Dialects and inheritance

A dialect shares almost everything with its parent. Copying the whole sidecar would make the two drift, so a dialect sidecar holds **only differences**:

- **Phonology**: added, removed or changed phonemes; extra allophony rules ("Marcher /r/ is [ʁ]").
- **Sound changes**: extra rules applied after the parent's, usually dated (Marcher's 9th-century vowel shift).
- **Lexicon**: replaced entries (a different word for *bread*), added local words, removed words, changed senses.
- **Grammar**: overridden paradigm cells or rules.

Everything not overridden is inherited and shown in the editor in grey with "from Aldic". **Detach** turns a dialect into a full language (copies the inherited data) when it has drifted far enough, which is how a dialect becomes a daughter language: set `descends-from` and remove `dialect-of`, in one command that keeps all data.

Dialect continua (A understands B, B understands C, A barely understands C) come from `intelligible-with` values and show in the matrix and on the map ([§12.5](#125-relations-and-intelligibility-on-the-map)).

### 3.6 Where a language is spoken

Where a language is spoken is the core of the map view. Three sources, all optional, combined by precedence:

**A. Where-queries on the language note** (from GEOGRAPHY.md). `spoken-in` uses the same where-query language as `found-in`, with a bracketed prefix for **share** and **role**:

```yaml
spoken-in:
  - "[majority native] within [[Aldor]]"
  - "[45% native] within [[The Marches]]"
  - "[minority] within 20 of coast and within [[Thessan Isles]]"
  - "[trade] within 15 of [[The Salt Road]] or within 10 of any tag:port"
  - "[liturgical] within 2 of any type = temple"
not-spoken-in: "within [[The Grey]]"
```

Share words map to numbers in config (`dominant` 90, `majority` 60, `common` 35, `minority` 15, `rare` 3), or are given as percentages. Roles default to `native`.

**B. Drawn speech areas.** A language note can have an area `shape`, temporal like any border (`shape@0905: "[[aldic.0905.geojson]]"`), for the cases a query can't express. Drawn and queried areas are unioned, as with distributions.

**C. Place properties.** A region, city or other place can list its languages, commonest first, each with a share and what it is used for. This is the most specific source, and decides alone who speaks what natively there:

```yaml
---
type: city
languages:
  - "[[Aldic]] 70% native official"
  - "[[Thessan]] 20%"               # native when no use is given
  - "[[Salen Cant]] 10% native trade"
languages@0880:                      # the first dated list: nothing is known before it
  - "[[Aldic]] 80% native official"
  - "[[Thessan]] 20%"
languages@1036: ["[[Aldic]] 90% native official"]   # Thessans expelled in the Salt War
languages@1039: ["[[Aldic]] 70% native official", "[[Thessan]] 20%", "[[Salen Cant]] 10% native trade"]
---
```

Each entry is one text, not three parallel lists: a dated version, or an entry players don't get, would shift shares to the wrong language. A share said with several uses is the native speakers'. The properties form shows each entry as a row: language, share, uses.

**Resolution.** For a point P at time T, the engine collects every speech community whose area contains P, with its share and role, from sources C, then A and B, then inheritance from a parent space ([GEOGRAPHY.md §4.5](GEOGRAPHY.md#45-nested-spaces-inheritance)). Shares are normalized per role group (native shares sum to at most 100; trade and liturgical languages are listed separately because they are second languages). The result is a **language profile** for P:

```text
Port Salen, 1040
  Native     Aldic 70% · Thessan 20% · other 10%
  Trade      Salen Cant (most adults)
  Official   Aldic
  Liturgical Old Aldic (temples)
```

**Speaker counts.** When places have populations ([POPULATION.md](POPULATION.md)), speakers per language are computed from shares × population, summed over places and regions. The language's `speakers` property can be filled from that (a suggestion, never written silently), and the Consistency panel flags a big gap between the authored and computed numbers.

**Characters** carry their own languages ([§13.2](#132-characters-and-factions)); they don't feed the map, but the map can show where a character can make themselves understood.

---

## 4. Architecture overview

```mermaid
flowchart LR
    subgraph Vault["Vault"]
        LN["Language notes (.md)"]
        LS["Language sidecars (.lang.json)"]
        WN["Word and text notes"]
        PL["Place notes: languages, shares"]
        SC["Script notes + glyph assets"]
    end
    subgraph Core["packages/core/src/language"]
        MOD["Language model + inheritance"]
        PH["Phonology: inventory, classes, syllabifier"]
        ORT["Orthography: transliterator"]
        INF["Inflection engine"]
        SCE["Sound change engine"]
        LEX["Lexicon index: search, reverse, cognates"]
        GEN["Generators: words, names"]
        AREA["Speech areas @ T"]
        LCHK["Checks"]
    end
    subgraph Shared["Existing core"]
        WQ["Where-query + ranges (GEOGRAPHY)"]
        RG["RelationGraph (RELATIONS)"]
        TIME["Time engine"]
        POP["Population"]
    end
    subgraph UI["apps/desktop/src/language"]
        LE["Language editor (tabs)"]
        LB["Family board"]
        LM["Map layers: speech areas, isoglosses"]
        GL["Gloss hovers, name generator, translator"]
    end
    LN & LS --> MOD
    MOD --> PH --> ORT
    MOD --> INF & SCE & LEX & GEN
    SCE --> LEX
    LN & PL --> AREA
    WQ & TIME & POP --> AREA
    MOD --> RG
    AREA --> LM
    RG --> LB & LM
    LEX & INF & ORT --> LE & GL
    LE -- "Mutations (Vault.apply)" --> Vault
```

- The **language model** reads a note and its sidecar, applies dialect inheritance, and gives every other module one resolved `Language` object.
- The **sound change engine** turns an ancestor's lexicon into a descendant's computed lexicon, cached per (language, rule set revision, ancestor revision).
- **Speech areas** reuse the where-query compiler and range cache from GEOGRAPHY.md; a speech community is a distribution with a share and a role.
- Language relations are **extracted into the shared RelationGraph**, so the family board is a board ([RELATIONS.md §5](RELATIONS.md#5-boards)) with language presets.
- Heavy work (deriving 5 daughters × 3,000 words, computing speech areas, lexical similarity) runs in a **web worker**.

---

## 5. The language editor

### 5.1 Opening it

- From a language note: the **Open language editor** button in the note panel, or double-click the note in the explorer with the editor set as the default view for `language`.
- From the **Languages** pane: a list of all languages grouped by family, with search, a mini tree and "New language…".
- From the map: click a speech area → **Edit language**.

The editor is one dockable panel ([DOCKING.md](DOCKING.md)) with tabs; each tab can also be popped out on its own (the lexicon on one monitor, the evolution rules on another).

### 5.2 Layout

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Aldic ▾  (Western Erathic · living · 410k)   Orthography: Latin ▾   1040 ⏱  ⋯   │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Overview │ Sounds │ Writing │ Grammar │ Lexicon │ Evolution │ Relations │ Map │ Texts │
├───────────────────┬──────────────────────────────────────────┬───────────────────┤
│ Lexicon           │  hlaf   /hlaːf/   n. (a-stem)            │ Inspector         │
│ 🔍 bread          │  ───────────────────────────────────     │  Etymology        │
│ ☐ food ☐ sea      │  1. bread, loaf                          │  PE *klaipaz      │
│ ┌───────────────┐ │  2. (fig.) livelihood                    │   → OA hlaip      │
│ │ hlaf    bread │ │                                          │   → MA hlaif      │
│ │ hlafwerd lord │ │  Paradigm                                │   → hlaf          │
│ │ hlæfdige lady │ │        sg       pl                       │  [Trace rules]    │
│ │ …             │ │  nom   hlaf     hlafas                   │  Cognates         │
│ └───────────────┘ │  obl   hlafe    hlafum                   │  Marcher lof      │
│ 3,112 entries     │  Runes: ᚻᛚᚪᚠ                            │  Thessan (loan)   │
│ [+ Word] [Gen ✦]  │                                          │   lafa            │
├───────────────────┴──────────────────────────────────────────┴───────────────────┤
│ Time  ◀ ──────────────────────────────●──────── ▶ 1040  (shared time bar)        │
└──────────────────────────────────────────────────────────────────────────────────┘
```

- The **header** switches language (with siblings and ancestors one keystroke away), orthography (how forms are shown everywhere in the editor), and the **time mode**: follow the global time cursor, or show the language at its own stage.
- The **inspector** on the right follows the selection in any tab: an entry's etymology and cognates, a phoneme's words and rules, a rule's examples.
- The shared **time bar** at the bottom drives forms ([§10.6](#106-reading-a-word-at-any-date)), speech areas and status.

### 5.3 Overview tab

A one-page summary that is also the casual user's whole editor:

- Name, native name (rendered in each orthography), status, speakers at T, span, family path ("Proto-Erathic › Western › Aldic").
- **Feel presets**: pick a starting sound from presets ("harsh northern", "flowing island", "clipped desert") or from another language, then tweak with sliders ("more vowels", "longer words", "more consonant clusters"). Presets fill the phonology and phonotactics ([§6.5](#65-presets-and-the-plain-language-view)).
- **Sample**: ten generated words and names, a sample paradigm, and the language's name for a few chosen places, refreshed with one click.
- Mini map of the speech area at T and a mini family tree.
- Counts and health: entries, entries without senses, rules, open checks.

---

## 6. Phonology

### 6.1 Inventory

The **Sounds** tab shows IPA charts: a consonant chart (place × manner, voiceless/voiced pairs) and a vowel trapezoid, like the IPA chart, with every cell clickable:

- Click a cell to add or remove the phoneme; unknown symbols can be typed and given features by hand.
- Each phoneme has **features** (place, manner, voicing, height, backness, rounding, length, nasality…) used by rules and generators, filled automatically for standard IPA.
- Each phoneme has a **frequency weight** for the generator, and a plain-language description ("like the *th* in *thin*") shown to non-linguists.
- **Usage**: the inspector lists how many entries use the phoneme and which rules touch it; removing a used phoneme asks what to do with those words (keep and flag, or map to another phoneme).
- Suprasegmentals: length, tone (with tone letters or numbers), stress marks.

### 6.2 Sound classes

Named sets used by phonotactics, rules and the generator:

```text
C = consonants        V = vowels          N = m n ŋ
R = l r               S = p t k           F = f θ s h
L = aː eː iː oː uː    (long vowels)
```

Classes can be defined by listing phonemes or by features (`[+voice -sonorant]`), and are shared by all tools of the language. Dialects inherit them.

### 6.3 Phonotactics and syllables

- **Syllable templates**: `(S)(R)V(N)`, `(F)V(C)`, with weights, plus word-level templates (number of syllables, weighted).
- **Constraints**: forbidden sequences (`*ŋ#`, `*tl`), allowed onsets and codas as lists, sonority rules as an option.
- A **syllabifier** splits any form into syllables, used for stress, rules with syllable environments, scripts that write syllables, and the checks.

### 6.4 Stress, tone and allophony

- **Stress rule**: fixed (first, penultimate, last), weight-sensitive, or lexical (marked per entry).
- **Tone**: tone inventory and, optionally, tone sandhi rules.
- **Allophony**: rules in the same notation as sound changes ([§10.2](#102-sound-change-rules)) but applied to phonemic forms to get the phonetic form (`/hlaːf/ → [hɬaːf]`). The lexicon can show phonemic, phonetic, or both.

### 6.5 Presets and the plain-language view

Every phonology setting has a plain-language view: "Words mostly end in vowels", "Clusters at the start: often (st, kr, bl)", "Sounds that don't exist in English: ð, x, ɬ". Presets are small files in `_worldbuilder/language-presets/` (built-ins plus the user's own) holding an inventory, weights, classes and templates; **Save as preset** captures the current language's sound so other languages can start from it.

---

## 7. Writing: orthographies and scripts

### 7.1 Orthographies

An orthography maps phonemic forms to spellings. Rules are ordered rewrites with context:

```text
# Latin orthography for Aldic
aː > á
θ  > th
ð  > th
ʃ  > sc
k  > c / _[aou]
k  > k
x  > h / #_
```

- A language has one **default** orthography and any number of others (a scholarly romanization, the native script, an archaic spelling).
- **Two directions**: phoneme → spelling is always available; spelling → phoneme is computed when the rules are reversible, and otherwise lexicon entries store both (`form` and `ipa`).
- **Historical spelling**: an orthography can be **frozen** at a date (spellings stop following sound changes after 0900), giving realistic silent letters: the spoken form keeps changing while the written form stays.
- Every place that shows a form (lexicon, paradigms, glosses, map labels, name generator) uses the chosen orthography.

### 7.2 Scripts

A script is a note with glyphs:

```yaml
---
type: script
kind: alphabet                  # alphabet | abjad | abugida | syllabary | logography | mixed
direction: ltr                  # ltr | rtl | ttb | boustrophedon
font: "[[AldicRunes.ttf]]"      # optional: a font in the vault
glyphs: "[[aldic-runes.glyphs.json]]"   # optional: SVG glyphs drawn or imported in the glyph editor
used-by: ["[[Old Aldic]]", "[[Aldic]]"]
fc-date: "0450"
---
```

- **Glyph editor**: draw glyphs (vector strokes with a simple pen, snapping to a grid and guides), import SVGs, or map to an existing font's code points. Ligatures and contextual forms (initial, medial, final) for scripts that need them.
- **Writing rules** come from an orthography whose output alphabet is the script's glyph names, so syllabaries and abugidas (where one glyph is a syllable or a consonant with a vowel mark) work through syllabified input.
- Glyphs are world assets ([DESIGN.md §4.9](DESIGN.md#49-world-assets-and-overrides)), so they can be overridden and exported as packs, and used as map stamps.
- **Font export**: build a `.ttf`/`.woff2` from the glyphs (with Private Use Area code points) so the script can be typed in other apps.
- **Rendering**: a script is shown in the editor, in notes ([§13.4](#134-languages-in-notes)), on map labels and in handout exports.

**As built (L8, second part):** drawn letters are lines of points in a `.glyphs.json` file, which `glyphs` names; which languages use a script is said by `scripts` on the language (not `used-by`), and a text names its own with `script`; words show in a script through a `wb-script` block; shapes can be taken out of a font, but a `font` on the note does nothing. Not built: WOFF2, scripts on map labels, letters as map stamps, the script keyboard. See the [report](PHASEL8B.md).

### 7.3 Typing

- An **IPA keyboard** panel and shortcuts (`th` → θ, `S` → ʃ, configurable) in every field that takes phonemes.
- A **script keyboard** generated from the glyphs for typing in the native script.
- Forms can be typed in any orthography and are converted to phonemes when the orthography is reversible.

---

## 8. Grammar

**As built (L5):** tables are lines of text (`obl pl: -um`, `past = i > a`), kept under `grammar` in the `.lang.json`; a gloss is worked out when shown and not written into the note; §8.1 is only described, not used for translating or checks yet. The full notation is in the Grammar tab under *How to write them*, and the differences are in the [report](PHASEL5.md).

### 8.1 Typology

A settings sheet with presets and plain-language descriptions, used by the translation helper, the gloss tools and the checks, and shown as a summary in the Overview:

| Setting | Examples |
|---|---|
| Basic word order | SOV, SVO, VSO, free |
| Modifier order | adjective before noun, genitive after noun, prepositions or postpositions |
| Morphological type | isolating, agglutinative, fusional, polysynthetic (a slider, not a box) |
| Alignment | nominative–accusative, ergative–absolutive, split |
| Head marking | head-marking, dependent-marking |
| Pro-drop, articles, copula, questions | yes/no and how |

### 8.2 Parts of speech and categories

- **Parts of speech**: noun, verb, adjective, adverb, pronoun, particle… extendable, each with its own abbreviation for the lexicon and glosses.
- **Grammatical categories** with values: case (nom, acc, gen, dat…), number (sg, du, pl), gender or noun class, person, tense, aspect, mood, evidentiality, politeness, definiteness. Values use the **Leipzig glossing** abbreviations by default (`NOM`, `PL`, `PST`), so glosses come out standard.
- **Inflection classes** per part of speech (a-stems, i-stems, strong verbs…), set on each lexicon entry or guessed from its form by a rule ("nouns ending in -a are a-stems").

### 8.3 Inflection rules and paradigms

Paradigms are not typed cell by cell: they are **generated** from rules, and only exceptions are typed.

```yaml
# Grammar → Inflection (shown as a form; stored in the sidecar)
- pos: n
  class: a-stem
  axes: [case, number]
  rules:
    - { cells: [nom, sg], form: "{stem}" }
    - { cells: [obl, sg], form: "{stem}e" }
    - { cells: [nom, pl], form: "{stem}as" }
    - { cells: [obl, pl], form: "{stem}um" }
  stem: "{form}"                       # or a rule that strips/changes the lemma
- pos: v
  class: strong
  axes: [tense, person, number]
  stems: { present: "{form}", past: "ablaut(e>a, i>a, u>o)" }
  rules:
    - { cells: [pst, 3, sg], form: "{past}" }
    - …
```

- Rules can use **affixes**, **stem changes** (ablaut, umlaut, consonant mutation), **reduplication**, **infixes** and **suppletion** (a different stem for some cells).
- Affixes can trigger **morphophonology**: rules in sound-change notation applied at morpheme boundaries (`a+e > e`, final devoicing), so `hlaf + e` comes out right.
- **Paradigm view**: pick any entry and see its full table, with each cell's derivation on hover ("stem *hlaf* + obl.sg *-e*"). Click a cell to override it for that entry only (irregular forms).
- **Class view**: the class's table on a sample word, and a list of all entries in the class.
- **Agreement** notes (adjectives agree with nouns in case and number) are part of the typology and used by the translation helper.

### 8.4 Derivation

Word-formation rules make new lexicon entries from existing ones:

```text
-werd   n → n     "keeper of X"       hlaf → hlafwerd "lord" (lit. loaf-keeper)
-ig     n → adj   "full of X"
ge-…-e  n → n     collective
compound n+n      head-final
```

- **Derive…** on an entry lists the rules that apply and previews the results, with meaning templates ("keeper of {gloss}") the user then edits.
- Derived entries keep a link to their base and rule, so the etymology shows *hlafwerd* = *hlaf* + *-werd*, and the derivation is re-run if the base changes form.

### 8.5 Syntax and grammar prose

Structured data can't hold everything. Grammar prose lives in the **language note body** under headings, and the Grammar tab shows the note's headings beside the structured sections, with links both ways:

- A prose section can embed a live paradigm (`wb-paradigm` block), a rule list, or a glossed example, so the grammar write-up never goes out of date.
- **Grammar book export**: the note's prose plus the generated tables, inventory charts and examples as one PDF or Markdown document ([§15](#15-import-and-export)).

### 8.6 Interlinear glossed examples and texts

Example sentences and longer texts use a `gloss` block with the standard three lines plus an optional native-script line and a free translation:

````markdown
```gloss lang=Aldic
hlafwerd-as  sweor-on   ofer  stan-e
lord-PL      swear-PST.3PL  over  stone-OBL
"The lords swore over the stone."
```
````

- The editor **auto-glosses**: type the first line and the gloss line is filled from the lexicon and paradigms (segmenting known affixes), with unknown words underlined and **Add to lexicon** in their menu.
- Glossed words link to their entries, so renaming or changing a word updates the gloss (or flags it if the form no longer matches).
- A **text note** (`type: text`, with `lang`, `fc-date`, `author`, `script`) holds a longer passage: an oath, a poem, a letter. Texts are a **corpus**: the lexicon shows usage examples and a word frequency from them, and a text can be shown at its date's word forms or re-derived at another date ("how would this oath read in Old Aldic?").

---

## 9. Lexicon

### 9.1 Entries

| Field | Meaning |
|---|---|
| `id` | Stable ULID. |
| `form` | Headword (lemma) as it is spelled in the main orthography. |
| `ipa` | Its sounds, when the spelling doesn't say. |
| `pos`, `class` | Part of speech and inflection class. |
| `senses` | One or more: `gloss` (short), `definition` (long), semantic `fields`, `register` (formal, slang, poetic, taboo), example ids from texts. |
| `etymon` | Where the word comes from ([§9.3](#93-etymologies)). |
| `attested` / `obsolete` | Dates the word enters and leaves the language; temporal like everything else. |
| `irregular` | Overridden paradigm cells. |
| `tags`, `notes` | Free tags and notes. |
| `secret` | GM-only entry (a word of power, a cult's code word). |
| `variants` | Other spellings. |

Senses can change over time (`senses` with `from`/`to` dates), which is how semantic shift is recorded ([§10.5](#105-beyond-sound-change)).

### 9.2 The lexicon view

- **Table** with sortable, filterable columns (form, IPA, part of speech, gloss, field, etymology, dates), virtualized for tens of thousands of rows.
- **Search** in both directions: by form (in any orthography, accent-insensitive, with sound-alike matching), by gloss and definition (**reverse dictionary**: "What's the Aldic for *harbor*?"), and by query (`pos = v and field = sea and etymon.lang = Thessan`).
- **Semantic field browser**: a tree of fields (body, kinship, sea, food, war, magic…) with counts, seeded from a built-in field list the user extends.
- **Concept lists**: built-in lists of core meanings (a Swadesh-style 100- and 200-meaning list, plus worldbuilding lists for kinship, numbers, colors, directions, titles and common place-name parts) show which meanings have no word yet. **Fill gaps** walks through them with generated suggestions.
- **Quick entry**: one line per word (`hlaf n. bread; loaf`), parsed and previewed before writing, like the relation editor's keyboard entry ([RELATIONS.md §9.1](RELATIONS.md#91-creating-relations)).
- **Time mode**: show the lexicon as it was at T: words not yet attested or already obsolete are hidden or faded, forms are those at T ([§10.6](#106-reading-a-word-at-any-date)).

### 9.3 Etymologies

Every entry can say where it comes from. Etymon kinds:

| Kind | Example | Stored as |
|---|---|---|
| **Inherited** | Aldic *hlaf* ← Middle Aldic *hlaif* | Implicit: the entry is computed from its ancestor ([§10](#10-word-evolution)) |
| **Derived** | *hlafwerd* = *hlaf* + *-werd* | `{ derive: rule-id, base: entry-id }` |
| **Compound** | *stanford* = *stan* "stone" + *ford* | `{ compound: [entry-id, entry-id] }` |
| **Loan** | Aldic *lafa* "sea biscuit" ← Thessan *láfa* | `{ loan: { lang, entry }, date }`, adapted to the borrowing language's sounds ([§10.5](#105-beyond-sound-change)) |
| **Calque** | a loan translation | `{ calque: { lang, entry } }` |
| **Coinage** | invented at a date, maybe by a person | `{ coined: date, by: "[[Queen Isra]]" }` |
| **Onomatopoeia, unknown** | | `{ kind: "unknown" }` |

The inspector shows the full **etymology chain** back to the root, across languages, with dates, and the **descendants** forward (a proto-root's reflexes in every daughter). **Cognate sets** are computed from shared etymons and shown as a small tree.

### 9.4 Word generator

The generator makes words that sound like the language:

- Built from the **syllable templates and phoneme weights**, filtered by phonotactic constraints and allophony, then shown in the chosen orthography.
- **Modes**: random words; words for a meaning (avoids homophones with existing entries, can be biased to sound like semantically close words); roots for a proto-language; **names** ([§13.1](#131-names-and-the-name-generator)).
- **Controls**: length, starts with, contains, ends with, avoid similar to existing words (edit distance), sound like a sample ("words like *Varn*, *Hesk*, *Brask*").
- **Learn from examples**: give a list of words the author likes; the generator fits weights and a simple n-gram model to them, for users who don't want to set up a phonology at all.
- Results go to a tray; each can be accepted into the lexicon with a gloss, or locked so regeneration keeps it.
- Generators are a registry ([§17](#17-extensibility-architecture)); template-based and n-gram generators are built in.

### 9.5 Homophones, gaps and duplicates

The lexicon flags, without blocking: homophones in the same part of speech (computed **at T**, since sound changes create mergers), entries with no sense, two entries with the same gloss (a synonym, or a duplicate?), forms that break phonotactics, and forms using phonemes no longer in the inventory.

### 9.6 Word notes

A word that deserves a story (the name of a god, the word that names a city, a curse) can be **promoted to a note**, like a relation can be promoted to a relationship note:

```markdown
---
type: word
lang: "[[Aldic]]"
entry: 01HZX3…           # the sidecar entry this note belongs to
gloss: "lord"
---
# hlafwerd

Literally "loaf-keeper": the lord was the one who kept the bread for the household...
```

The entry and the note stay in sync (the note names the entry by its id; deleting the note doesn't delete the entry). Word notes can be linked from anywhere, and appear in search and the graph.

---

## 10. Word evolution

### 10.1 How derivation works

The author writes words **once**, in the ancestor (usually a proto-language), and gives each descendant an ordered list of dated sound changes. The engine computes the descendant's lexicon:

```mermaid
flowchart LR
    PE["Proto-Erathic lexicon<br/>(authored)"] -->|"Old Aldic changes 0400–0700"| OA["Old Aldic<br/>(computed + own words)"]
    OA -->|"Middle Aldic changes"| MA["Middle Aldic"]
    MA -->|"Aldic changes"| AL["Aldic"]
    MA -->|"Marcher changes"| MR["Marcher"]
    PE -->|"Thessan changes"| TH["Thessan"]
    TH -. "loans, 1030s" .-> AL
```

For each inherited entry: take the ancestor's form at the split date, apply the descendant's rules in order, then apply overrides. Senses, part of speech and class are inherited unless overridden. The descendant's **own** entries (coinages, loans, derivations) are added. Each stage feeds the next, so a change to a Proto-Erathic root shows up in every descendant the moment it is saved.

As built, a daughter takes part only once its file has an `evolution` part (*Take its words from …* in the Evolution tab), so a family that is already written out isn't suddenly full of words. A daughter leaves its ancestor when it starts (`fc-date`): what happens to the ancestor later doesn't reach it. A dialect goes on with its language. A word keeps its id in every stage. In the file:

```json
"evolution": {
  "changes": ["[0720] ai > a", "[0800] i > e / _#   // endings weaken"],
  "loans": ["ʎ > l"],
  "tests": ["hlaif > hlaf"]
},
"lexicon": [
  { "id": "…", "form": "", "over": true, "senses": [{ "gloss": "gem" }] },
  { "id": "…", "form": "hlaf", "over": true, "locked": true },
  { "id": "…", "form": "", "computed": true, "attested": "0720", "etymon": { "kind": "compound", "from": [{ "id": "…" }, { "id": "…" }] } }
]
```

`over` holds only what is different from the inherited word; `computed` is a loan, compound or derived word whose form follows from its parts.

### 10.2 Sound change rules

The notation is the one conlangers already use (SCA-style), so rules can be pasted in from other tools:

```text
# Aldic changes (from Middle Aldic)
[ 0700–0750 ] ai > aː                         # monophthongization
[ 0720 ]      k > tʃ / _[i e]                  # palatalization before front vowels
[ 0750–0800 ] [+stop -voice] > [+fricative] / V_V    # lenition between vowels
[ 0800 ]      e > ∅ / VC_#                     # final schwa loss
[ 0850 ]      {p t k} > {b d g} / V_V
[ 0900 ]      x > h / #_
              x > ∅ / _#        ! except: "hlaf", "hlafwerd"
```

- **Targets and replacements**: phonemes, sequences, classes (`V`, `C`, custom), features (`[+stop -voice] > [+fricative]`), sets with correspondence (`{p t k} > {b d g}`), deletion (`∅`), insertion (`∅ > ə / C_C#`), metathesis (`CV > VC`).
- **Environments**: `_` position, `#` word boundary, `$` syllable boundary, `+` morpheme boundary, optional elements `(C)`, repetition, alternatives, negated environments (`/ _V // _a`), stress (`[+stress]`).
- **Dates**: a date or span per rule. Rules without dates are spread evenly between the stage's start and end, so the "form at T" still works. Dates are the ordering key; rules with the same date apply in written order.
- **Simultaneous** rule groups for chain shifts (`[ ] a > e; e > i; i > ai` applied at once).
- **Exceptions** per rule (lexical exceptions or a tag: `! except tag:formal`).
- **Rule notes** (why, where it came from) after `//`, or after a `#` set apart by spaces; shown with the rule and in the grammar book export.

The notation is a registry entry ([§17](#17-extensibility-architecture)): a feature-based notation and a simple "find/replace" notation for beginners ship built in.

### 10.3 Debugging rules

Sound changes are code, and need debugging tools:

- **Trace**: pick a word and see it pass through every rule, with the rule that changed it at each step: `klaipaz → klaipa (0410) → hlaipa (0450) → hlaip (0600) → hlaif (0740) → hlaːf (0760)`.
- **Live preview**: editing a rule shows, before saving, every word whose final form changes, as a before/after list.
- **Rule stats**: how many words each rule changes; rules that never fire are flagged (usually a typo or a bad order).
- **Order hints**: when moving a rule changes results, the editor shows which rules feed or bleed it ("moving lenition after final loss changes 214 words").
- **Test words**: a fixed list of tricky words per language whose expected outputs the author writes down; the editor warns when a rule change breaks one.

### 10.4 Derived, overrides and exceptions

Every form in a derived language is in one of three states, shown with a small marker:

| State | Meaning | Stored |
|---|---|---|
| **Computed** | Comes from the ancestor through the rules | Nothing |
| **Overridden** | The author typed a different form or sense here | The override, keyed by the ancestor's entry id |
| **Own** | A word that only exists in this language (loan, coinage) | The full entry |

Overrides survive rule changes. When a rule change would now produce exactly the override, the editor offers to drop the override; when it produces something far from it, the Consistency panel flags it ("override *hlaf* is now 3 sounds away from the computed *laːv*"). **Lock** freezes a word at its current computed form (stored as an override) so later rule edits don't touch it, for words already used in published prose.

### 10.5 Beyond sound change

- **Loans** are adapted to the borrowing language's sounds by **loan adaptation rules** (Thessan /ʎ/ → Aldic /l/), and enter on the loan date, so they then go through only the borrower's later sound changes. A loan from an ancestor's sibling at a known date comes out with the right shape for that date.
- **Semantic shift**: dated senses (`gloss: "wealth"` from 0800, `"cattle"` before), shown in the trace with the form.
- **Lexical replacement**: an inherited word can be marked replaced at a date by another entry (Marcher drops *hlaf* for a Thessan loan).
- **Analogy and regularization**: paradigm cells overridden at a date ("the plural *hlafum* becomes *hlafas* by analogy after 0950").
- **Grammar change**: categories and inflection rules can have dates too (Aldic loses the dative in 0880), so paradigms at T are right.

### 10.6 Reading a word at any date

Because rules have dates, the engine computes the form of any word at any date T: the ancestor's form, plus all rules dated ≤ T along the line of descent. This drives:

- The lexicon's **time mode** and the entry's **timeline** (a small chart: forms along the bottom, dates along the top).
- **Hover glosses** in notes about a given period ([§13.4](#134-languages-in-notes)).
- **Place names on the map** that change with the time cursor: scrub from 0600 to 1040 and *Stanford* becomes *Stanfurd* becomes *Stamford* ([§12.6](#126-place-names-in-the-map-language)).

### 10.7 Reconstruction help

The reverse direction, for authors who start from the daughters: given cognate entries in several languages, suggest a proto-form and the sound correspondences that link them (a simple comparative-method aid: align segments, count correspondences, propose rules). This is an assistant, never automatic.

**As built (L8, second part):** *Work out older words* in the Evolution tab of a language with two or more daughters. The suggested changes are run on the suggested words, and it says how many come out right.

---

## 11. Families, groups and relations

**As built (L6):** the family is its own chart, with time from left to right, instead of a board; how well speakers follow another language is `understands: ["[[Aldic]] 90%"]` on the note of the language they speak, instead of `intelligible-with` on a relationship note; borrowing is a list and arcs on the tree. The differences are in the [report](PHASEL6.md).

### 11.1 The Relations tab and the family board

Languages are nodes in the shared RelationGraph, so the family view is a **board** ([RELATIONS.md §5](RELATIONS.md#5-boards)) with a language preset:

```yaml
---
type: board
scope: "type = language and family = [[Erathic languages]]"
include-kinds: [descends-from, dialect-of, mixed-from, borrows-from]
mode: auto
layout: family-tree
card: language
---
```

The Relations tab in the language editor shows this board scoped to the open language's family, with the open language highlighted.

### 11.2 Family tree layout

A language tree is a tree (mostly), which makes it easier than a family of people, but it needs a **time axis**:

- **Time axis layout**: vertical position is the date: a node sits at its `fc-date`, its bar runs to `fc-end` (or the present). Splits are read straight off the chart, and the time cursor is a horizontal line through it: everything it crosses is spoken at T.
- **Branch groups** (genetic `language-group` notes) are drawn as labeled hulls around their members.
- **Dialects** sit beside their language, inside its hull.
- **Mixed languages and creoles** (`mixed-from`, two or more parents) draw a merge, with the main parent (lexifier) solid and others dashed.
- **Contact edges** (`borrows-from`, `substrate`) are drawn as dashed arcs across the tree, hidden by default, width by loan count.
- **Cards** show name, native name in its script, status color, speakers at T, a tiny speech-area thumbnail. Dead languages are drawn desaturated with †.
- Uses the layered engine from RELATIONS.md (elkjs in the worker) with time-axis layering; incremental layout keeps the tree stable as languages are added.

### 11.3 Groups

| Group kind | Defined by | Shown as |
|---|---|---|
| **Genetic** (branch, family) | A `language-group` note with `kind: genetic` and a root language; members computed | Hull on the tree; family color on the map |
| **Areal** (sprachbund) | A group note with `kind: areal`, `members`, shared features listed in its body, optional `spoken-in` | Hull across the tree; outlined zone on the map |
| **Political / custom** | `members` list or a query (`official-in within [[Aldor]]`) | Filter preset; legend group |

Groups can nest. A language can belong to any number of areal and custom groups but one genetic chain.

### 11.4 Lexical similarity and intelligibility

- **Lexical similarity**: for each pair of languages, the share of a concept list (the 100-meaning list by default) whose words are cognate, computed from etymologies. Shown as a **similarity matrix** (rows and columns ordered by the tree, so branches show as blocks) and as an optional **distance tree** to compare against the authored tree ("these two look closer than the tree says: heavy contact?").
- **Intelligibility**: authored `intelligible-with` values win. Otherwise, an **estimate** from lexical similarity, sound distance on shared cognates and grammar distance, shown in italics as a suggestion. Asymmetric values are shown as two half-cells.
- **Time-aware**: both are computed at T, so two dialects can be watched drifting apart.

### 11.5 Contact and borrowing

The **contact view** is a network board of languages with `borrows-from` edges weighted by loan count at T, colored by the semantic fields borrowed (sea words from Thessan, legal words from Old Aldic). Clicking an edge lists the loans. Combined with the map ([§12.5](#125-relations-and-intelligibility-on-the-map)), it shows trade and conquest in the vocabulary.

---

## 12. Languages on the map

### 12.1 The Languages layer

A new map layer family in the layers panel, at the time cursor:

- **Speech areas** as fills, one color per language. Default colors come from the family: each family gets a hue, branches get shades, languages get tints, so related languages look related on the map. A language's `color` overrides.
- **Display modes**:
  - *Dominant*: each point shows the language with the largest native share.
  - *All*: overlapping areas are drawn with **hatching or stripes** in each language's color (widths by share), so bilingual zones read as mixed.
  - *By family* / *by branch*: roll the colors up to a group.
  - *By role*: official languages only, trade languages only, liturgical only.
  - *Single language*: one language's area with a share gradient (dark where it's the majority, pale where it's a minority).
- **Labels**: language names placed in their areas, curved along the area's long axis, optionally in the native script.
- **Borders between languages** drawn as soft lines where dominant languages meet.
- **Unplaced**: languages with no speech area at T are listed in a tray, with **Draw area** and **Write query** actions.

The layer is a history-aware renderer ([DESIGN.md §9.5](DESIGN.md#95-history-note-types-and-how-they-appear-on-the-map)): when the time cursor moves, areas switch at their dated versions, with the same fade as borders.

### 12.2 Inspector and hover

- **Hover** a point: a compact language profile ("Aldic 70% · Thessan 20% · trade: Salen Cant").
- **Inspector** ([GEOGRAPHY.md §5](GEOGRAPHY.md#5-the-inspector-tool)): a **Languages** section with the full profile at T, the source of each line (which query, area or place property), the local dialect, and the local word for a few chosen meanings.
- **"How do you say … here?"**: type a meaning in the inspector and see the word used at that spot, in each language spoken there.

### 12.3 Spread over time

Languages expand and retreat. With dated `spoken-in` and area versions, scrubbing the time cursor shows it. **Play** animates it (areas morph between versions when both are drawn shapes; query-based areas switch). Big changes can also be linked to history notes (the Salt War pushes Thessan out of Port Salen): a `spread` history note ([DESIGN.md §9.7](DESIGN.md#97-wars-journeys-and-spreads)) with `language: "[[Aldic]]"` drives the area directly from its spread animation.

A **language history strip** under the map (optional) shows, for the selected place, which languages were spoken there over time as stacked bands: the place's linguistic history at a glance.

### 12.4 Isoglosses and feature maps

An isogloss map shows where a **feature** or a **word** differs:

- **Word isogloss**: pick a meaning ("bread"); the map colors each speech area by the word used there (*hlaf* in Aldic, *lof* in Marcher, *pann* in Thessan), grouped by cognate set, so the map shows which word families cover which ground.
- **Feature isogloss**: pick a feature (has phoneme /θ/, word order SOV, has grammatical gender, a given sound change has happened); the map colors areas yes/no. Sound changes with dates make this time-aware: watch a sound change spread.
- **Isogloss lines** are drawn where the value changes; several can be overlaid, and **bundles** of isoglosses (many lines running together) mark dialect boundaries.
- Inside a dialect continuum, isoglosses can come from dialect overrides with their own `spoken-in`.

### 12.5 Relations and intelligibility on the map

The relation map mode ([RELATIONS.md §7](RELATIONS.md#7-mode-2-map-anchored)) works for languages with a language **anchor rule**: a language anchors at the label point of its speech area at T (or its `homeland` property).

- **Family arcs**: `descends-from` drawn as arcs from homeland to daughters, which reads as migration (the anchor of an ancestor at its date, to the daughter's at its date).
- **Contact arcs**: `borrows-from` between areas, width by loan count.
- **Intelligibility choropleth**: select a language; every other speech area is tinted by how well its speakers understand it. For a traveler: "where can an Aldic speaker get by?". Characters' languages can drive the same view ([§13.2](#132-characters-and-factions)).

### 12.6 Place names in the map language

Places already have names; many of those names are words in a language.

- A place note can say which language its name is in and what it means:

  ```yaml
  name-lang: "[[Old Aldic]]"
  name-etymology: ["stan", "ford"]       # lexicon entries, or free text
  name-meaning: "stone ford"
  names:                                  # exonyms: what other languages call it
    Thessan: "Stanfra"
    Salen Cant: "Stanny"
  ```

- **Name forms over time**: when `name-lang` is an ancestor, the place's name in each later stage is computed by the sound changes, so a place founded in 0640 shows its Old Aldic name in 0700 and its modern form in 1040, unless `aliases@date` says otherwise.
- **Map label language**: a map setting picks the label language: *note titles* (default), *local* (each place labeled in the dominant language at that spot at T, the endonym), or *a chosen language* (everything as the Thessans call it, with computed or given exonyms, falling back to the title). Labels can be shown in a script.
- The **Consistency panel** flags place names that don't fit the phonotactics of the language spoken there, as a hint ("*Brask* doesn't sound Thessan").

**As built (L7):** `names` is a list, `["[[Thessan]] Stanfra"]`, and `name-etymology` is `name-words`; an area counts as its commonest language; names are fitted to another language's sounds only when asked; the history strip and "how do you say … here?" are in Locality; speakers are counted on the Overview tab; labels in a script wait for L8. See the [report](PHASEL7.md).

---

## 13. The rest of the world speaks too

### 13.1 Names and the name generator

The name generator is the feature most worldbuilders will use first:

- **Name styles** per language: person names (given and family, by sex or not, with patronymics or clan names by rule), place names (with common parts: *-ford*, *-hold*, *-mere*), ship names, tavern names.
- **Meaningful names**: build names from lexicon words with compounding rules ("stone" + "ford" → *Stanford*), show the meaning, and record the etymology on the new note.
- **Random names**: from the phonology alone, when the lexicon is small.
- **Use anywhere**: a 🎲 button on every name and title field in the note editor, on **New note**, and on the map's create-note action, using the language spoken at that spot at T. NPC names at the table, in one click, sound right for the place.
- **Name lists**: generate 50 names for a region as a printable list for the GM.

### 13.2 Characters and factions

```yaml
# character
languages: ["[[Aldic]]", "[[Thessan]]", "[[Old Aldic]]"]
language-fluency: [native, fluent, reading]        # native | fluent | conversational | basic | reading | none
# faction
languages: ["[[Aldic]]"]
official-language: "[[Aldic]]"
```

- The character panel shows the languages, with the intelligibility of other languages derived from them.
- **Who understands whom**: a query operator and a party view: `speaks [[Thessan]]`, `understands [[Marcher]] >= 0.5`. In a scene with several characters, list the languages they share.
- **Relations board**: characters can be grouped or colored by first language.
- **Factions**: official and working languages feed roll-ups (which languages are used at court) and, optionally, the map's *official* mode.

### 13.3 Translation helper

A panel for writing short phrases (inscriptions, oaths, names of things):

- Type an English phrase; the helper finds lexicon words for each content word (with choices when there are synonyms), orders them by the typology settings, inflects them by the paradigms and agreement rules, and shows the result with an interlinear gloss.
- Missing words are listed with **Generate** and **Add** buttons.
- The output is a starting point the author edits; it goes into a note as a `gloss` block.

### 13.4 Languages in notes

- **Inline foreign words**: `{Aldic|hlafwerd}` (or a configurable syntax) renders the word in the chosen orthography or script, with a hover card: gloss, pronunciation, part of speech, etymology. In Obsidian it reads as plain braces. Text inside also gets a `lang` attribute for spell checkers to skip.
- **Gloss blocks** ([§8.6](#86-interlinear-glossed-examples-and-texts)) and **lexicon embeds** (`wb-lexicon`, `wb-paradigm`).
- **Unknown-word detection** (opt-in): in notes tagged with a language, words that look foreign but aren't in the lexicon are underlined with **Add to lexicon**.
- **Period forms**: a note about 0700 (by its `fc-date`) can show inline words in their 0700 forms.

### 13.5 Secrets and the player view

- **Secret languages** (`secret: true` on the note): hidden from players entirely, including from map layers and inspector profiles.
- **Secret entries** (words of power, thieves' cant): hidden in player view lexicons and glosses.
- **Player lexicons**: a player-facing dictionary that only shows words revealed to the party (`revealed-in` on entries, or "words the party has heard", collected from session notes that use them).
- **Unreadable text**: in the player view, text in a language no player character reads (from party characters' `languages`) can be shown in its script, with no translation, until revealed: handouts that players have to find a translator for.
- **Handout export**: a text rendered in its script on a parchment template, as PNG or PDF.

### 13.6 Timeline and history

- Language notes appear on the **Timeline** as bands (span) in a *Languages* lane, with split points and status changes as markers.
- Sound changes can be shown as small markers on a language's band, and a language's band can expand into its stages.
- History notes can reference languages (`languages-affected` on a conquest), and the Checks panel can flag a history event where people negotiate without a shared language (when participants have languages).

**As built (L8, second part):** a grouping of lanes, *Languages*, with a row for each language under the one it comes from; stages, `languages-affected` and the check on negotiations are not built.

### 13.7 Search and queries

The query language ([DESIGN.md §7.6](DESIGN.md#76-filtering)) gains:

```text
speaks [[Aldic]]                          -- characters and factions
spoken-here [[Thessan]]                   -- places where Thessan is spoken at T
language-share [[Aldic]] > 50
descends-from [[Proto-Erathic]]           -- languages, transitive
family = [[Erathic languages]]
cognate-of "hlaf"                         -- lexicon queries
word "harbor" in [[Thessan]]
```

Global search finds lexicon entries (by form and gloss) next to notes, with a *Words* group in the results.

### 13.8 Smaller ideas

- **Pronunciation**: show IPA with a plain-English respelling ("HLAHF"); optional plug-in for IPA playback through a local speech engine.
- **Numbers**: a number system per language (base, words for digits, how numbers compose), generating number words for any value.
- **Calendar words**: month and day names of the world's calendars in each language ([DESIGN.md §9.2](DESIGN.md#92-calendars)), shown in dates when a note is "written" in that language.
- **Statistics**: phoneme frequency, word-length distribution, part-of-speech counts, words per semantic field, loans per source language, all at T.
- **Flashcards**: practice a language's vocabulary, for authors who want to write in it.
- **Diff two languages**: side-by-side lexicon of two related languages with cognates aligned and sound correspondences highlighted.

**As built (L8, first part):** how well someone knows a language goes after its link, `languages: ["[[Aldic]] native", "[[Old Aldic]] reading"]`, instead of in a second list; an inline word can carry a date and a meaning, `{Aldic@0700|hlaif|bread}`; a text becomes readable with `translated-in`; the translation helper and numbers are in the Grammar tab, and "who understands whom" is in the Languages panel; `understands [[Marcher]] >= 50` takes a percentage or a fraction. Not built: grouping boards by language, unknown-word detection in plain text, `cognate-of` and `word … in` in filters, calendar words, statistics and flashcards. See the [report](PHASEL8A.md). Handout export and texts in their script came with the [second part](PHASEL8B.md).

---

## 14. Consistency checks

Added to the Consistency panel, each with a one-click fix where possible:

- **Phonology**: entries using phonemes not in the inventory (at T); forms that break phonotactics; unused phonemes.
- **Evolution**: rules that never fire; rules with dates outside the language's span; overrides that drifted far from the computed form; test words that no longer match; mergers that create homophones in core vocabulary.
- **Lexicon**: entries without senses; broken etymon links; cycles in derivations; loans dated before the source language existed or before the two languages were in contact (no overlapping speech areas at the loan date); a word used in a text before its `attested` date.
- **Family**: cycles in `descends-from`; a daughter that starts before its parent, or a parent that ends long before the daughter starts (gap); a dialect whose speech area lies outside its parent's.
- **Map**: languages with no speech area while `living`; speech area shares above 100% in a place; a place listing a language that is extinct at T; authored `speakers` far from computed speakers.
- **Names**: place names that don't fit the language spoken there (hint level); `name-etymology` entries that don't produce the name.
- **Characters**: a character who speaks a language that didn't exist in their lifetime.

---

## 15. Import and export

| Format | Import | Export | Notes |
|---|---|---|---|
| **CSV / TSV** | ✓ | ✓ | Column mapping wizard with preview; the common path from spreadsheets |
| **LIFT** (Lexicon Interchange Format, XML) | ✓ | ✓ | Standard dictionary format used by lexicography tools |
| **Sound change lists** (SCA-style text) | ✓ | ✓ | Paste rules from other tools; minor notation differences mapped on import |
| **Word lists** (one per line) | ✓ | | For "learn from examples" ([§9.4](#94-word-generator)) |
| **Markdown dictionary** | | ✓ | A readable note (or one per letter) for Obsidian readers and players, GM or player version |
| **Grammar book** (PDF, Markdown, HTML) | | ✓ | Note prose + generated inventory charts, paradigms, rules, examples, dictionary |
| **Font** (TTF, WOFF2) | ✓ (glyphs from a font) | ✓ | From script glyphs ([§7.2](#72-scripts)) |
| **Map exports** | | ✓ | Language and isogloss maps through the existing map export, with legend |
| **JSON** | ✓ | ✓ | The sidecar itself; also used to copy a language to another world |

As built, fonts go out as TTF only, and LIFT keeps what it has no place for in fields of its own (`worldbuilder-…`).

Imports are previewed and applied as one undoable mutation batch, matching existing entries by form and gloss.

---

## 16. Data structures and core interfaces (sketch)

```ts
interface Language {
  note: string;                         // path of the language note
  code?: string;
  span: { from?: WorldTime; to?: WorldTime };
  parent?: LangRef;                     // descends-from (resolved at T)
  dialectOf?: LangRef;
  phonology: Phonology;
  orthographies: Orthography[];
  grammar: Grammar;
  evolution?: Evolution;                // rules from the parent
  ownEntries: Entry[];                  // entries stored in this language's sidecar
  overrides: Map<EntryId, Override>;
  source: { inherited: Set<string> };   // which parts come from dialect inheritance
}

interface Phonology {
  inventory: Phoneme[];                 // { symbol, features, weight, description }
  classes: Record<string, string[] | FeatureMatrix>;
  syllables: SyllableTemplate[];
  constraints: Constraint[];
  stress: StressRule;
  allophony: SoundRule[];
}

interface SoundRule {
  id: string;
  source: string;                       // the rule as written, kept for round-trip
  date?: WorldTime | { from: WorldTime; to: WorldTime };
  compiled: CompiledRule;               // target, replacement, environment, exceptions
  group?: string;                       // simultaneous group
  note?: string;
}

interface Entry {
  id: EntryId;                          // ULID
  form: Phonemes;
  ipa?: string;
  pos: string;
  class?: string;
  senses: Sense[];                      // { gloss, definition?, fields[], register?, from?, to? }
  etymon?: Etymon;                      // inherited | derived | compound | loan | calque | coined | unknown
  attested?: WorldTime;
  obsolete?: WorldTime;
  irregular?: Record<CellKey, Phonemes>;
  secret?: SecretInfo;
  note?: string;
}

interface ResolvedEntry extends Entry {
  lang: LangRef;
  state: "computed" | "overridden" | "own";
  trace?: TraceStep[];                  // rule-by-rule history, on demand
}

interface Lexicon {
  at(t: WorldTime | "stage"): ResolvedEntry[];
  get(id: EntryId, t?: WorldTime): ResolvedEntry | undefined;
  search(q: LexiconQuery): ResolvedEntry[];        // form, gloss, reverse, query
  cognates(id: EntryId): CognateSet;
}

interface SoundChangeEngine {
  compile(rule: string, phonology: Phonology): CompiledRule | RuleError;
  apply(form: Phonemes, rules: SoundRule[], upTo?: WorldTime): { result: Phonemes; trace: TraceStep[] };
  deriveLexicon(parent: Lexicon, child: Language, t?: WorldTime): Lexicon;   // worker
}

interface InflectionEngine {
  paradigm(entry: ResolvedEntry, grammar: Grammar, t?: WorldTime): Paradigm;  // cells with derivations
  inflect(entry: ResolvedEntry, cell: CellKey): Phonemes;
}

interface SpeechCommunity {
  lang: LangRef;
  role: "native" | "vernacular" | "official" | "liturgical" | "trade" | "literary" | "secret";
  share?: number;                       // 0..100
  source: { kind: "query" | "shape" | "place"; note: string; key: string; index?: number };
  area(space: string, t: WorldTime): Promise<Geometry>;   // via the GEOGRAPHY range cache
}

interface LanguageProfile {             // what is spoken at a point
  at: { space: string; point: Point; t: WorldTime };
  communities: Array<SpeechCommunity & { share: number }>;
}

interface WordGenerator {
  id: string;                           // "template", "ngram"
  generate(lang: Language, opts: GenOptions, rng: Rng): Generated[];
}

interface Orthography {
  id: string;
  script?: string;
  frozenAt?: WorldTime;
  write(form: Phonemes, t?: WorldTime): string;
  read?(text: string): Phonemes | undefined;       // when reversible
}
```

---

## 17. Extensibility architecture

Like the relation editor ([RELATIONS.md §11](RELATIONS.md#11-extensibility-architecture)), everything that might grow is a registry entry; built-ins use the same registries.

| Registry | Adds | Built-ins |
|---|---|---|
| `RuleNotations` | Sound change and allophony notations | SCA-style, feature notation, simple find/replace |
| `Generators` | Word and name generators | Template, n-gram, compound-name |
| `InflectionStrategies` | Ways to build paradigms | Affixal, stem change, templatic (root-and-pattern), suppletive |
| `ConceptLists` | Meaning lists for gaps and similarity | Core 100, core 200, kinship, numbers, colors, place-name parts |
| `SpeechAreaSources` | Where speech areas come from | Where-query, shape, place property, spread note |
| `MapRenderers` | Language map modes | Dominant, all (hatching), family, role, single, isogloss, intelligibility |
| `Checks` | Consistency rules | [§14](#14-consistency-checks) |
| `Importers` / `Exporters` | Formats | [§15](#15-import-and-export) |
| `QueryOperators` | Language queries | [§13.7](#137-search-and-queries) |
| `Presets` | Phonology and typology presets | Built-in "feels", user presets |

**Rules for extensions**

- Engines are pure (no file access, no UI) and run in the worker; edits go through the edit API as `Mutation`s.
- Unknown rule syntax, unknown etymon kinds and unknown sidecar fields load, round-trip and are listed in the Consistency panel.
- Every computed value can explain itself: a form has a trace, a paradigm cell has a derivation, a profile line has a source.

### 17.1 Packages

```text
packages/core/src/language/
  model.ts            # Language, sidecar read/write, dialect inheritance
  phonology.ts        # inventory, features, classes, syllabifier, phonotactics
  orthography.ts      # transliteration both ways, frozen spellings
  soundchange/        # parser per notation, compiler, applier, tracer
  inflection.ts       # paradigms, morphophonology
  lexicon.ts          # index, search, reverse, cognate sets, time mode
  generate.ts         # template and n-gram generators, names
  areas.ts            # speech communities, profiles, speaker counts
  similarity.ts       # lexical similarity, intelligibility estimate
  checks.ts
  import/ export/     # csv, lift, sca, markdown, grammar book
apps/desktop/src/language/
  LanguageEditor.tsx  # tabs, header, inspector
  tabs/               # Overview, Sounds, Writing, Grammar, Lexicon, Evolution, Relations, Map, Texts
  ipa/                # IPA charts and keyboard
  glyphs/             # glyph editor, script rendering
  map/                # speech area, isogloss and intelligibility layers
  gloss/              # gloss blocks, inline word hovers, translator
  language.worker.ts  # derivation, areas, similarity
```

---

## 18. Performance

| Measure | Target |
|---|---|
| Load a 5,000-entry sidecar | < 100 ms |
| Derive a 3,000-word lexicon through 60 rules | < 150 ms in the worker; < 5 ms per word on a single-rule edit (incremental) |
| Live preview of a rule edit (all words whose result changes) | < 200 ms for 3,000 words |
| Form at T for one word (hover) | < 1 ms (cached traces) |
| Lexicon search (form, gloss, reverse) over 20,000 entries | < 30 ms |
| Language profile at a point (inspector) | < 20 ms with 50 languages |
| Speech area layer, 50 languages at T | < 300 ms cold (range cache from GEOGRAPHY.md), 60 fps while panning |
| Lexical similarity matrix, 20 languages × 200 meanings | < 200 ms |

Derived lexicons are cached per (language, rules revision, ancestor revision) in the per-device cache, so opening a big family doesn't re-derive everything.

---

## 19. Roadmap

Each phase is usable on its own; casual features come first.

| Phase | Scope | Done when |
|---|---|---|
| **L1. Language notes and the map** (built, [report](PHASEL1.md)) | `language`, `language-group` and `script` types; `spoken-in` where-queries with share and role; drawn areas; place `languages`; language profiles in the inspector; Languages map layer (dominant, all, family modes); Languages pane | A user can create Aldic and Thessan, say where they are spoken, and scrub the map to watch their areas change |
| **L2. Sounds, writing and the generator** (built, [report](PHASEL2.md)) | Sidecar format; Sounds tab with IPA charts, classes, phonotactics, presets and plain-language view; orthographies; word and name generator, learn-from-examples; 🎲 on name fields | NPC and place names that fit the local language in one click |
| **L3. Lexicon** (built, [report](PHASEL3.md)) | Entries, senses, semantic fields, search and reverse dictionary, concept lists and gaps, quick entry, word notes, CSV import/export, Markdown dictionary export, `wb-lexicon` embeds | A 1,000-word dictionary can be built and searched in an evening |
| **L4. Evolution** (built, [report](PHASEL4.md)) | Sound change notation and engine, dates, trace, live preview, rule stats, test words, derived lexicons, overrides and locks, loans with adaptation, semantic shift, form at T | Proto-Erathic words flow into five daughters, and fixing a proto-root updates them all |
| **L5. Grammar** (built, [report](PHASEL5.md)) | Typology, categories, inflection classes, paradigm engine, morphophonology, derivation, gloss blocks with auto-glossing, text notes, grammar book export | Paradigms are generated, glossed examples stay in sync with the lexicon |
| **L6. Families and relations** (built, [report](PHASEL6.md)) | Linguistic relation kinds, family board with time axis, groups, dialect inheritance and detach, similarity and intelligibility matrices, contact view | The family tree is drawn automatically and stays right as languages are added |
| **L7. Advanced map** (built, [report](PHASEL7.md)) | Isogloss maps, relation arcs and intelligibility choropleth, place names and exonyms, label language, speaker counts from population, spread notes, history strip | The map can be read as a linguistic atlas at any date |
| **L8, first part. At the table** (built, [report](PHASEL8A.md)) | Inline words and hovers, translation helper, characters' languages and "who understands whom", player lexicons and texts players can't read, languages in filters, numbers | A GM can run a scene with several languages, and players see only what their characters can read |
| **L8, second part. Extras** (built, [report](PHASEL8B.md)) | Scripts and glyph editor, font export, handout export, timeline lane, LIFT, reconstruction help | GM and player features, in any order |

---

## 20. Testing

- **Unit**: phonology (syllabifier, feature classes), every rule construct (environments, features, sets, metathesis, simultaneous groups, exceptions, dates), orthography round-trips, paradigm generation and morphophonology, etymology chains, share normalization in profiles.
- **Golden derivations**: fixture families (a small Proto-Erathic with three daughters, ~200 words) with expected outputs per stage and at given dates; a rule engine change that alters any output fails the suite.
- **Notation compatibility**: a corpus of rule lists in common SCA-style syntax that must parse and produce documented results.
- **Property-based** (fast-check): generated words always satisfy the phonotactics; applying an empty rule list is the identity; reversible orthographies round-trip; profile shares never exceed 100 per role group.
- **Round-trip**: sidecars keep unknown fields, key order and entry order through edits; place notes keep their parallel lists aligned when an item is removed.
- **Map**: speech area geometry snapshots for fixture queries at several dates; isogloss lines on a fixture continuum.
- **End to end**: create a language from a preset, generate and accept words, add a daughter with three rules, see the daughter's words on the map as place labels at two dates, toggle player view and confirm secret words are hidden.

---

## 21. Decisions and alternatives

| Decision | Chosen | Alternatives considered |
|---|---|---|
| Where the lexicon lives | Sidecar `.lang.json`; word notes for words worth a write-up; generated Markdown views | One note per word (thousands of files, slow and noisy in Obsidian); Markdown tables in the language note (fragile to edit, no room for senses and etymologies); a database file (not diffable, not readable) |
| Sidecar format | JSON, like the other sidecars | YAML (nicer to hand-edit, but slower, and a second sidecar style); TSV (great for flat lists, can't hold paradigms or senses) |
| Daughter lexicons | Computed from the ancestor and rules; only overrides and own words stored | Store every stage's full lexicon (simple, but fixing a proto-word means editing five files and they drift) |
| Stages | One note per stage, with dated rules between them | One note per language with stages inside (fewer notes, but stages can't have their own speech areas, links, timeline bands or prose) |
| Rule notation | SCA-style text, kept verbatim, with a structured editor on top | A purely visual rule builder (friendly, but slow for experts and can't take pasted rules); only feature matrices (precise, but hostile to beginners) |
| Where a language is spoken | Where-queries + shapes + place properties, place wins | Only drawn areas (tedious, and they don't follow borders that move); only place properties (no coverage of open country, no trade or liturgical zones) |
| Language relations | Relation kinds in the shared registry | A separate tree inside the language editor (duplicates boards, map arcs, queries and checks) |
| Name generation | Phonology + lexicon compounding, plus learn-from-examples | Markov chains on example names only (quick, but ignores the language's actual sounds and words) |

---

## 22. Open questions

1. **Inline word syntax**: `{Aldic|hlafwerd}`, a custom `lang:` link (`[[lang:Aldic/hlafwerd]]`, which Obsidian would show as a broken link), or HTML `<span lang="ald">`? The brace form reads best in Obsidian but may clash with other plugins.
2. **Place language lists**: settled in L1. One list of texts such as `"[[Aldic]] 70% official"` ([§3.6](#36-where-a-language-is-spoken)). Not checked: whether Obsidian keeps the link clickable inside such a text.
3. **Undated rules**: spread them evenly over the stage's span (proposed), or treat them all as happening at the stage's end date?
4. **Proto-language words**: always author in the oldest ancestor, or allow authoring in any stage and "pushing up" a word to its ancestor with a reconstructed form (via [§10.7](#107-reconstruction-help-later))?
5. **Speaker shares for second languages**: are trade and liturgical languages given as shares of the population too, or just as present/absent?
6. **Scripts as notes or as config**: a script is a note here (linkable, can have a history). Would the user rather keep scripts in `_worldbuilder/scripts/` like calendars?
7. **Label language default**: should maps default to note titles (proposed), or to the local language when the world has languages set up?
8. **How much grammar structure**: is the paradigm engine needed early (L5), or is prose with embedded tables enough for most worlds, so L5 can move after L6–L7? Settled: L5 was built in order, and prose alone still works.

---

## Appendix A: Erathis, end to end

A sketch of how the sample world could use the editor:

1. **L1.** Create *Aldic* (Aldor, the Marches), *Thessan* (Thessan Isles) and *Salen Cant* (trade, around Port Salen and along the Salt Road). Varn, Port Salen and Thessa get `languages` lists. The map now shows Aldic blue across Aldor, Thessan green on the isles, striped where they meet at Port Salen; scrubbing to 1036 shows Thessan pushed out of Port Salen after the Salt War.
2. **L2.** Pick "clipped northern" for Aldic and "flowing island" for Thessan, tweak, and use 🎲 for every new NPC: Aldic names for Greyford, Thessan names for Coral Reach.
3. **L3–L4.** Author 300 roots in *Proto-Erathic*, add *Old Aldic*, *Middle Aldic*, *Aldic*, *Marcher* and *Thessan* with dated sound changes. Mark *Greyford* as Old Aldic "grey ford" (*græg* + *ford*); its label on the map now changes form between 0640 and 1040.
4. **L5.** Write the Founding Oath of Varn as a text note in Old Aldic with interlinear glosses; the GM exports it in Aldic runes as a handout.
5. **L6–L7.** The family board draws the Erathic tree on a time axis; the isogloss map for "bread" shows the Thessan loan creeping up the Salt Road; the intelligibility choropleth shows where an Aldic-speaking party can get by.

---

## Appendix B: Property cheat sheet

```yaml
# Language note
type: language
native-name: "Aldisc"
code: ald
fc-date: "0700"                 # first attested / split
fc-end: ""                      # last spoken
descends-from: "[[Middle Aldic]]"
dialect-of: "[[Aldic]]"         # for dialects instead of descends-from
mixed-from: ["[[Aldic]]", "[[Thessan]]"]   # pidgins, creoles
family: "[[Erathic languages]]"
groups: ["[[Western Erathic]]"]
borrows-from: ["[[Thessan]]"]
status: living                  # temporal: status@1012: extinct
speakers: 410000                # temporal, linear
spoken-in:                      # where-queries with [share role] prefixes
  - "[majority native] within [[Aldor]]"
  - "[trade] within 15 of [[The Salt Road]]"
not-spoken-in: "within [[The Grey]]"
official-in: ["[[Aldor]]"]
scripts: ["[[Aldic runes]]"]
shape: "[[aldic.geojson]]"      # optional drawn speech area, temporal
homeland: "[[Varn]]"            # optional map anchor
color: "#3d6fb6"
lang-data: "[[Aldic.lang.json]]"

# Language group
type: language-group
kind: genetic                   # genetic | areal | political | custom
root: "[[Proto-Erathic]]"       # genetic groups
members: []                     # areal / custom groups

# Place
languages: ["[[Aldic]] 70% native official", "[[Thessan]] 20%"]   # share and uses are optional
name-lang: "[[Old Aldic]]"
name-etymology: ["græg", "ford"]
name-meaning: "grey ford"
names: { Thessan: "Gregfra" }

# Character / faction
languages: ["[[Aldic]]", "[[Thessan]]"]
language-fluency: [native, conversational]
official-language: "[[Aldic]]"  # factions

# Script note
type: script
kind: alphabet                  # alphabet | abjad | abugida | syllabary | logography | mixed
direction: ltr
font: "[[AldicRunes.ttf]]"
glyphs: "[[aldic-runes.glyphs.json]]"

# Word and text notes
type: word
lang: "[[Aldic]]"
entry: 01HZX3…
type: text
lang: "[[Old Aldic]]"
fc-date: "0640"
script: "[[Aldic runes]]"
```
