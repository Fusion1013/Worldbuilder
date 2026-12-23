# Phase L1 report: language notes and the map

Date: 2026-12-23. Scope (from [LANGUAGES.md §19](LANGUAGES.md#19-roadmap)): language, language group and script notes, where languages are spoken, and seeing that on the map, in Locality and in a panel.

**Built.**
- **Checked by hand** in the web build, on a copy of Erathis: making a language and saying where it is spoken, drawing its area, moving through 650, 1037 and 1040, the three modes and trade languages, a town's own map, two panes, Locality, the form, and the player preview.
- **Not checked by hand:** the native window, the separate player window, and the *Add* button for worlds whose types lack the new fields (a test covers what it writes).

## What it does

- **On a language's note**, `spoken-in` takes where-queries with a share and a use in front: `[majority native] within [[Aldor]]`, `[70%] …`, `[trade] within 45 of [[The Salt Road]]`. `not-spoken-in` takes away, `official-in` names places or powers, and a drawn area counts as native. All can be dated.
- **On a place's note**, `languages` lists what is spoken there: `"[[Aldic]] 70% native official"`.
- **`everywhere`** is a new where-query term, for a language such as `[trade] everywhere`: the main world with the maps inside it, but not other planes.
- **A town without its own list** speaks as its `region` does, whether or not that region has a border.
- **At one point**, the most specific place that says who speaks natively decides alone, and queries fill in elsewhere. Other uses add up. A town's own map speaks as the town does.
- **Shares** over 100% together are scaled down. What nothing accounts for is shown as "other or unknown".
- **The Languages switch** above the map colours areas by the commonest language, all of them in stripes, or family. It can show one use, or one language alone. Towns with their own list get a ring. The legend says what is spoken under the mouse.
- **Locality** has a Languages section, with the source of each line.
- **The Languages panel** lists every language by family, with its area and towns on this map at the date shown.
- **Families** come from `descends-from`, `dialect-of`, `family`, or a group's `root`. A mixed language belongs to one only when everything it is mixed from does.
- **Colours** follow the family, and dialects are lighter or darker versions of their language. `color` overrides.

## Share words

`all` 100, `dominant` 90, `majority` 60, `common` 35, `minority` 15, `rare` 3. `speech-shares` in `config.yaml` changes or adds some.

## What the form and hints say

- A share or use that isn't known, or a listed note that isn't a language.
- Native shares over 100%, or native speakers of a language that has none then.
- A language that descends from itself.

## What players get

Languages in secret folders, clauses that name hidden places, and anything in the `secret` role are left out of their copy. A dated list with nothing left is kept empty, so the list before it doesn't seem to go on.

## Differences from the design

- **One list on places**, not three parallel ones. A dated list, or an entry players don't get, would have moved shares to the wrong language. This settles open question 2.
- **A share with several uses** is the native speakers': `30% native official` doesn't make a language 30% official.
- **Left for later:** names curved along their areas, fading between dates, and a tray for languages with no area (the panel says so instead).
- **Speaker counts** are only what `speakers` says.

## Erathis

Nine notes: *Proto-Erathic*, *Old Aldic*, *Aldic*, *Marcher*, *Thessan*, *Fenspeech*, *Salen Cant*, the family, and the secret *Lampblack*. Old Aldic gives way to Aldic in 700, and Thessan leaves Port Salen in 1036 and returns with the treaty of 1039.

## Added to Avasar

Agreed first, then added to 29 files. Hints are as before (17).

- **Types:** the new fields on `language`, `language-group` and `place`, and a `script` type. Its own `language_group` and `regions` stay.
- **18 languages:** `descends-from` from the notes and the Language Map canvas, `family` from `language_group`, and `status: dead` on four ancestors.
- **7 nations:** `languages`, from what each language's note says. No shares, as the notes give none.

Only Saxum and Turochan have borders, but all 24 placed towns get a ring through their `region`. *Naiwa* is a global language, not tied to a region, so it has `spoken-in: "[trade] everywhere"`.

## Tests

`packages/core/test/phaseL1.test.ts`: 14 tests. One compares the map with the profile at over 400 points.
