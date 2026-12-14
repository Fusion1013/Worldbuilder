# Phase 0 manual checks in Obsidian

Open this folder (`spikes/obsidian-check-vault`) as a vault in Obsidian. Obsidian will create a `.obsidian` folder here; that's expected.

1. **`@` in property names.** Open `Places/Varn.md`. In the Properties panel, do `ruler@1012`, `ruler@1038-04-02` and `population@0900` show as normal properties? Edit `population@0900` to 9000 in the panel, then check the file in source mode: is the key still `population@0900`, unchanged?
2. **Dataview.** With Dataview installed, open `Dataview check.md`. Does the table show "King Aldric" in both the `row["ruler@1012"]` column and the `ruler1012` column, and 8000 in `population0900`?
3. **Calendarium dates.** With Calendarium installed and a Gregorian calendar set as default, where do `Bare year`, `Quoted year` and `Full date` appear? Expected: `Bare year` is wrong (repeating or missing), `Quoted year` lands on 1 January 1040, `Full date` spans 12–13 March 1040.
4. **Safe writes while Obsidian has the file open.** Open `Places/Rewritten.md` in Obsidian, then run `node touch.mjs` from this folder. Does Obsidian show each new revision without errors, without "file deleted" flicker and without losing the tab? Does any `.wbtmp` file appear in Obsidian's file explorer?
