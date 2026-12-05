import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function findBun() {
  const probe = spawnSync("bun -p process.execPath", {
    shell: true,
    encoding: "utf8",
    windowsHide: true,
  });
  const name = process.platform === "win32" ? "bun.exe" : "bun";
  return [
    probe.status === 0 && probe.stdout.trim(),
    process.env.BUN_INSTALL && join(process.env.BUN_INSTALL, "bin", name),
    join(homedir(), ".bun", "bin", name),
  ].find((p) => p && existsSync(p));
}

const bun = findBun();
if (!bun) {
  console.error("i18n codegen needs Bun so @lofcz/typesafe-i18n can transpile locale files.");
  process.exit(1);
}

const typesPath = join(root, "src", "i18n", "i18n-types.ts");
if (!existsSync(typesPath)) {
  mkdirSync(dirname(typesPath), { recursive: true });
  writeFileSync(
    typesPath,
    `export type Locales = 'en' | 'cs' | 'sk' | 'pl';\nexport type BaseTranslation = Record<string, any>;\nexport type Translation = Record<string, any>;\nexport type TranslationFunctions = Record<string, any>;\n`,
    "utf8",
  );
}

const cli = join(root, "node_modules", "typesafe-i18n", "cli", "typesafe-i18n.mjs");
const extra = process.argv.slice(2);
const result = spawnSync(bun, ["--bun", cli, ...extra], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    PATH: `${dirname(bun)}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
  },
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

if (extra.includes("--no-watch")) {
  const types = readFileSync(typesPath, "utf8");
  if (!types.includes("untitledComic:")) {
    console.error("typesafe-i18n wrote empty i18n types. The CLI must run under Bun (`bun --bun`).");
    process.exit(1);
  }
}
