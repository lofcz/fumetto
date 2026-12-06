/**
 * Verifies Fumetto's embed artifacts on disk and (with `--tarball [path.tgz]`)
 * inside a real `npm pack` tarball.
 *
 * Uses Node's real `npm-cli.js` (never Bun's `npm` shim) and inspects the
 * resulting `.tgz` archive directly with `tar`.
 *
 * Usage:
 *   node scripts/verify-embed-pack.mjs
 *   node scripts/verify-embed-pack.mjs --tarball
 *   node scripts/verify-embed-pack.mjs --tarball path/to/fumetto-x.y.z.tgz
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateManifestParity } from "./generate-agentic-manifest.mjs";
import { HOSTILE_BASE_URI_RE } from "./rewrite-embed-base-uri.mjs";
import {
  DEFAULT_PORTAL_CLASS,
  DEFAULT_ROOT_CLASS,
  findForbiddenCssDirectives,
  findUnscopedGlobalSelectors,
} from "./scope-embed-css.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tarballFlag = process.argv.indexOf("--tarball");
const checkTarball = tarballFlag !== -1;
const tarballArg = tarballFlag !== -1 ? process.argv[tarballFlag + 1] : undefined;
const explicitTarball = tarballArg && !tarballArg.startsWith("-") ? tarballArg : null;

export const REQUIRED_FILES = [
  "dist/embed/fumetto-embed.js",
  "dist/embed/fumetto-embed.css",
  "dist/embed/agentic-manifest.json",
  "dist/types/embed/index.d.ts",
  "dist/types/embed/agentic/types.d.ts",
  "dist/types/types/comic.d.ts",
  "dist/model/model/index.js",
  "dist/model/model/index.d.ts",
  "docs/EMBED.md",
  "docs/AGENTIC_BRIDGE.md",
  "README.md",
  "LICENSE",
];

const REQUIRED_INDEX_EXPORTS = [
  "mountFumetto",
  "FumettoController",
  "FumettoMountOptions",
  "FumettoAgentApi",
];

const FORBIDDEN_ARTIFACT_RE = /(?:^|\/)(?:_e2e|_bench)/;
const ALIAS_IMPORT_RE = /["']@\/[^"']+["']/;
const STYLE_IMPORT_RE = /import\s+["'][^"']+\.(?:s?css|sass)["']/;
const CSS_URL_RE = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)/gi;
const RELATIVE_SPECIFIER_RE =
  /(?:\bfrom\s+|^\s*import\s+|\bimport\s*\(\s*)(["'])(\.\.?\/[^"']+)\1/gm;

const failures = [];

function assert(condition, message) {
  if (!condition) failures.push(message);
}

function resolveNpmCli() {
  const dir = dirname(process.execPath);
  const candidates = [
    join(dir, "node_modules/npm/bin/npm-cli.js"),
    join(dir, "../lib/node_modules/npm/bin/npm-cli.js"),
    join(dir, "../node_modules/npm/bin/npm-cli.js"),
    join(dir, "../share/npm/bin/npm-cli.js"),
  ];
  const invokingCli = process.env.npm_execpath;
  if (invokingCli && basename(invokingCli) === "npm-cli.js") {
    candidates.push(invokingCli);
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `npm-cli.js not found next to ${process.execPath}. Run with Node's npm or pass an explicit tarball path.`,
  );
}

function runNpm(args, options = {}) {
  const cli = resolveNpmCli();
  return execFileSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    ...options,
  });
}

function packTarball(dest) {
  const cli = resolveNpmCli();
  const version = runNpm(["--version"]).trim();
  console.log(`pack: node=${process.execPath}`);
  console.log(`pack: npm=${cli} (${version})`);
  runNpm(["pack", "--pack-destination", dest, "--ignore-scripts"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const tgz = readdirSync(dest).find((name) => name.endsWith(".tgz"));
  if (!tgz) throw new Error(`npm pack produced no tarball in ${dest}`);
  return join(dest, tgz);
}

function listTarball(tarball) {
  const out = execFileSync("tar", ["-tzf", tarball], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((entry) => entry.replace(/^package\//, ""));
}

function readTarballEntry(tarball, relPath) {
  return execFileSync("tar", ["-xOzf", tarball, `package/${relPath}`], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

function walkFiles(dir, prefix = "", acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkFiles(join(dir, entry.name), rel, acc);
    else acc.push(rel);
  }
  return acc;
}

function assertBaseUriClean(jsContent, label) {
  const re = new RegExp(HOSTILE_BASE_URI_RE.source);
  assert(
    !re.test(jsContent),
    `${label} still contains new URL("./", import.meta.url) — host bundlers fail with Can't resolve './'`,
  );
  assert(
    !jsContent.includes("import.meta.url"),
    `${label} still contains import.meta.url — embed bundles must not depend on import.meta.url`,
  );
}

function assertEmbedCssScoped(cssContent, label) {
  const forbidden = findForbiddenCssDirectives(cssContent, label);
  assert(
    forbidden.length === 0,
    `${label} contains forbidden CSS directives/paths (${forbidden.slice(0, 5).join(", ")})`,
  );
  const offenders = findUnscopedGlobalSelectors(
    cssContent,
    DEFAULT_ROOT_CLASS,
    label,
    DEFAULT_PORTAL_CLASS,
  );
  assert(
    offenders.length === 0,
    `${label} contains unscoped selectors (${offenders.slice(0, 5).join(", ")}) — run scope-embed-css.mjs`,
  );
  if (cssContent.trim().length > 0 && cssContent.includes("{")) {
    assert(
      cssContent.includes(`.${DEFAULT_ROOT_CLASS}`) &&
        cssContent.includes(`.${DEFAULT_PORTAL_CLASS}`),
      `${label} does not appear to be scoped under :is(.${DEFAULT_ROOT_CLASS}, .${DEFAULT_PORTAL_CLASS})`,
    );
  }
}

function assertCssAssetUrlsExist(cssContent, cssRelPath, hasFile, label) {
  const baseDir = posix.dirname(cssRelPath);
  const missing = [];
  for (const match of cssContent.matchAll(CSS_URL_RE)) {
    const rawUrl = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!rawUrl || /^(?:data:|https?:|#|\/)/i.test(rawUrl)) continue;
    const clean = rawUrl.split(/[?#]/)[0];
    const resolvedRel = posix.normalize(posix.join(baseDir, clean));
    if (!hasFile(resolvedRel)) {
      missing.push(`${rawUrl} -> ${resolvedRel}`);
    }
  }
  assert(
    missing.length === 0,
    `${label} references ${missing.length} missing asset URL(s): ${missing.slice(0, 5).join(", ")}`,
  );
}

function assertDtsFileClean(dtsContent, dtsRelPath, hasFile, label) {
  assert(
    !ALIAS_IMPORT_RE.test(dtsContent),
    `${label} still contains @/ path alias imports — run rewrite-embed-types.mjs`,
  );
  assert(
    !STYLE_IMPORT_RE.test(dtsContent),
    `${label} contains side-effect stylesheet (.scss/.css) import — run rewrite-embed-types.mjs`,
  );
  const baseDir = posix.dirname(dtsRelPath);
  const missing = [];
  for (const match of dtsContent.matchAll(RELATIVE_SPECIFIER_RE)) {
    const spec = match[2];
    const cleanSpec = spec.replace(/\.(?:[cm]?js)$/, "");
    const resolvedBase = posix.normalize(posix.join(baseDir, cleanSpec));
    const candidates = [
      posix.normalize(posix.join(baseDir, spec)),
      `${resolvedBase}.d.ts`,
      `${resolvedBase}.d.mts`,
      `${resolvedBase}/index.d.ts`,
      `${resolvedBase}/index.d.mts`,
    ];
    if (!candidates.some((cand) => hasFile(cand))) {
      missing.push(`${spec} (from ${dtsRelPath})`);
    }
  }
  assert(
    missing.length === 0,
    `${label} contains ${missing.length} unresolved relative declaration import(s): ${missing.slice(0, 5).join(", ")}`,
  );
}

function assertModelJsRelativeImportsHaveExtensions(jsContent, label) {
  const bare = [];
  for (const match of jsContent.matchAll(RELATIVE_SPECIFIER_RE)) {
    const spec = match[2];
    if (!/\.(?:[cm]?js|json)$/i.test(spec)) {
      bare.push(spec);
    }
  }
  assert(
    bare.length === 0,
    `${label} has extensionless relative ESM import(s) that break Node/Deno (${bare.slice(0, 5).join(", ")})`,
  );
}

function assertIndexDtsExports(dtsContent, label) {
  for (const sym of REQUIRED_INDEX_EXPORTS) {
    assert(dtsContent.includes(sym), `${label} does not export ${sym}`);
  }
  assert(
    !ALIAS_IMPORT_RE.test(dtsContent),
    `${label} still contains @/ path alias imports — run rewrite-embed-types.mjs`,
  );
}

function assertOnDisk() {
  for (const rel of REQUIRED_FILES) {
    assert(
      existsSync(join(root, rel)),
      `missing ${rel} — run \`bun run build:embed\` before packing`,
    );
  }

  const embedFiles = walkFiles(join(root, "dist/embed"), "dist/embed");
  const leakedEmbed = embedFiles.filter((rel) => FORBIDDEN_ARTIFACT_RE.test(rel));
  assert(
    leakedEmbed.length === 0,
    `forbidden _e2e/_bench test fixtures leaked into dist/embed: ${leakedEmbed.join(", ")}`,
  );

  const extraEmbedJs = embedFiles.filter(
    (rel) =>
      (rel.endsWith(".js") || rel.endsWith(".mjs")) &&
      rel !== "dist/embed/fumetto-embed.js",
  );
  assert(
    extraEmbedJs.length === 0,
    `unexpected extra JS chunks emitted in dist/embed (must be single-bundle fumetto-embed.js): ${extraEmbedJs.join(", ")}`,
  );

  const asyncChunks = embedFiles.filter(
    (rel) =>
      rel.startsWith("dist/embed/chunks/") &&
      (rel.endsWith(".js") || rel.endsWith(".mjs") || rel.endsWith(".css")),
  );
  assert(
    asyncChunks.length === 0,
    `unexpected async embed chunks emitted in dist/embed/chunks: ${asyncChunks.join(", ")}`,
  );

  // Check all JS files in dist/embed for hostile new URL("./", import.meta.url)
  for (const rel of embedFiles) {
    if (rel.endsWith(".js") || rel.endsWith(".mjs")) {
      assertBaseUriClean(readFileSync(join(root, rel), "utf8"), rel);
    }
  }

  const hasDiskFile = (rel) => existsSync(join(root, rel));

  // Check embed CSS scoping, asset URLs, and no top-level orphan CSS files
  const embedCssPath = join(root, "dist/embed/fumetto-embed.css");
  if (existsSync(embedCssPath)) {
    const css = readFileSync(embedCssPath, "utf8");
    assertEmbedCssScoped(css, "dist/embed/fumetto-embed.css");
    assertCssAssetUrlsExist(css, "dist/embed/fumetto-embed.css", hasDiskFile, "dist/embed/fumetto-embed.css");

    const orphanCss = readdirSync(dirname(embedCssPath)).filter(
      (fileName) => fileName.endsWith(".css") && fileName !== "fumetto-embed.css",
    );
    assert(
      orphanCss.length === 0,
      `orphan initial embed CSS chunks present in dist/embed: ${orphanCss.join(", ")}`,
    );
  }

  // Check index.d.ts exports and every declaration file in dist/types/**/*.d.ts
  const indexDtsPath = join(root, "dist/types/embed/index.d.ts");
  if (existsSync(indexDtsPath)) {
    assertIndexDtsExports(readFileSync(indexDtsPath, "utf8"), "dist/types/embed/index.d.ts");
  }
  const typeFiles = walkFiles(join(root, "dist/types"), "dist/types").filter(
    (rel) => rel.endsWith(".d.ts") || rel.endsWith(".d.mts"),
  );
  for (const rel of typeFiles) {
    assertDtsFileClean(readFileSync(join(root, rel), "utf8"), rel, hasDiskFile, rel);
  }

  // Check dist/model/**/*.js native Node ESM compatibility
  const modelFiles = walkFiles(join(root, "dist/model"), "dist/model");
  for (const rel of modelFiles) {
    if (rel.endsWith(".js") || rel.endsWith(".mjs")) {
      assertModelJsRelativeImportsHaveExtensions(readFileSync(join(root, rel), "utf8"), rel);
    } else if (rel.endsWith(".d.ts") || rel.endsWith(".d.mts")) {
      assertDtsFileClean(readFileSync(join(root, rel), "utf8"), rel, hasDiskFile, rel);
    }
  }
  const modelEntryPath = join(root, "dist/model/model/index.js");
  if (existsSync(modelEntryPath)) {
    try {
      const modelUrl = pathToFileURL(modelEntryPath).href;
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import * as m from ${JSON.stringify(modelUrl)}; if (typeof m.getPageFormat !== "function") throw new Error("missing getPageFormat export");`,
        ],
        { cwd: root, stdio: "pipe" },
      );
    } catch (err) {
      failures.push(
        `dist/model/model/index.js failed native Node ESM import: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Check agentic-manifest.json 3-way parity on disk
  const manifestPath = join(root, "dist/embed/agentic-manifest.json");
  const agenticTypesPath = join(root, "dist/types/embed/agentic/types.d.ts");
  const helpersPath = join(root, "src/embed/agentic/helpers.ts");
  const docsPath = join(root, "src/embed/agentic/docs.json");
  if (existsSync(manifestPath) && existsSync(agenticTypesPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      const agenticDts = readFileSync(agenticTypesPath, "utf8");
      const helpersSrc = existsSync(helpersPath) ? readFileSync(helpersPath, "utf8") : undefined;
      const docsJson = existsSync(docsPath) ? JSON.parse(readFileSync(docsPath, "utf8")) : undefined;
      validateManifestParity(manifest, agenticDts, helpersSrc, docsJson);
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    }
  }
}

function assertTarball(tarball) {
  const bytes = statSync(tarball).size;
  const files = new Set(listTarball(tarball));
  console.log(`pack: tarball=${tarball} (${bytes} bytes, ${files.size} files)`);

  for (const rel of REQUIRED_FILES) {
    assert(files.has(rel), `tarball missing ${rel}`);
  }

  const leakedTarball = [...files].filter((rel) => FORBIDDEN_ARTIFACT_RE.test(rel));
  assert(
    leakedTarball.length === 0,
    `forbidden _e2e/_bench test fixtures leaked into tarball: ${leakedTarball.join(", ")}`,
  );

  const tarballExtraEmbedJs = [...files].filter(
    (rel) =>
      rel.startsWith("dist/embed/") &&
      (rel.endsWith(".js") || rel.endsWith(".mjs")) &&
      rel !== "dist/embed/fumetto-embed.js",
  );
  assert(
    tarballExtraEmbedJs.length === 0,
    `unexpected extra JS chunks packed into tarball (must be single-bundle fumetto-embed.js): ${tarballExtraEmbedJs.join(", ")}`,
  );

  const tarballAsyncChunks = [...files].filter(
    (rel) =>
      rel.startsWith("dist/embed/chunks/") &&
      (rel.endsWith(".js") || rel.endsWith(".mjs") || rel.endsWith(".css")),
  );
  assert(
    tarballAsyncChunks.length === 0,
    `unexpected async embed chunks packed into tarball: ${tarballAsyncChunks.join(", ")}`,
  );

  assert(
    files.size >= REQUIRED_FILES.length,
    `tarball has too few files (${files.size}) — embed build was not packed`,
  );
  assert(
    bytes > 10_000,
    `tarball is too small (${bytes} bytes) — embed build was not packed`,
  );

  const hasTarballFile = (rel) => files.has(rel);

  for (const rel of files) {
    if (rel.startsWith("dist/embed/") && (rel.endsWith(".js") || rel.endsWith(".mjs"))) {
      assertBaseUriClean(readTarballEntry(tarball, rel), `tarball:${rel}`);
    } else if (rel.startsWith("dist/model/") && (rel.endsWith(".js") || rel.endsWith(".mjs"))) {
      assertModelJsRelativeImportsHaveExtensions(readTarballEntry(tarball, rel), `tarball:${rel}`);
    } else if (
      (rel.startsWith("dist/types/") || rel.startsWith("dist/model/")) &&
      (rel.endsWith(".d.ts") || rel.endsWith(".d.mts"))
    ) {
      assertDtsFileClean(readTarballEntry(tarball, rel), rel, hasTarballFile, `tarball:${rel}`);
    }
  }
  if (files.has("dist/embed/fumetto-embed.css")) {
    const css = readTarballEntry(tarball, "dist/embed/fumetto-embed.css");
    assertEmbedCssScoped(css, "tarball:dist/embed/fumetto-embed.css");
    assertCssAssetUrlsExist(
      css,
      "dist/embed/fumetto-embed.css",
      hasTarballFile,
      "tarball:dist/embed/fumetto-embed.css",
    );
  }
  if (files.has("dist/types/embed/index.d.ts")) {
    assertIndexDtsExports(
      readTarballEntry(tarball, "dist/types/embed/index.d.ts"),
      "tarball:dist/types/embed/index.d.ts",
    );
  }
  if (files.has("dist/embed/agentic-manifest.json") && files.has("dist/types/embed/agentic/types.d.ts")) {
    try {
      const manifest = JSON.parse(readTarballEntry(tarball, "dist/embed/agentic-manifest.json"));
      const declarations = readTarballEntry(tarball, "dist/types/embed/agentic/types.d.ts");
      validateManifestParity(manifest, declarations);
    } catch (err) {
      failures.push(`tarball manifest parity: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function main() {
  assertOnDisk();

  let packedDir = null;
  try {
    if (checkTarball) {
      let tarball = explicitTarball;
      if (!tarball) {
        packedDir = mkdtempSync(join(tmpdir(), "fumetto-pack-"));
        tarball = packTarball(packedDir);
      }
      if (!existsSync(tarball)) {
        failures.push(`tarball not found: ${tarball}`);
      } else {
        assertTarball(tarball);
      }
    }
  } finally {
    if (packedDir) rmSync(packedDir, { recursive: true, force: true });
  }

  if (failures.length > 0) {
    console.error(failures.map((message) => `fail: ${message}`).join("\n"));
    process.exit(1);
  }

  console.log(
    checkTarball
      ? `pack ok: ${REQUIRED_FILES.length} required files verified on disk and in the tarball`
      : `embed ok: ${REQUIRED_FILES.length} required files verified on disk`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
