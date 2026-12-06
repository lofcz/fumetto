/**
 * Scopes every non-`@keyframes`, non-`@font-face`, non-`@scope` rule in
 * `dist/embed/fumetto-embed.css` under `.fumetto-embed-root` so embedding Fumetto
 * inside host applications (e.g. sciobot-next) never leaks global styles.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const defaultCssPath = join(root, "dist/embed/fumetto-embed.css");
export const DEFAULT_ROOT_CLASS = "fumetto-embed-root";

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

function leadingCompoundHasRoot(selectorNode, rootClass) {
  for (const node of selectorNode.nodes) {
    if (node.type === "comment") continue;
    if (node.type === "combinator") break;
    if (node.type === "class" && node.value === rootClass) {
      return true;
    }
  }
  return false;
}

function prefixSelector(selector, rootClass = DEFAULT_ROOT_CLASS) {
  return selectorParser((selectors) => {
    selectors.each((selectorNode) => {
      if (leadingCompoundHasRoot(selectorNode, rootClass)) {
        return;
      }

      const first = selectorNode.nodes.find((node) => node.type !== "comment");
      if (!first) return;

      const rootNode = selectorParser.className({ value: rootClass });

      if (first.type === "tag" && /^(html|body)$/i.test(first.value)) {
        const wasHtml = /^html$/i.test(first.value);
        rootNode.spaces = { ...first.spaces };
        first.replaceWith(rootNode);
        if (wasHtml) collapseRedundantBodyAfterRoot(selectorNode, rootNode);
        return;
      }

      if (first.type === "pseudo" && first.value === ":root") {
        rootNode.spaces = { ...first.spaces };
        first.replaceWith(rootNode);
        return;
      }

      selectorNode.prepend(selectorParser.combinator({ value: " " }));
      selectorNode.prepend(rootNode);
    });
  }).processSync(selector);
}

export function scopeEmbedCss(css, rootClass = DEFAULT_ROOT_CLASS, from = defaultCssPath) {
  const ast = postcss.parse(css, { from });
  // Defense-in-depth: remove any leaked Sass `@use` / `@forward` directives
  ast.walkAtRules(/^(?:use|forward)$/i, (atRule) => {
    atRule.remove();
  });
  ast.walkRules((rule) => {
    if (shouldSkipRule(rule)) return;
    rule.selector = prefixSelector(rule.selector, rootClass);
  });
  return ast.toString();
}

/**
 * Returns any selector outside `@keyframes` / `@font-face` / `@scope` that
 * does NOT have `.rootClass` in its leading compound selector.
 */
export function findUnscopedGlobalSelectors(css, rootClass = DEFAULT_ROOT_CLASS, from = defaultCssPath) {
  const offenders = [];
  const ast = postcss.parse(css, { from });
  ast.walkRules((rule) => {
    if (shouldSkipRule(rule)) return;
    selectorParser((selectors) => {
      selectors.each((selectorNode) => {
        const first = selectorNode.nodes.find((node) => node.type !== "comment");
        if (!first) return;
        if (!leadingCompoundHasRoot(selectorNode, rootClass)) {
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

export function scopeEmbedCssFile(cssPath = defaultCssPath, rootClass = DEFAULT_ROOT_CLASS) {
  if (!existsSync(cssPath)) {
    throw new Error(
      `dist/embed/fumetto-embed.css missing — run \`rsbuild build --config rsbuild.config.embed.ts\` first`,
    );
  }
  const css = readFileSync(cssPath, "utf8");
  const scoped = scopeEmbedCss(css, rootClass, cssPath);
  writeFileSync(cssPath, scoped);
}

function main() {
  scopeEmbedCssFile(defaultCssPath, DEFAULT_ROOT_CLASS);
  console.log(`[scope-embed-css] Scoped embed CSS selectors to .${DEFAULT_ROOT_CLASS}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
