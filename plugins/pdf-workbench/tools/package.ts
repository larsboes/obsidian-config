import { copyFile } from "node:fs/promises";

for (const file of ["manifest.json", "styles.css"]) {
  await copyFile(new URL(`../${file}`, import.meta.url), new URL(`../dist/${file}`, import.meta.url));
}
const notices = [
  "pdfjs-dist/LICENSE", "@cantoo/pdf-lib/LICENSE.md", "@cantoo/pdf-lib/src/packages/standard-fonts/LICENSE.md",
  "culori/LICENSE", "fflate/LICENSE", "html-entities/LICENSE", "node-html-better-parser/LICENSE", "tslib/LICENSE.txt",
];
const licenses = await Promise.all(notices.map(async path =>
  `${path}\n${"-".repeat(path.length)}\n${await Bun.file(new URL(`../node_modules/${path}`, import.meta.url)).text()}`));
await Bun.write(new URL("../dist/THIRD-PARTY-NOTICES.txt", import.meta.url), licenses.join("\n\n"));
