/**
 * Generates `dist/embed/agentic-manifest.json` (schema v2) — a lean, canonical
 * description of Fumetto's agentic command surface, layout recipes, batch comic
 * operations, design guides, and transitive helper/model TypeScript types.
 *
 * Canonical sources:
 *  - `src/embed/agentic/createAgenticApi.ts` — authoritative `register('x.y', handler, { mutates })` list
 *  - `dist/types/embed/agentic/types.d.ts` (fallback: `src/embed/agentic/types.ts`) — command maps & helper types
 *  - `dist/types/types/comic.d.ts` & `dist/types/types/playback.d.ts` (fallback: `src/types/*.ts`) — model types
 *  - `src/embed/agentic/recipes.ts` — `FUMETTO_LAYOUT_RECIPES` cheatsheet
 *  - `src/embed/agentic/helpers.ts` — `comicOperationCommand` switch parity
 *  - `src/embed/agentic/docs.json` — domain/command docs, design system & guides
 *
 * Usage:
 *   node scripts/generate-agentic-manifest.mjs
 *   node scripts/generate-agentic-manifest.mjs --check
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_VERSION = 2;

const PATHS = {
  apiSrc: join(root, "src/embed/agentic/createAgenticApi.ts"),
  helpersSrc: join(root, "src/embed/agentic/helpers.ts"),
  recipesSrc: join(root, "src/embed/agentic/recipes.ts"),
  docsJson: join(root, "src/embed/agentic/docs.json"),
  pkgJson: join(root, "package.json"),
  outManifest: join(root, "dist/embed/agentic-manifest.json"),
  agenticTypes: [
    join(root, "dist/types/embed/agentic/types.d.ts"),
    join(root, "src/embed/agentic/types.ts"),
  ],
  modelTypes: [
    [join(root, "dist/types/types/comic.d.ts"), join(root, "src/types/comic.ts")],
    [join(root, "dist/types/types/playback.d.ts"), join(root, "src/types/playback.ts")],
  ],
  auxTypes: [
    [join(root, "dist/types/embed/agentic/qa.d.ts"), join(root, "src/embed/agentic/qa.ts")],
    [join(root, "dist/types/embed/agentic/recipes.d.ts"), join(root, "src/embed/agentic/recipes.ts")],
    [
      join(root, "dist/types/embed/agentic/manifestDocs.d.ts"),
      join(root, "src/embed/agentic/manifestDocs.ts"),
    ],
    [join(root, "dist/types/embed/types.d.ts"), join(root, "src/embed/types.ts")],
  ],
};

function read(filePath) {
  return readFileSync(filePath, "utf8");
}

function resolveFirstExisting(candidates) {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function stripComments(source) {
  let out = "";
  let str = null;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (str) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i++;
      } else if (ch === str) {
        str = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      str = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) break;
      const chunk = source.slice(i, end + 2);
      out += chunk.replace(/[^\n]/g, "");
      i = end + 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      const end = source.indexOf("\n", i + 2);
      if (end < 0) break;
      i = end - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Collapse a multi-line TypeScript declaration/type into a single separator-correct line. */
function normalizeType(raw) {
  const lines = stripComments(raw)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let out = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out += line;
    if (i === lines.length - 1) break;
    const next = lines[i + 1];
    const endsOpen =
      /[{(<[,;|&=]$/.test(line) ||
      line.endsWith("=>") ||
      /\b(extends|keyof|typeof|in|of)$/.test(line);
    const nextCloses = /^[)}\]>|&]/.test(next) || /^(extends|implements)\b/.test(next);
    out += endsOpen || nextCloses ? " " : "; ";
  }
  return out
    .replace(/\s+/g, " ")
    .replace(/\s*;\s*/g, "; ")
    .replace(/;\s*}/g, " }")
    .replace(/{\s*;/g, "{ ")
    .replace(/;\s*$/, "")
    .trim();
}

/** Read a balanced `(...)`, `{...}`, or `[...]` region starting at `openIdx`. */
function readBalanced(src, openIdx) {
  const open = src[openIdx];
  const close = open === "(" ? ")" : open === "{" ? "}" : open === "[" ? "]" : null;
  if (!close) return { inner: "", end: openIdx };
  let depth = 0;
  let str = null;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (str) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === str) str = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      str = ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return { inner: src.slice(openIdx + 1, i), end: i };
    }
  }
  return { inner: src.slice(openIdx + 1), end: src.length };
}

/** Read a balanced `<...>` region starting at `openIdx`. */
function readBalancedAngle(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    if (src[i] === "<") depth++;
    else if (src[i] === ">") {
      depth--;
      if (depth === 0) return src.slice(openIdx + 1, i);
    }
  }
  return "";
}

/** Split a body string by a top-level (bracket-depth 0) separator character. */
function splitTopLevel(body, sep, { trackAngles = true } = {}) {
  const parts = [];
  let depth = 0;
  let angleDepth = 0;
  let start = 0;
  let str = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (str) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === str) str = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      str = ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") {
      depth++;
    } else if (ch === ")" || ch === "}" || ch === "]") {
      if (depth > 0) depth--;
    } else if (trackAngles && depth === 0 && ch === "<" && /[A-Za-z0-9_$]/.test(body[i - 1] ?? "")) {
      angleDepth++;
    } else if (trackAngles && depth === 0 && ch === ">" && body[i - 1] !== "=" && angleDepth > 0) {
      angleDepth--;
    } else if (ch === sep && depth === 0 && angleDepth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Strip a `= defaultValue` suffix at bracket-depth 0 from a parameter type. */
function stripDefault(typeText) {
  let depth = 0;
  let angleDepth = 0;
  let str = null;
  for (let i = 0; i < typeText.length; i++) {
    const ch = typeText[i];
    if (str) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === str) str = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      str = ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") {
      depth++;
    } else if (ch === ")" || ch === "}" || ch === "]") {
      if (depth > 0) depth--;
    } else if (ch === "<") {
      angleDepth++;
    } else if (ch === ">" && typeText[i - 1] !== "=" && angleDepth > 0) {
      angleDepth--;
    } else if (
      ch === "=" &&
      depth === 0 &&
      angleDepth === 0 &&
      typeText[i + 1] !== ">" &&
      typeText[i - 1] === " "
    ) {
      return { type: typeText.slice(0, i).trim(), hadDefault: true };
    }
  }
  return { type: typeText.trim(), hadDefault: false };
}

/**
 * Parse `register('domain.action', handler, { mutates })` calls from
 * `createAgenticApi.ts` → `[{ name, payload | null, optional, mutates | null }]`.
 */
export function extractRegisters(src) {
  const clean = stripComments(src);
  const out = [];
  const re = /(?<!function\s+)(?<!\.)\bregister(?:\s*<[^>]*>)?\s*\(\s*(['"])([a-z][a-zA-Z0-9]*\.[a-zA-Z0-9]+)\1\s*,/g;
  let m;
  while ((m = re.exec(clean))) {
    const name = m[2];
    // Locate the `(` that opens this `register(...)` invocation.
    const quoteIdx = clean.indexOf(m[1], m.index);
    const openParenIdx = clean.lastIndexOf("(", quoteIdx);
    if (openParenIdx < 0) continue;

    const { inner } = readBalanced(clean, openParenIdx);
    const args = splitTopLevel(inner, ",");
    const handlerArg = (args[1] ?? "").trim();
    const optionsArg = (args[2] ?? "").trim();

    let mutates = null;
    const mutatesMatch = optionsArg.match(/\bmutates\s*:\s*(true|false)\b/);
    if (mutatesMatch) {
      mutates = mutatesMatch[1] === "true";
    }

    let payload = null;
    let optional = false;

    const handlerBody = handlerArg.replace(/^async\s+/, "").trim();
    if (handlerBody.startsWith("(")) {
      const { inner: paramsRaw } = readBalanced(handlerBody, 0);
      const params = splitTopLevel(paramsRaw, ",");
      const firstParam = (params[0] ?? "").trim();
      if (!firstParam) {
        payload = "undefined";
      } else {
        const colonIdx = firstParam.indexOf(":");
        if (colonIdx > 0) {
          const head = firstParam.slice(0, colonIdx).trim();
          if (/^_?payload\b/.test(head)) {
            const { type, hadDefault } = stripDefault(firstParam.slice(colonIdx + 1));
            optional = hadDefault || /\bundefined\b/.test(type) || head.endsWith("?");
            payload = normalizeType(type);
          }
        }
      }
    }

    out.push({ name, payload, optional, mutates });
  }
  return out;
}

/** Extract top-level `interface`/`enum`/`type` declarations → Map(name → normalized text). */
export function extractDecls(srcStripped) {
  const decls = new Map();
  const lines = srcStripped.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const m = line.match(
      /^(?:export\s+)?(?:declare\s+)?(?:const\s+)?(interface|enum|type)\s+([A-Za-z0-9_$]+)/,
    );
    if (!m) {
      i++;
      continue;
    }
    const kind = m[1];
    const name = m[2];
    if (kind === "type") {
      const { text, next } = consumeTypeAlias(lines, i);
      if (!decls.has(name)) decls.set(name, normalizeType(text));
      i = next;
    } else {
      const { text, next } = consumeBraced(lines, i);
      if (!decls.has(name)) decls.set(name, normalizeType(text));
      i = next;
    }
  }
  return decls;
}

function consumeBraced(lines, start) {
  let depth = 0;
  let seen = false;
  let text = "";
  let i = start;
  for (; i < lines.length; i++) {
    const l = lines[i];
    text += (text ? "\n" : "") + l;
    for (const ch of l) {
      if (ch === "{") {
        depth++;
        seen = true;
      } else if (ch === "}") {
        depth--;
      }
    }
    if (seen && depth <= 0) {
      i++;
      break;
    }
  }
  return { text, next: i };
}

function consumeTypeAlias(lines, start) {
  let depth = 0;
  let text = "";
  let i = start;
  for (; i < lines.length; i++) {
    const l = lines[i];
    text += (text ? "\n" : "") + l;
    for (const ch of l) {
      if (ch === "{" || ch === "(" || ch === "[") depth++;
      else if (ch === "}" || ch === ")" || ch === "]") depth--;
    }
    const trimmed = l.trim();
    const continues =
      /[=|&,<(+-]$/.test(trimmed) ||
      trimmed.endsWith("=>") ||
      /\b(extends|keyof|typeof)$/.test(trimmed);
    if (depth <= 0 && !continues) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (!/^[|&]/.test(lines[next]?.trim() ?? "")) {
        i++;
        break;
      }
    }
  }
  return { text, next: i };
}

/** Parse an interface body of `'key': Type;` members → Map(key → normalized type). */
function parseMapInterface(srcStripped, interfaceName) {
  const re = new RegExp(`\\binterface\\s+${interfaceName}\\b`);
  const match = re.exec(srcStripped);
  if (!match) return new Map();
  const braceIdx = srcStripped.indexOf("{", match.index);
  if (braceIdx < 0) return new Map();
  const { inner } = readBalanced(srcStripped, braceIdx);
  const members = new Map();

  let depth = 0;
  let start = 0;
  let str = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (str) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === str) str = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      str = ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") depth--;
    else if (ch === ";" && depth === 0) {
      addMember(members, inner.slice(start, i));
      start = i + 1;
    } else if (ch === "\n" && depth === 0) {
      const rest = inner.slice(i + 1).trimStart();
      if (/^['"][^'"]+['"]\s*\??\s*:/.test(rest)) {
        addMember(members, inner.slice(start, i));
        start = i + 1;
      }
    }
  }
  addMember(members, inner.slice(start));
  return members;
}

function addMember(map, raw) {
  const text = raw.trim();
  if (!text) return;
  const m = text.match(/^['"]([^'"]+)['"]\s*\??\s*:\s*([\s\S]+)$/);
  if (!m) return;
  map.set(m[1], normalizeType(m[2]));
}

function extractResultData(returnText) {
  const text = returnText.replace(/;\s*$/, "").trim();
  const marker = "FumettoCommandResult<";
  const at = text.indexOf(marker);
  if (at >= 0) return readBalancedAngle(text, at + marker.length - 1) || null;
  const promise = "Promise<";
  const pAt = text.indexOf(promise);
  if (pAt >= 0) {
    const inner = readBalancedAngle(text, pAt + promise.length - 1);
    return inner ? inner.trim() : null;
  }
  return text || null;
}

function resolveFluentReturns(stripped) {
  const map = new Map();
  const reIface = /interface\s+FumettoAgent([A-Za-z]+)Api\b/g;
  let m;
  while ((m = reIface.exec(stripped))) {
    const domain = m[1].toLowerCase();
    const braceIdx = stripped.indexOf("{", m.index);
    if (braceIdx < 0) continue;
    const { inner } = readBalanced(stripped, braceIdx);
    for (const member of splitTopLevel(inner, ";")) {
      const paren = member.indexOf("(");
      if (paren < 0) continue;
      const name = member.slice(0, paren).trim().split(/\s+/).pop();
      if (!name || !/^[a-z][A-Za-z0-9]*$/.test(name)) continue;
      const { end } = readBalanced(member, paren);
      const colon = member.indexOf(":", end);
      if (colon < 0) continue;
      const data = extractResultData(member.slice(colon + 1));
      if (data) map.set(`${domain}.${name}`, normalizeType(data));
    }
  }
  return map;
}

/** Extract ordered unique `op` literal names from `FumettoComicOperation` declaration text. */
export function extractComicOperations(agenticDts) {
  const stripped = stripComments(agenticDts);
  const decls = extractDecls(stripped);
  const opDecl = decls.get("FumettoComicOperation") ?? "";
  const seen = new Set();
  const ops = [];
  for (const m of opDecl.matchAll(/\bop\s*:\s*['"]([^'"]+)['"]/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      ops.push(m[1]);
    }
  }
  return ops;
}

/** Extract `case '...'` literals from `switch (*.op)` inside `helpers.ts`. */
function extractHelperSwitchOperations(helpersSrc) {
  const stripped = stripComments(helpersSrc);
  const switchRe = /\bswitch\s*\(\s*[A-Za-z0-9_$]+\.op\s*\)\s*\{/g;
  const seen = new Set();
  const ops = [];
  let m;
  while ((m = switchRe.exec(stripped))) {
    const braceIdx = stripped.indexOf("{", m.index);
    if (braceIdx < 0) continue;
    const { inner } = readBalanced(stripped, braceIdx);
    for (const cm of inner.matchAll(/\bcase\s*['"]([^'"]+)['"]\s*:/g)) {
      if (!seen.has(cm[1])) {
        seen.add(cm[1]);
        ops.push(cm[1]);
      }
    }
  }
  return ops;
}

/** Extract string literal arrays like `recommendedFormats: ["a4-portrait", ...]`. */
function extractStringArrayProp(block, propName) {
  const re = new RegExp(`\\b${propName}\\s*:\\s*\\[`);
  const match = re.exec(block);
  if (!match) return [];
  const openBracket = block.indexOf("[", match.index);
  if (openBracket < 0) return [];
  const { inner } = readBalanced(block, openBracket);
  return [...inner.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

/**
 * Extract `recipeCheatsheet` entries from `FUMETTO_LAYOUT_RECIPES` in
 * `src/embed/agentic/recipes.ts`.
 */
export function extractRecipeCheatsheet(recipesSrc) {
  const clean = stripComments(recipesSrc).replace(/\r\n?/g, "\n");
  const declIdx = clean.indexOf("FUMETTO_LAYOUT_RECIPES");
  if (declIdx < 0) return [];
  const eqIdx = clean.indexOf("=", declIdx);
  if (eqIdx < 0) return [];
  const openBracket = clean.indexOf("[", eqIdx);
  if (openBracket < 0) return [];

  const { inner } = readBalanced(clean, openBracket);
  const items = splitTopLevel(inner, ",");
  const out = [];

  for (const item of items) {
    const idMatch = item.match(/\bid\s*:\s*['"]([^'"]+)['"]/);
    if (!idMatch) continue;
    const panelCountMatch = item.match(/\bpanelCount\s*:\s*(\d+)/);
    const panelCount = panelCountMatch ? Number(panelCountMatch[1]) : 0;
    const recommendedFormats = extractStringArrayProp(item, "recommendedFormats");
    const tags = extractStringArrayProp(item, "tags");
    out.push({
      id: idMatch[1],
      panelCount,
      recommendedFormats,
      tags,
    });
  }
  return out;
}

function diffSets(expectedArr, actualArr) {
  const expected = new Set(expectedArr);
  const actual = new Set(actualArr);
  const missing = [...expected].filter((x) => !actual.has(x)).sort();
  const extra = [...actual].filter((x) => !expected.has(x)).sort();
  return { missing, extra, equal: missing.length === 0 && extra.length === 0 };
}

function formatDiff(label, diff) {
  const parts = [];
  if (diff.missing.length) parts.push(`missing=[${diff.missing.join(", ")}]`);
  if (diff.extra.length) parts.push(`extra=[${diff.extra.join(", ")}]`);
  return `${label}: ${parts.join("; ")}`;
}

function extractExplicitCommandUnionLiterals(agenticStripped, typeName) {
  const decls = extractDecls(agenticStripped);
  const decl = decls.get(typeName);
  if (!decl) return null;
  const eqIdx = decl.indexOf("=");
  if (eqIdx < 0) return null;
  const rhs = decl.slice(eqIdx + 1);
  // Only treat as explicit literal union when command string literals appear.
  const literals = [...rhs.matchAll(/['"]([a-z][a-zA-Z0-9]*\.[a-zA-Z0-9]+)['"]/g)].map(
    (m) => m[1],
  );
  return literals.length > 0 ? [...new Set(literals)] : null;
}

/**
 * 3-Way Parity Check:
 *  1. Registered commands in `manifest.commands` === keys of `FumettoCommandPayloadMap`
 *     === keys of `FumettoCommandResultDataMap` === keys of `docs.json.commands`
 *     (and explicit command union literals if declared on `FumettoCommandType`/`FumettoKnownCommandType`).
 *  2. `FumettoComicOperation` `op` literals in `types.d.ts` === `switch (op.op)` cases
 *     in `helpers.ts` === `manifest.comicOperations` (and `manifest.helperTypes.FumettoComicOperation`).
 *  3. `recipeCheatsheet.length > 0`, every command has `doc`, `payload`, `returns`,
 *     and transitive helper/model types & domain counts resolve cleanly.
 */
export function validateManifestParity(manifest, agenticDts, helpersSrc, docsJson) {
  const errors = [];

  if (!manifest || typeof manifest !== "object") {
    throw new Error("Manifest parity failed: manifest must be an object");
  }
  if (manifest.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`expected schemaVersion=${SCHEMA_VERSION}, got ${manifest.schemaVersion}`);
  }

  const commands = Array.isArray(manifest.commands) ? manifest.commands : [];
  if (commands.length === 0) {
    errors.push("manifest.commands is empty");
  }

  const commandNames = commands.map((c) => c.name);
  const uniqueCommandNames = [...new Set(commandNames)];
  if (uniqueCommandNames.length !== commandNames.length) {
    const dupes = commandNames.filter((n, idx) => commandNames.indexOf(n) !== idx);
    errors.push(`duplicate registered commands: [${[...new Set(dupes)].join(", ")}]`);
  }

  const agenticStripped = stripComments(agenticDts ?? "");
  const payloadKeys = [...parseMapInterface(agenticStripped, "FumettoCommandPayloadMap").keys()];
  const resultKeys = [...parseMapInterface(agenticStripped, "FumettoCommandResultDataMap").keys()];

  if (payloadKeys.length === 0) {
    errors.push("FumettoCommandPayloadMap has 0 keys in agentic types");
  } else {
    const payloadDiff = diffSets(payloadKeys, uniqueCommandNames);
    if (!payloadDiff.equal) {
      errors.push(formatDiff("registered commands vs FumettoCommandPayloadMap", payloadDiff));
    }
  }

  if (resultKeys.length === 0) {
    errors.push("FumettoCommandResultDataMap has 0 keys in agentic types");
  } else {
    const resultDiff = diffSets(resultKeys, uniqueCommandNames);
    if (!resultDiff.equal) {
      errors.push(formatDiff("registered commands vs FumettoCommandResultDataMap", resultDiff));
    }
  }

  for (const unionName of ["FumettoKnownCommandType", "FumettoCommandType"]) {
    const literals = extractExplicitCommandUnionLiterals(agenticStripped, unionName);
    if (literals) {
      const unionDiff = diffSets(literals, uniqueCommandNames);
      if (!unionDiff.equal) {
        errors.push(formatDiff(`registered commands vs ${unionName}`, unionDiff));
      }
    }
  }

  if (docsJson !== undefined && docsJson !== null) {
    const docsObj = typeof docsJson === "string" ? JSON.parse(docsJson) : docsJson;
    const docsCommandKeys = Object.keys(docsObj?.commands ?? {});
    const docsDiff = diffSets(uniqueCommandNames, docsCommandKeys);
    if (!docsDiff.equal) {
      errors.push(formatDiff("registered commands vs docs.json.commands", docsDiff));
    }
  }

  const undocumented = commands.filter((c) => !c.doc || typeof c.doc !== "object").map((c) => c.name);
  if (undocumented.length > 0) {
    errors.push(`commands missing docs.json entries: [${undocumented.join(", ")}]`);
  }

  const badTypes = commands
    .filter((c) => typeof c.payload !== "string" || !c.payload || typeof c.returns !== "string" || !c.returns)
    .map((c) => c.name);
  if (badTypes.length > 0) {
    errors.push(`commands missing payload/returns type strings: [${badTypes.join(", ")}]`);
  }

  // Axis 2: FumettoComicOperation parity
  const dtsOps = extractComicOperations(agenticDts ?? "");
  const manifestOps = Array.isArray(manifest.comicOperations) ? manifest.comicOperations : [];
  if (dtsOps.length === 0) {
    errors.push("FumettoComicOperation has 0 `op` literals in agentic types");
  } else {
    const manifestOpsDiff = diffSets(dtsOps, manifestOps);
    if (!manifestOpsDiff.equal) {
      errors.push(formatDiff("manifest.comicOperations vs FumettoComicOperation", manifestOpsDiff));
    }
    const helperOpDecl = manifest.helperTypes?.FumettoComicOperation ?? "";
    const helperOps = [...new Set([...helperOpDecl.matchAll(/\bop\s*:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]))];
    const helperOpsDiff = diffSets(dtsOps, helperOps);
    if (!helperOpsDiff.equal) {
      errors.push(
        formatDiff("manifest.helperTypes.FumettoComicOperation vs FumettoComicOperation", helperOpsDiff),
      );
    }
    if (typeof helpersSrc === "string") {
      const switchOps = extractHelperSwitchOperations(helpersSrc);
      const switchDiff = diffSets(dtsOps, switchOps);
      if (!switchDiff.equal) {
        errors.push(formatDiff("helpers.ts switch(op.op) vs FumettoComicOperation", switchDiff));
      }
    }
  }

  // Axis 3: Recipes, domains, and transitive types
  const recipes = Array.isArray(manifest.recipeCheatsheet) ? manifest.recipeCheatsheet : [];
  if (recipes.length === 0) {
    errors.push("manifest.recipeCheatsheet must be non-empty");
  } else {
    const invalidRecipes = recipes.filter(
      (r) => !r || typeof r.id !== "string" || !r.id || typeof r.panelCount !== "number" || r.panelCount <= 0,
    );
    if (invalidRecipes.length > 0) {
      errors.push(`manifest.recipeCheatsheet contains ${invalidRecipes.length} invalid recipe entry/entries`);
    }
  }

  const domains = Array.isArray(manifest.domains) ? manifest.domains : [];
  const domainSum = domains.reduce((acc, d) => acc + (Number(d.commandCount) || 0), 0);
  if (manifest.commandCount !== commands.length || domainSum !== commands.length) {
    errors.push(
      `commandCount mismatch: manifest.commandCount=${manifest.commandCount}, commands.length=${commands.length}, sum(domains.commandCount)=${domainSum}`,
    );
  }

  if (!manifest.helperTypes || typeof manifest.helperTypes !== "object") {
    errors.push("manifest.helperTypes must be an object");
  }
  if (!manifest.modelTypes || typeof manifest.modelTypes !== "object") {
    errors.push("manifest.modelTypes must be an object");
  }

  if (errors.length > 0) {
    throw new Error(`Agentic manifest parity check failed:\n  - ${errors.join("\n  - ")}`);
  }
}

const ID_RE = /[A-Za-z_$][A-Za-z0-9_$]*/g;

function referencedTypes(text, declIndex) {
  const found = new Set();
  const ids = text.match(ID_RE);
  if (!ids) return found;
  for (const id of ids) {
    if (/^[A-Z]/.test(id) && declIndex.has(id)) found.add(id);
  }
  return found;
}

function inferMutates(name, doc) {
  if (typeof doc?.mutates === "boolean") return doc.mutates;
  const [domain, action] = name.split(".");
  if (domain === "recipes" || domain === "export") return false;
  if (
    action === "get" ||
    action === "list" ||
    action === "status" ||
    action === "validate" ||
    action === "getDocument" ||
    action === "screenshot"
  ) {
    return false;
  }
  return true;
}

export function buildManifest({ generatedAt = new Date().toISOString() } = {}) {
  const agenticTypesPath = resolveFirstExisting(PATHS.agenticTypes);
  if (!agenticTypesPath) {
    throw new Error(
      "Agentic types missing — expected dist/types/embed/agentic/types.d.ts or src/embed/agentic/types.ts",
    );
  }
  if (!existsSync(PATHS.apiSrc)) {
    throw new Error(`Missing ${PATHS.apiSrc}`);
  }
  if (!existsSync(PATHS.docsJson)) {
    throw new Error(`Missing ${PATHS.docsJson}`);
  }

  const pkg = JSON.parse(read(PATHS.pkgJson));
  const apiSrc = read(PATHS.apiSrc);
  const helpersSrc = existsSync(PATHS.helpersSrc) ? read(PATHS.helpersSrc) : undefined;
  const recipesSrc = existsSync(PATHS.recipesSrc) ? read(PATHS.recipesSrc) : "";
  const agenticDts = read(agenticTypesPath);
  const authored = JSON.parse(read(PATHS.docsJson));

  const apiStripped = stripComments(apiSrc);
  const agenticStripped = stripComments(agenticDts);

  const registers = extractRegisters(apiSrc);
  const payloadMap = parseMapInterface(agenticStripped, "FumettoCommandPayloadMap");
  const resultMap = parseMapInterface(agenticStripped, "FumettoCommandResultDataMap");
  const fluentReturns = resolveFluentReturns(agenticStripped);

  const declIndex = new Map();
  const sourceOf = new Map();

  for (const [name, text] of extractDecls(apiStripped)) {
    declIndex.set(name, text);
    sourceOf.set(name, "helper");
  }
  for (const [name, text] of extractDecls(agenticStripped)) {
    declIndex.set(name, text);
    sourceOf.set(name, "helper");
  }
  for (const candidates of PATHS.auxTypes) {
    const p = resolveFirstExisting(candidates);
    if (!p) continue;
    for (const [name, text] of extractDecls(stripComments(read(p)))) {
      if (!declIndex.has(name)) {
        declIndex.set(name, text);
        sourceOf.set(name, "helper");
      }
    }
  }
  for (const candidates of PATHS.modelTypes) {
    const p = resolveFirstExisting(candidates);
    if (!p) continue;
    for (const [name, text] of extractDecls(stripComments(read(p)))) {
      declIndex.set(name, text);
      sourceOf.set(name, "model");
    }
  }

  const commandDocs = authored.commands ?? {};
  const domainDocs = authored.domains ?? {};

  const commands = registers.map((reg) => {
    const doc = commandDocs[reg.name];
    const payload =
      reg.payload && reg.payload !== "undefined"
        ? reg.payload
        : (payloadMap.get(reg.name) ?? reg.payload ?? "unknown");
    const returns = resultMap.get(reg.name) ?? fluentReturns.get(reg.name) ?? "unknown";
    const mutates = reg.mutates !== null ? reg.mutates : inferMutates(reg.name, doc);

    const entry = {
      name: reg.name,
      domain: reg.name.split(".")[0],
      mutates,
      payload,
      returns,
    };
    if (reg.optional) entry.optional = true;
    if (doc) entry.doc = doc;
    return entry;
  });

  // Compute transitive closure of helper & model types referenced by commands
  const visited = new Set();
  const queue = [];
  for (const c of commands) {
    for (const id of referencedTypes(`${c.payload} ${c.returns}`, declIndex)) {
      queue.push(id);
    }
  }
  if (declIndex.has("FumettoComicOperation")) {
    queue.push("FumettoComicOperation");
  }
  while (queue.length > 0) {
    const name = queue.shift();
    if (visited.has(name)) continue;
    visited.add(name);
    for (const id of referencedTypes(declIndex.get(name) ?? "", declIndex)) {
      if (!visited.has(id)) queue.push(id);
    }
  }

  const helperTypes = {};
  const modelTypes = {};
  for (const name of [...visited].sort()) {
    const bucket = sourceOf.get(name) === "model" ? modelTypes : helperTypes;
    bucket[name] = declIndex.get(name);
  }

  const domains = [];
  const domainSeen = new Map();
  for (const c of commands) {
    if (!domainSeen.has(c.domain)) {
      const doc = domainDocs[c.domain];
      const entry = {
        id: c.domain,
        ...(doc?.title ? { title: doc.title } : {}),
        ...(doc?.summary ? { summary: doc.summary } : {}),
        ...(doc?.whenToUse ? { whenToUse: doc.whenToUse } : {}),
        commandCount: 0,
      };
      domainSeen.set(c.domain, entry);
      domains.push(entry);
    }
    domainSeen.get(c.domain).commandCount++;
  }

  const recipeCheatsheet = extractRecipeCheatsheet(recipesSrc);
  const comicOperations = extractComicOperations(agenticDts);

  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    package: pkg.name,
    packageVersion: pkg.version,
    generatedAt,
    summary: authored.summary ?? "",
    commandCount: commands.length,
    designSystem: authored.designSystem ?? {},
    domains,
    commands,
    guides: authored.guides ?? [],
    recipeCheatsheet,
    comicOperations,
    helperTypes,
    modelTypes,
  };

  validateManifestParity(manifest, agenticDts, helpersSrc, authored);

  return manifest;
}

function stripGeneratedAt(manifest) {
  const { generatedAt: _ignored, ...rest } = manifest;
  return rest;
}

function main() {
  const checkMode = process.argv.includes("--check");
  const manifest = buildManifest();

  if (checkMode) {
    if (!existsSync(PATHS.outManifest)) {
      console.error(
        `[generate-agentic-manifest] Missing ${PATHS.outManifest} — run \`bun run agentic:manifest\``,
      );
      process.exit(1);
    }
    const existing = JSON.parse(read(PATHS.outManifest));
    const expectedJson = JSON.stringify(stripGeneratedAt(manifest), null, 2);
    const actualJson = JSON.stringify(stripGeneratedAt(existing), null, 2);
    if (expectedJson !== actualJson) {
      const changedKeys = Object.keys(stripGeneratedAt(manifest)).filter(
        (key) => JSON.stringify(manifest[key]) !== JSON.stringify(existing[key]),
      );
      console.error(
        `[generate-agentic-manifest] dist/embed/agentic-manifest.json is out of date (changed: ${changedKeys.join(", ")}) — run \`bun run agentic:manifest\``,
      );
      process.exit(1);
    }
    console.log(
      `[generate-agentic-manifest] Manifest check ok: ${manifest.commandCount} commands, ` +
        `${manifest.domains.length} domains, ${manifest.recipeCheatsheet.length} recipes, ` +
        `${manifest.comicOperations.length} comic ops`,
    );
    return;
  }

  mkdirSync(dirname(PATHS.outManifest), { recursive: true });
  writeFileSync(PATHS.outManifest, `${JSON.stringify(manifest, null, 2)}\n`);
  const documentedCommands = manifest.commands.filter((c) => c.doc).length;
  console.log(
    `[generate-agentic-manifest] Generated agentic-manifest.json: ${manifest.commandCount} commands ` +
      `(${documentedCommands} documented), ${manifest.domains.length} domains, ` +
      `${manifest.guides.length} guides, ${manifest.recipeCheatsheet.length} recipes, ` +
      `${manifest.comicOperations.length} comic ops, ` +
      `${Object.keys(manifest.helperTypes).length} helper types, ` +
      `${Object.keys(manifest.modelTypes).length} model types.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
