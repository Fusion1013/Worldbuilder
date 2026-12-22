# Phase R7 report: extras

Date: 2026-12-22. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)): roll-up levels, matrix and timeline modes, ego view, succession, kinship calculator, sentiment view, story hulls, GEDCOM, export.

**Built**, apart from the points under [Not built](#not-built). This was the last phase of the relations roadmap.
- **Checked by hand** in the web build: all the views on the sample world, a GEDCOM import and its undo, adding a relation from the matrix, and a matrix board in the player window.
- **Not run:** the native window. The print dialog and the downloaded PNG file weren't opened either.

## How to use it

| To | Do this |
| --- | --- |
| See one note's relations | **Show relations** in the note panel, or type a name in **Around** on any board. **Steps** sets how far it reaches. |
| See houses instead of people | **Show: houses** or **realms** on a board. Hover a line for the marriages and feuds behind it. |
| Compare every pair | **Matrix**. Click a filled cell for the relation, an empty one to add one. |
| See when relations held | **Timeline**. One lane per pair, one band per period. Ctrl+wheel zooms. |
| See friends and enemies | Tick **Colour by feeling**: green for friends, red for enemies. |
| Ask how two people are related | Select a person, then type the other name under **How are they related?** The line between them lights up. |
| See who inherits | Select a house, a place or its ruler. **Succession** shows the holder, the line and past holders at the board's date. The heir has a green outline. |
| See events around people | Tick **Stories**. Each event can be hidden. |
| Export | **Export…** on a board: PNG, SVG, print or PDF, CSV, Mermaid, GEDCOM. |
| Import a family tree | **World > Import a family tree…** reads a GEDCOM file and shows every note before writing. |

## How it is written

| In the note | Means |
| --- | --- |
| `level`, `center`, `hops`, `colors`, `stories`, `hide-stories` on a board | the choices above |
| `succession: absolute` on a faction or place | the rule for that title: `male-preference`, `absolute`, `agnatic`, `seniority` or `elective` |
| `valence-a`, `valence-b` on a relationship note | what the first one named feels about the second, and the reverse (-3 to 3) |
| `roll-up: rival` on a kind in `relations.yaml` | what it becomes between houses; `self` for the same kind, `none` to keep it between people |

By default, marriages and betrothals become "joined by marriage to". Alliances, rivalries, wars, trade and vassalage stay what they are. Affairs don't roll up.

## Choices worth knowing
- **Which house a spouse came from.** In the sample, spouses belong to the house they married into. So a marriage inside one house counts for the house that shares the person's last name ("Lana Gerasim": House Gerasim), or else the house of their parents.
- **Succession with no rule set** uses sons first, then daughters, and says that it isn't set.
- **Birth outside marriage** makes no difference to succession. Adopted and foster children are left out.
- **Parents and children** aren't on the timeline, since they never end.
- **GEDCOM import** treats someone as an existing character when the name matches and the birth years don't differ. An existing note only gains what it lacks.

## Players
- The players' version of every export is built from a copy of the world without the secrets. A test looks for secret names in all the text formats and the picture.
- A board drawn around a secret note is left out for players, like one with a secret in its scope.

## Not built
- **Sticky notes and arrows** on boards (optional in §10.7).
- **Large trees over several printed pages.** Printing fits the board on one page, so a big tree comes out small. The SVG stays sharp at any size.
- **Free mode as a button.** Pinning cards in Auto does the same.

## Limits
- An "Around" view of a large, closely related family has many crossing lines. The family layout is clearer there.
- The matrix shows up to 80 notes and the timeline up to 200 pairs, and both say how many are left out.
- The "realms" level needs `liege` or a faction that belongs to another. The Preia houses have neither, so there it looks the same as "houses".

## Sample world
Only its type schemas changed, to add the new fields. No notes were added or edited.

## Tests
318 core tests (14 new in `phaseR7.test.ts`) and 15 desktop tests pass, with both type checks and the web build.
