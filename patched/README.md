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

## Local PDF search trial

Run [pdf-trial.sh](pdf-trial.sh) on macOS. It creates a new temporary vault containing only synthetic documents.
The script does not register a vault, grant trust or change the current vault.
It needs pnpm, ImageMagick, Poppler and the system `cupsfilter` in addition to the build tools above.

```sh
bash patched/pdf-trial.sh /absolute/path/to/reader-build-directory
```

Supply a trusted local `vault-read` executable and its `VaultIntakeKit_VaultIntakeKit.bundle` in that directory.
The reader runs as a separate process with `--json <absolute PDF path>`.
It must return `document.pages[]` with physical page numbers and blocks containing text or table rows.
The helper and bundle are not distributed here.

- [Omnisearch](https://github.com/scambier/obsidian-omnisearch/tree/1.33.0) by Simon Cambier, [GPL-3.0](omnisearch.LICENSE). The trial uses a separate database name and disables the persistent search index. Renames out of scope remove stale hits.
- [Text Extractor](https://github.com/scambier/obsidian-text-extractor/tree/0.7.0) by Simon Cambier, [GPL-3.0](text-extractor.LICENSE). The trial replaces the desktop entry point with a PDF-only adapter. It preserves the companion API and page markers. It omits image and Office extraction, clipboard commands and the synced extraction cache.

The trial sets `folders` in `text-extractor-lb/data.json`. These are vault-relative folders, not patterns.
An empty list admits nothing. The reader skips ignored paths and symlinks.
One process reads one PDF at a time. Every restart rebuilds the index.
Only the Mac has the reader. Do not expect OCR hits on mobile.

Open the printed folder in Obsidian. Never enable the two search builds together.
Run **Omnisearch (local PDF trial): Vault search** and search for `Nordlicht`.
Expect the note and three PDFs. Check that the mixed PDF opens on page two.
Neither mock PDF should appear. Restart the trial and repeat.
If results are missing, check the plugin IDs and folder list before inspecting extraction failures.
Close the test vault and remove its temporary directory when finished.

## Move to a newer upstream version

1. Clone the upstream, check out the pinned `revision` and apply the patch with
   `git apply --index --unidiff-zero`. Commit it in that clone.
2. Cherry-pick the commit onto the new upstream revision. Review the full diff for source, dependency,
   licence and permission changes.
3. Write the patch with `git diff --binary --full-index -U0 <new-revision> HEAD`.
4. Set `revision` and `tree` (from `git write-tree`) in `build.sh`, and build.
5. Test in a separate vault before you install in the one you use.
