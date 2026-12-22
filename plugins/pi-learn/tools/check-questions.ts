#!/usr/bin/env bun
// Compare the vendored pi-questions with its source in a local agent-config clone.
// Git hashes are equal exactly when the committed content is equal.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const vendored = resolve(import.meta.dir, '../pi/packages/pi-questions');
const clone = resolve(process.argv[2] ?? resolve(import.meta.dir, '../../../../agent-config'));
const source = resolve(clone, 'pi/pi-questions');
const parts = ['index.ts', 'src', 'package.json', 'LICENSE'];

function git(dir: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-C', dir, ...args]);
  if (!run.success) throw new Error(run.stderr.toString().trim());
  return run.stdout.toString().trim();
}

try {
  if (!existsSync(source)) throw new Error(`No pi/pi-questions in ${clone}. Pass the path of an agent-config clone.`);
  for (const dir of [vendored, source]) {
    if (git(dir, 'status', '--porcelain', '--', ...parts)) throw new Error(`Commit the changes in ${dir} first. Only commits are compared.`);
  }
  const changed = parts.filter((part) => git(vendored, 'rev-parse', `HEAD:./${part}`) !== git(source, 'rev-parse', `HEAD:./${part}`));
  if (changed.length) throw new Error(`pi-questions differs from agent-config: ${changed.join(', ')}`);
  console.log(`pi-questions matches agent-config ${git(source, 'rev-parse', '--short', 'HEAD')}`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
