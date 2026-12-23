# Phase L4 report: how words change

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): sound changes with dates, words worked out from an ancestor, a live preview, tracing, test words, forms that are typed or kept, borrowed words, shifting meanings, and a word at any date.

**Built.** Done-when check ("Proto-Erathic words flow into five daughters, and fixing a proto-root updates them all"): met. In Erathis 26 roots reach Old Aldic, Aldic, Marcher, Thessan and Reacher. Changing `*stainaz` to `*steinaz` in the editor changed the word in every daughter tried, and *Stanford* became *Steinford*; undo put it all back.
- **Checked by hand** in the web build, on a copy of Erathis: the preview while typing, a line that can't be read, saving, what each change does, a word's history, a fixed root and undo, typing over a form, keeping it, going back to the changes, turning it on for a dialect, and a narrow window.
- **Not checked by hand:** Reacher (added after the copy was made; a script and the tests cover it), borrowed-word rules, meanings with dates, *As they were in …* at another date than the present, the native window and pop-outs. Tests cover what these work with, except the windows.

## What it does

- **The Evolution tab** of the Language editor. A language takes its words from the one before it once you say so there. Until then nothing changes.
- **Sound changes** are a line each, in the notation conlangers use: `[0720] k > tʃ / _[i e]`. While you type, the words that would come out differently are listed. A line that can't be read says why; the others still work.
- **What each does:** how many words it changes, which ones, and which earlier changes make way for it or take words from it. One that does nothing is marked.
- **A word on its way** shows every form from the root, with the change that made it.
- **Test words** (`hlaif > hlaf`) tell when a change breaks one.
- **A form you type** in a daughter stays, and the changes no longer decide it. The tab lists where the two differ. *Keep* holds a form for good; *Use …* goes back.
- **Only differences are saved.** A word that comes down unchanged takes no space in the file.
- **Borrowed, compound and derived words** can follow their origin. Their form is worked out as of the date they were first used, and only later changes reach them.
- **Meanings can have dates,** so *feoh* can mean cattle first and wealth later.
- **As they were in …** in the Lexicon, and `at` in a `wb-lexicon` block, show forms and meanings of a date.

## Differences from the design

- **It is turned on for each language** that descends from another. Words already said to be inherited become the ancestor's word and keep the form they have.
- **A daughter leaves its ancestor when it starts** (`fc-date`). What happens to the ancestor later doesn't reach it. A dialect goes on with its language.
- **A language with several parents** takes its words from the first in `descends-from`. A mixed language (`mixed-from`) takes none by itself.
- **Notes on a change** follow `//`, or a `#` set apart by spaces.
- **Not built:** the `+` for the edge between parts of a word (here `+` after a sound repeats it), a simpler notation for beginners, and moving a dated change by hand (its date decides).
- **Left for later:** grammar that changes with time (L5); place names on the map that change with the date, and glosses in notes (L6–L7).

## Speed

3,000 words through 60 changes take about 90 ms, a preview about 30 ms, and one word at a date under 0.01 ms.

## Also fixed

Meanings that differ only in brackets or after a slash are no longer said to be the same (Soldovin's *Da*, *Pa* and *Fa*).

## Erathis

*Proto-Erathic* has 20 more roots and its own sounds. *Old Aldic*, *Aldic*, *Marcher* and *Thessan* have dated changes, and the words they had are now worked out. *Stanford* and *hlafwerd* follow the words they are made of. *Reacher*, the Thessan of Coral Reach, is new.

## Added to Avasar

Approved on 2026-12-23: *Naiwa* takes its words from *Proto-Naiwa*, and *New*, *Old* and *Siar Taundorian* take theirs from *Taundorian*. Naiwa keeps *Cir*, *Noc* and *Dar*, now worked out instead of typed, and gains *Inroni*, *Duva*, *Ensa* and *Zer*. The three Taundorian languages gain *Litha*. Siar Taundorian got a new `.lang.json` file and a `lang-data` line in its note; the others changed only in their `.lang.json` files. No sound changes were added, as the notes describe none.

Approved the same day: in *Korinari*, ᴎ is now read as [i] and ᴙ as [ja], replacing the guesses [ɪ] and [æ] from L3. Plain *i* is taken to be [i] too; new words get ᴎ before *r* and after *sh* or *zh*. One syllable shape was added for ᴙ after a consonant. Only `Korinari.lang.json` changed, and no word's spelling.

## Tests

`packages/core/test/phaseL4.test.ts`: 16 tests.
