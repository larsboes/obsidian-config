// Keep workbench copies out of folders with these names, at any depth. This is not a sandbox.
const restrictedNames = new Set(["identity", "credentials", "_credentials", "_private"]);

export function allowedPath(path: string): boolean {
  if (path === "/" || path === "") return true;
  if (path.startsWith("/") || path.includes("\\")) return false;
  const normalized = path.normalize("NFC").toLowerCase();
  return !normalized.split("/").some(part => !part || part.startsWith(".") || restrictedNames.has(part));
}

export function outputName(value: string): string {
  const name = value.trim().replace(/\.pdf$/i, "").trim().normalize("NFC");
  if (!name || name.length > 110 || name.startsWith(".") || name.endsWith(".") || /[\\/:*?"<>|#^\[\]\x00-\x1f\x7f]/u.test(name)) {
    throw new Error("Enter a PDF name without path separators, link punctuation, or leading dots.");
  }
  return `${name}.pdf`;
}

export function appendLine(text: string, line: string): string {
  if ((`\n${text.replace(/\r\n/g, "\n")}\n`).includes(`\n${line}\n`)) return text;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  line = line.replace(/\n/g, eol);
  if (text.length === 0) return line + eol;
  return text + (text.endsWith(eol + eol) ? "" : text.endsWith(eol) ? eol : eol + eol) + line + eol;
}
