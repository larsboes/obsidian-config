#!/usr/bin/env bun
// Build one or all plugins and copy them into an Obsidian vault.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";

type Plugin = {
  dir: string;
  build: string[];
  /** Repository paths under `dir`, copied to the top of the plugin's folder. */
  files: string[];
  /** Other copies: path under `dir` → path in the plugin's folder. */
  extra?: [from: string, to: string][];
  /** Folders in the plugin's folder that a copy replaces instead of merging. */
  replace?: string[];
  /** Environment variable that names a folder whose content is copied too. */
  extraDirEnv?: string;
  /** `all` leaves it out: it needs its own setup, or it replaces another plugin. */
  onlyByName?: boolean;
};

const root = import.meta.dir;
const own = ["dist/main.js", "manifest.json", "styles.css"];
const patched = (name: string): Plugin => ({
  dir: "patched", build: ["bash", "build.sh", name],
  files: ["main.js", "manifest.json", "LICENSE", ...(name === "text-extractor" ? [] : ["styles.css"])]
    .map(file => `build/${name}-lb/${file}`),
});
const plugins: Record<string, Plugin> = {
  "trip-map": { dir: "plugins/trip-map", build: ["bun", "run", "build"], files: own },
  "pi-learn": {
    dir: "plugins/pi-learn", build: ["bun", "run", "build"], files: own, replace: ["pi"],
    extra: [["pi", "pi"]],
  },
  "pdf-workbench": {
    dir: "plugins/pdf-workbench", build: ["bun", "run", "build"],
    files: ["main.js", "manifest.json", "styles.css", "THIRD-PARTY-NOTICES.txt"].map(file => `dist/${file}`),
    extraDirEnv: "PDF_WORKBENCH_HELPER_DIR",
  },
  interactive: { dir: "plugins/interactive", build: ["bun", "run", "build"], files: own },
  "calendar-bases-lb": patched("calendar-bases"),
  "dynamic-views-lb": patched("dynamic-views"),
  "text-extractor-lb": { ...patched("text-extractor"), onlyByName: true },
  "omnisearch-lb": { ...patched("omnisearch"), onlyByName: true },
};

const usage = `Usage: bun install.ts <plugin>|all [--vault <absolute path>] [--dry-run]

The vault comes from --vault or OBSIDIAN_VAULT. There is no default.
--dry-run prints the steps. It builds nothing and writes nothing.

Plugins: ${Object.keys(plugins).join(", ")}
"all" leaves out: ${Object.keys(plugins).filter(id => plugins[id].onlyByName).join(", ")}`;

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function options() {
  try {
    return parseArgs({
      args: Bun.argv.slice(2), allowPositionals: true,
      options: { vault: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${usage}`);
  }
}

const { values, positionals } = options();
if (values.help) {
  console.log(usage);
  process.exit(0);
}
const [name] = positionals;
if (positionals.length !== 1 || (name !== "all" && !Object.hasOwn(plugins, name))) fail(usage);
const vault = values.vault ?? process.env.OBSIDIAN_VAULT;
if (!vault) fail("No vault given. Use --vault <absolute path> or set OBSIDIAN_VAULT.");
if (!isAbsolute(vault)) fail(`The vault path must be absolute: ${vault}`);
const config = join(vault, ".obsidian");
if (!existsSync(config) || !statSync(config).isDirectory()) fail(`Not an Obsidian vault, no .obsidian folder: ${vault}`);
const dry = values["dry-run"] ?? false;

function run(command: string[], cwd: string) {
  console.log(`  run   ${command.join(" ")}`);
  if (!dry && !Bun.spawnSync(command, { cwd, stdio: ["ignore", "inherit", "inherit"] }).success) {
    throw new Error(`Failed: ${command.join(" ")}`);
  }
}

/** Build and copy one plugin. Return its display name with the ID, or only the ID in a dry run. */
function install(id: string, plugin: Plugin): string {
  let label = id;
  console.log(id);
  const dir = join(root, plugin.dir);
  const target = join(config, "plugins", id);
  const copies = [
    ...plugin.files.map((file): [string, string] => [join(dir, file), join(target, basename(file))]),
    ...(plugin.extra ?? []).map(([from, to]): [string, string] => [join(dir, from), join(target, to)]),
  ];
  const extraDir = plugin.extraDirEnv && process.env[plugin.extraDirEnv];
  if (extraDir) {
    // Compare in lower case: macOS and Windows treat Data.json and data.json as one file.
    const taken = new Set(["data.json", ...copies.map(([, to]) => basename(to).toLowerCase())]);
    const entries = readdirSync(extraDir);
    const clash = entries.filter(entry => taken.has(entry.toLowerCase()));
    if (clash.length) throw new Error(`${id}: ${plugin.extraDirEnv} holds ${clash.join(", ")}. The plugin owns these names. Remove them from that folder.`);
    for (const entry of entries) copies.push([resolve(extraDir, entry), join(target, entry)]);
  }

  if (existsSync(join(dir, "bun.lock"))) run(["bun", "install", "--frozen-lockfile"], dir);
  run(plugin.build, dir);
  if (!dry) {
    for (const [from] of copies) if (!existsSync(from)) throw new Error(`The build did not produce ${from}`);
    const manifest = JSON.parse(readFileSync(copies.find(([from]) => from.endsWith("/manifest.json"))![0], "utf8"));
    if (manifest.id !== id) throw new Error(`manifest.json has the ID ${manifest.id}, expected ${id}`);
    label = `${manifest.name} (${id})`;
  }
  // Only these folders are removed. `data.json` and other files in the plugin's folder stay.
  for (const folder of plugin.replace ?? []) {
    console.log(`  clear ${join(target, folder)}`);
    if (!dry) rmSync(join(target, folder), { recursive: true, force: true });
  }
  if (!dry) mkdirSync(target, { recursive: true });
  for (const [from, to] of copies) {
    console.log(`  copy  ${to}`);
    if (!dry) cpSync(from, to, { recursive: true });
  }
  return label;
}

const ids = name === "all" ? Object.keys(plugins).filter(id => !plugins[id].onlyByName) : [name];
const installed: string[] = [];
try {
  for (const id of ids) installed.push(install(id, plugins[id]));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
console.log(dry ? "Dry run. Nothing was built or copied." : `Installed ${installed.join(", ")}. Reload the plugins in Obsidian.`);
