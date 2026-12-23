# Phase L3 report: the lexicon

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): words and their meanings, search both ways, lists of meanings and their gaps, quick entry, word notes, CSV, a Markdown dictionary and `wb-lexicon` blocks.

**Built.** Done-when check ("a 1,000-word dictionary can be built and searched in an evening"): not timed with a person. One click filled the 72 core meanings Aldic lacked, and with 5,000 words a search takes about 2 ms and all checks about 0.15 s.
- **Checked by hand** in the web build, on a copy of Erathis: adding a word by line, searching, one word's form, filling gaps, bringing in a spreadsheet, a dialect's own and unused words, names from words, a secret word, word notes, both dictionary notes, the block in a note, words in the Explorer's search, a narrow window and the player preview.
- **Not checked by hand:** the native window, pop-out windows, choosing a file from disk, the CSV download, and the *Only those in use* switch (tests cover what the last two work with).

## What it does

- **The Lexicon tab** of the Language editor lists the words. Search finds them by spelling, sound or meaning, and takes conditions: `pos = v and field = sea`, `from:Thessan`, `no:gloss`.
- **Adding a word** is one line, previewed as you type: `hlaf n. bread; loaf [food] < Old Aldic hlaif @0710`. 🎲 makes one up. Pasting several lines opens the import.
- **A word** has meanings (each with an explanation, what it is about, and how it is used), sounds when the spelling doesn't say, an origin, dates, other spellings, tags, notes, and *GM only*.
- **Origins** are typed as text, `stan + ford` or `loan Thessan láfa`, and followed both ways: back to the root, and on to every word that came from it, across languages.
- **Gaps:** ten lists of meanings (core, basic, family, numbers, colours, directions, titles, place names, daily life, mind) show what has no word yet, each with a suggestion to take, change or roll again.
- **Bring in** reads a word a line, columns from a spreadsheet, or the `- word - meaning` lists already in the language's note. It shows everything first. A word that is there is only filled in, never changed.
- **Take out** as CSV, or as a dictionary note that is written anew each time.
- **Something to look at:** no meaning yet, sounds like another, means the same as another, doesn't fit the language's sounds, a broken origin, dates that can't be.
- **A dialect** has its parent's words. It can change one, add its own, or not use one.
- **A word's note** (`type: word`) is for words with a story. The type is added to a world with the first one.
- **`wb-lexicon`** in a note shows words, with `lang`, `filter`, `columns`, `sort`, `limit` and `at`.
- **Names** can be put together from two words of the lexicon, with their meaning: *Ravnwick*, "raven, village".

## What players get

No language file and no secret word. In their copy a `wb-lexicon` block becomes a plain table, without secret words, words first used after what they know, or origins in a language they don't know. A dictionary note made *before* a word became secret still has it: make the note again.

## Differences from the design

- **A word is kept as it is spelled**, with sounds only when the spelling doesn't say, so changing the spelling rules doesn't respell words.
- **A word's note points to the word**, not the word to its note, so renaming the note breaks nothing.
- **Left for later:** words computed from an ancestor, forms by date, similar-sounding suggestions for related meanings, and cognate sets (L4, L6); words revealed to players one by one, and LIFT files (L8).

## Erathis

*Aldic* has 66 words, *Old Aldic* 5, *Proto-Erathic* 6 and *Thessan* 2, linked by origin. *Marcher* has its own *sten* and *hlof*, a word of its own, and one it doesn't use. *hlafwerd* has a note, and Aldic's note shows its place-name words. Aldic got two more syllable shapes, so that words such as *hlaf* fit.

## Added to Avasar

Approved on 2026-12-23: the words already in the notes of *Korinari* (20), *Soldovin* (16), *Thüma* (12) and *Old Taundorian* (1), in their existing `.lang.json` files. Sound and spelling rules were widened so that these words fit: Korinari's *y*, *ᴎ* and *ᴙ*, Thüma's *l*, *th*, *ü* and *ş*, Old Taundorian's *fj* and *ll*, and more ways to begin or end a syllable. No note was changed for these.

Approved the same day: *Proto-Naiwa* (7), *Kharinthi* (4), *Naiwa* (3, each inherited from Proto-Naiwa), *Tugharin* (1) and *Taundorian* (1). Each got a new `.lang.json` file and a `lang-data` line in its note.

## Tests

`packages/core/test/phaseL3.test.ts`: 13 tests.
