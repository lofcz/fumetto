/**
 * Host bundlers (Rsbuild, Vite, Webpack) treat `new URL("./", import.meta.url)`
 * as a module request for `./` and fail with `Can't resolve './'`.
 * Rspack emits that for the ESM-library base URI (`__webpack_require__.b`).
 * Rewrite it to a runtime document base URI so `fumetto` / `fumetto/embed` can be
 * imported cleanly inside any host bundler.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const defaultEmbedDir = join(root, "dist/embed");

export const HOSTILE_BASE_URI_RE = /new\s+URL\(\s*(['"])\.\/\1\s*,\s*import\.meta\.url\s*\)/g;
export const SAFE_BASE_URI = '(typeof document!=="undefined"&&document.baseURI)||"/"';

function listJsFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return listJsFiles(full);
      if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
        return [full];
      }
      return [];
    })
    .sort();
}

export function rewriteEmbedBaseUri(embedDir = defaultEmbedDir) {
  const entryJs = join(embedDir, "fumetto-embed.js");
  if (!existsSync(entryJs)) {
    throw new Error(
      `dist/embed/fumetto-embed.js missing at ${entryJs} — run \`rsbuild build --config rsbuild.config.embed.ts\` first`,
    );
  }

  let rewrittenFiles = 0;
  let remainingImportMeta = false;

  for (const filePath of listJsFiles(embedDir)) {
    const source = readFileSync(filePath, "utf8");
    const next = source.replace(HOSTILE_BASE_URI_RE, SAFE_BASE_URI);
    if (next !== source) {
      writeFileSync(filePath, next);
      rewrittenFiles++;
    }
    if (next.includes("import.meta.url")) {
      remainingImportMeta = true;
    }
  }

  return { rewrittenFiles, remainingImportMeta };
}

function main() {
  const { rewrittenFiles, remainingImportMeta } = rewriteEmbedBaseUri(defaultEmbedDir);
  if (rewrittenFiles > 0) {
    console.log(
      `[rewrite-embed-base-uri] Rewrote ESM library base URI in ${rewrittenFiles} file(s) for host bundlers`,
    );
  } else {
    console.log(
      '[rewrite-embed-base-uri] No hostile new URL("./", import.meta.url) found — already clean',
    );
  }
  if (remainingImportMeta) {
    console.warn(
      "[rewrite-embed-base-uri] import.meta.url is still present in embed output; inspect before publishing",
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
