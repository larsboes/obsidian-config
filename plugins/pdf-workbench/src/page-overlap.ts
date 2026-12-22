import { allowedPath } from "./file-policy";

const relations = ["identicalBytes", "sameOrderedPages", "partialOverlap"] as const;
export type Relation = typeof relations[number];
export type OverlapDocument = { path: string; pages: number; relation: Relation; unsharedPages: number[] };
export type Occurrence = { path: string; page: number };
export type OverlapPlan = {
  sourcePages: number;
  checked: number;
  skipped: number;
  documents: OverlapDocument[];
  pages: { sourcePages: number[]; matches: Occurrence[] }[];
  unverifiedSourcePages: number[];
};

const integer = (value: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const pageList = (values: number[], max: number): boolean => Array.isArray(values)
  && values.every((page, i) => integer(page, 1, max) && (i === 0 || page > values[i - 1]));

export function readOverlapPlan(json: string, admitted: ReadonlySet<string>): OverlapPlan {
  const plan = JSON.parse(json) as OverlapPlan;
  const invalid = () => new Error("The helper returned an invalid page comparison.");
  if (!plan || !integer(plan.sourcePages, 1) || !integer(plan.checked, 0, admitted.size)
    || !integer(plan.skipped, 0, admitted.size) || plan.checked + plan.skipped !== admitted.size
    || !Array.isArray(plan.documents) || plan.documents.length > plan.checked || !Array.isArray(plan.pages)
    || !pageList(plan.unverifiedSourcePages, plan.sourcePages)) throw invalid();
  const counts = new Map<string, number>();
  for (const doc of plan.documents) {
    if (!doc || typeof doc.path !== "string" || !allowedPath(doc.path) || !admitted.has(doc.path)
      || counts.has(doc.path) || !integer(doc.pages, 1) || !relations.includes(doc.relation)
      || !pageList(doc.unsharedPages, doc.pages)
      || (doc.relation !== "partialOverlap" && (doc.pages !== plan.sourcePages || doc.unsharedPages.length))) throw invalid();
    counts.set(doc.path, doc.pages);
  }
  const seen = new Set(plan.unverifiedSourcePages);
  for (const group of plan.pages) {
    if (!group || !pageList(group.sourcePages, plan.sourcePages) || !group.sourcePages.length || !Array.isArray(group.matches)
      || (!group.matches.length && group.sourcePages.length < 2)) throw invalid();
    for (const page of group.sourcePages) {
      if (seen.has(page)) throw invalid();
      seen.add(page);
    }
    for (const occurrence of group.matches) {
      const max = occurrence && counts.get(occurrence.path);
      if (!max || !integer(occurrence.page, 1, max)) throw invalid();
    }
  }
  return plan;
}

export function sourceCoverage(plan: OverlapPlan): { shared: number[]; unmatched: number[]; unverified: number[] } {
  const shared = plan.pages.filter(group => group.matches.length).flatMap(group => group.sourcePages).sort((a, b) => a - b);
  const accounted = new Set([...shared, ...plan.unverifiedSourcePages]);
  const unmatched = Array.from({ length: plan.sourcePages }, (_, n) => n + 1).filter(page => !accounted.has(page));
  return { shared, unmatched, unverified: plan.unverifiedSourcePages };
}

export function canonicalPageLink(path: string, page: number): string {
  if (!allowedPath(path) || !path.toLowerCase().endsWith(".pdf") || /[\[\]#|\r\n]/u.test(path) || !integer(page, 1)) {
    throw new Error("Open the page and create a link from the destination note instead.");
  }
  return `[[${path}#page=${page}]]`;
}
