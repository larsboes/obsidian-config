# Patched Bases plugins

[build.sh](build.sh) builds two upstream plugins with local changes. Each one is a pinned upstream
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

## Move to a newer upstream version

1. Clone the upstream, check out the pinned `revision` and apply the patch with
   `git apply --index --unidiff-zero`. Commit it in that clone.
2. Cherry-pick the commit onto the new upstream revision. Review the full diff for source, dependency,
   licence and permission changes.
3. Write the patch with `git diff --binary --full-index -U0 <new-revision> HEAD`.
4. Set `revision` and `tree` (from `git write-tree`) in `build.sh`, and build.
5. Test in a separate vault before you install in the one you use.
