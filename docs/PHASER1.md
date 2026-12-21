# Phase R1 report: the relation model

Date: 2026-12-21. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)):
- the registry and `relations.yaml`;
- `kind` on schema fields;
- property and relationship-note extractors;
- the RelationGraph at T;
- placeholders;
- a Relations section in the note panel.

*Done when:* the relations of every note can be read at any date. They come from link properties and relationship notes, have labels from both ends, and are secret where they should be.

**All pass.**
- **Core test:** the done-when is checked on the sample world.
- **Web build:** checked at 1024×768.
- **Not run:** the native window.

**Sample world.** It had no families, so it gains Queen Isra's:
- **Prince Aldwin** (0951–1008), son of King Odran and "Queen Hedda", a placeholder.
- **Lady Maren** (0962–1031) of the Silver Concord, who married into House Aldor in 980. Her `faction` is dated.
- **Sera of Thessa**, Isra's twin: `secret: true`, revealed in Session 5. Isra's existing GM callout already mentioned her.
- **Isra:** her `parents`, and a secret lover, Lord Cerrin (`lovers@1030`).
- **Relations/Marriage of Aldwin and Maren:** a union note, with a GM callout about the hostage twin.
- **Relations/Aldor-Concord Rivalry:** a rivalry note from 0598 to 1036-05, with reasons and valence.
- **House Aldor:** `enemies` is now `enemies@1036-05`, so the rivalry turns into war with the Salt War.
- **New schemas:** relationship, union, alliance and rivalry. `character` and `faction` gain relation fields.

## What was built

### The registry (`relations/registry.ts`)

Built-in kinds are written as the YAML a world would use (`STARTER_RELATIONS`). A world's `_worldbuilder/relations.yaml` changes them **key by key**: `ally: { valence: 3 }` keeps its label and style.

| Part | What it holds |
|---|---|
| `categories` | kinship, romance, membership, political, economic, military, other, each with a label and a color |
| `kinds` | parent, sibling (derived), spouse, betrothed, lover, member, leads, holds, ally, rival, enemy, vassal, trade, related |
| Kind settings | `label`, `inverse`, `symmetric`, `category`, `valence` (−3 to 3), `layout` (descent, union, cluster, hierarchy, none), `style`, `badge`, `union-kind`, `lasting`, `secret`, `variants`, `derived` |
| `reasons` | suggestions for relationship notes |
| `note-kinds` | the kind a relationship note is when it has no `kind:`: union → spouse, alliance → ally, rivalry → rival, vassalage → vassal |

Mistakes are reported, never fatal:
- an unknown layout or category;
- a valence out of range (clamped);
- a kind that isn't a map;
- a broken file (the built-in kinds stay).

`findKind` takes a kind id, a union word (`marriage` → spouse, `affair` → lover) or a label (`allied with`).

### Schema fields

- A link field can name a **`kind`**. **`inverse: true`** means the links point the other way: `parents` on a child is the `parent` kind from each parent to the child.
- The schema editor writes both settings back, on link fields only.
- A field with `relation` and no `kind` gets an **auto kind** named after its key, so every existing schema keeps working.

Starter fields:
- **`character`:** `faction` (member, dated), `parents` (parent, inverse), `spouse` (dated), `lovers` (secret, dated).
- **`faction`:** `leader` (leads, inverse), `enemies` (enemy), `allies`, `rivals` and `liege` (vassal).

### The relation graph (`relations/graph.ts`)

`vault.relationGraph(t)` builds every relation as of t. It is cached per vault version, and the last 8 times are kept.

**Property relations**
- **Which properties:** every link field of the note's schema, and any other property holding a wikilink. A few keys that hold links but aren't relations are left out (`shape`, `scenario`, `image`, `revealed-in`…), and so are links to attachments.
- **The value used** is the one in force at t, by the same rule as the rest of the app. With no date set (timeless), the graph shows every value a property ever has, plain and dated. `since` says when the value in force began.
- **Labels from both ends.** The field's `relation` is the owner's words; the kind gives the other end's ("parent of" / "child of"). Auto kinds read the same words backwards ("← ruled by").
- **Placeholders.** Plain text in a field with a `kind` becomes a placeholder node ("Queen Hedda"). The same text on the same note is one node; on another note, it's another node.
- **Missing notes.** A link to a note that doesn't exist becomes a *missing* node.

**Relationship notes** (types that extend `relationship`)
- **Members** come from `partners`, `between` or `members`; every pair gets one relation. Directed kinds can use `from` and `to` instead.
- **The kind** comes from `kind:` (an id, union word or label), else the type's `note-kinds` entry, through `extends`.
- **The span** is the note's own (`fc-date` to `fc-end`). `valence`, `reasons` and `variant` come from the note.
- **A union's `children`** become parent relations from each partner.
- **An unknown kind** is listed in `issues` and drawn as an auto kind.

**When a relation holds**
- While both ends exist.
- A **`lasting`** kind (parent) holds once both have existed: a parent stays a parent after death.
- A marriage ends at a partner's death without an `fc-end`.

**Merging**
- One relation per kind and pair, in both directions for symmetric kinds.
- Allies written on both sides are one relation with two sources.
- A relationship note's valence, variant and span win over a property's.
- A relation is **secret** only if every place it is written is secret.

**Secrets**
- **Which relations are secret:** a secret field, a `secret-properties` key, a secret kind, a secret note at either end, or a secret relationship note.
- **The player vault** also drops properties whose kind is secret (`vault.secretByKind`, used by the redactor), so a secret kind needs no `secret: true` on each field.

**Derived relations**
- **Birth order** on parent relations: `birth-order`, then the birth date, then the title.
- **Siblings and half-siblings** from shared parents. A sibling relation is secret if any relation it comes from is secret.

**`vault.relationErrors()`** lists relations.yaml problems and schema fields naming an unknown kind. The top bar shows them in the world-settings banner (the old config.yaml banner, which now carries both).

### The app

- **The Relations section** (inspector and Text view sidebar):
  - relations at the time cursor, grouped by category with its color;
  - each one read from this note's side;
  - birth order on children ("2nd child"), variant, reasons, "from 1030", a GM badge, and a link to the relationship note;
  - derived relations in italics, and placeholders dashed and italic;
  - hovering a row says where the relation is written.
- **A relationship note** shows **States** instead: who is related to whom, by it, at the cursor.
- **Links and Backlinks** leave out property links that are now listed under Relations, so nothing is listed twice.
- **New icons:** `link` and `rings`.

## Checked in the web build

- **Queen Isra in 1037** (Relations section):
  - Kinship: child of Lady Maren and Prince Aldwin; *sibling of* Sera of Thessa (GM).
  - Romance: lover of Lord Cerrin from 1030 (GM).
  - Membership: leads and member of House Aldor.
  - Other: lives in Palace of Varn; ← ruled by Aldor and Varn (from 1012).
- **Marriage of Aldwin and Maren:**
  - States nothing in 1037: Aldwin died in 1008.
  - Timeless: "Lady Maren married to Prince Aldwin".
- **Checks:** no new consistency warnings.
- **Console:** no errors.

## Tests

`test/phaseR1.test.ts` has 12 tests:
- the registry: overriding built-ins key by key, a new kind, a category's color;
- registry mistakes, and a broken file;
- `findKind`;
- `kind` and `inverse` read and written back;
- property relations: inverse fields, labels from both ends, placeholders, missing notes, attachments left out;
- symmetric relations written twice becoming one;
- secret fields, notes and kinds, and a secret derived sibling;
- time: values in force, a marriage ending at a death, a lasting parent, `since`, and timeless;
- relationship notes: a union with children (merged with the child's `parents`), an affair, a rivalry's reasons and valence, a three-member pact, an unknown kind, and a span;
- siblings, half-siblings and birth order;
- `relationErrors` and the cache;
- the done-when on the sample world, including the player vault before Session 5 (no twin, no lover).

There are 224 core tests, and `tsc` is clean for both packages.

## Left for later

- **Perspectives** (public story vs truth) and `variant: claimed` drawn as ghosts: R6.
- **In-laws, cousins, roll-up to houses, and inferring a house from a parent:** R3 and R7. Only siblings are derived.
- **Body inline fields** (`rival of:: [[X]]`) aren't read yet. That's open question 4 in RELATIONS.md.
- **Placeholders shared across notes** (open question 3): each note's "Unnamed wife" is its own node.
- **Consistency checks** for relations (a birth after a parent's death, cycles, a symmetric relation written with different dates): R5.
- **`GraphView.tsx`** still builds its own edges. It moves to the relation graph with boards in R2.
- **The schema editor** writes `kind` and `inverse` it reads from the file, but has no inputs for them yet.
