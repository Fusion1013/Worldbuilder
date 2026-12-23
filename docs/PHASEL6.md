# Phase L6 report: families and relations

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): relations between languages, the family tree along time, groups, dialects that become languages, how alike languages are, who understands whom, and borrowing.

**Built.** Done-when check ("The family tree is drawn automatically and stays right as languages are added"): met. In Erathis the tree draws itself from the notes. A new language made from Marcher took its place under it at once.

- **Checked by hand** in the web build, on a copy of Erathis: the tree in the Languages panel and in the Relations tab, borrowing on the tree, pointing out a group, both comparisons, the shorter list of meanings, two languages side by side, typing how well one follows the other and undoing it, the borrowed words and opening one in the Lexicon, making a dialect a language and undoing it, a new language from an old one, narrow panels, and the player preview.
- **Not checked by hand:** moving the time cursor while these are open, *New dialect of it…*, the player window, the native window and pop-outs.

## What it does

- **The Languages panel** has four views: *List*, *Tree*, *Alike* and *Borrowed*.
- **Tree:** every language is a bar along time, hanging from the one it came from. The bar is thick while people grow up with it, and thin when it is only learned. Dashed lines lead to a mixed language. The upright line is the time cursor.
- **Without dates:** a language with no date stands between those round it, marked ○. If none has a date, the tree shows the order only.
- **Branches:** a group with `kind: genetic` and a `root` is drawn round all that came from the root. Other groups are buttons under the tree that point out their members.
- **Alike:** a table of every pair, by shared words or by how much is understood. Slanted numbers are worked out; upright ones come from a note. Pale ones rest on fewer than 15 meanings. Click one to see both languages' words side by side.
- **Understanding goes one way at a time:** `understands: ["[[Aldic]] 90%"]` on Marcher says nothing of the reverse. It can have dates.
- **Worth a look:** languages that share more than strangers should, or less than kin should.
- **Borrowed:** who took how many words from whom, and about what. `borrows-from` and `substrate` say it where no words are written down.
- **The Relations tab** of the Language editor shows the open language's family, its closest languages and its borrowing.
- **Make it a language of its own** turns a dialect into a language with its own copy of sounds, spelling, names and grammar. No word or form changes.
- **Relation boards** know these relations too, under *Languages*.

## Differences from the design

- **Its own chart,** not a board, and time runs from left to right, so names stay readable in a narrow panel.
- **`understands` is on the language's note.** The design had `intelligible-with` on a relationship note.
- **The estimate** uses words and their sounds. Grammar doesn't count yet.
- **Not built:** groups given by a query, a tree drawn from likeness (*Worth a look* does part of its work), small maps on the chart, and borrowing as a network (it is a list, and arcs on the tree).
- **Players** see the tree without secret languages. *Alike* and words borrowed are empty for them, as they don't get the language files.

## Speed

25 languages of 300 words each are compared in about 0.2 s, and in 0.08 s after that.

## Erathis

New groups *Aldic tongues* (from Old Aldic) and *Salt coast languages* (Aldic, Thessan and Salen Cant, neighbours rather than kin). *Salen Cant* has nine words, all borrowed. *Aldic* took *lant* and *riv* from Thessan. Speakers of *Marcher* follow 90% of *Aldic*, and 60% the other way.

## Added to Avasar

Approved on 2026-12-23. 12 notes and the language type gained lines, and three notes are new. Nothing was removed.

- *Who understands whom:* Taundorian with Old (95%), New (80%) and Siar Taundorian (70%), and Kharinthi with Tugharin (75%), both ways; Celestian speakers follow 80% of Planespeak. The notes say this in words; the numbers are guesses.
- *Borrowing:* Thüma from Kharinthi; Soldovin and Korinari from Aquan Child Language.
- *Branches:* Khra starts from Proto-Khra, and The Taundorian Languages from Taundorian.
- *New languages* that notes already linked to: Unnamed Island Language (ancestor of Thüma), Unnamed Soldovin Root Language (ancestor of Soldovin) and Aquan Child Language. That the last comes from Aquan is a guess from its name.

No language there has a date, so the tree shows only the order.

## Tests

`packages/core/test/phaseL6.test.ts`: 11 tests. Checking Erathis by hand found a mistake they had missed: *drenk* and *seng* in Marcher went back to *drank* and *sang* when it became a language. It is fixed, and a test covers it.
