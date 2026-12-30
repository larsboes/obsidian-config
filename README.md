# Obsidian config

Obsidian plugins and agent skills that I use together. Each part also works
on its own.

## Plugins

| Plugin | ID | Purpose | Origin |
|---|---|---|---|
| [Trip Stops](plugins/trip-map/README.md) | `trip-map` | List a trip's stops per day in Bases, with Apple Maps directions | Own |
| [Pi Learn](plugins/pi-learn/README.md) | `pi-learn` | Teach, practice and curate notes with the [pi](https://pi.dev) agent in the sidebar | Own |
| [PDF Workbench](plugins/pdf-workbench/README.md) | `pdf-workbench` | Assemble PDFs from pages and review mixed scans (the review needs a separate macOS helper) | Own |
| [Interactive Figures](plugins/interactive/README.md) | `interactive` | Interactive HTML figures, local charts and link cards in notes | Own |
| [Calendar Bases (patched)](patched/README.md) | `calendar-bases-lb` | Show the notes of a Base in a month or week calendar | Edrick Leong, patched |
| [Dynamic Views (patched)](patched/README.md) | `dynamic-views-lb` | Grid and masonry card views for Bases | churnish, patched |

[community-plugins.json](community-plugins.json) lists the plugins I use from Obsidian's community
directory. Install those in Obsidian.

## Local PDF search

[Two patched plugins](patched/README.md#local-pdf-search) let Omnisearch find text in PDFs that a separate macOS program has already read.
The pair is experimental. `install.ts all` leaves it out.

## Build and install

You need [bun](https://bun.sh). The patched plugins also need Git 2.49 or later, `jq` and npm. Omnisearch needs pnpm.

```sh
bun install.ts trip-map --vault "/path/to/My Vault" --dry-run   # print the steps
bun install.ts trip-map --vault "/path/to/My Vault"             # build and copy one plugin
bun install.ts all --vault "/path/to/My Vault"                  # build and copy all of them
```

`OBSIDIAN_VAULT` can replace `--vault`. Without either, the script stops. It copies into
`<vault>/.obsidian/plugins/<id>/` and keeps the plugin's settings in `data.json`. Then enable the
plugin under **Settings → Community plugins**, or reload it after an update.

After a change, run `bun run check` in the plugin's folder and `bun test ./install.test.ts` here. The
test installs into temporary vaults.

To install by hand, build the plugin and copy `main.js`, `manifest.json` and `styles.css` into that
folder. Pi Learn also needs its `pi/` folder. When you pass on a built PDF Workbench, include
`dist/THIRD-PARTY-NOTICES.txt`.

You cannot install these plugins from Obsidian's community directory. The directory
[expects](https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin) one plugin per repository:
`manifest.json` in the root, and a release whose tag is that plugin's version. This repository holds
several plugins, so it cannot be submitted as it is.

## Web clipper

My changed version of Obsidian Web Clipper is a separate fork:
[larsboes/clipper](https://github.com/larsboes/clipper).

## Agent skills

Copy the whole skill folder into your agent's skills folder, such as `~/.claude/skills/`.
If agent-config manages the skill, run its installer instead. Do not edit the deployed copy.

Own skills:

| Skill | Purpose |
|---|---|
| [obsidian-canvas](skills/obsidian-canvas/SKILL.md) | Lay out canvas files so that no card clips. Adds measuring to the official `json-canvas` |
| [interactive-figures](skills/interactive-figures/SKILL.md) | Build a standalone figure whose controls and drawing share one model |

The official skills come from [kepano/obsidian-skills](https://github.com/kepano/obsidian-skills) (MIT).
They are not part of this repository. Install and update them with the GitHub CLI:

```sh
gh skill install kepano/obsidian-skills --all --agent claude-code --scope user
gh skill install kepano/obsidian-skills --all --agent codex --scope user   # ~/.agents/skills
gh skill update --dry-run                                                  # list updates, change nothing
```

| Skill | Purpose | Command it needs |
|---|---|---|
| `obsidian-markdown` | Write notes with links, embeds, callouts and properties | — |
| `obsidian-bases` | Write `.base` files | — |
| `json-canvas` | Write `.canvas` files | — |
| `obsidian-cli` | Control the running app | Obsidian's own CLI |
| `defuddle` | Extract clean Markdown from a web page | `brew install defuddle` |
| `knap` | Fill Markdown templates from JSON or CSV | `npm install -g knap` |
| `obsidian-headless` | Obsidian Sync and Publish without the app | `npm install -g obsidian-headless` |

## Projects I use and like

_To be added._

## Licences

Own work is [MIT](LICENSE). These parts keep their own licence:

| Part | Licence |
|---|---|
| `patched/calendar-bases.patch` and its build | [MIT](patched/calendar-bases.LICENSE), © 2025 Edrick Leong |
| `patched/dynamic-views.patch` and its build | [GPL-3.0](patched/dynamic-views.LICENSE) |
| `patched/omnisearch.patch` and its build | [GPL-3.0](patched/omnisearch.LICENSE) |
| `patched/text-extractor.patch` and its build | [GPL-3.0](patched/text-extractor.LICENSE) |
