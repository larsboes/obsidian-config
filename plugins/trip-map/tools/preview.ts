// Read an explicitly selected trip snapshot from stdin; no vault access here.
const input = JSON.parse(await Bun.stdin.text());
if (!Array.isArray(input?.places) || !input.trip) throw new Error("Expected a trip and its place rows");
const url = (f: string) => new URL(f, import.meta.url).pathname;
const bundle = await Bun.build({ entrypoints: [url("./preview-client.ts")], target: "browser", format: "iife" });
if (!bundle.success) throw new Error(bundle.logs.join("\n"));
const code = await bundle.outputs[0].text();
const css = await Bun.file(url("../styles.css")).text();
const json = JSON.stringify(input).replaceAll("<", "\\u003c");
const out = url("../.preview/index.html");
await Bun.write(out, `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Day stops preview</title>
<style>
/* Simulate the app's semantic palette without bundling its stylesheet. */
:root {
  color-scheme: light dark;
  --background-primary: light-dark(#fff, #1e1e1e);
  --background-secondary: light-dark(#f6f6f6, #282828);
  --background-modifier-border: light-dark(#e4e4e4, #363636);
  --background-modifier-hover: light-dark(#2222220c, #eeeeee14);
  --text-normal: light-dark(#222, #dadada);
  --text-muted: light-dark(#656565, #aaa);
  --interactive-accent: light-dark(#7852ee, #a882ff);
  --link-color: light-dark(#6744c3, #bd9cff);

}
body { margin: 0; background: var(--background-primary); color: var(--text-normal); font: 16px/1.5 system-ui, sans-serif; }
main { box-sizing: border-box; max-width: 720px; margin: auto; padding: 1.25rem 1rem; }
.preview-label { margin: 0; font-size: .75rem; color: var(--text-muted); }
h1 { margin: .2rem 0 .85rem; font-size: 1.55rem; line-height: 1.25; font-weight: 650; }
${css}
</style>
<main><p class="preview-label">Obsidian · Local preview</p><h1>Day stops</h1><div id="trip-stops"></div></main>
<script type="application/json" id="trip-data">${json}</script>
<script>${code}</script></html>`);
console.log(out);
