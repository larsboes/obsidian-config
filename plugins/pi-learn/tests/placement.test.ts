import { expect, test } from 'bun:test';
import { organizationIssues } from '../src/placement';

const full = { type: 'concept', maturity: 'seed', summary: 's', categories: [] };
function app(notes: Record<string, Record<string, unknown>>) {
  const files = Object.keys(notes).map((path) => ({ path, name: path.split('/').pop() }));
  return {
    vault: { getMarkdownFiles: () => files },
    metadataCache: { getFileCache: (f: { path: string }) => ({ frontmatter: notes[f.path] }), unresolvedLinks: {} },
  } as any;
}

test('checks Learning, Knowledge and learning paths, not typed notes elsewhere', () => {
  const issues = organizationIssues(app({
    'Resources/Library/Book.md': { type: 'reference' },
    'Projects/Idea.md': { type: 'concept' },
    'Knowledge/Exercise.md': { ...full, type: 'exercise' },
    'Knowledge/Good.md': full,
  }));
  expect(issues.map((i) => `${i.file.path}: ${i.message}`)).toEqual(['Knowledge/Exercise.md: Move to Learning/Exercise.md: exercise']);
});
