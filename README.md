# Bubla

**Educational comic strip & page editor for teachers** — Ink UI, BSP split-tree panel layouts, SVG speech bubbles with verified Central European diacritics, client-side coloring-page mode, live ink-drawing classroom playback, and a typed agentic bridge.

- **Live Demo:** [https://lofcz.github.io/bubla/](https://lofcz.github.io/bubla/)
- **npm Package:** [`bubla`](https://www.npmjs.com/package/bubla)
- **License:** MIT

---

## Built for Real Classrooms (Western/European LTR Comics)

Bubla is engineered around Western and Franco-Belgian educational comic conventions with strictly **left-to-right (LTR), top-to-bottom** reading order for grades 1–9 across Czech (`cs`), Slovak (`sk`), Polish (`pl`), and English (`en`):

1. **Illustrated Educational Comics** — 4-, 6-, or 8-panel pages on A4 Portrait/Landscape, US Letter, 16:9 / 4:3 Classroom Projection, or Square Strip formats.
2. **Wordless / Silent Comics** — 1-click toggle (`wordlessMode`) hiding dialogue bubbles for oral storytelling, language speaking prompts, and step-sequencing activities.
3. **Coloring-Page Mode (`komiks k vybarvení`)** — 1-click client-side XDoG line-art filter (`coloringMode`) converting full-color strips into crisp printable black-and-white line art.
4. **Fill-in-the-Blanks Student Worksheets** — Ruled `blank-fill` speech bubbles and generous print margins (`worksheetBlankBubbles`) so students write dialogue or draw endings by hand.

### Zero-Garbled-Diacritics Typography

Panel illustrations stay **text-free** (`containsText: false`). All speech bubbles, thought clouds, shouts, whispers, captions, narration boxes, and SFX are rendered as crisp SVG overlays with empirically verified OFL fonts supporting full Czech, Slovak, Polish, and English diacritics (`č, ř, š, ž, ě, ů, ľ, ť, ď, ň, ó, ł, ś, ć, ź, ż, ą, ę`):

| Role | Bundled OFL Fonts |
| :--- | :--- |
| Dialogue default | **Comic Relief**, **Balsamiq Sans** |
| Expressive / handwritten | **Shantell Sans**, **Patrick Hand** |
| SFX / shouts / titles | **Bangers** |
| Captions / dyslexia-friendly | **Nunito** |

> `Comic Neue` and `Fredoka` are intentionally excluded because they drop Central European diacritics.

---

## Core Capabilities

- **Ink Design System:** High-craft, calm monochrome chrome (`#18181b` ink, `#ffffff` paper, `#f4f4f5` surface, `#e4e4e7` borders) scoped via `@scope (.bubla-embed-root)` so embedding never leaks styles into host applications.
- **BSP Split-Tree Panel Engine:** Drag gutters to resize, slice frames interactively with the Panel Knife (hold `Shift` for angled cuts), toggle full-bleed edges, or switch between 10 Western LTR layout recipes.
- **Interactive SVG Speech Bubbles:** 8 variants (`speech`, `thought`, `shout`, `whisper`, `caption`, `narration`, `sfx`, `blank-fill`), draggable curved speaker tails with bend control, optional `roughjs` hand-drawn ink strokes, and inline text editing.
- **Infinite Undo/Redo:** Zustand 5 + Immer 11 inverse-patch history with drag coalescing, atomic transaction batching (`executeBatch`), and optional IndexedDB draft backup via Dexie.
- **Edge-Tracer Classroom Drawing Playback (Zero Extra AI Calls):** Web Worker XDoG ink isolation + distance-transform stroke widths + centerline tracing + region-aware color wash, paired with **Teacher Discussion Mode** (automatic pre-dialogue pause before revealing bubbles), **Spotlight Panel Zoom**, tangent-following pen cursor, `prefers-reduced-motion` step mode, **WebM video export**, and **Progressive Reveal Slides PDF**.
- **300 DPI Print & Storyboard Export:** Print-ready PDFs (`standard`, `two-up`, `coloring`, `worksheet`) via `@cantoo/pdf-lib`, 300 DPI PNG, resolution-independent SVG, zero-text wireframe blueprints, and portable `.bubla.json`.
- **Typed Agentic Bridge:** 73 serialized, schema-validated commands across 11 domains with atomic transactions, `dryRun`, deterministic QA (`comic.validate`), and a machine-readable `agentic-manifest.json`.

---

## Installation & Package Entrypoints

```bash
npm install bubla
# or
bun add bubla
```

Peer dependencies: `react >= 19.0.0`, `react-dom >= 19.0.0`.

| Export Path | Purpose |
| :--- | :--- |
| `bubla` / `bubla/embed` | `mountBubla(container, options)` + TypeScript definitions (`BublaController`, `BublaMountOptions`, `BublaAgentApi`) |
| `bubla/embed.css` | Scoped Ink UI & bundled `@fontsource` stylesheet (`.bubla-embed-root`) |
| `bubla/model` | DOM-free `BublaDocument` schema, page formats, presets, starter comics, BSP geometry, and serialization |
| `bubla/agentic-manifest.json` | Machine-readable command catalog, design tokens, and recipes for AI hosts |

---

## Quick Start (Embedding)

```ts
import { mountBubla } from "bubla/embed";
import { createStarterDocument } from "bubla/model";
import "bubla/embed.css";

const container = document.getElementById("comic-host")!;
const { controller, destroy } = mountBubla(container, {
  document: createStarterDocument("illustrated-science", "cs"),
  locale: "cs",
  onChange: (doc) => {
    console.log("Comic updated:", doc.title, doc.pages.length);
  },
});

// Toggle 1-click coloring mode or inspect compact summary
await controller.comic.setStyle({ patch: { coloringMode: true } });
const summary = await controller.comic.get({ pageRef: 1 });
console.log(summary.data);

// Tear down cleanly
destroy();
```

See the full guides:

- **[Embedding Guide (`docs/EMBED.md`)](./docs/EMBED.md)** — `mountBubla`, CSS scoping, asset base URLs, locale bridging, media uploads, exports, and host persistence.
- **[Agentic Bridge Guide (`docs/AGENTIC_BRIDGE.md`)](./docs/AGENTIC_BRIDGE.md)** — All 11 command domains, `comic.compose`, `comic.apply`, deterministic QA, 1-based addressing, and `agentic-manifest.json`.

---

## Development

```bash
bun install
bun run dev            # Static demo at http://127.0.0.1:5181
bun run i18n:build     # Regenerate typesafe-i18n dictionaries (en/cs/sk/pl)
bun run typecheck      # Typecheck app & tests
bun run lint           # Run oxlint
bun run test           # Run unit tests (rstest)
bun run build          # Build static GitHub Pages demo (./dist)
bun run build:embed    # Build npm embed library, types, model & agentic manifest
bun run pack:verify    # Verify npm tarball contents, CSS scoping & manifest parity
```

---

## Publishing & npm OIDC Trusted Publishing

Releases are automated via `.github/workflows/release.yml` using **npm OIDC Trusted Publishing** (`id-token: write`, provenance enabled, no long-lived `NPM_TOKEN` secret).

### One-Time Bootstrap (`scripts/bootstrap-publish-and-trust.sh`)

Before the first GitHub Actions release, run the interactive one-time bootstrap script from your local terminal to publish the initial package version (if not yet on npm) and register `lofcz/bubla` (`release.yml`) as a trusted publisher:

```bash
# Preview every step without authenticating or publishing
bash scripts/bootstrap-publish-and-trust.sh --dry-run

# Run interactively (requires npm >= 11.15 and browser/2FA confirmation)
bash scripts/bootstrap-publish-and-trust.sh
```

What the bootstrap script performs:
1. Builds and verifies the embed artifacts and tarball (`i18n:build`, `typecheck`, `build:embed`, `pack:verify`).
2. Authenticates interactively with `npm login --auth-type=web`.
3. Publishes `bubla@<version>` with `--access public --provenance=false` if not already on the registry (skipped automatically if already published).
4. Configures GitHub OIDC trusted publishing via:
   ```bash
   npm trust github bubla --repo lofcz/bubla --file release.yml --allow-publish --yes
   ```

After bootstrap, trigger **Actions → Release and Publish to npm** (`workflow_dispatch`) with `patch`, `minor`, or `major` to bump, verify, pack, publish with provenance, tag, and create a GitHub Release automatically.
