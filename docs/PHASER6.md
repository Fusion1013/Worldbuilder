# Phase R6 report: secrets and perspectives

Date: 2026-12-22. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)): secret relations, perspectives, boards in the player view, reveals.

*Done when:* the GM and the players see different versions of the same chart.

**Met.**
- **Same chart, two versions:** a test compares the sample's "Court of Aldor" board. What players get as of Session 4 equals the GM's "Everyone" version, card for card and line for line.
- **After a reveal:** as of Session 5, players also get Sera, with the old story about her as a dotted line.
- **Checked by hand** in the web build, including the player window.
- **Not run:** the native window.

## How to use it
- **Whose version:** a board's side panel has **Seen by**: *You: the truth*, *Everyone: what people believe*, or a faction or person whose beliefs are written down.
- **Who knows a relation:** click a line on a board. The panel says who knows it, and can make it known, secret or only believed, or reveal it in a session. It says what it will write first, and each change is one undo step.
- **New secret relation:** tick **Secret (GM only)** when dragging between places on the map.
- **Player window:** focus a saved board, and the player window shows it. Focus a map or timeline to switch back.
- **What players believe as of session N:** preview as player with "As of session".

## How it is written

| In the note | Means |
| --- | --- |
| nothing | true, and known |
| `secret: true`, or a secret field, kind or person | true, and secret |
| `perspective: public` or `variant: claimed` on a relationship note | what people believe; not true |
| `perspective: "[[The Silver Concord]]"` | only they believe it |
| `perspective: [ truth, "[[…]]" ]` | true, secret, and they know |
| `claimed-parents: [ … ]` on a person | what people believe; `parents` is then the GM's |

- `claimed-parents` is the full public list, so repeat any parent who really is one.
- Other fields can work the same way with `claims: <field>` in a type's schema.
- A `perspective` that can't be read counts as secret, and the Checks panel reports it.

## What players receive
A marker such as `claimed` would itself say "this is false". So until it is revealed:
- a claim goes out as plain `parents`, and the true parents don't go out;
- `perspective` and `variant: claimed` are removed;
- other notes lose the lines that contradict a claim, such as a union's `children`;
- a relationship note about a secret person is left out, and so is a board drawn around one;
- a board's pins and folds of hidden people are removed.

After the reveal, players get the truth and the claim, marked as one.

## Checks
The **Relations** tab in Checks now reports secrets that are given away:
- people believe one thing, but another note openly says the truth (often with a fix);
- a relation is both "only believed" and stated as true.

## Limits
- **Text is not checked.** If a note's text tells the secret, players read it. Use a `> [!secret]` block.
- **Reveals work per note.** Revealing one secret property reveals all of that note's secret properties. The panel says so.
- **Two notes, two reveals.** When a secret and its cover story are separate notes, reveal both, or players see both as true.
- **Dated properties** such as `lovers@1030` can be revealed, but the panel won't turn them into a relationship note.
- **Claims aren't drawn in Map mode**, only in the auto layouts.

## Also fixed
- Relations of a secret kind on a relationship note reached players before this phase. They no longer do.
- Secret properties written only as inline fields (`key:: value`) in the text could also get through.
- A map board restored in a background tab came up blank.
- A person named in plain text, without a note, no longer gives a "should be a link" warning.

## Added to the sample world
These are inventions for the demo, and easy to delete:
- **Isra-Cerrin Feud:** people think they hate each other. In truth they are lovers.
- **Aldor and the Lantern Company:** The Silver Concord wrongly believes they are allied.
- **Sera of Thessa:** `claimed-parents: [ A merchant of Thessa ]`.
- **Court of Aldor:** a board to see it all on.

The Preia notes are unchanged. Violetta Yevgeni ("not a true Dorofei") is a natural use of `claimed-parents`, but the text of the Dorofei-Vikentiv union tells it openly.

## Tests
304 core tests (16 new in `phaseR6.test.ts`) and 15 desktop tests pass, with both type checks and the web build.
