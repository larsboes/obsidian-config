import { TFile, type App } from 'obsidian';
import { isKnowledgePath, vaultLayout } from './layout';
import { rankDueClaims } from './hub';

/**
 * Derive a concise, vault-native misconception & calibration brief (max 3 bullets)
 * from Learning Log entries and claim frontmatter. No hidden database is stored.
 */
export async function buildCalibrationBrief(
  app: App,
  pathFile: TFile | null,
  focusFile: TFile | null,
): Promise<string[]> {
  const layout = vaultLayout(app);
  const logFile = app.vault.getAbstractFileByPath(layout.log);
  const logLines = logFile instanceof TFile
    ? (await app.vault.cachedRead(logFile).catch(() => '')).split('\n').filter((line) => /^- \d{4}-\d{2}-\d{2} ·/.test(line))
    : [];

  const allClaims = app.vault
    .getMarkdownFiles()
    .filter((f) => isKnowledgePath(layout, f.path) && app.metadataCache.getFileCache(f)?.frontmatter?.type === 'claim');

  // Scope claims to the active path/focus when available; otherwise fall back to all claims.
  const links = app.metadataCache.resolvedLinks;
  const scoped = allClaims.filter((claim) => {
    if (focusFile && claim.path === focusFile.path) return true;
    if (focusFile && (links[focusFile.path]?.[claim.path] || links[claim.path]?.[focusFile.path])) return true;
    if (pathFile && (links[pathFile.path]?.[claim.path] || links[claim.path]?.[pathFile.path])) return true;
    return !pathFile && !focusFile;
  });

  const due = rankDueClaims(scoped, (f) => app.metadataCache.getFileCache(f)?.frontmatter, logLines);
  const bullets: string[] = [];

  const shaky = due.filter((d) => d.priority === 0).slice(0, 3);
  if (shaky.length) {
    bullets.push(`Previously contested or shaky claims: ${shaky.map((d) => `[[${d.file.basename}]] (${d.reason})`).join(', ')}.`);
  }

  const untested = due.filter((d) => d.priority === 1).slice(0, 3);
  if (untested.length) {
    bullets.push(`Untested claims in scope: ${untested.map((d) => `[[${d.file.basename}]]`).join(', ')}.`);
  }

  // Pull most recent pending/retest handoff from the Learning Log matching this track.
  const scopeNames = [focusFile?.basename, pathFile?.basename.replace(/\s+—\s+Learning Path$/, '')]
    .filter((s): s is string => Boolean(s))
    .map((s) => s.toLowerCase());
  const pendingLine = [...logLines].reverse().find((line) => {
    const lower = line.toLowerCase();
    const isPending = /\b(pending|retest|contest|unfinished|missed)\b/i.test(line);
    return isPending && (!scopeNames.length || scopeNames.some((n) => lower.includes(n)));
  });
  if (pendingLine) {
    bullets.push(`Recent handoff note: ${pendingLine.replace(/^- /, '').slice(0, 180)}`);
  }

  return bullets.slice(0, 3);
}
