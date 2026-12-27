// Runs install.ts against temporary vaults. The builds write only to the ignored dist/ folders.
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

setDefaultTimeout(180_000);
const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "install-test-"));
  temporary.push(dir);
  return dir;
}

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A vault in which the plugin already has settings. */
function vaultWith(id: string) {
  const vault = temp();
  const folder = join(vault, ".obsidian/plugins", id);
  write(join(folder, "data.json"), '{"mine":true}');
  return { vault, folder, settings: () => readFileSync(join(folder, "data.json"), "utf8") };
}

/** Only these variables reach the installer, so a vault set in the shell is never used. */
function install(args: string[], helper?: string) {
  const variables: Record<string, string | undefined> = { PATH: process.env.PATH, HOME: process.env.HOME };
  if (helper) variables.PDF_WORKBENCH_HELPER_DIR = helper;
  const run = Bun.spawnSync([process.execPath, join(import.meta.dir, "install.ts"), ...args], { env: variables });
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() };
}

test("an update keeps settings and replaces only the bundled folder", () => {
  const { vault, folder, settings } = vaultWith("pi-learn");
  write(join(folder, "pi/skills/removed/SKILL.md"), "old");
  write(join(folder, "notes.txt"), "mine");
  expect(install(["pi-learn", "--vault", vault])).toMatchObject({ code: 0 });
  expect(settings()).toBe('{"mine":true}');
  expect(readFileSync(join(folder, "notes.txt"), "utf8")).toBe("mine");
  expect(existsSync(join(folder, "pi/skills/removed"))).toBe(false);
  for (const file of ["main.js", "manifest.json", "styles.css", "pi/extensions/learn-cards.ts",
    "pi/skills/teach/SKILL.md", "pi/packages/pi-questions/index.ts", "pi/packages/pi-questions/src/host.ts"]) {
    expect(existsSync(join(folder, file))).toBe(true);
  }
});

test("helper files are copied next to the plugin", () => {
  const { vault, folder, settings } = vaultWith("pdf-workbench");
  const helper = temp();
  write(join(helper, "vault-scan"), "helper");
  write(join(helper, "models/ocr.bin"), "model");
  expect(install(["pdf-workbench", "--vault", vault], helper)).toMatchObject({ code: 0 });
  expect(readFileSync(join(folder, "vault-scan"), "utf8")).toBe("helper");
  expect(readFileSync(join(folder, "models/ocr.bin"), "utf8")).toBe("model");
  expect(settings()).toBe('{"mine":true}');
});

test.each(["data.json", "Data.json", "main.js", "manifest.json", "THIRD-PARTY-NOTICES.txt"])(
  "a helper file named %s stops the install before it writes", name => {
    const { vault, folder, settings } = vaultWith("pdf-workbench");
    const helper = temp();
    write(join(helper, "vault-scan"), "helper");
    write(join(helper, name), "from the helper");
    const run = install(["pdf-workbench", "--vault", vault], helper);
    expect(run.code).toBe(1);
    expect(run.err).toContain(name);
    expect(settings()).toBe('{"mine":true}');
    expect(readdirSync(folder)).toEqual(["data.json"]);
  });

test("a dry run writes nothing", () => {
  const { vault, folder } = vaultWith("trip-map");
  expect(install(["trip-map", "--vault", vault, "--dry-run"])).toMatchObject({ code: 0 });
  expect(readdirSync(folder)).toEqual(["data.json"]);
});

test("a wrong vault or plugin name is refused", () => {
  const folder = temp();
  expect(install(["trip-map"]).code).toBe(2);
  expect(install(["trip-map", "--vault", "relative/vault"]).code).toBe(2);
  expect(install(["trip-map", "--vault", folder]).code).toBe(2);
  expect(install(["unknown", "--vault", vaultWith("trip-map").vault]).code).toBe(2);
  expect(readdirSync(folder)).toEqual([]);
});

test("all leaves out the plugins that need their own setup", () => {
  const { vault } = vaultWith("trip-map");
  const all = install(["all", "--vault", vault, "--dry-run"]);
  expect(all.code).toBe(0);
  expect(all.out).toContain("dynamic-views-lb");
  expect(all.out).not.toContain("omnisearch-lb");
  expect(install(["omnisearch-lb", "--vault", vault, "--dry-run"]).code).toBe(0);
});
