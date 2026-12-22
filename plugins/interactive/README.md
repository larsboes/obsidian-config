# Interactive Figures

An Obsidian plugin that mounts interactive HTML figures, local charts and link cards inside
notes. It works offline and does not depend on [Pi Learn](../pi-learn/README.md) or pi. A figure can come from any skill or
from hand-written HTML. The [Anatomy](https://github.com/wheresryan22/anatomy) skill is one source.

## Obsidian: embed the interactive figure in the note

Follow the [embedding guide](../../skills/interactive-figures/embedding.md) for trusted HTML,
including native and iframe rendering, theme changes and cleanup. The guide ships with the skill.

## Local charts and link cards

Use an `interactive-view` fence for read-only views that need no HTML or user script.
The legacy `interactive` and `html-embed` modes are unchanged and are for trusted figures,
not for unreviewed generated content. This plugin has no dependency on Pi Learn or Pi.

````markdown
```interactive-view
view: chart
data: ./Journeys/2026.csv
x: date
y: price_eur
group: month
label: Ticket cost
unit: EUR
count: Journey legs
```
````

`data:` accepts an exact vault path or an explicit `./` path relative to the note.
CSV and flat JSON arrays are supported. Without `group:`, each row is a bar and labels
must be unique. `group: month` takes ISO dates, sums the values, and optionally adds a
count measure. `unit: EUR` sums integer cents and formats euro values. The chart updates
when its local data changes. Limits: 1 MiB per file, 10,000 records, 120 bars.

`view: line` draws the same data as a line, in file order or by month. It takes the options of
`chart` except `count:`. `view: stats` shows the total, average, peak and number of records of one column:

````markdown
```interactive-view
view: stats
data: ./Journeys/2026.csv
y: price_eur
label: Ticket cost
unit: EUR
```
````

`view: kpi` shows up to six numbers from one flat JSON object, such as a status snapshot
that another app rewrites:

````markdown
```interactive-view
view: kpi
data: .reading-snapshot.json
fields: booksRead = Books, pagesPerDay = Pages per day, minutesToday = Today (min)
updated: updatedAt
```
````

Each field is `key = Label (unit)`. Whole numbers stay whole; other numbers get one decimal;
a missing or null value shows a dash. `updated:` names an ISO date field and adds a relative
age, marked as stale after 72 hours. `trend:` names a list of up to 60 numbers, oldest first,
and draws it as a small line; with fewer than two numbers it draws nothing. Only `kpi` may read a dotfile, and only a `.json` file
directly in the vault root (`rootDotfile` in `src/view-data.ts`), because Obsidian does not
index dotfiles. Hidden folders such as `.obsidian/` stay blocked.

````markdown
```interactive-view
view: links
table: Proposals
link: Link
name: Event
details: Date, Where
layout: gallery
data: ./preview-cache.json
```
````

For `table:`, give the exact heading over the note's pipe table. `link:` and `name:` pick
columns (default Link and Title). `details:` picks up to six more columns. Rows without an
HTTP(S) link stay in the original table and do not get a card. Choose `compact` (default)
or `gallery`. With no `table:`, `data:` is a standalone list of cards. With both, the
optional JSON enriches existing links by URL without replacing the note's facts:

```json
[
  { "url": "https://example.org/page", "title": "Optional title",
    "description": "Optional excerpt", "image": "./cover.webp", "captured": "2026-11-22" }
]
```

Only a vault-local raster thumbnail is used; missing or remote images get a placeholder.
For a page already saved locally, `bun run capture-link https://example.org/page saved.html ./cover.webp`
prints a one-entry cache. It never requests the page, executes its scripts or saves its remote
images. Copy the item into the cache when useful. The captured date is not the page's publication
or event date. The view never fetches metadata and does not change the source. Keep the plain
Markdown links or ledger reference next to it as a fallback.

Install with the repository's [`install.ts`](../../README.md#build-and-install). Run `bun run check`
to test and build. Reload Interactive Figures in Obsidian after an install.

## Placement and verification

Read the vault's own rules before writing notes or assets. Update the owning note and use its
permitted asset location and link syntax. Local integration never authorizes publishing a private figure to the community gallery.

Run the figure's geometry and visual checks. Verify the embed in its actual note at the note's
width, including pointer and keyboard interaction, theme changes, reduced motion, navigation away
and back, and multiple copies. Check that local asset paths resolve. Check a static export only
when one is requested. State which host rendering was not verified instead of treating a browser
preview as proof that an Obsidian embed works.

## License

MIT. See [LICENSE](LICENSE).
