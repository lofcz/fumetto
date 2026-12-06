import type { FumettoAiPageInsertConfig } from "@/configs/aiPageInsert";
import type { ExportPdfOptions, ExportPdfResult } from "@/export/exportPdf";
import type {
  ExportWireframeOptions,
  ExportWireframeResult,
} from "@/export/exportWireframe";
import type {
  FumettoDocument,
  FumettoLocale,
  PanelMediaState,
  PanelMediaStatus,
} from "@/types/comic";
import type { FumettoAgentApi, FumettoPageRef } from "./agentic/types";

export type { PanelMediaState, PanelMediaStatus };

export interface FumettoMediaUploadContext {
  panelId?: string;
  pageId?: string;
}

export type FumettoMediaUploadHandler = (
  file: File,
  context?: FumettoMediaUploadContext,
) => Promise<string> | string;

export interface FumettoRenderPageImageOptions {
  /** Output resolution multiplier (default 2, clamped 0.5..4). Takes precedence over `dpi`. */
  scale?: number;
  /** Target DPI (e.g. 150 or 300) when `scale` is omitted. */
  dpi?: number;
  /** Output raster MIME type. Default: `"image/png"`. */
  mimeType?: "image/png" | "image/webp" | "image/jpeg";
  /** Encoder quality in [0..1] for JPEG/WebP. Default: 0.92. */
  quality?: number;
  /** Force printable B&W XDoG coloring-book line art. */
  coloringMode?: boolean;
  /** Hide dialogue bubbles and captions for silent / storytelling comics. */
  wordlessMode?: boolean;
  /** Empty non-SFX bubbles into ruled write-in boxes for student worksheets. */
  worksheetBlankBubbles?: boolean;
  /** Convenience inverse of `wordlessMode`: `false` hides bubbles/captions. */
  includeBubbles?: boolean;
  /** Include 3 mm print bleed margin + crop marks. */
  includeBleed?: boolean;
  /** Draw subtle LTR panel reading-order badges (#1, #2, ...). */
  showPanelOrder?: boolean;
  /** Render dashed teacher/student placeholder prompts on panels without images. */
  showPlaceholders?: boolean;
  /** Prefer `@zumer/snapdom` capture of the live stage when no style overrides conflict. */
  preferSnapdom?: boolean;
}

export interface FumettoPageImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  mimeType: string;
  pageId: string;
}

export interface FumettoExportTabs {
  pdf?: boolean;
  png?: boolean;
  svg?: boolean;
  json?: boolean;
}

export interface FumettoMountOptions {
  /** Initial canonical Western/European LTR comic document (`FumettoDocument` v1). */
  document?: FumettoDocument;
  /** Initial editor UI locale (`"en" | "cs" | "sk" | "pl"`). */
  locale?: FumettoLocale;
  /** View-only mode: blocks direct teacher UI edits while host/agent commands remain available. */
  readOnly?: boolean;
  /** Debounced (400ms default) document change callback; suppressed for host `setDocument` calls. */
  onChange?: (document: FumettoDocument) => void;
  /** Fired once the embedded editor and imperative controller are ready. */
  onReady?: (controller: FumettoController) => void;
  /** Optional host media upload handler invoked when a user drops or picks an image file. */
  onMediaUpload?: FumettoMediaUploadHandler;
  /** Show or hide the embedded top toolbar (default: `true`). */
  showTopBar?: boolean;
  /** Show or hide the locale switcher dropdown in the top bar (default: `false` in embed). */
  showLocaleSwitcher?: boolean;
  /** Show or hide built-in standalone demo examples in the file menu (default: `false` in embed). */
  showExamples?: boolean;
  /** Show or hide the File / Examples menu button in the top bar (default: `false` in embed). */
  showFileMenu?: boolean;
  /** Show or hide the Export button in the top bar (default: `true`). */
  showExportButton?: boolean;
  /** Controls which export formats are shown in the Export modal (default: `{ pdf: true, png: true, svg: true, json: false }` in embed). */
  exportTabs?: FumettoExportTabs;
  /** Optional extra CSS class name appended to `.fumetto-embed-root`. */
  className?: string;
  /** Optional host-configured static asset base URL (CSS / fonts). */
  assetBaseUrl?: string;
  /** Debounce interval in ms for `onChange` notifications (default: `400`). */
  onChangeDebounceMs?: number;
  /** Enable scoped stage keyboard shortcuts inside the embed (default: `true`). */
  enableKeyboardShortcuts?: boolean;
  /** Optional portal container override for modals/popovers (defaults to `.fumetto-embed-portal`). */
  portalContainer?: HTMLElement | null;
  /** Optional host configuration for AI page insertion controls at page rail gaps (OFF by default). */
  aiPageInsert?: FumettoAiPageInsertConfig | null;
}

export interface FumettoController extends FumettoAgentApi {
  /** Returns a detached clone of the current live `FumettoDocument`. */
  getDocument(): FumettoDocument;
  /** Replaces the live document from the host with echo suppression (does not fire `onChange`). */
  setDocument(document: FumettoDocument): void;
  /** Updates editor UI locale across `useUiStore` and `TypesafeI18n`. */
  setLocale(locale: FumettoLocale): void;
  /** Toggles read-only UI mode. */
  setReadOnly(readOnly: boolean): void;
  /** Returns whether the editor is currently in read-only mode. */
  isReadOnly(): boolean;
  /** Configures or disables AI page insertion controls at page rail gaps. */
  setAiPageInsert(config?: FumettoAiPageInsertConfig | null): void;
  /** Renders a page (default: active page) to PNG/WebP/JPEG Blob + data URL. */
  renderPageImage(
    pageRef?: FumettoPageRef,
    options?: FumettoRenderPageImageOptions,
  ): Promise<FumettoPageImageResult>;
  /** Convenience alias for `renderPageImage` used by visual QA capture bridges. */
  renderPagePng(
    pageRef?: FumettoPageRef,
    options?: FumettoRenderPageImageOptions,
  ): Promise<FumettoPageImageResult>;
  /** Exports the current comic document as a print-ready PDF (`standard`, `two-up`, `coloring`, `worksheet`). */
  exportPdf(options?: ExportPdfOptions): Promise<ExportPdfResult>;
  /** Exports a page's BSP panel layout as a zero-text high-contrast PNG wireframe blueprint. */
  exportWireframe(
    pageRef?: FumettoPageRef,
    options?: ExportWireframeOptions,
  ): Promise<ExportWireframeResult>;
  /** Opens Classroom Drawing Playback modal for the target page (default: active page). */
  openPlayback(pageRef?: FumettoPageRef): Promise<void>;
  /** Destroys the controller, cancels pending timers, unsubscribes listeners, and unmounts the embed. */
  destroy(): void;
}

export interface FumettoMountResult {
  /** Imperative controller extending `FumettoAgentApi`. */
  controller: FumettoController;
  /** Deterministically unmounts the React root, clears timers, and tears down controller subscriptions. */
  destroy: () => void;
  /** Alias for `destroy()`. */
  unmount: () => void;
}
