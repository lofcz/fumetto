/**
 * Merges any split CSS chunks emitted under `dist/embed/` into the single
 * published stylesheet `dist/embed/fumetto-embed.css`.
 *
 * Asynchronous CSS chunks inside subdirectories (e.g. `dist/embed/chunks/*.css`)
 * are replaced with a stub comment so lazy chunk loaders still receive a valid
 * CSS response; top-level duplicate `.css` files in `dist/embed/` are deleted.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const defaultEmbedDir = join(root, "dist/embed");
const ENTRY_NAME = "fumetto-embed.css";

function listExtraCssFiles(dir, entryPath) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return listExtraCssFiles(full, entryPath);
      if (entry.isFile() && entry.name.endsWith(".css") && full !== entryPath) return [full];
      return [];
    })
    .sort();
}

export function mergeEmbedCss(embedDir = defaultEmbedDir) {
  const entryPath = join(embedDir, ENTRY_NAME);
  if (!existsSync(entryPath)) {
    throw new Error(
      `dist/embed/${ENTRY_NAME} missing — run \`rsbuild build --config rsbuild.config.embed.ts\` first`,
    );
  }

  const extraCssFiles = listExtraCssFiles(embedDir, entryPath);
  if (extraCssFiles.length === 0) {
    return { mergedCount: 0 };
  }

  const merged = [
    ...extraCssFiles.map((filePath) => readFileSync(filePath, "utf8")),
    readFileSync(entryPath, "utf8"),
  ].join("\n");

  writeFileSync(entryPath, merged);
  for (const filePath of extraCssFiles) {
    if (dirname(filePath) !== embedDir) {
      writeFileSync(filePath, `/* Styles included in ${ENTRY_NAME}. */\n`);
    } else {
      rmSync(filePath);
    }
  }

  return { mergedCount: extraCssFiles.length };
}

function main() {
  const { mergedCount } = mergeEmbedCss(defaultEmbedDir);
  if (mergedCount === 0) {
    console.log(`[merge-embed-css] No extra embed CSS chunks to merge into ${ENTRY_NAME}`);
  } else {
    console.log(`[merge-embed-css] Merged ${mergedCount} embed CSS chunk(s) into ${ENTRY_NAME}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
