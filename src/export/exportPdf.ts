import { PDFDocument, rgb } from "@cantoo/pdf-lib";
import { PAGE_DPI } from "@/model/pageFormats";
import type { FumettoDocument, ComicPage, PageFormatId } from "@/types/comic";
import {
  buildExportFilename,
  exportPagePng,
  type ExportStyleOverrides,
} from "./exportImage";

export type PdfExportMode = "standard" | "two-up" | "coloring" | "worksheet";

export interface PdfPageSizePt {
  readonly width: number;
  readonly height: number;
}

export interface PdfExportProgress {
  current: number;
  total: number;
  phase: "rendering" | "assembling" | "done";
  percent: number;
}

export interface ExportPdfOptions extends ExportStyleOverrides {
  /**
   * Print layout / pedagogical workflow mode:
   * - `"standard"`: exact page dimensions matching `doc.format`.
   * - `"two-up"`: 2 pages side-by-side on A4 Landscape (`841.89 × 595.28 pt`) for school copiers.
   * - `"coloring"`: forces crisp B&W XDoG coloring-book line art across all pages.
   * - `"worksheet"`: empties non-SFX dialogue bubbles into ruled student write-in boxes.
   */
  mode?: PdfExportMode;
  /** Optional 0-based page indices to include. Defaults to all pages in `doc.pages`. */
  pageIndices?: number[];
  /** Raster resolution in DPI before embedding into PDF (default: 200; e.g. 150 or 300). */
  dpi?: number;
  /** Explicit render scale multiplier (overrides `dpi` when set). */
  scale?: number;
  /** Optional progress callback fired after each page render and PDF assembly. */
  onProgress?: (progress: PdfExportProgress) => void;
  /** Optional custom PNG renderer hook (used for headless testing or custom capture). */
  renderPagePngBytes?: (
    page: ComicPage,
    doc: FumettoDocument,
    overrides: ExportStyleOverrides & { scale: number },
  ) => Promise<Uint8Array>;
}

export interface ExportPdfResult {
  bytes: Uint8Array;
  blob: Blob;
  dataUrl: string;
  pageCount: number;
  filename: string;
  mode: PdfExportMode;
  /** Panel IDs whose external images were skipped because CORS blocked pixel access. */
  skippedImagePanelIds?: string[];
  /** Non-fatal export warnings (e.g. CORS-blocked external panel images). */
  warnings?: string[];
}

const MM_TO_PT = 72 / 25.4;
const PRINT_BLEED_PT = 3 * MM_TO_PT;
const DEFAULT_PDF_DPI = 200;

/**
 * Exact PDF point dimensions (`1 inch = 72 pt`) for every Fumetto page format.
 */
export const PDF_PAGE_SIZES_PT: Readonly<Record<PageFormatId, PdfPageSizePt>> =
  Object.freeze({
    "a4-portrait": Object.freeze({ width: 595.28, height: 841.89 }),
    "a4-landscape": Object.freeze({ width: 841.89, height: 595.28 }),
    "letter-portrait": Object.freeze({ width: 612, height: 792 }),
    "classroom-16x9": Object.freeze({ width: 960, height: 540 }),
    "classroom-4x3": Object.freeze({ width: 768, height: 576 }),
    "square-strip": Object.freeze({ width: 595.28, height: 595.28 }),
  });

export function getPdfPageSizePt(format: PageFormatId): PdfPageSizePt {
  return PDF_PAGE_SIZES_PT[format] ?? PDF_PAGE_SIZES_PT["a4-portrait"];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = "";
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(""));
}

async function defaultRenderPagePngBytes(
  page: ComicPage,
  doc: FumettoDocument,
  overrides: ExportStyleOverrides & { scale: number },
  collector?: { skippedImagePanelIds: string[]; warnings: string[] },
): Promise<Uint8Array> {
  const rendered = await exportPagePng(page, doc, {
    ...overrides,
    mimeType: "image/png",
  });
  if (collector) {
    if (rendered.skippedImagePanelIds?.length) {
      collector.skippedImagePanelIds.push(...rendered.skippedImagePanelIds);
    }
    if (rendered.warnings?.length) {
      collector.warnings.push(...rendered.warnings);
    }
  }
  const arrayBuffer = await rendered.blob.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

function resolveModeSuffix(mode: PdfExportMode): string | undefined {
  switch (mode) {
    case "two-up":
      return "2up";
    case "coloring":
      return "coloring";
    case "worksheet":
      return "worksheet";
    default:
      return undefined;
  }
}

/**
 * Exports a `FumettoDocument` (all pages or selected `pageIndices`) into an exact-dimension
 * multi-page printable PDF using `@cantoo/pdf-lib`.
 */
export async function exportComicPdf(
  doc: FumettoDocument,
  opts?: ExportPdfOptions,
): Promise<ExportPdfResult> {
  const mode: PdfExportMode = opts?.mode ?? "standard";
  const selectedPages: ComicPage[] =
    opts?.pageIndices && opts.pageIndices.length > 0
      ? opts.pageIndices
          .map((index) => doc.pages[index])
          .filter((page): page is ComicPage => Boolean(page))
      : doc.pages;

  if (selectedPages.length === 0) {
    throw new Error("Cannot export PDF: no valid pages selected");
  }

  const effectiveScale =
    typeof opts?.scale === "number" && Number.isFinite(opts.scale)
      ? clamp(opts.scale, 0.75, 4)
      : clamp((opts?.dpi ?? DEFAULT_PDF_DPI) / PAGE_DPI, 0.75, 4);

  const includeBleed = mode !== "two-up" && Boolean(opts?.includeBleed);
  const resolvedWordlessMode =
    mode === "worksheet" &&
    opts?.wordlessMode === undefined &&
    opts?.includeBubbles === undefined
      ? false
      : opts?.wordlessMode;
  const styleOverrides: ExportStyleOverrides & { scale: number } = {
    scale: effectiveScale,
    coloringMode: mode === "coloring" ? true : opts?.coloringMode,
    wordlessMode: resolvedWordlessMode,
    worksheetBlankBubbles:
      mode === "worksheet" ? true : opts?.worksheetBlankBubbles,
    includeBubbles: opts?.includeBubbles,
    includeBleed,
    showPanelOrder: opts?.showPanelOrder,
    showPlaceholders: opts?.showPlaceholders,
    coloringSensitivity: opts?.coloringSensitivity,
    backgroundColor: opts?.backgroundColor,
  };

  const warningCollector = {
    skippedImagePanelIds: [] as string[],
    warnings: [] as string[],
  };
  const renderPng =
    opts?.renderPagePngBytes ??
    ((page: ComicPage, document: FumettoDocument, overrides: ExportStyleOverrides & { scale: number }) =>
      defaultRenderPagePngBytes(page, document, overrides, warningCollector));
  const total = selectedPages.length;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(doc.title || "Untitled Comic");
  pdfDoc.setCreator("Fumetto Educational Comic Editor");
  pdfDoc.setProducer("Fumetto (@cantoo/pdf-lib)");
  if (doc.subject) {
    pdfDoc.setSubject(doc.subject);
  }
  pdfDoc.setCreationDate(new Date());

  // 1. Render all selected comic pages to high-DPI PNG bytes
  const pngBuffers: Uint8Array[] = [];
  for (let i = 0; i < total; i++) {
    opts?.onProgress?.({
      current: i,
      total,
      phase: "rendering",
      percent: Math.round((i / total) * 80),
    });
    const pngBytes = await renderPng(selectedPages[i], doc, styleOverrides);
    pngBuffers.push(pngBytes);
  }

  opts?.onProgress?.({
    current: total,
    total,
    phase: "assembling",
    percent: 88,
  });

  // 2. Embed rendered PNGs onto exact-dimension PDF pages
  if (mode === "two-up") {
    const sheetSize = PDF_PAGE_SIZES_PT["a4-landscape"]; // 841.89 x 595.28 pt
    const outerMarginPt = 18;
    const centerGapPt = 18;
    const slotW = (sheetSize.width - outerMarginPt * 2 - centerGapPt) / 2;
    const slotH = sheetSize.height - outerMarginPt * 2;

    for (let i = 0; i < pngBuffers.length; i += 2) {
      const pdfPage = pdfDoc.addPage([sheetSize.width, sheetSize.height]);

      // Subtle dashed center fold / cut guide for classroom handouts
      const centerX = sheetSize.width / 2;
      const dashLen = 5;
      const gapLen = 5;
      for (
        let y = outerMarginPt;
        y < sheetSize.height - outerMarginPt;
        y += dashLen + gapLen
      ) {
        pdfPage.drawLine({
          start: { x: centerX, y },
          end: {
            x: centerX,
            y: Math.min(y + dashLen, sheetSize.height - outerMarginPt),
          },
          thickness: 0.5,
          color: rgb(0.76, 0.76, 0.79),
        });
      }

      const slots = [
        { png: pngBuffers[i], slotX: outerMarginPt },
        {
          png: pngBuffers[i + 1],
          slotX: outerMarginPt + slotW + centerGapPt,
        },
      ];

      for (const slot of slots) {
        if (!slot.png) continue;
        const embedded = await pdfDoc.embedPng(slot.png);
        const fitScale = Math.min(
          slotW / Math.max(1, embedded.width),
          slotH / Math.max(1, embedded.height),
        );
        const drawW = embedded.width * fitScale;
        const drawH = embedded.height * fitScale;
        const drawX = slot.slotX + (slotW - drawW) / 2;
        const drawY = outerMarginPt + (slotH - drawH) / 2;

        pdfPage.drawImage(embedded, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
        });
      }
    }
  } else {
    const baseSize = getPdfPageSizePt(doc.format);
    const bleedOffset = includeBleed ? PRINT_BLEED_PT : 0;
    const pageWidth = baseSize.width + bleedOffset * 2;
    const pageHeight = baseSize.height + bleedOffset * 2;

    for (const pngBytes of pngBuffers) {
      const embedded = await pdfDoc.embedPng(pngBytes);
      const pdfPage = pdfDoc.addPage([pageWidth, pageHeight]);
      pdfPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pageWidth,
        height: pageHeight,
      });
    }
  }

  const bytes = await pdfDoc.save();
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const blob = new Blob([blobBytes], { type: "application/pdf" });
  const dataUrl = `data:application/pdf;base64,${uint8ArrayToBase64(bytes)}`;
  const filename = buildExportFilename(doc.title, "pdf", resolveModeSuffix(mode));

  opts?.onProgress?.({
    current: total,
    total,
    phase: "done",
    percent: 100,
  });

  return {
    bytes,
    blob,
    dataUrl,
    pageCount: pdfDoc.getPageCount(),
    filename,
    mode,
    ...(warningCollector.skippedImagePanelIds.length > 0
      ? { skippedImagePanelIds: warningCollector.skippedImagePanelIds }
      : {}),
    ...(warningCollector.warnings.length > 0
      ? { warnings: warningCollector.warnings }
      : {}),
  };
}

/**
 * Convenience helper to export a single comic page as a 1-page PDF.
 */
export async function exportPagePdf(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: Omit<ExportPdfOptions, "pageIndices">,
): Promise<ExportPdfResult> {
  const index = doc.pages.findIndex((candidate) => candidate.id === page.id);
  if (index >= 0) {
    return exportComicPdf(doc, {
      ...opts,
      pageIndices: [index],
    });
  }
  return exportComicPdf(
    {
      ...doc,
      pages: [page],
    },
    opts,
  );
}
