# Embedding Fumetto (`fumetto/embed`)

This guide explains how to embed the Fumetto comic editor inside a host web application (such as a learning platform, CMS, or teacher authoring studio) with zero CSS leakage and full programmatic control.

---

## 1. Installation & Imports

```bash
npm install fumetto
# or
bun add fumetto
```

Import the embed mount function, its scoped stylesheet, and (optionally) the DOM-free model helpers:

```ts
import {
  mountFumetto,
  type FumettoController,
  type FumettoMountOptions,
  type FumettoMountResult,
} from "fumetto/embed";
import { createBlankDocument, createStarterDocument } from "fumetto/model";
import "fumetto/embed.css";
```

> **Peer dependencies:** `react >= 19.0.0` and `react-dom >= 19.0.0` are externalized from `fumetto-embed.js` so the embedded editor shares the host's React runtime cleanly.

---

## 2. `mountFumetto(container, options)`

Mounts an isolated Fumetto editor instance inside `container` (wrapped in `.fumetto-embed-root`) and returns a `FumettoMountResult`:

```ts
const mount = mountFumetto(hostElement, {
  document: initialDocument,
  locale: "cs",
  readOnly: false,
  showTopBar: true,
  onChangeDebounceMs: 400,
  onChange: (nextDoc) => saveToBackend(nextDoc),
  onReady: (controller) => registerController(controller),
  onMediaUpload: async (file, ctx) => uploadPanelImage(file, ctx?.panelId),
});

const { controller, destroy } = mount;
```

### `FumettoMountOptions`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `document` | `FumettoDocument` | Blank A4 comic | Initial canonical Western/European LTR comic document (`version: 1`). |
| `locale` | `"en" \| "cs" \| "sk" \| "pl"` | `"en"` | Initial UI locale. All four dictionaries load synchronously with zero flicker. |
| `readOnly` | `boolean` | `false` | Locks direct UI editing for student presentation/viewing while host & agent commands remain callable. |
| `onChange` | `(doc: FumettoDocument) => void` | `undefined` | Debounced notification fired after user or agent edits. Suppressed when the host calls `controller.setDocument()`. |
| `onChangeDebounceMs` | `number` | `400` | Debounce window in milliseconds for `onChange`. |
| `onReady` | `(controller: FumettoController) => void` | `undefined` | Invoked once the mounted editor and imperative controller are ready. |
| `onMediaUpload` | `(file: File, ctx?: { panelId?: string; pageId?: string }) => Promise<string> \| string` | `undefined` | Custom upload handler when teachers drop or pick an illustration file for a panel or character sheet. Return a hosted URL or data URL. |
| `showTopBar` | `boolean` | `true` | Toggle the embedded top Ink toolbar when the host provides its own header chrome. |
| `className` | `string` | `undefined` | Extra CSS class appended to `.fumetto-embed-root`. |
| `assetBaseUrl` | `string` | `undefined` | Optional base URL if the host serves bundled `@fontsource` WOFF2 font files from a custom static path. |
| `enableKeyboardShortcuts` | `boolean` | `true` | Enable stage keyboard shortcuts (`Cmd/Ctrl+Z`, tool hotkeys, delete) scoped to the editor. |
| `portalContainer` | `HTMLElement \| null` | `.fumetto-embed-portal` | Override container for modals, export dialogs, and popovers. |

---

## 3. `FumettoController` Imperative API

`FumettoController` extends `FumettoAgentApi` (see [`docs/AGENTIC_BRIDGE.md`](./AGENTIC_BRIDGE.md)), adding direct host lifecycle, rendering, and export helpers:

```ts
interface FumettoController extends FumettoAgentApi {
  getDocument(): FumettoDocument;
  setDocument(document: FumettoDocument): void;
  setLocale(locale: FumettoLocale): void;
  setReadOnly(readOnly: boolean): void;
  isReadOnly(): boolean;
  renderPageImage(
    pageRef?: string | number,
    options?: FumettoRenderPageImageOptions,
  ): Promise<FumettoPageImageResult>;
  renderPagePng(
    pageRef?: string | number,
    options?: FumettoRenderPageImageOptions,
  ): Promise<FumettoPageImageResult>;
  exportPdf(options?: ExportPdfOptions): Promise<ExportPdfResult>;
  exportWireframe(
    pageRef?: string | number,
    options?: ExportWireframeOptions,
  ): Promise<ExportWireframeResult>;
  openPlayback(pageRef?: string | number): Promise<void>;
  destroy(): void;
}
```

### Host Persistence Without Echo Loops

`controller.setDocument(doc)` suppresses the `onChange` callback for that host update, preventing persistence feedback loops when hydrating saved drafts or applying realtime updates:

```ts
// Hydrate from database without triggering onChange
controller.setDocument(savedComic);

// Snapshot current document on demand
const latest = controller.getDocument();
```

### Offscreen Page Capture & Print Export

```ts
// Capture page 1 as PNG (for thumbnails or AI visual QA)
const capture = await controller.renderPagePng(1, {
  scale: 2,
  mimeType: "image/png",
});

// Export a 300 DPI printable coloring-book PDF
const coloringPdf = await controller.exportPdf({
  mode: "coloring",
  dpi: 300,
});

// Export a zero-text layout wireframe blueprint
const wireframe = await controller.exportWireframe(1, {
  showReadingOrder: true,
});
```

### Live Classroom Drawing Playback

```ts
// Launch Classroom Drawing Playback on page 1
await controller.openPlayback(1);

// Or drive playback programmatically via the agentic API
await controller.playback.setOptions({
  options: {
    teacherDiscussionMode: true,
    spotlightZoom: true,
    showPenCursor: true,
  },
});
await controller.playback.play();
```

---

## 4. Scoped CSS & Font Asset Bundling

`dist/embed/fumetto-embed.css` is processed by `scripts/merge-embed-css.mjs` and `scripts/scope-embed-css.mjs`:

- All reset rules, CSS custom properties (`--fumetto-ink`, `--fumetto-paper`, `--fumetto-surface`, `--fumetto-border`, etc.), and component styles are scoped under `.fumetto-embed-root`.
- Global selectors (`html`, `body`, `:root`, unscoped `*`) are stripped/rewritten and verified during `bun run pack:verify` so host Tailwind/Bootstrap/custom stylesheets are never disturbed.
- Bundled `@fontsource` fonts (`Comic Relief`, `Balsamiq Sans`, `Shantell Sans`, `Patrick Hand`, `Bangers`, `Nunito`) are emitted to `dist/embed/fonts/`. If your bundler serves `fumetto/embed.css` from a custom public directory (for example `/fumetto-assets/`), rebase relative `./fonts/...` URLs in the CSS or copy `dist/embed/fonts/` alongside the served CSS file.

### Layout Sizing Requirements

Give the host container an explicit height (`height: 100%`, `min-height: 640px`, or a flex item with `min-height: 0`). Fumetto fills `100%` of its host container and manages its own internal scroll areas and modals:

```tsx
<div
  ref={hostRef}
  style={{ width: "100%", height: "100%", minHeight: 640, position: "relative" }}
/>
```

---

## 5. React Host Example

```tsx
import { useEffect, useRef } from "react";
import { mountFumetto, type FumettoController } from "fumetto/embed";
import type { FumettoDocument, FumettoLocale } from "fumetto/model";
import "fumetto/embed.css";

interface Props {
  initialDocument: FumettoDocument;
  locale: FumettoLocale;
  readOnly?: boolean;
  onSave: (doc: FumettoDocument) => void;
}

export function ComicHost({ initialDocument, locale, readOnly = false, onSave }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<FumettoController | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const { controller, destroy } = mountFumetto(el, {
      document: initialDocument,
      locale,
      readOnly,
      onChange: onSave,
    });
    controllerRef.current = controller;

    return () => {
      controllerRef.current = null;
      destroy();
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.setLocale(locale);
  }, [locale]);

  useEffect(() => {
    controllerRef.current?.setReadOnly(readOnly);
  }, [readOnly]);

  return <div ref={containerRef} style={{ width: "100%", height: "100%", minHeight: 640 }} />;
}
```

---

## 6. Clean Teardown

Always invoke `destroy()` (or `unmount()`) when removing the host element. Teardown deterministically:
- cancels pending debounced `onChange` timers,
- unsubscribes all store and bridge listeners,
- rejects subsequent queued commands with `DESTROYED`, and
- unmounts the isolated React root and portal node.
