import type { App, TFile } from 'obsidian';
import { isLearningPath } from './catalog';
import { vaultLayout } from './layout';

export interface PlacementIssue { file: TFile; message: string; destination?: string }

/** Finds structural problems without guessing a note's meaning or changing learning evidence. */
export function organizationIssues(app: App): PlacementIssue[] {
  const layout = vaultLayout(app);
  const issues: PlacementIssue[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    if (file.path.split('/').some((part) => part.startsWith('.')) || ['AGENTS.md', 'Knowledge.md'].includes(file.path)) continue;
    const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
    const type = frontmatter?.type;
    const root = isLearningPath(app, file) || ['exercise', 'learning-path', 'log'].includes(type) ? layout.learning
      : ['concept', 'claim', 'moc'].includes(type) ? layout.knowledge
      : ['reference', 'system'].includes(type) ? layout.resources : null;
    // Check notes inside Learning and Knowledge, plus learning paths anywhere. Other typed notes follow their own folder's rules.
    const inScope = [layout.learning, layout.knowledge].some((folder) => file.path.startsWith(`${folder}/`));
    if ((layout.material ?? []).some((folder) => file.path.startsWith(`${folder}/`))) continue;
    if (!inScope && !isLearningPath(app, file)) continue;
    if (root && !file.path.startsWith(`${root}/`)) {
      const destination = `${root}/${file.name}`;
      issues.push({ file, destination, message: `Move to ${destination}: ${type ?? 'learning path'}` });
    }
    const missing = ['type', 'maturity', 'summary', 'categories'].filter((key) => frontmatter?.[key] === undefined);
    if (missing.length) issues.push({ file, message: `Missing metadata: ${missing.join(', ')}` });
    for (const target of Object.keys(app.metadataCache.unresolvedLinks[file.path] ?? {}))
      issues.push({ file, message: `Unresolved link: ${target}` });
  }
  return issues;
}
