# Phase L8 report, first part: languages at the table

Date: 2026-12-23. Scope: the parts of L8 in [LANGUAGES.md §19](LANGUAGES.md#19-roadmap) that are used while playing: words in notes, who understands whom, what players can read, a translation helper, and numbers. Scripts, fonts, handout export, the timeline lane, LIFT and reconstruction help are left for the second part.

**Built.** In Erathis the two player characters can talk in Aldic, and Joss follows 75% of it. Up to Session 4 players see the Founding Oath only in Old Aldic, with the one word they have heard explained. In Session 5 they get it in full.

- **Checked by hand** in the web build, on a copy of Erathis: words in a note and their cards, as GM and as players; a drafted phrase, with a made-up word added for one that was missing; numbers; the People view; what a character speaks, changed and undone; when players learn a word; and the player preview as of Sessions 4 and 5.
- **Not checked by hand:** making a text from a draft and copying one, the new filters (tests cover them), pop-outs, the player window and the native window.

## What it does

- **Words in notes.** `{Aldic|hlafwerd}` shows the word with a card on hover: meaning, sounds, a rough English reading ("HLAH-fwerd"), kind and origin. A click opens the word's note, or its language.
  - `{Old Aldic@0562|…}` gives a date, and `{Aldic|kun|my lord}` a meaning of your own. In a text, event or session, words show in the form of its date.
  - Other text in braces stays as it is. In a table, write `\|`.
  - The word's page in the lexicon lists these places too.
- **What people speak.** `languages: ["[[Aldic]] native", "[[Old Aldic]] reading"]` on a character. After the link goes native, fluent, conversational, basic, spoken, reading or none. Add `secret` if players shouldn't know. Factions can have `languages` and `official-language`.
  - Their panel also lists what they follow without having learned it, and through which language.
  - Without a list, the panel guesses from where they are from, and says so.
- **Who understands whom.** *People* in the Languages panel puts people side by side and says which language they can all talk in. It starts with the party of the last session.
- **What players can read.** Once a player character says what they speak, texts that none of them can read reach players without glosses or translation.
  - `translated-in: "[[Session 5]]"` on the text shows it in full from then on. So does a character who learns to read the language.
  - Words players have come across are explained: those in the session notes (not in comments or secret callouts), and those with *Learned in* set in the lexicon. That also reveals a GM-only word.
  - `only: heard` in a `wb-lexicon` block makes a list of those words.
- **Draft a phrase**, in the Grammar tab, turns short plain English into the language: word order, endings, and a gloss to copy or make into a text. You choose between words with the same meaning, and add missing ones on the spot.
- **Numbers**, also in the Grammar tab: `x10: {x}tig` and a few more lines count as far as you like, by tens, twenties or any other step.
- **Filters:** `speaks [[Aldic]]`, `understands [[Marcher]] >= 50`, `spoken-here [[Thessan]]`, `language-share [[Aldic]] > 50`, `descends-from [[Old Aldic]]` and `family = [[Erathic languages]]`.
- **Hints** tell when a word after a language isn't known, or when someone speaks a language that wasn't there yet in their life.

## Good to know

- **Worlds where no player character has `languages` show players everything, as before.**
- "Can read" means following at least 70% in writing. How much a language helps with another comes from `understands` on its note, or else from how alike their words are. Aldic and Old Aldic are so alike that Erathis now says 30% there. Otherwise the party could have read the oath.
- What the note's own text gives away, such as a translation typed as plain text, is not hidden.
- A draft handles who does what, to what, and where. It doesn't know idioms, relative clauses or questions with a word order of their own, and it says what it left out.
- Players get a word's card with its meaning only, as they don't get the language files.
- The file for a language can have `numbers`, and a word `revealed`. Neither changes files that don't use them.

## Erathis

Two player characters are new, Tamsin Reed and Joss Tarn, both in the Lantern Company. Queen Isra, Doge Merrow and the Silver Concord have languages, Aldic can count, its note uses inline words, and Session 3 has a word the party heard. The character, faction and text types gained the new fields.

## Tests

`packages/core/test/phaseL8.test.ts`: 12 tests. Checking by hand found that a word heard in one language counted as known in its daughter languages too; that is fixed and tested.
