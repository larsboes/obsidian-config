# PDF Workbench

A desktop Obsidian plugin for assembling PDFs and reviewing mixed scans. Saved notes use normal
Markdown links. Manual assembly does not change the originals. Scan review can move an unchanged
source to the archive with Obsidian's link-aware move.

## Assemble or cite

1. From a note, run **PDF Workbench: Assemble PDF from active note**, or use **Assemble PDF from
   this note** in the file menu. Open a suggested linked PDF or choose another vault PDF.
2. Click a page, Shift-click a range, or Cmd/Ctrl-click to toggle pages. Drop the selection onto
   **+ New PDF** or an existing tray. Use **Add selected to output** if you prefer not to drag.
   Drag within the tray to reorder. The arrows, remove, and undo buttons work without dragging.
3. Preview, name the PDF, and choose an existing folder under its owner. **Save PDF & link to
   note** writes a new copy and appends its link and source page ranges to the originating note.
   To cite a page without making a copy, select it and use **Link selected page** instead.

Trays live only in the open workbench. Save the ones you want before closing it. If the source
changed, reopen the workbench before citing or exporting. A filename conflict stops the save.
If the PDF was created but linking failed, use that existing PDF rather than exporting it again.

## Review a mixed scan on macOS

1. Open the PDF and run **PDF Workbench: Review this PDF…**, or use that command from its file
   menu. Choose an existing review note or name a new review note; nothing is created yet.
   You can also start from **Review mixed scan…** in the manual Workbench.
2. **Analyze this scan** finds exact scan-image matches before reading unmatched pages with
   Apple Vision. Add comparison PDFs in **Analysis options** for different scans of the same
   record. Optional Apple Foundation Models suggestions include quoted page evidence.
3. Review source and existing pages side by side. Link a match, name an extract, or leave pages in
   review. **Edit groups** lets you combine selected unmatched pages, and **Split into pages**
   lets you undo a proposed grouping. A whole-bundle copy is flagged, not replaced.
4. **Review changes** shows exactly which note and PDFs will be written. Searchable extracts and
   archiving an eligible inbox original are selected by default and can be turned off. **Apply
   reviewed choices** prepares extracts, saves the review, and then verifies any archive move.
   Use the completion buttons to open the review note, the outputs or the archived original.

## Compare pages in a folder on macOS

Open an admitted PDF and run **PDF Workbench: Compare PDF pages in a folder…**. Enter one
vault-relative folder and confirm the access scope before comparing. Only PDFs directly in
that folder are candidates. The result reports checked and skipped files, identical bytes,
same ordered reading pages, partial overlaps, and which physical pages are shared, not matched
or unverified. Use **Open page** or **Copy page link** to cite a canonical occurrence. The
command never writes or moves a PDF or note. No match in the checked inputs is not proof that
a page is unique across the vault.

## Boundaries

PDF.js renders previews locally; pdf-lib copies pages rather than flattening them to images.
Current limits are 8 open sources, 80 MB and 250 source pages per workbench, and 250 pages per
output. Use physical page numbers. Protected paths are excluded; never use the workbench to
sort a bundle that crosses an access boundary. The plugin does not fetch remote PDFs, index the
vault in the background, file automatically, or patch the Obsidian reader. Searchable review
exports use local OCRmyPDF if text is missing. They verify the embedded text and page appearance
before writing; if they cannot, turn off **Make new PDFs searchable** or adjust the group. Derived
PDFs are not replacements for signed originals or interactive forms. Saved PDFs and links work
on mobile and without the plugin.

## Folders

The scan review expects these vault-relative folders. It does not create them. To use other folders,
write `data.json` in the plugin's folder and reload the plugin. An invalid value stops the plugin.

| Key | Default | Use |
|---|---|---|
| `inbox` | `Inbox/Documents` | A scan in this folder can be archived after its review |
| `reviewNotes` | `Inbox` | New review notes |
| `staging` | `Inbox/Documents/Unsorted` | New extracts |
| `archive` | `Archive` | Reviewed originals |
| `search` | `[]` | Folders searched for existing copies. Empty means the whole vault |
| `reviewCategory` | empty | A link for the `categories` property of a new review note |

## Scan helper

**Review this PDF…** and **Compare PDF pages in a folder…** need a macOS command-line helper. The
helper is not in this repository. Without it, both commands stop with an error and manual assembly
still works. `src/scan-review.ts` (`nativeHelper`) starts the executable `vault-scan` in the plugin's
folder, with input on stdin and the result on stdout:

| Arguments | Input | Output |
|---|---|---|
| none | JSON: `root`, `source`, `candidates`, `compare`, `useModel` | JSON of type `Plan` in `src/scan-review.ts` |
| `--pages` | JSON: `root`, `source`, `candidates` | JSON of type `OverlapPlan` in `src/page-overlap.ts` |
| `--searchable` | A PDF | The same pages as a searchable PDF |

`root` is absolute. The other paths are relative to it. On failure, exit with a status other than 0
and write the reason to stderr. To install a helper, put it and the files it needs in one folder and
set `PDF_WORKBENCH_HELPER_DIR` to that folder when you run the repository's `install.ts`. The install
stops if a file there has the name of a plugin file or `data.json`.

## Build and check

Build and install with the repository's [`install.ts`](../../README.md#build-and-install).

- **`bun run check`** typechecks, runs the tests and packages the plugin.
- **`bun run smoke`** uses headless Playwright Chromium with an in-memory Obsidian stand-in. It
  covers drag-and-drop, thumbnails, preview, note edits, PDF output, the scan review and the page
  comparison. The helper is a stand-in too. Run `bunx --no-install playwright install chromium` if
  the browser isn't installed.
