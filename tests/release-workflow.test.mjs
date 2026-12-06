import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  findForbiddenCssDirectives,
  findUnscopedGlobalSelectors,
  scopeEmbedCss,
} from "../scripts/scope-embed-css.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const releaseWorkflowPath = join(root, ".github/workflows/release.yml");
const deployWorkflowPath = join(root, ".github/workflows/deploy.yml");
const bootstrapScriptPath = join(root, "scripts/bootstrap-publish-and-trust.sh");
const packageJsonPath = join(root, "package.json");

const releaseWorkflow = readFileSync(releaseWorkflowPath, "utf8");
const deployWorkflow = readFileSync(deployWorkflowPath, "utf8");
const bootstrapScript = readFileSync(bootstrapScriptPath, "utf8");
const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));

/**
 * Strip YAML full-line and inline comments so active workflow keys can be checked cleanly.
 */
function stripYamlComments(source) {
  return source
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

describe("OIDC npm release workflow regression checks", () => {
  it("grants id-token: write permission for npm OIDC trusted publishing", () => {
    const activeYaml = stripYamlComments(releaseWorkflow);
    assert.match(activeYaml, /^\s*id-token:\s*write\s*$/m);
  });

  it("publishes with --provenance enabled", () => {
    const activeYaml = stripYamlComments(releaseWorkflow);
    assert.match(activeYaml, /--provenance\b/);
    assert.equal(pkg.publishConfig?.access, "public");
    assert.equal(pkg.publishConfig?.provenance, true);
  });

  it("enforces npm >= 11.5.1 before publishing via OIDC", () => {
    assert.match(releaseWorkflow, /npm >= 11\.5\.1/);
    assert.match(releaseWorkflow, /major === 11 && \(minor > 5 \|\| \(minor === 5 && patch >= 1\)\)/);
  });

  it("runs verify-embed-pack.mjs against the packed tarball prior to publish", () => {
    const activeYaml = stripYamlComments(releaseWorkflow);
    const verifyIdx = activeYaml.indexOf("verify-embed-pack.mjs");
    const publishIdx = activeYaml.indexOf(" publish ");
    assert.notEqual(verifyIdx, -1, "release.yml must invoke verify-embed-pack.mjs");
    assert.notEqual(publishIdx, -1, "release.yml must publish the verified tarball");
    assert.ok(
      verifyIdx < publishIdx,
      "verify-embed-pack.mjs must run before npm publish",
    );
  });

  it("forbids NODE_AUTH_TOKEN, secrets.NPM_TOKEN, and setup-node registry-url:", () => {
    assert.doesNotMatch(
      releaseWorkflow,
      /\bNODE_AUTH_TOKEN\b/,
      "release.yml must not reference NODE_AUTH_TOKEN (breaks OIDC trusted publishing)",
    );
    assert.doesNotMatch(
      releaseWorkflow,
      /secrets\.NPM_TOKEN\b/,
      "release.yml must not reference secrets.NPM_TOKEN (use OIDC trusted publishing)",
    );
    assert.doesNotMatch(
      releaseWorkflow,
      /registry-url:/,
      "release.yml must not set registry-url: on setup-node (writes empty _authToken and breaks OIDC)",
    );
  });

  it("guards main branch, runs lint, and pushes release commit/tag before npm publish (P1 #9, P2 #17)", () => {
    const activeYaml = stripYamlComments(releaseWorkflow);
    assert.match(
      activeYaml,
      /github\.ref\s*==\s*'refs\/heads\/main'/,
      "release.yml must restrict releases to refs/heads/main",
    );
    assert.match(activeYaml, /git push --dry-run/, "release.yml must dry-run git push before release");
    assert.match(activeYaml, /bun run lint/, "release.yml must run lint before release");
    const pushIdx = activeYaml.indexOf("git push --follow-tags");
    const publishIdx = activeYaml.indexOf(" publish ");
    assert.notEqual(pushIdx, -1, "release.yml must push release commit and tag");
    assert.notEqual(publishIdx, -1, "release.yml must publish to npm");
    assert.ok(
      pushIdx < publishIdx,
      "git push --follow-tags must succeed before npm publish so npm never outruns git",
    );
  });
});

describe("deploy.yml and CSS scoping verification checks (P2 #12, #17)", () => {
  it("deploy.yml configures Node 22 and checks demo CSS URLs/directives", () => {
    const activeYaml = stripYamlComments(deployWorkflow);
    assert.match(activeYaml, /uses:\s*actions\/setup-node@v4/);
    assert.match(activeYaml, /node-version:\s*"22"/);
    assert.match(activeYaml, /Missing demo CSS asset/);
  });

  it("scope-embed-css rejects unscoped non-html selectors and strips/flags leaked Sass @use", () => {
    const leakyCss = `
      @use "/run/media/dev/fumetto/src/assets/styles/variables.scss" as *;
      html, body { width: 100%; height: 100%; overflow: hidden; }
      * { box-sizing: border-box; }
      button { color: red; }
      .ring { outline: 1px solid blue; }
      body .fumetto-embed-root { margin: 0; }
      :is(body, .fumetto-embed-root) .bad { color: purple; }
      .fumetto-embed-root .ok { color: green; }
      .fumetto-embed-portal > * { pointer-events: auto; }
      :is(.fumetto-embed-root, .fumetto-embed-portal) .popover { z-index: 5000; }
    `;
    const unscoped = findUnscopedGlobalSelectors(leakyCss);
    assert.ok(unscoped.includes("*"), "must flag bare * selector");
    assert.ok(unscoped.includes("button"), "must flag bare button selector");
    assert.ok(unscoped.includes(".ring"), "must flag bare .ring selector");
    assert.ok(unscoped.includes("body .fumetto-embed-root"), "must flag non-leading .fumetto-embed-root");
    assert.ok(
      unscoped.includes(":is(body, .fumetto-embed-root) .bad"),
      "must reject :is() containing an unscoped selector",
    );
    assert.ok(!unscoped.includes(".fumetto-embed-root .ok"), "must allow properly scoped root selectors");
    assert.ok(!unscoped.includes(".fumetto-embed-portal > *"), "must allow properly scoped portal selectors");
    assert.ok(
      !unscoped.includes(":is(.fumetto-embed-root, .fumetto-embed-portal) .popover"),
      "must allow :is(.fumetto-embed-root, .fumetto-embed-portal) selectors",
    );

    const forbidden = findForbiddenCssDirectives(leakyCss);
    assert.ok(forbidden.length >= 2, "must detect leaked @use and local machine path");

    const scoped = scopeEmbedCss(leakyCss);
    assert.deepEqual(findUnscopedGlobalSelectors(scoped), []);
    assert.deepEqual(findForbiddenCssDirectives(scoped), []);
    assert.match(
      scoped,
      /:is\(\.fumetto-embed-root,\s*\.fumetto-embed-portal\)\s+button\b/,
      "must scope component rules to both embed root and embed portal",
    );
    assert.match(
      scoped,
      /\.fumetto-embed-root,\s*\.fumetto-embed-root\s*\{\s*width:\s*100%;\s*height:\s*100%;\s*overflow:\s*hidden;\s*\}/,
      "must map html, body ONLY to .fumetto-embed-root (never .fumetto-embed-portal)",
    );
  });
});

describe("bootstrap-publish-and-trust.sh regression checks", () => {
  it("uses --provenance=false for the first local publish and configures npm trust github fumetto", () => {
    assert.equal(pkg.name, "fumetto");
    assert.match(
      bootstrapScript,
      /npm publish\b[^\n]*--provenance=false/,
      "First local publish must pass --provenance=false (OIDC provenance is only available in GitHub Actions)",
    );
    assert.match(
      bootstrapScript,
      /REPO_SLUG="lofcz\/fumetto"/,
      "Bootstrap script must target lofcz/fumetto repository",
    );
    assert.match(
      bootstrapScript,
      /WORKFLOW_FILE="release\.yml"/,
      "Bootstrap script must trust release.yml workflow",
    );
    assert.match(
      bootstrapScript,
      /npm trust github\s+"\$PKG_NAME"\s+--repo\s+"\$REPO_SLUG"\s+--file\s+"\$WORKFLOW_FILE"/,
      "Bootstrap script must invoke npm trust github for fumetto",
    );

    // Dry-run execution verifies the concrete resolved command lines without network or TTY
    const dryRunOutput = execFileSync(
      "bash",
      [bootstrapScriptPath, "--dry-run", "--skip-build"],
      { cwd: root, encoding: "utf8" },
    );
    assert.match(
      dryRunOutput,
      /npm publish --access public --provenance=false --ignore-scripts/,
      "Dry-run output must show local publish with --provenance=false --ignore-scripts",
    );
    assert.match(
      bootstrapScript,
      /elif ! "\$DRY_RUN"; then[\s\S]*bun run pack:verify/,
      "Bootstrap script must still run pack:verify when --skip-build is passed",
    );
    assert.match(
      dryRunOutput,
      /npm trust github fumetto --repo lofcz\/fumetto --file release\.yml --allow-publish --yes/,
      "Dry-run output must show npm trust github fumetto",
    );
  });
});
