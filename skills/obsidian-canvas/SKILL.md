---
name: obsidian-canvas
description: Create, edit and lay out Obsidian canvas files (.canvas, JSON Canvas) so that no card clips and the map stays readable. Measures each card's rendered height in the running Obsidian app, fits the heights, checks overlaps and group bounds, and adds Mermaid diagrams inside cards. Use when the user mentions a canvas, a moodboard, a visual map or board in Obsidian, or text that clips in a canvas card.
---

# Obsidian canvas

A `.canvas` file is JSON Canvas: a `nodes` list and an `edges` list. Obsidian renders text nodes as Markdown in a box of fixed size. A box does not grow with its text. Text that is longer than the box is cut off. Size every card from a measurement, not from an estimate.

## Format

| Node `type` | Required fields | Notes |
|---|---|---|
| `text` | `id`, `x`, `y`, `width`, `height`, `text` | Full Markdown, wikilinks and ```` ```mermaid ```` blocks render. |
| `file` | the same, plus `file` (vault path) | Shows a preview of the note. Long notes clip. |
| `link` | the same, plus `url` | Embeds a web page. |
| `group` | the same, plus optional `label` | A frame. Membership comes from position only. |

- `id`: 16 lowercase hex characters, unique in the file.
- `color`: `"1"` red, `"2"` orange, `"3"` yellow, `"4"` green, `"5"` cyan, `"6"` purple, or a hex value.
- Edge fields: `id`, `fromNode`, `toNode`, optional `fromSide`/`toSide` (`top`, `right`, `bottom`, `left`), `label`, `color`.
- Keep the IDs of nodes that already exist. Keep every node that the owner added.
- Run `jq empty <file>` after each edit.

## Layout rules

1. Put cards in a grid. Use one card width per row, gutters of 60, and 40 of padding inside each group.
2. Give the cards in one row the same height: the largest fitted height in that row.
3. Put a Mermaid diagram in its own card that spans the full row. In a narrow card, Mermaid renders tall and small.
4. Do not put edge labels across a gutter narrower than about 200. The label is cut off. Use a Mermaid card for the relations.
5. A canvas is a map. Keep detail, tasks and dates in the linked notes. A card states the area in one or two sentences and links its owner notes.

## Mermaid in a card

Mermaid renders inside canvas text cards. These label forms render correctly:

- Solid edge with a label: `A -->|label| B`
- Dotted edge with a label: `A -. label .-> B`. The form `A -.->|label| B` can lose its label.
- Keep labels short on curved edges. A long label can overlap its line.

## Measure and fit

`canvas_fit.py` in this folder opens the canvas in the running Obsidian app. It zooms to each text card and measures the rendered content height. Then it checks for overlaps and for cards that are partly outside a group.

```sh
python3 <skill-dir>/canvas_fit.py "Path/In/Vault.canvas" --vault "<vault name>"
python3 <skill-dir>/canvas_fit.py "Path/In/Vault.canvas" --vault "<vault name>" --write
```

- Each line shows `height`, measured `content`, the `fitted` height and a state: `clips`, `ok`, `slack` or `not rendered`.
- `--write` sets each text card to its fitted height. It does not move other nodes.
- The script exits with 1 when a card clips or the layout has a problem.
- The Obsidian desktop app must run with its CLI turned on. Run the script from outside the vault and outside any repository.

## Procedure

1. Read the canvas file. Look at it in Obsidian before you change it. Use `obsidian dev:screenshot`.
2. Edit the JSON.
3. Run `canvas_fit.py --write`. This fits the heights.
4. Apply the layout rules. Equalize the row heights. Move each lower row down. Resize the groups so that they hold their cards.
5. Run `canvas_fit.py` again. Continue until it exits with 0.
6. Zoom to fit and take a screenshot. Look for Mermaid labels that overlap or are missing. A measurement cannot find these.

Screenshot notes:

- `obsidian dev:screenshot` writes to the macOS temp folder. The file name can contain characters that `mv` with a typed name does not match. Move the file with `fd -i obsidian-screenshot <temp dir> -x mv {} /tmp/canvas-shot.png`.
- Delete each screenshot after use. Do not save screenshots in the vault or in a repository.
- Put each `obsidian` call in a `timeout`. The CLI can hang when the app does not answer.
