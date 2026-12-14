# Welcome to Erathis

A small sample world for Worldbuilder. Open this folder in Obsidian too: both apps edit the same files.

- Start at [[Varn]] or the [[Erathis]] map. Double-click Varn to drill into [[Varn City]], then the Drowned Lantern.
- Places have `type`, `space` and `coords` properties. Types are described in `_worldbuilder/types/`.
- Try the filter box: `population >= 10000`, `tag:port`, `region = [[Aldor]]`.
- Press play on the time bar under the map: 500 years of Erathis go by. Open the Timeline view to see it all at once.

## Recent history

```dataview
TABLE fc-date AS "When", at AS "Where"
FROM "History"
WHERE fc-date >= "1036"
SORT fc-date ASC
```
