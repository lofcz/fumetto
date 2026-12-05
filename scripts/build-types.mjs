import { rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(join(root, "dist", "types"), { recursive: true, force: true });

const res = spawnSync("bunx", ["tsc", "-p", "tsconfig.types.json"], {
  cwd: root,
  stdio: "inherit",
});
if (res.status !== 0) process.exit(res.status ?? 1);

const rewrite = spawnSync("node", ["scripts/rewrite-embed-types.mjs"], {
  cwd: root,
  stdio: "inherit",
});
if (rewrite.status !== 0) process.exit(rewrite.status ?? 1);
