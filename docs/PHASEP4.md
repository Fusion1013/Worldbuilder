# Phase P4 report: more types, own rules and infoboxes

Date: 2026-12-22. Scope (from [PROSE-TO-STRUCTURE.md §8](PROSE-TO-STRUCTURE.md#p4-more-types)): read facts about places, languages, deities, cultures and families, let a world add its own rules, add a missing property from the panel, and compare infoboxes with properties.

**Built, except the rendered infobox.** That waits for question 3 in the plan. Nothing in the Avasar vault was changed.
- **Checked by hand** in the web build, on a copy of Avasar: adding a `birthplace` property and accepting "born in" with it, all three infobox choices, undoing all of that (the notes and types came back identical), leaving and restoring a difference, and a new labelled field.
- **Not checked by hand:** the native window, own rules in `prose.yaml`, an infobox name that has no note, and the notice on GM-only properties. Core tests cover what the last three write or list, not how they look.

## What it does

- **New rules:** capitals, where places are, where languages are spoken, where cultures live, and parents and children.
- **A label is a rule.** A link field with `relation: "evolved from"` reads "evolved from X" with no other setup. This is how deities get their plane ("attuned to").
- **Own rules** go in `_worldbuilder/prose.yaml`: `rules: [ { field: patron, cues: [ "in the service of", "sworn to" ] } ]`. They can be switched off like any other rule.
- **Add the field…** is on rows whose type has no fitting property. It asks for the name and how it reads, adds it to the type's file, and the row can then be accepted.
- **Infobox and properties differ** is a list at the end of **From text**. Each row has **Use the infobox's**, **Use the property's** and **Leave both**. A difference that was left is listed again when either side changes.
- **Lists of names** are read when the property holds several: "attuned to Tenebris and Luminaria" gives both.

## What it finds in Avasar

- **3 new facts:** Echo Bay is in the Saxum Sovereignty, Khra is spoken in the Osirion Emirate, and Cassius Turochan is the son of King Aulus. The last needs a `parents` property first. All three are right. There are so few because the properties already hold the rest.
- **As a test, I hid the values it should be able to find.** The new rules gave 34 facts that could be compared, and all 34 matched.
- **7 infobox differences**, the ones the plan names. Only Wrᴎgord's population (23.100 and 48100) looks like a mistake. For the other six, **Leave both** clears them.
- **Erathis** gives one: Varn is the capital of Aldor, which has no `capital` property.

**Speed:** Avasar takes about 0.25 s, up from 0.14 s. With 10,000 typed notes it is 0.75 s the first time and 0.05 s after an edit. Infoboxes take a few milliseconds.

## Changes from the plan

- **Add the field…** is a small form in the row, not the type editor. The type editor would cover the list.
- Labels of one word, such as "at" or "from", don't become rules. They are in too many sentences. Fields without a `target` don't either.

## Fixed on the way

"It" was often not understood in notes that aren't about a character, faction or place, because any other note named earlier could be meant. Now only a note of the same type can. The Khra fact came from this.

## Limits

- A label is matched as written: "evolved from" doesn't read "evolving from". Add other wordings as an own rule.
- An own rule for a field that no type has does nothing, and nothing says so.
- Infobox rows are matched by name. Rows without a property of that name, such as Allegiances, aren't listed.

## Tests

8 new tests in `packages/core/test/phaseP4.test.ts`. All 404 core tests and all 15 desktop tests pass.
