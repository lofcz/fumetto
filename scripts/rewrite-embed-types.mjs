/**
 * Post-processes TypeScript outputs for `dist/types/**\/*.d.ts` and
 * `dist/model/**\/*.{js,d.ts}` so downstream consumers work cleanly under
 * bundler, NodeNext, strict `noUncheckedSideEffectImports`, and native Node/Deno ESM:
 *  1. Rewrites `@/...` path-alias imports to package-relative paths.
 *  2. Strips side-effect `.scss`/`.sass`/`.css` imports from `.d.ts` files.
 *  3. Appends explicit `.js` (or `/index.js`) extensions to extensionless relative
 *     ESM import/export specifiers in both `.d.ts` and `dist/model/**\/*.js`.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const defaultTypesRoot = join(root, "dist/types");
const defaultModelRoot = join(root, "dist/model");

const KNOWN_EXT_RE = /\.(?:[cm]?js|json|d\.[cm]?ts|s?css|sass)$/i;
const SIDE_EFFECT_STYLE_IMPORT_RE =
  /^[ \t]*import\s+["'][^"']+\.(?:s?css|sass)["'];?[ \t]*\r?\n?/gm;

function listFiles(dir, predicate) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...listFiles(fullPath, predicate));
    } else if (predicate(fullPath)) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function toRelativeImport(packageRoot, fromFile, aliasPath) {
  const target = resolve(packageRoot, aliasPath);
  let next = relative(dirname(fromFile), target).replaceAll("\\", "/");
  if (!next.startsWith(".")) next = `./${next}`;
  return next;
}

function resolveWithJsExtension(fromFile, specifier) {
  if (!specifier.startsWith(".") || KNOWN_EXT_RE.test(specifier)) {
    return specifier;
  }
  const baseDir = dirname(fromFile);
  const directTarget = resolve(baseDir, specifier);
  if (
    existsSync(`${directTarget}.js`) ||
    existsSync(`${directTarget}.d.ts`) ||
    existsSync(`${directTarget}.mjs`) ||
    existsSync(`${directTarget}.d.mts`)
  ) {
    return `${specifier}.js`;
  }
  if (
    existsSync(join(directTarget, "index.js")) ||
    existsSync(join(directTarget, "index.d.ts"))
  ) {
    const trimmed = specifier.endsWith("/") ? specifier.slice(0, -1) : specifier;
    return `${trimmed}/index.js`;
  }
  return `${specifier}.js`;
}

function rewriteRelativeSpecifiers(source, packageRoot, filePath, { stripStyleSideEffects }) {
  let next = source;
  if (stripStyleSideEffects) {
    next = next.replace(SIDE_EFFECT_STYLE_IMPORT_RE, "");
  }

  // Rewrite `@/...` alias specifiers first
  next = next.replace(/(["'])@\/([^"']+)\1/g, (_match, quote, aliasPath) => {
    return `${quote}${toRelativeImport(packageRoot, filePath, aliasPath)}${quote}`;
  });

  // Ensure relative `from "..."` and `import("...")` specifiers carry explicit `.js` extensions
  next = next.replace(
    /(\bfrom\s+)(["'])(\.\.?\/[^"']+)\2/g,
    (_match, prefix, quote, spec) => `${prefix}${quote}${resolveWithJsExtension(filePath, spec)}${quote}`,
  );
  next = next.replace(
    /(\bimport\s*\(\s*)(["'])(\.\.?\/[^"']+)\2(\s*\))/g,
    (_match, prefix, quote, spec, suffix) =>
      `${prefix}${quote}${resolveWithJsExtension(filePath, spec)}${quote}${suffix}`,
  );
  next = next.replace(
    /(^[ \t]*import\s+)(["'])(\.\.?\/[^"']+)\2/gm,
    (_match, prefix, quote, spec) => `${prefix}${quote}${resolveWithJsExtension(filePath, spec)}${quote}`,
  );

  return next;
}

export function rewriteEmbedTypes(typesRoot = defaultTypesRoot) {
  if (!existsSync(typesRoot)) {
    throw new Error(`Declaration directory missing: ${typesRoot} — run \`bun run build:types\` first`);
  }

  let rewrittenCount = 0;
  for (const file of listFiles(typesRoot, (p) => p.endsWith(".d.ts") || p.endsWith(".d.mts"))) {
    const source = readFileSync(file, "utf8");
    const rewritten = rewriteRelativeSpecifiers(source, typesRoot, file, {
      stripStyleSideEffects: true,
    });
    if (rewritten !== source) {
      writeFileSync(file, rewritten);
      rewrittenCount++;
    }
  }
  return rewrittenCount;
}

export function rewriteModelEsm(modelRoot = defaultModelRoot) {
  if (!existsSync(modelRoot)) {
    return 0;
  }

  let rewrittenCount = 0;
  for (const file of listFiles(
    modelRoot,
    (p) => p.endsWith(".js") || p.endsWith(".mjs") || p.endsWith(".d.ts") || p.endsWith(".d.mts"),
  )) {
    const source = readFileSync(file, "utf8");
    const rewritten = rewriteRelativeSpecifiers(source, modelRoot, file, {
      stripStyleSideEffects: file.endsWith(".d.ts") || file.endsWith(".d.mts"),
    });
    if (rewritten !== source) {
      writeFileSync(file, rewritten);
      rewrittenCount++;
    }
  }
  return rewrittenCount;
}

function main() {
  const typesCount = rewriteEmbedTypes(defaultTypesRoot);
  const modelCount = rewriteModelEsm(defaultModelRoot);
  console.log(
    `[rewrite-embed-types] Rewrote declarations in ${typesCount} file(s) and model ESM in ${modelCount} file(s)`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
