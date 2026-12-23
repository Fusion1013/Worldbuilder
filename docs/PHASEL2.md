# Phase L2 report: sounds, writing and names

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): the language file, sounds, spelling, and the word and name generator.

**Built.** Done-when check: right-clicking the Thessan Isles and pressing 🎲 gives Thessan town names, in one click.
- **Checked by hand** in the web build, on a copy of Erathis: starting from a preset, adding sounds, spelling rules, giving a dialect its own copy, names from sounds and from examples, 🎲 on *New note* and *Map features*, undo, and the player preview.
- **Not checked by hand:** the native window, pop-out windows, 🎲 on renaming with F2, a second spelling, keeping names with ☆, editing what never occurs, and saving a preset (a test covers what it writes). The rule for towns off the map, below, came after the browser check and is covered by a test only.

## What it does

- **The Language editor** opens from a language's note or the *Edit* button in the Languages panel. Each change is one undo step.
- **Overview:** start from one of eight ready-made sounds, a preset of your own, or another language. It then says in plain words what the language sounds like, and buttons nudge it: longer words, more clusters, more open syllables.
- **Sounds:** IPA charts, sound classes, syllables such as `(S)(R)V(N:30)`, what never occurs, allowed clusters, stress, and how common each sound is.
- **Writing:** ordered spelling rules, `k > c / _[aou]`. More than one spelling can be kept. It also reads a spelling back into sounds, and says which sounds are written alike.
- **Names:** kinds of name with their own word parts (`ford = river crossing`), patterns (`House {name}`) and lengths. They are made from the sounds, or learnt from at least three example names. Names already in use in the world can be added as examples.
- **🎲** uses the language spoken at that spot on the map's date: people's names for characters, place names otherwise. A note that isn't on a map uses the languages of its home, region or group, also when that nation isn't drawn yet. It avoids names in use, and names one letter away from them.

## How it is kept

A language's data is in `<note>.lang.json`, linked from the note as `lang-data`. Parts this version doesn't know are kept. A file that is broken, or from a newer version, is reported and never written over. Presets are in `_worldbuilder/language-presets/`.

A dialect or daughter language uses its parent's sounds, spelling and names until it gets its own.

Players get neither the files nor the presets.

## Differences from the design

- **Left for later:** tone, and allophony (its rules share a notation with sound changes, so it comes with L4). Names built from the lexicon need L3; until then, word parts carry their meaning.
- **A removed sound** is reported where classes and rules still use it. Asking what to do with its words needs L3.
- **Spelling rules** look at the sounds, not at each other's results, so their order only decides which fits first.

## Erathis

*Aldic* starts from "Clipped northern" and *Thessan* from "Flowing island", with kinds for houses and ships. *Marcher* sounds like Aldic, as its dialect.

## Added to Avasar

Approved on 2026-12-23: starting sounds and name styles for *Old Taundorian* (Clipped northern), *New Taundorian* (Old court), *Korinari* (River steppe), *Soldovin* (Clipped northern) and *Thüma* (Singing hills). Word parts come from the notes' own word lists; Thüma's names are learnt from its towns and people. Five `.lang.json` files, a `lang-data` line in each note, and that field on the language type.

## Tests

`packages/core/test/phaseL2.test.ts`: 18 tests. One makes 500 words from each preset and checks each against the language's own rules and back through its spelling.
