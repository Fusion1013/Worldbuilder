# Phase L5 report: grammar

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): how sentences go, categories, classes of words, tables of forms, changes where parts meet, rules for new words, glossed sentences, text notes, and a grammar as one note.

**Built.** Done-when check ("Paradigms are generated, glossed examples stay in sync with the lexicon"): met. Aldic's 37 nouns get their forms from six lines. In the Founding Oath, giving *stain* the meaning "rock" changed the gloss at once, and respelling it marked the word that no longer matched. Undo put both back.

- **Checked by hand** in the web build, on a copy of Erathis: the preview while typing, a line that can't be read, saving and undo, trying another word, a form typed for one word, a new word made by a rule, glossing a sentence, adding a missing word from it, the sentence in Old Aldic, a dialect's inherited grammar, adding a table, the grammar note, both blocks in a note, and a narrow window.
- **Not checked by hand:** *New text*, *Copy for a note*, retelling at a date, the player window, the native window and pop-outs. Tests cover what these work with, except the windows.

## What it does

- **The Grammar tab** of the Language editor has four parts: *Forms*, *How sentences go*, *New words*, and *Sentences and texts*.
- **Tables of forms** are a line each: `obl pl: -um`. The line that names the most decides. Lines can add an ending, a beginning or something inside, change sounds in the word (`i > a`), say part of it twice, use a named stem, or give another word altogether. Hovering over a form shows how it came to be.
- **Classes:** a word says its class in the Lexicon, or a table takes the words that look like it (`-a, -e`).
- **Where parts meet:** `V > 0 / _+V` drops a vowel before an ending that starts with one. `+` is the edge between parts.
- **Forms of its own:** click a form in the Lexicon and type another, as in *brether*. Clearing it goes back to the table.
- **Lines and categories can have dates:** `dat [until 0880]`.
- **Daughters:** a language without a grammar of its own keeps its ancestor's forms, put through its sound changes. A dialect uses its language's grammar.
- **New words:** `n > adj: -ig "full of {}"`. *Make a new word from it…* in the Lexicon lists what the rules give. The new word follows the old one when that changes.
- **Glossed sentences:** a `gloss` block needs only the text and its translation in quotes. What each word means is filled in from the lexicon and tables. A gloss you typed stays, and is marked when the lexicon says otherwise.
- **Texts** are notes of the new type `text`. The Lexicon shows where a word is used, and the Grammar tab counts the words.
- **The same in another age** puts a sentence into another language or date, word for word. A lost word gives way to another with its meaning.
- **`wb-paradigm`** shows a word's table in a note.
- **Make a grammar note** writes the note's prose, sounds, tables, rules and examples into one note, and rewrites it each time.

## Differences from the design

- **Tables are written as lines,** not as a form with a field per cell.
- **A gloss is worked out when shown,** not written into the note, so it can't go out of date.
- **How sentences go is only described.** It doesn't order words or check agreement.
- **A word spelled its own way,** against the spelling rules, gets its endings by letters, so sounds don't decide what happens where they meet.
- **Not built:** a line in the language's own script, a PDF of the grammar, and the design's `ablaut(…)` notation (use `i > a`).
- **Left for later:** glosses on hover in running text (L7).

## Speed

A lexicon of 1,000 words with full tables is indexed in about 0.15 s, once per change. After that a word is found in about 0.001 ms.

## Erathis

*Old Aldic* and *Aldic* have grammars: nouns, verbs, strong verbs, and in Aldic comparing. Old Aldic gained five words. *The Founding Oath of Varn* is a new text in Old Aldic, and *Aldic* shows the forms of *stan*.

## Added to Avasar

Approved on 2026-12-23. Only three `.lang.json` files changed, and no notes.

- *Korinari:* how sentences go, six cases by gender, adjective endings, the present tense, and 12 words its note uses. *Kovᴙ* is marked masculine, as its ending doesn't show it. The sounds of *zemlᴎ*, *lyubᴎet*, *pisayit* and *ya* are guesses. Masculine objects stay unchanged, as in the note's examples; its table gives *-a*, which is kept as a remark for people and animals. The past tense and noun plurals are left out: the note has both *videl* and *vidᴙl*, and gives no plurals.
- *Taundorian:* subject, object, verb. *New*, *Old* and *Siar Taundorian* follow it.
- *Soldovin:* the same order, adjectives after the noun, one part for each meaning. Rules for *So-*, *Da-* and the others are left out, as the app would write *Sodar* for *So'Dar*.

## Tests

`packages/core/test/phaseL5.test.ts`: 13 tests. The whole core suite passes except, at times, "a 1,000-year run takes under 50 ms" (phase 10), which fails when the machine is busy and passes on its own.
