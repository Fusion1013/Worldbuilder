# Phase L7 report: the map as a linguistic atlas

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): maps of words, sounds and grammar with the lines between them, arrows between languages, who follows whom, place names in each language, speakers counted from populations, languages that spread, and one place's languages over time.

**Built.** Done-when check ("The map can be read as a linguistic atlas at any date"): met. In Erathis the map of "stone" shows *stain* and *stena* in 660, and *stan*, *sten* and *stena* in 1040. Greyford is labelled *Graufurdi* in 660 and *Grofurde* in 880.

- **Checked by hand** in the web build, on a copy of Erathis: all five things to compare, kept lines, both kinds of arrows, place names as said there and in Thessan, fitting names, two older dates, the Languages section of Locality with a jump to another time, changing a place's name in another language and undoing it, the speaker count and writing it in the note, the map export with Thessan names, playing through history, and the player preview.
- **Not checked by hand:** a spread note's area growing on the map (tests cover it), extra map panes, pop-outs, the player window and the native window.

## What it does

All of it is under the arrow beside *Languages* in the map's bar.

- **Compare** colours the map by one thing instead of by language:
  - *the word for…* a meaning. Words that go back to one old word share a colour, in different shades. A form keeps its shade at every date.
  - *a sound*: who has it.
  - *grammar*: sentence order and the like, or a category such as case.
  - *a sound change*: where it has happened by the date shown.
  - *who follows…* a language, from red to green.
- **Keep as line** draws a line where that thing changes, and lets you compare something else over it. Where several change at once, the line is wider and striped.
- **Arrows** lead from each language to those that came from it, or from lender to borrower. Borrowing is wider for more words.
- **Place names** can be shown as said there at the time, or in one language. This works without the layer, and the map export follows it.
- **A place's names:** `names: ["[[Thessan]] Carefota"]` says what others call it. `name-lang` and `name-words` say which words it was made from. The older forms then follow from the language's sound changes, and the note's title is the name today.
- **Locality** shows what was spoken there over time as a strip (click to go there), how to say something there, and the place's names.
- **Speakers** are counted on the Overview tab of the Language editor. A button writes the count in the note; nothing is written by itself.
- **Spread notes** can carry a language: `language: "[[Aldic]]"`, and `share: 60%` if not everyone takes it up. Its area grows with the spread and stays where it got to.
- **Hints** tell when a name can't be said in its language, or when a word it was made from isn't in the lexicon.

## Differences from the design

- **`names` is a list** like `languages`, not a table, so links in it work. `name-etymology` became `name-words`.
- **An area counts as its commonest language.** The rest show as rings round towns and under the mouse.
- **Names are fitted to another language's sounds only when asked,** and never those starting with "The".
- **The strip is in Locality,** not under the map.
- **Speakers are shown in the editor,** not in Checks. Places without a population aren't counted.
- **Not built:** map labels in a script (scripts come in L8), and lines within one language, except through its dialects.
- **Players** can only compare who follows whom, as they don't get the language files. Names in secret languages are left out.

## Speed

On Erathis, a new date costs about 2 ms for a word map, 6 ms for place names in Thessan and 14 ms for arrows. Playing at 10 years a second runs at about 2.5 pictures a second in the web build. It did 2.8 before this phase, and it is as slow with the layer off, so the cause lies elsewhere.

## Erathis

*Greyford* is made from Old Aldic *grau furdi* (*grau*, "grey", is a new word) and is *Carefota* in Thessan. Port Salen is *Riva Saléna* in Thessan and *Salen* in Salen Cant, Varn is *Varana*, and Thessa is *Thes* in Aldic. The place, language and spread types gained the new fields.

## Added to Avasar

Approved on 2026-12-23. Five place notes and three types gained lines. Nothing was removed.

- *Names the notes explain:* Ozᴎrgrod (Korinari *ozᴎro grod*, "Lake City"), Telhira (Thüma *tel hira*, "Waveborn Haven") and Dar'Heva (Soldovin *dar heva*, "True Home"). Dawnfrei is *Zhᴎmchug* in Korinari; that the name is Korinari is a guess from the city having been Preᴙ's capital.
- *A guess from its words:* Velikogrod, Korinari *velik grod*, "Great City".
- *Types:* language, place and spread have the new fields.

## Tests

`packages/core/test/phaseL7.test.ts`: 11 tests. They found that a sound change was looked up one line off, and that some regions weren't counted. Checking by hand found that a word's colour changed with the date. All are fixed, and tests cover them.
