import type { App } from 'obsidian';

export const LAYOUT_FILE = 'Resources/Vault Layout.json';
export interface VaultLayout {
  learning: string;
  knowledge: string;
  resources: string;
  log: string;
  /** More folders with sources, besides `resources`. */
  sources?: string[];
  /** Folders inside Knowledge with raw material, which is not a knowledge note. */
  material?: string[];
}
export const DEFAULT_LAYOUT: VaultLayout = {
  learning: 'Learning', knowledge: 'Knowledge', resources: 'Resources', log: 'Learning/Learning Log.md',
};
const layouts = new WeakMap<App, VaultLayout>();

/** Returns the layout loaded for this vault, or the default three-folder layout. */
export function vaultLayout(app: App): VaultLayout { return layouts.get(app) ?? DEFAULT_LAYOUT; }

const inside = (path: string, folder: string) => path.startsWith(`${folder}/`);

/** A knowledge note, not course or other raw material below Knowledge. */
export function isKnowledgePath(layout: VaultLayout, path: string): boolean {
  return inside(path, layout.knowledge) && !(layout.material ?? []).some((folder) => inside(path, folder));
}

/** A note in Resources or in another source folder. */
export function isSourcePath(layout: VaultLayout, path: string): boolean {
  return [layout.resources, ...(layout.sources ?? [])].some((folder) => inside(path, folder));
}

/** Loads vault-relative paths; invalid or overlapping roots fail without replacing the layout. */
export async function loadLayout(app: App): Promise<VaultLayout> {
  const adapter = app.vault.adapter;
  if (!await adapter.exists(LAYOUT_FILE)) { layouts.set(app, DEFAULT_LAYOUT); return DEFAULT_LAYOUT; }
  const value = JSON.parse(await adapter.read(LAYOUT_FILE));
  const layout = {} as VaultLayout;
  const valid = (path: unknown): path is string =>
    typeof path === 'string' && !!path && !path.includes('\\') && !path.split('/').some((p) => !p || p.startsWith('.'));
  for (const key of ['learning', 'knowledge', 'resources', 'log'] as const) {
    const path = value[key];
    if (!valid(path)) throw new Error(`Invalid ${key} path in ${LAYOUT_FILE}`);
    layout[key] = path;
  }
  for (const key of ['sources', 'material'] as const) {
    const paths = value[key];
    if (paths === undefined) continue;
    if (!Array.isArray(paths) || !paths.every(valid)) throw new Error(`Invalid ${key} paths in ${LAYOUT_FILE}`);
    layout[key] = paths;
  }
  const overlap = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
  if (
    overlap(layout.knowledge, layout.resources) ||
    overlap(layout.resources, layout.knowledge) ||
    overlap(layout.learning, layout.resources) ||
    overlap(layout.resources, layout.learning) ||
    (layout.learning !== layout.knowledge && overlap(layout.knowledge, layout.learning))
  ) {
    throw new Error('Vault layout folders must not overlap');
  }
  if ((layout.sources ?? []).some((s) => [layout.knowledge, layout.learning].some((f) => overlap(s, f) || overlap(f, s))))
    throw new Error('Source folders must be outside Knowledge and Learning');
  if (!(layout.material ?? []).every((folder) => inside(folder, layout.knowledge)))
    throw new Error('Material folders must be inside Knowledge');
  if (!layout.log.startsWith(`${layout.learning}/`) || !layout.log.endsWith('.md'))
    throw new Error('Learning Log must be a Markdown file inside Learning');
  layouts.set(app, layout);
  return layout;
}
