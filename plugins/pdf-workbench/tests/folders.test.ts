import { expect, test } from "bun:test";
import { folderOverrides } from "../src/folders";

test("data.json overrides the review folders and rejects bad values", () => {
  expect(folderOverrides(null)).toEqual({});
  expect(folderOverrides({ inbox: "Scans", search: ["Projects"] })).toEqual({ inbox: "Scans", search: ["Projects"] });
  for (const bad of [[], { inbox: "" }, { archive: "Archive/" }, { archive: "../out" }, { staging: "Areas/Identity" },
    { search: "Projects" }, { search: ["/"] }, { reviewCategory: 'a"b' }, { archvie: "Archive" }]) {
    expect(() => folderOverrides(bad)).toThrow();
  }
});
