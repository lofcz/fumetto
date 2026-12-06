#!/usr/bin/env bash
# One-time publish of `fumetto` to npm and GitHub OIDC trusted publisher setup.
# Run in your terminal: bash scripts/bootstrap-publish-and-trust.sh
# npm login and trust may open a browser for your 2FA confirmation.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

DRY_RUN=false
SKIP_BUILD=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --skip-build) SKIP_BUILD=true ;;
    --help|-h)
      echo "Usage: bash scripts/bootstrap-publish-and-trust.sh [--dry-run] [--skip-build]"
      echo "Publish fumetto to npm if missing, then trust lofcz/fumetto release.yml."
      echo "Requires Node, Bun, npm >= 11.15 and an interactive terminal for npm browser/2FA."
      echo "Published versions and matching trust are skipped. --skip-build uses existing build output."
      exit 0
      ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

PKG_INFO="$(node -e '
  const p = require("./package.json");
  if (p.private || !p.name || !p.version) {
    throw new Error("Invalid package.json publish target");
  }
  process.stdout.write(`${p.name}\t${p.version}`);
')"
PKG_NAME="${PKG_INFO%%$'\t'*}"
PKG_VERSION="${PKG_INFO#*$'\t'}"
REPO_SLUG="lofcz/fumetto"
WORKFLOW_FILE="release.yml"

if ! "$DRY_RUN"; then
  if [[ ! -t 0 || ! -t 1 ]]; then
    echo "Run this script in your terminal so you can complete npm browser/2FA prompts." >&2
    exit 1
  fi
  NPM_VERSION="$(npm --version)"
  node -e '
    const [major, minor] = process.argv[1].split(".").map(Number);
    if (!(major > 11 || (major === 11 && minor >= 15))) {
      console.error("npm >= 11.15 required for npm trust. Update npm, then rerun.");
      process.exit(1);
    }
  ' "$NPM_VERSION"
  # Use your interactive npm session rather than a token supplied by the shell.
  unset NPM_TOKEN NODE_AUTH_TOKEN
fi

if ! "$SKIP_BUILD"; then
  echo "+ bun run i18n:build && bun run typecheck && bun run build:embed && bun run pack:verify"
  if ! "$DRY_RUN"; then
    bun run i18n:build
    bun run typecheck
    bun run build:embed
    bun run pack:verify
  fi
elif ! "$DRY_RUN"; then
  echo "+ bun run pack:verify"
  bun run pack:verify
fi

echo "+ npm login --auth-type=web --registry=https://registry.npmjs.org"
if ! "$DRY_RUN"; then
  npm login --auth-type=web --registry=https://registry.npmjs.org
fi

if ! "$DRY_RUN"; then
  TRUST_OUTPUT="$(mktemp)"
  trap 'rm -f "$TRUST_OUTPUT"' EXIT
fi

echo
echo "=== ${PKG_NAME}@${PKG_VERSION} ==="
if "$DRY_RUN"; then
  echo "+ Check npm for ${PKG_NAME}@${PKG_VERSION}; publish only if missing:"
  echo "  npm publish --access public --provenance=false --ignore-scripts --registry=https://registry.npmjs.org"
elif published="$(npm view "${PKG_NAME}@${PKG_VERSION}" version --json --registry=https://registry.npmjs.org 2>&1)"; then
  echo "Already published; skipping publication."
elif [[ "$published" == *E404* ]]; then
  npm publish --access public --provenance=false --ignore-scripts --registry=https://registry.npmjs.org
else
  echo "$published" >&2
  echo "Registry lookup failed; stopping without publishing ${PKG_NAME}." >&2
  exit 1
fi

if ! "$DRY_RUN"; then
  npm trust list "$PKG_NAME" --json --registry=https://registry.npmjs.org | tee "$TRUST_OUTPUT"
  if node - "$TRUST_OUTPUT" "$REPO_SLUG" "$WORKFLOW_FILE" <<'NODE'
const fs = require('node:fs');
const [file, repo, workflow] = process.argv.slice(2);
try {
  const raw = fs.readFileSync(file, 'utf8').trim();
  const configs = raw ? raw.split(/\r?\n\s*\r?\n/).filter(Boolean).flatMap(value => JSON.parse(value)) : [];
  process.exit(configs.some(config => config.type === 'github'
    && config.repository === repo && config.file === workflow
    && !config.environment && config.permissions?.includes('createPackage')) ? 0 : 1);
} catch (error) {
  console.error('Could not inspect npm trust configuration:', error.message);
  process.exit(2);
}
NODE
  then
    echo "Matching trusted publisher already allows publishing; skipping trust creation."
    exit 0
  else
    trust_status=$?
    if [[ "$trust_status" -ne 1 ]]; then exit "$trust_status"; fi
  fi
fi

echo "+ npm trust github ${PKG_NAME} --repo ${REPO_SLUG} --file ${WORKFLOW_FILE} --allow-publish --yes"
if ! "$DRY_RUN"; then
  npm trust github "$PKG_NAME" --repo "$REPO_SLUG" --file "$WORKFLOW_FILE" --allow-publish --yes --registry=https://registry.npmjs.org
fi

echo
if "$DRY_RUN"; then
  echo "Dry run complete. No npm authentication, publication or trust changes made."
else
  echo "Done. ${PKG_NAME}@${PKG_VERSION} is published and trusted for ${REPO_SLUG}/${WORKFLOW_FILE}."
fi
