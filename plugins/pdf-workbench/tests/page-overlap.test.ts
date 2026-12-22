import { expect, test } from "bun:test";
import { canonicalPageLink, readOverlapPlan, sourceCoverage, type OverlapPlan } from "../src/page-overlap";

function fixture(): OverlapPlan {
  return {
    sourcePages: 5, checked: 1, skipped: 1,
    documents: [{ path: "Archive/Longer.pdf", pages: 8, relation: "partialOverlap", unsharedPages: [2, 8] }],
    pages: [
      { sourcePages: [1, 2], matches: [{ path: "Archive/Longer.pdf", page: 5 }] },
      { sourcePages: [3, 4], matches: [] },
    ],
    unverifiedSourcePages: [5],
  };
}
const scope = new Set(["Archive/Longer.pdf", "Archive/Missing.pdf"]);

test("shows physical page coverage and copies a vault-relative page link without filing", () => {
  const plan = readOverlapPlan(JSON.stringify(fixture()), scope);
  expect(sourceCoverage(plan)).toEqual({ shared: [1, 2], unmatched: [3, 4], unverified: [5] });
  expect(plan.documents[0].unsharedPages).toEqual([2, 8]);
  expect(canonicalPageLink(plan.documents[0].path, 5)).toBe("[[Archive/Longer.pdf#page=5]]");
  expect(() => canonicalPageLink("Areas/Identity/Fake.pdf", 5)).toThrow();
});

test("rejects stale scope, impossible page numbers, gated links and incomplete reports", () => {
  const plan = fixture();
  expect(() => readOverlapPlan(JSON.stringify(plan), new Set(["Archive/Longer.pdf"]))).toThrow();
  plan.pages[0].matches[0].page = 9;
  expect(() => readOverlapPlan(JSON.stringify(plan), scope)).toThrow();
  plan.pages[0].matches[0] = { path: "Areas/Identity/Fake.pdf", page: 1 };
  expect(() => readOverlapPlan(JSON.stringify(plan), scope)).toThrow();
  plan.pages[0].matches[0] = { path: "Archive/Longer.pdf", page: 5 };
  plan.pages[0].sourcePages = [1, 5];
  expect(() => readOverlapPlan(JSON.stringify(plan), scope)).toThrow();
});
