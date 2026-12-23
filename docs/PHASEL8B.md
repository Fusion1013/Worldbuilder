# Phase L8 report, second part: scripts, handouts, LIFT and older words

Date: 2026-12-23. Scope: the rest of L8 in [LANGUAGES.md §19](LANGUAGES.md#19-roadmap): scripts and a letter editor, font export, handouts, languages on the timeline, LIFT exchange, and help with working out older words. This completes the roadmap of the language system.

**Built.** In Erathis, Old Aldic is written in runes. Up to Session 4 players see the Founding Oath only in those runes, with the one word they know explained.

- **Checked by hand** in the web build, on a copy of Erathis: drawing, moving points and undoing; making a new script; the exported font, loaded back into the browser; a handout as PNG and PDF; older words for Proto-Erathic; Aldic out to LIFT and in again; the Languages lanes; the player preview as of Session 4.
- **Not checked by hand:** taking shapes from an SVG or font file and other writing directions (tests cover both), installing the font in another program, a LIFT file made by another program, printing the PDF, the player window and the native window.

## What it does

- **Scripts**, in the Writing tab beside Spelling. *New script…* makes a letter for each one the language uses: made-up angular or round ones, or empty sheets.
  - Draw with straight lines, freehand, or by dragging points, on a grid with guide lines. Or take a drawing from an SVG file, or the shapes of all letters from a font.
  - A letter can write several signs (`th`), and can be for the start, middle or end of a word, or a mark on the letter before it.
  - Scripts run left to right, right to left, top to bottom, or there and back.
  - It says which letters the language's words need and the script lacks.
  - Words go in letter by letter, as they are spelled. A script can have spelling rules of its own instead, to write by sound.
- **Download as font** makes a `.ttf` to type with in other programs.
- **In notes**, a `wb-script` block shows words in their script. `scripts` on a language and `script` on a text say what they are written in. The text then shows its letters above each sentence, and the card of an inline word shows the word in them.
- **What players see.** A text nobody in the party can read shows as letters only, with the words they know below. They never get the spelling behind the letters, and secret words are left out.
- **Handouts.** *Handout…* on a text puts it on parchment, stone or plain paper, in its script or in letters, with or without title and translation, as PNG or PDF. It warns when it would show GM-only words.
- **Timeline.** *Lanes: Languages* gives each language a row under the one it comes from. Diamonds are languages that begin from it, dots are dated sound changes, and lines are changes in its note.
- **LIFT.** *Take out… → For dictionary programs* and *Bring in…* exchange words with programs such as FLEx. A file from here comes back unchanged.
- **Older words.** For a language that two or more others come from, the Evolution tab can work out what its words may have been. It lays words with the same meaning side by side, shows which sounds answer to each other, and suggests the older words and the sound changes, with how many words those changes get right. You can leave words out and choose another older sound. Nothing is written until you add the words.

## Good to know

- **Older words are a suggestion.** For Proto-Erathic the changes give all 25 words of both daughters. Even so, the suggestion differs from the real words in places: it has `*purna` for "bear", with p where Proto-Erathic has b. Words borrowed from elsewhere are left out.
- Adding older words also marks the daughters' words as inherited. The daughters start to follow them only once you say so in their own Evolution tab, where you can paste the copied changes.
- A world made before this needs `glyphs: { type: text }` on its `script` type. The Languages panel offers to add it.
- The font holds one shape per letter and joins such as `th`. It doesn't have forms for the start or end of a word, or right to left. Shapes taken from someone else's font fall under its licence.
- **Not built:** WOFF2 fonts, a script keyboard, scripts on map labels, and `font:` on a script's note (take the shapes from the font instead).

## Erathis

New: *Aldic runes* with 21 letters, straight strokes only. Old Aldic and the Founding Oath of Varn use it, and the script type has the new field.

## Tests

`packages/core/test/phaseL8b.test.ts`: 10 tests. Checking on Erathis found three things, now fixed. The first version of the older words got only 16 of Old Aldic's 25 right, because it merged sounds the daughters keep apart. A LIFT file brought back in filled in subjects nobody had given. The letter sheet moved down after the first line was drawn.
