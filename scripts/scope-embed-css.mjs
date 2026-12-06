/**
 * Scopes every non-`@keyframes`, non-`@font-face`, non-`@scope` rule in
 * `dist/embed/fumetto-embed.css` under `:is(.fumetto-embed-root, .fumetto-embed-portal)`
 * (keeping `html` / `body` mapped ONLY to `.fumetto-embed-root`) so embedding
 * Fumetto inside host applications (e.g. sciobot-next) never leaks global styles
 * while portaled popovers, modals, playback overlays, and tooltips on
 * `document.body` receive 100% of Fumetto's scoped CSS.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const defaultCssPath = join(root, "dist/embed/fumetto-embed.css");
export const DEFAULT_ROOT_CLASS = "fumetto-embed-root";
export const DEFAULT_PORTAL_CLASS = "fumetto-embed-portal";

function hasAtRuleAncestor(rule, namePattern) {
  let parent = rule.parent;
  while (parent) {
    if (parent.type === "atrule" && namePattern.test(parent.name)) return true;
    parent = parent.parent;
  }
  return false;
}

function shouldSkipRule(rule) {
  return (
    !rule.selector ||
    hasAtRuleAncestor(rule, /keyframes$/i) ||
    hasAtRuleAncestor(rule, /^font-face$/i) ||
    hasAtRuleAncestor(rule, /^property$/i) ||
    hasAtRuleAncestor(rule, /^scope$/i)
  );
}

function collapseRedundantBodyAfterRoot(selectorNode, rootNode) {
  // Collapse patterns like `html body .foo` or `html > body` that became
  // `.fumetto-embed-root body .foo` after replacing leading `html`.
  const nodes = selectorNode.nodes;
  const idx = nodes.indexOf(rootNode);
  if (idx < 0) return;

  let cursor = idx + 1;
  while (cursor < nodes.length && nodes[cursor].type === "comment") cursor++;
  if (cursor >= nodes.length || nodes[cursor].type !== "combinator") return;
  const comb = nodes[cursor];
  if (comb.value.trim() !== "" && comb.value.trim() !== ">") return;

  let next = cursor + 1;
  while (next < nodes.length && nodes[next].type === "comment") next++;
  if (next < nodes.length && nodes[next].type === "tag" && /^body$/i.test(nodes[next].value)) {
    const bodyNode = nodes[next];
    comb.remove();
    bodyNode.remove();
  }
}

function createScopeNode(rootClass, portalClass) {
  if (!portalClass || portalClass === rootClass) {
    return selectorParser.className({ value: rootClass });
  }
  const scopePseudo = selectorParser.pseudo({ value: ":is" });
  const rootSel = selectorParser.selector();
  rootSel.append(selectorParser.className({ value: rootClass }));
  const portalSel = selectorParser.selector();
  portalSel.append(selectorParser.className({ value: portalClass }));
  scopePseudo.append(rootSel);
  scopePseudo.append(portalSel);
  return scopePseudo;
}

function leadingCompoundIsScoped(selectorNode, allowedClasses) {
  for (const node of selectorNode.nodes) {
    if (node.type === "comment") continue;
    if (node.type === "combinator") break;
    if (node.type === "class" && allowedClasses.has(node.value)) {
      return true;
    }
    if (
      node.type === "pseudo" &&
      (node.value === ":is" || node.value === ":where") &&
      node.nodes &&
      node.nodes.length > 0 &&
      node.nodes.every((innerSel) => leadingCompoundIsScoped(innerSel, allowedClasses))
    ) {
      return true;
    }
  }
  return false;
}

function buildAllowedClasses(rootClass, portalClass) {
  const allowed = new Set([rootClass]);
  if (portalClass) allowed.add(portalClass);
  return allowed;
}

function prefixSelector(
  selector,
  rootClass = DEFAULT_ROOT_CLASS,
  portalClass = DEFAULT_PORTAL_CLASS,
) {
  const allowedClasses = buildAllowedClasses(rootClass, portalClass);
  return selectorParser((selectors) => {
    selectors.each((selectorNode) => {
      if (leadingCompoundIsScoped(selectorNode, allowedClasses)) {
        return;
      }

      const first = selectorNode.nodes.find((node) => node.type !== "comment");
      if (!first) return;

      // CRITICAL: keep `html` / `body` mapped ONLY to `.fumetto-embed-root` so
      // `width: 100%; height: 100%; overflow: hidden;` is never applied to `.fumetto-embed-portal`.
      if (first.type === "tag" && /^(html|body)$/i.test(first.value)) {
        const wasHtml = /^html$/i.test(first.value);
        const rootNode = selectorParser.className({ value: rootClass });
        rootNode.spaces = { ...first.spaces };
        first.replaceWith(rootNode);
        if (wasHtml) collapseRedundantBodyAfterRoot(selectorNode, rootNode);
        return;
      }

      const scopeNode = createScopeNode(rootClass, portalClass);

      if (first.type === "pseudo" && first.value === ":root") {
        scopeNode.spaces = { ...first.spaces };
        first.replaceWith(scopeNode);
        return;
      }

      selectorNode.prepend(selectorParser.combinator({ value: " " }));
      selectorNode.prepend(scopeNode);
    });
  }).processSync(selector);
}

export function scopeEmbedCss(
  css,
  rootClass = DEFAULT_ROOT_CLASS,
  from = defaultCssPath,
  portalClass = DEFAULT_PORTAL_CLASS,
) {
  const ast = postcss.parse(css, { from });
  // Defense-in-depth: remove any leaked Sass `@use` / `@forward` directives
  ast.walkAtRules(/^(?:use|forward)$/i, (atRule) => {
    atRule.remove();
  });
  ast.walkRules((rule) => {
    if (shouldSkipRule(rule)) return;
    rule.selector = prefixSelector(rule.selector, rootClass, portalClass);
  });
  return ast.toString();
}

/**
 * Returns any selector outside `@keyframes` / `@font-face` / `@scope` that
 * does NOT have `.rootClass`, `.portalClass`, or `:is(.rootClass, .portalClass)`
 * in its leading compound selector.
 */
export function findUnscopedGlobalSelectors(
  css,
  rootClass = DEFAULT_ROOT_CLASS,
  from = defaultCssPath,
  portalClass = DEFAULT_PORTAL_CLASS,
) {
  const allowedClasses = buildAllowedClasses(rootClass, portalClass);
  const offenders = [];
  const ast = postcss.parse(css, { from });
  ast.walkRules((rule) => {
    if (shouldSkipRule(rule)) return;
    selectorParser((selectors) => {
      selectors.each((selectorNode) => {
        const first = selectorNode.nodes.find((node) => node.type !== "comment");
        if (!first) return;
        if (!leadingCompoundIsScoped(selectorNode, allowedClasses)) {
          offenders.push(selectorNode.toString().trim());
        }
      });
    }).processSync(rule.selector);
  });
  return offenders;
}

const LOCAL_FS_PATH_RE = /(?:\/(?:run\/media|home|Users|var\/folders)\/|[A-Za-z]:\\)/;

/**
 * Detects leaked Sass `@use` / `@forward` at-rules or local filesystem paths in emitted CSS.
 */
export function findForbiddenCssDirectives(css, from = defaultCssPath) {
  const offenders = [];
  const ast = postcss.parse(css, { from });
  ast.walkAtRules(/^(?:use|forward)$/i, (atRule) => {
    offenders.push(`@${atRule.name} ${atRule.params}`.trim());
  });
  const pathMatch = css.match(LOCAL_FS_PATH_RE);
  if (pathMatch) {
    offenders.push(`local filesystem path (${pathMatch[0]})`);
  }
  return offenders;
}

export function scopeEmbedCssFile(
  cssPath = defaultCssPath,
  rootClass = DEFAULT_ROOT_CLASS,
  portalClass = DEFAULT_PORTAL_CLASS,
) {
  if (!existsSync(cssPath)) {
    throw new Error(
      `dist/embed/fumetto-embed.css missing — run \`rsbuild build --config rsbuild.config.embed.ts\` first`,
    );
  }
  const css = readFileSync(cssPath, "utf8");
  const scoped = scopeEmbedCss(css, rootClass, cssPath, portalClass);
  writeFileSync(cssPath, scoped);
}

function main() {
  scopeEmbedCssFile(defaultCssPath, DEFAULT_ROOT_CLASS, DEFAULT_PORTAL_CLASS);
  console.log(
    `[scope-embed-css] Scoped embed CSS selectors to :is(.${DEFAULT_ROOT_CLASS}, .${DEFAULT_PORTAL_CLASS})`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
