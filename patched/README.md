# Patched Obsidian plugins

[build.sh](build.sh) builds pinned upstream plugins with local changes. Each one is a pinned upstream
commit, a patch and the Git tree that the patched source must have. The script clones the upstream
into a temporary folder and stops if the tree or the licence differs. It needs Git 2.49 or later, `jq`,
bun and npm.

| Installed name and ID | Upstream | Licence | Changes |
|---|---|---|---|
| Calendar Bases (patched), `calendar-bases-lb` | [Calendar Bases](https://github.com/edrickleong/obsidian-calendar-bases) | MIT, © 2025 Edrick Leong | Month and Week buttons, a **Color by** option, FullCalendar 6.1.22 |
| Dynamic Views (patched), `dynamic-views-lb` | [Dynamic Views](https://github.com/churnish/dynamic-views) | GPL-3.0 | Uses the installed plugin ID for lookups, newer development dependencies |

The Dynamic Views patch and its build output are GPL-3.0 too. The patch was last changed on 2026-12-22.
Each output folder holds the upstream `LICENSE`.

The `-lb` IDs stop Obsidian from replacing these builds with an upstream release. Both register the
same view types as upstream. Do not enable the upstream plugin at the same time.

## Local PDF search

Two plugins work together on a Mac. **Text Extractor (local search)** returns the text of PDFs that another program has already read.
**Omnisearch (local search)** puts that text in its index. Neither one starts text recognition.

- [Omnisearch](https://github.com/scambier/obsidian-omnisearch/tree/1.33.0) by Simon Cambier, [GPL-3.0](omnisearch.LICENSE). The index stays in memory, so each restart builds it again. It leaves out every folder named `Credentials` or `_Credentials`.
- [Text Extractor](https://github.com/scambier/obsidian-text-extractor/tree/0.7.0) by Simon Cambier, [GPL-3.0](text-extractor.LICENSE). It handles only PDFs. Images, Office files, clipboard commands and the synced cache are removed.

Install each one by name. Disable the upstream Omnisearch and Text Extractor first.

```sh
bun install.ts text-extractor-lb --vault "/path/to/My Vault"
bun install.ts omnisearch-lb --vault "/path/to/My Vault"
```

Write `data.json` in the `text-extractor-lb` folder:

```json
{ "folders": ["Scans"], "cache": "name-of-the-cache-folder" }
```

- `folders` are folders in the vault, not patterns. An empty list admits nothing. Ignored paths and symlinks are skipped.
- `cache` is a folder in `~/Library/Caches`. The other program fills it. It is not part of this repository.

The cache has one folder per PDF, named with 64 hexadecimal digits. Only your user may have access to the folders and files.

| File | Content |
|---|---|
| `reading.json` | `source` (file URL) and `pages[]` with `number` and `blocks[]` of `text` or `rows` |
| `search.json` | `version` 1, `path` (SHA-256 of the full path), `stamp` (inode, size, modification and change time in ns), `reading` (SHA-256 of `reading.json`) and `expires` (Unix time) |

A PDF without a valid entry has no hits. This includes a PDF that changed after it was read. The plugin loads the entries at the start, so reload it after the cache changes.

## Move to a newer upstream version

1. Clone the upstream, check out the pinned `revision` and apply the patch with
   `git apply --index --unidiff-zero`. Commit it in that clone.
2. Cherry-pick the commit onto the new upstream revision. Review the full diff for source, dependency,
   licence and permission changes.
3. Write the patch with `git diff --binary --full-index -U0 <new-revision> HEAD`.
4. Set `revision` and `tree` (from `git write-tree`) in `build.sh`, and build.
5. Test in a separate vault before you install in the one you use.
