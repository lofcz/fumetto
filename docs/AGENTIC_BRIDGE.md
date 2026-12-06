# Fumetto Agentic Bridge (`v1`)

Fumetto exposes a typed, serialized, atomic command bridge (`FumettoAgentApi`) directly on every `FumettoController` returned by `mountFumetto()`, paired with a machine-readable `fumetto/agentic-manifest.json` verified by 3-way parity checks.

---

## 1. Core Guarantees

- **FIFO Serialized Execution:** All calls to `execute()`, `executeBatch()`, and typed domain helpers (`controller.comic.*`, `controller.panels.*`, etc.) run through a single FIFO `executionQueue` so concurrent agent turns never interleave mutations.
- **Atomic Transactions & Rollback:** `executeBatch(commands, { atomic: true })` and `comic.apply` snapshot document/UI state before execution. If any step fails validation or execution, all prior mutations roll back cleanly and subsequent commands return `BATCH_SKIPPED` / `BATCH_ROLLED_BACK`.
- **Zero-Side-Effect `dryRun`:** Pass `meta: { dryRun: true }` (or `options: { dryRun: true }` on batches) to validate payloads and preview results without mutating the live store or history.
- **1-Based Addressing (Strictly LTR):** Numeric `pageRef` (`1..pages.length`) and `panelRef` (`1..panels.length` in strictly Western left-to-right, top-to-bottom reading order) are **1-based**. Passing `0` or an out-of-range index fails with `OUT_OF_RANGE`. String IDs are also accepted everywhere.
- **Bounded, Base64-Free Reading:** `comic.get` strips `data:` base64 payloads (`hasImage: true`, `imageKind: "data"`, `imageUrl` omitted) and truncates long strings via `textLimit` (default `200`, max `500`) so LLM context stays compact.
- **Zero-Garbled-Diacritics Guardrails:** Validators enforce verified Central European OFL fonts (`Comic Relief`, `Balsamiq Sans`, `Shantell Sans`, `Patrick Hand`, `Bangers`, `Nunito`) and reject banned fonts (`Comic Neue`, `Fredoka`) that drop CS/SK/PL glyphs.

---

## 2. Recommended Agent Workflow

1. **Inspect or Discover Recipes:** Call `comic.get` to inspect the active page, or `recipes.catalog` / `recipes.themes` / `recipes.formats` to discover layout IDs and presets.
2. **Define Characters:** Use `characters.upsert` (or pass `characters` inside `comic.compose`) to lock in character visual traits and palettes before generating illustrations.
3. **Compose Atomically:** Call `comic.compose` to create a complete, QA-validated comic page in one atomic call using one of the 6 teacher composition recipes (`explainer-4`, `story-6`, `history-a4-8`, `wordless-sequence-4`, `coloring-story-4`, `worksheet-fill-6`).
4. **Attach Text-Free Illustrations:** Generate panel illustrations with `containsText: false` and attach them in a single batch via `comic.apply` (`panelImage` ops) or `panels.setImage`.
5. **Refine & Validate:** Run `comic.validate` to catch deterministic QA errors (`textOverflow`, `bubbleOverlap`, `panelOvercrowding`, `fontTooSmall`, `lowContrast`, `bannedFont`, `garbledDiacritics`, `disconnectedTail`, `outOfBounds`), auto-tidy with `bubbles.autoPlace`, and visually inspect with `view.screenshot`.

---

## 3. Command Envelope & Result Contract

```ts
interface FumettoAgentCommand<TPayload = unknown, TType extends FumettoCommandType = FumettoCommandType> {
  id?: string;
  type: TType;
  payload?: TPayload;
  meta?: {
    commit?: boolean;
    dryRun?: boolean;
    source?: "agent" | "host" | "ui";
    label?: string;
    coalesceKey?: string;
  };
}

interface FumettoCommandResult<TData = unknown> {
  ok: boolean;
  commandId?: string;
  type: FumettoCommandType;
  changed: boolean;
  changedPageIds?: string[];
  documentVersion: number;
  snapshotId?: number;
  data?: TData;
  errors?: Array<{ code: string; message: string; path?: string; recoverable?: boolean }>;
  warnings?: Array<{ code: string; message: string; path?: string; recoverable?: boolean }>;
}
```

### Error Codes

`INVALID_PAYLOAD` · `NOT_FOUND` · `OUT_OF_RANGE` · `READ_ONLY` · `UNKNOWN_COMMAND` · `QA_ERROR` · `DESTROYED` · `BATCH_ROLLED_BACK` · `BATCH_SKIPPED` · `INTERNAL_ERROR`

> In host `readOnly` mode, interactive teacher UI edits are blocked while `meta.source: "agent"` / `"host"` mutations remain permitted unless explicitly disabled.

---

## 4. All 11 Command Domains (73 Commands)

| Domain | Commands | Purpose |
| :--- | :--- | :--- |
| **`comic`** (10) | `comic.get`, `comic.apply`, `comic.getDocument`, `comic.setDocument`, `comic.setMeta`, `comic.setStyle`, `comic.setTheme`, `comic.setFormat`, `comic.compose`, `comic.validate` | Bounded read, atomic declarative apply, 1-call recipe composition, style/workflow toggles, deterministic QA. |
| **`pages`** (9) | `pages.list`, `pages.get`, `pages.create`, `pages.update`, `pages.delete`, `pages.duplicate`, `pages.reorder`, `pages.applyRecipe`, `pages.select` | Multi-page lifecycle and BSP layout recipe switching. |
| **`panels`** (11) | `panels.list`, `panels.get`, `panels.update`, `panels.setImage`, `panels.clearImage`, `panels.setFilter`, `panels.split`, `panels.merge`, `panels.setSplitRatio`, `panels.setBleed`, `panels.select` | Panel imagery, captions, XDoG coloring filter, BSP split/merge, ratios, and full-bleed edges. |
| **`bubbles`** (10) | `bubbles.list`, `bubbles.get`, `bubbles.create`, `bubbles.update`, `bubbles.delete`, `bubbles.setText`, `bubbles.setTail`, `bubbles.reorder`, `bubbles.autoPlace`, `bubbles.select` | SVG bubbles (`speech`, `thought`, `shout`, `whisper`, `caption`, `narration`, `sfx`, `blank-fill`), curved tails, and non-overlapping safe-zone placement. |
| **`characters`** (3) | `characters.list`, `characters.upsert`, `characters.delete` | Canonical character sheets for multi-panel visual consistency. |
| **`stickers`** (4) | `stickers.list`, `stickers.create`, `stickers.update`, `stickers.delete` | Vector educational stickers, arrows, stars, and classroom callout badges. |
| **`recipes`** (3) | `recipes.catalog`, `recipes.themes`, `recipes.formats` | Discover 10 BSP layout recipes, 6 educational composition recipes, 6 WCAG-AA themes, and 6 page formats. |
| **`history`** (4) | `history.undo`, `history.redo`, `history.commit`, `history.status` | Step across infinite Immer inverse-patch history and commit checkpoints. |
| **`view`** (8) | `view.setLocale`, `view.goToPage`, `view.nextPage`, `view.previousPage`, `view.setZoom`, `view.setTool`, `view.setReadOnly`, `view.screenshot` | Locale switching (`cs`/`sk`/`en`/`pl`), viewport navigation, and visual QA screenshots. |
| **`playback`** (7) | `playback.open`, `playback.close`, `playback.play`, `playback.pause`, `playback.seek`, `playback.setOptions`, `playback.status` | Control Classroom Drawing Playback, Teacher Discussion Mode, and Spotlight Zoom. |
| **`export`** (4) | `export.json`, `export.svg`, `export.png`, `export.pdf` | Generate canonical JSON, crisp vector SVG, high-DPI PNG, or print-ready PDF. |

---

## 5. High-Level Composition (`comic.compose`)

Create an entire educational comic page with safe-zone non-overlapping bubbles, inward speaker tails, and an immediate QA report in a single atomic call:

```ts
const result = await controller.comic.compose({
  recipeId: "explainer-4",
  title: "Fotosyntéza ve 4 krocích",
  subject: "Přírodopis",
  gradeLevel: "5. ročník",
  locale: "cs",
  format: "a4-portrait",
  themeId: "classroom-clean",
  characters: [
    {
      id: "flora",
      name: "Prof. Flóra",
      description: "Friendly biology teacher with round glasses and a green leaf badge.",
      palette: ["#15803d", "#fef9c3", "#18181b"],
    },
  ],
  panels: [
    {
      caption: "1. Sluneční světlo",
      placeholderPrompt: "Green leaf catching morning sunlight, clean Franco-Belgian line art, no text",
      bubbles: [
        {
          text: "Rostliny si vaří potravu přímo ze slunečního světla!",
          speaker: "Prof. Flóra",
        },
      ],
    },
    {
      caption: "2. Kořeny pijí vodu",
      placeholderPrompt: "Cross-section of damp soil with roots absorbing blue water droplets, no text",
      bubbles: [{ text: "Kořenové vlásky nasávají vodu a minerály z půdy." }],
    },
    {
      caption: "3. Listy přijímají CO₂",
      placeholderPrompt: "Magnified green leaf underside with tiny stomata pores, clean educational art, no text",
      bubbles: [{ text: "Drobné průduchy vpouštějí dovnitř oxid uhličitý." }],
    },
    {
      caption: "4. Glukóza a čerstvý kyslík",
      placeholderPrompt: "Blooming sunflower releasing sparkling bubbles into blue sky, clean art, no text",
      bubbles: [{ text: "Vzniká sladká glukóza pro růst a čerstvý kyslík pro nás!" }],
    },
  ],
  runQa: true,
});

console.log(result.data?.qa); // { ok: true, errorCount: 0, warningCount: 0, issues: [] }
```

### Available Composition Recipes (`ComicRecipeId`)

| Recipe ID | Panels | Default Format | Default Theme | Workflow |
| :--- | :---: | :--- | :--- | :--- |
| `explainer-4` | 4 | `a4-portrait` | `classroom-clean` | Illustrated concept breakdown |
| `story-6` | 6 | `a4-portrait` | `franco-belgian` | Illustrated classroom story |
| `history-a4-8` | 8 | `a4-portrait` | `warm-notebook` | Historical chronicle / timeline |
| `wordless-sequence-4` | 4 | `a4-landscape` | `classroom-clean` | Silent / storytelling sequence |
| `coloring-story-4` | 4 | `a4-portrait` | `coloring-book` | Printable B&W coloring comic |
| `worksheet-fill-6` | 6 | `a4-portrait` | `classroom-clean` | Student fill-in-the-blanks worksheet |

---

## 6. Declarative Batch Edits (`comic.apply`)

`comic.apply` accepts up to 12 operation kinds (`meta`, `style`, `character`, `page`, `layout`, `panelImage`, `panelPatch`, `bubble`, `bubblePatch`, `bubbleDelete`, `sticker`, `clearPage`) and commits them as one atomic undo step:

```ts
await controller.comic.apply({
  operations: [
    { op: "style", patch: { coloringMode: false, borderStyle: "clean" } },
    {
      op: "panelImage",
      pageRef: 1,
      panelRef: 1,
      imageUrl: "https://cdn.example.com/panels/leaf-sun.png",
      altText: "Green leaf catching morning sunlight",
    },
    {
      op: "bubble",
      pageRef: 1,
      panelRef: 1,
      variant: "speech",
      anchor: "top-left",
      text: "Sluneční světlo startuje celou fotosyntézu!",
      speaker: "Prof. Flóra",
    },
  ],
  runQa: true,
});
```

---

## 7. Runtime Introspection & `agentic-manifest.json`

Every mounted controller exposes runtime documentation matching the build-time manifest:

```ts
controller.listCommands();           // All 73 known command types
controller.domains();                // 11 domain summaries
controller.describe("comic.compose");// Detailed params, returns, example & notes
controller.guides();                 // Pedagogy, diacritics & QA design guides
controller.docs();                   // Complete FumettoAgenticDocs payload
```

The static manifest is shipped at `fumetto/agentic-manifest.json` (`dist/embed/agentic-manifest.json`) and checked against `src/embed/agentic/types.ts`, `src/embed/agentic/createAgenticApi.ts`, and `src/embed/agentic/docs.json` via:

```bash
bun run agentic:manifest:check
```
