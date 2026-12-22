import { allowedPath } from "./file-policy";

/** Vault-relative folders of the scan review. The plugin's `data.json` overrides these defaults. */
export type Folders = {
  /** Scans here can be archived after a review. */
  inbox: string;
  /** New review notes. */
  reviewNotes: string;
  /** New extracts. */
  staging: string;
  /** Reviewed originals. */
  archive: string;
  /** Folders searched for existing copies. Empty: the whole vault. */
  search: string[];
  /** Optional link for the `categories` property of a new review note. */
  reviewCategory: string;
};

export const folders: Folders = {
  inbox: "Inbox/Documents", reviewNotes: "Inbox", staging: "Inbox/Documents/Unsorted", archive: "Archive",
  search: [], reviewCategory: "",
};

const isFolder = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && value !== "/" && !value.endsWith("/") && allowedPath(value);

/** Return the overrides from `data.json`. Throw on a bad value, so that a typo never moves a file elsewhere. */
export function folderOverrides(data: unknown): Partial<Folders> {
  const result: Partial<Folders> = {};
  if (data === null || data === undefined) return result;
  if (typeof data !== "object" || Array.isArray(data)) throw new Error("PDF Workbench: data.json must hold an object.");
  for (const [key, value] of Object.entries(data)) {
    const ok = key === "search" ? Array.isArray(value) && value.every(isFolder)
      : key === "reviewCategory" ? typeof value === "string" && !/["\\\r\n]/u.test(value)
      : Object.hasOwn(folders, key) && isFolder(value);
    if (!ok) throw new Error(`PDF Workbench: invalid "${key}" in data.json.`);
    Object.assign(result, { [key]: value });
  }
  return result;
}
