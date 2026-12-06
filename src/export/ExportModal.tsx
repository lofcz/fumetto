import { Download } from "lucide-react";
import { memo, useCallback, useId, useMemo, useState } from "react";
import {
  InkModal,
  JobProgressOverlay,
  type JobProgressLabels,
} from "@/components/ui";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { serializeDocument } from "@/model/serialization";
import type { FumettoDocument, FumettoLocale } from "@/types/comic";
import {
  buildExportFilename,
  exportPagePng,
  exportPageSvg,
  triggerBrowserDownload,
} from "./exportImage";
import { exportComicPdf } from "./exportPdf";
import styles from "./ExportModal.module.scss";

export type ExportFormatId =
  | "pdf"
  | "pdf-standard"
  | "pdf-two-up"
  | "pdf-coloring"
  | "pdf-worksheet"
  | "png"
  | "svg"
  | "wireframe"
  | "json";

export interface ExportCompletedEvent {
  format: ExportFormatId;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ExportTabsVisibility {
  pdf?: boolean;
  png?: boolean;
  svg?: boolean;
  json?: boolean;
}

export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  document: FumettoDocument;
  /** 0-based active page index for single-page exports. Defaults to 0. */
  activePageIndex?: number;
  /** Optional live stage DOM element for SnapDOM capture when applicable. */
  stageElement?: Element | null;
  /** Initial format hint (kept for backwards API compatibility). */
  defaultFormat?: ExportFormatId;
  /** Controls which export format cards are displayed (all `true` by default). */
  exportTabs?: ExportTabsVisibility;
  /** Optional callback fired after download is triggered. */
  onExportComplete?: (event: ExportCompletedEvent) => void;
  className?: string;
}

interface ExportDialogCopy {
  title: string;
  subtitle: string;
  pageCount: (count: number) => string;
  currentPageMeta: (index: number, total: number) => string;
  exporting: string;
  preparing: string;
  writing: string;
  pageProgress: (params: { current: number; total: number }) => string;
  pdfTitle: string;
  pdfDesc: string;
  pdfButton: string;
  pngTitle: string;
  pngDesc: string;
  pngButton: string;
  svgTitle: string;
  svgDesc: string;
  svgButton: string;
  jsonTitle: string;
  jsonDesc: string;
  jsonButton: string;
}

const EXPORT_COPY: Record<FumettoLocale, ExportDialogCopy> = {
  en: {
    title: "Export",
    subtitle: "Download this comic.",
    pageCount: (count) => (count === 1 ? "1 page" : `${count} pages`),
    currentPageMeta: (index, total) =>
      total <= 1 ? "1 page" : `Page ${index + 1} of ${total}`,
    exporting: "Exporting…",
    preparing: "Preparing…",
    writing: "Writing file…",
    pageProgress: ({ current, total }) => `Page ${current} of ${total}`,
    pdfTitle: "PDF",
    pdfDesc: "Print-ready pages preserving your current comic view.",
    pdfButton: "Download PDF",
    pngTitle: "PNG",
    pngDesc: "Crisp high-resolution image of the current page.",
    pngButton: "Download PNG",
    svgTitle: "SVG",
    svgDesc: "Scalable vector artwork with clean speech bubbles.",
    svgButton: "Download SVG",
    jsonTitle: "JSON",
    jsonDesc: "Complete comic model for backup or re-import.",
    jsonButton: "Download JSON",
  },
  cs: {
    title: "Export",
    subtitle: "Stáhněte tento komiks.",
    pageCount: (count) =>
      count === 1
        ? "1 strana"
        : count >= 2 && count <= 4
          ? `${count} strany`
          : `${count} stran`,
    currentPageMeta: (index, total) =>
      total <= 1 ? "1 strana" : `Strana ${index + 1} z ${total}`,
    exporting: "Probíhá export…",
    preparing: "Připravujeme export…",
    writing: "Zapisujeme soubor…",
    pageProgress: ({ current, total }) => `Strana ${current} z ${total}`,
    pdfTitle: "PDF",
    pdfDesc: "Stránky připravené k tisku v aktuální podobě komiksu.",
    pdfButton: "Stáhnout PDF",
    pngTitle: "PNG",
    pngDesc: "Ostrý obrázek aktuální stránky ve vysokém rozlišení.",
    pngButton: "Stáhnout PNG",
    svgTitle: "SVG",
    svgDesc: "Vektorová grafika s ostrými bublinami a panely.",
    svgButton: "Stáhnout SVG",
    jsonTitle: "JSON",
    jsonDesc: "Kompletní model komiksu pro zálohu nebo opětovný import.",
    jsonButton: "Stáhnout JSON",
  },
  sk: {
    title: "Export",
    subtitle: "Stiahnite tento komiks.",
    pageCount: (count) =>
      count === 1
        ? "1 strana"
        : count >= 2 && count <= 4
          ? `${count} strany`
          : `${count} strán`,
    currentPageMeta: (index, total) =>
      total <= 1 ? "1 strana" : `Strana ${index + 1} z ${total}`,
    exporting: "Prebieha export…",
    preparing: "Pripravujeme export…",
    writing: "Zapisujeme súbor…",
    pageProgress: ({ current, total }) => `Strana ${current} z ${total}`,
    pdfTitle: "PDF",
    pdfDesc: "Strany pripravené na tlač v aktuálnej podobe komiksu.",
    pdfButton: "Stiahnuť PDF",
    pngTitle: "PNG",
    pngDesc: "Ostrý obrázok aktuálnej strany vo vysokom rozlíšení.",
    pngButton: "Stiahnuť PNG",
    svgTitle: "SVG",
    svgDesc: "Vektorová grafika s ostrými bublinami a panelmi.",
    svgButton: "Stiahnuť SVG",
    jsonTitle: "JSON",
    jsonDesc: "Kompletný model komiksu na zálohu alebo opätovný import.",
    jsonButton: "Stiahnuť JSON",
  },
  pl: {
    title: "Eksport",
    subtitle: "Pobierz ten komiks.",
    pageCount: (count) =>
      count === 1
        ? "1 strona"
        : count % 10 >= 2 &&
            count % 10 <= 4 &&
            (count % 100 < 12 || count % 100 > 14)
          ? `${count} strony`
          : `${count} stron`,
    currentPageMeta: (index, total) =>
      total <= 1 ? "1 strona" : `Strona ${index + 1} z ${total}`,
    exporting: "Trwa eksport…",
    preparing: "Przygotowywanie eksportu…",
    writing: "Zapisywanie pliku…",
    pageProgress: ({ current, total }) => `Strona ${current} z ${total}`,
    pdfTitle: "PDF",
    pdfDesc: "Strony gotowe do druku w aktualnym widoku komiksu.",
    pdfButton: "Pobierz PDF",
    pngTitle: "PNG",
    pngDesc: "Wyraźny obraz bieżącej strony w wysokiej rozdzielczości.",
    pngButton: "Pobierz PNG",
    svgTitle: "SVG",
    svgDesc: "Skalowalna grafika wektorowa z czystymi dymkami.",
    svgButton: "Pobierz SVG",
    jsonTitle: "JSON",
    jsonDesc: "Pełny model komiksu do kopii zapasowej lub importu.",
    jsonButton: "Pobierz JSON",
  },
};

function getExtensionForFormat(format: ExportFormatId): string {
  switch (format) {
    case "pdf":
    case "pdf-standard":
    case "pdf-two-up":
    case "pdf-coloring":
    case "pdf-worksheet":
      return ".pdf";
    case "png":
    case "wireframe":
      return ".png";
    case "svg":
      return ".svg";
    case "json":
      return ".fumetto.json";
  }
}

/**
 * Rewrites a filename's extension cleanly when switching export formats.
 */
export function rewriteFilenameForFormat(
  filename: string,
  nextFormat: ExportFormatId,
): string {
  const trimmed = filename.trim();
  if (!trimmed) return trimmed;
  const nextExt = getExtensionForFormat(nextFormat);
  const stripped = trimmed.replace(/\.(?:fumetto\.json|pdf|png|svg|json)$/i, "");
  const base = stripped.length > 0 ? stripped : "fumetto-comic";
  return `${base}${nextExt}`;
}

const yieldPaint = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

export const ExportModal = memo((props: ExportModalProps) => {
  const {
    open,
    onClose,
    document: doc,
    activePageIndex = 0,
    stageElement = null,
    exportTabs,
    onExportComplete,
    className,
  } = props;

  const showPdf = exportTabs?.pdf ?? true;
  const showPng = exportTabs?.png ?? true;
  const showSvg = exportTabs?.svg ?? true;
  const showJson = exportTabs?.json ?? true;

  const i18n = useI18nContext();
  const locale: FumettoLocale =
    (i18n?.locale as FumettoLocale | undefined) ?? doc.locale ?? "en";
  const LL = i18n?.LL?.export ? i18n.LL : getLL(locale);
  const copy = EXPORT_COPY[locale] ?? EXPORT_COPY.en;
  const titleId = useId();

  const safePageIndex = Math.max(
    0,
    Math.min(activePageIndex, Math.max(0, doc.pages.length - 1)),
  );
  const activePage = doc.pages[safePageIndex] ?? doc.pages[0];

  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportPage, setExportPage] = useState(0);
  const [exportPageTotal, setExportPageTotal] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const pageCountLabel = copy.pageCount(doc.pages.length);
  const currentPageLabel = copy.currentPageMeta(safePageIndex, doc.pages.length);

  const progressLabels = useMemo<JobProgressLabels>(
    () => ({
      running: copy.exporting,
      preparing: copy.preparing,
      finishing: copy.writing,
      pageProgress: copy.pageProgress,
    }),
    [copy],
  );

  const downloadPdf = useCallback(async () => {
    if (exporting || doc.pages.length === 0) return;
    setExporting(true);
    setErrorMessage(null);
    setExportProgress(0.06);
    setExportPage(0);
    setExportPageTotal(doc.pages.length);
    await yieldPaint();

    try {
      const pdfResult = await exportComicPdf(doc, {
        mode: "standard",
        dpi: 200,
        onProgress: (progress) => {
          setExportProgress(Math.max(0.08, progress.percent / 100));
          if (progress.phase === "rendering") {
            setExportPage(Math.min(progress.total, progress.current + 1));
          } else {
            setExportPage(progress.total + 1);
          }
          setExportPageTotal(progress.total);
        },
      });
      const filename = buildExportFilename(doc.title, "pdf");
      setExportProgress(1);
      triggerBrowserDownload(pdfResult.blob, filename);
      onExportComplete?.({
        format: "pdf-standard",
        filename,
        mimeType: "application/pdf",
        sizeBytes: pdfResult.blob.size,
      });
      onClose();
    } catch {
      setErrorMessage(LL.export.exportError());
      setExportProgress(0);
    } finally {
      setExporting(false);
    }
  }, [exporting, doc, onExportComplete, onClose, LL]);

  const downloadPng = useCallback(async () => {
    if (exporting || !activePage) return;
    setExporting(true);
    setErrorMessage(null);
    setExportProgress(0.15);
    setExportPage(1);
    setExportPageTotal(1);
    await yieldPaint();

    try {
      setExportProgress(0.45);
      const pngResult = await exportPagePng(activePage, doc, {
        dpi: 300,
        stageElement,
      });
      setExportPage(2);
      setExportProgress(0.95);
      const filename = buildExportFilename(doc.title, "png");
      triggerBrowserDownload(pngResult.blob, filename);
      setExportProgress(1);
      onExportComplete?.({
        format: "png",
        filename,
        mimeType: pngResult.mimeType,
        sizeBytes: pngResult.blob.size,
      });
      onClose();
    } catch {
      setErrorMessage(LL.export.exportError());
      setExportProgress(0);
    } finally {
      setExporting(false);
    }
  }, [exporting, activePage, doc, stageElement, onExportComplete, onClose, LL]);

  const downloadSvg = useCallback(async () => {
    if (exporting || !activePage) return;
    setExporting(true);
    setErrorMessage(null);
    setExportProgress(0.2);
    setExportPage(1);
    setExportPageTotal(1);
    await yieldPaint();

    try {
      setExportProgress(0.5);
      const svgResult = await exportPageSvg(activePage, doc);
      const svgBlob =
        svgResult.blob ??
        new Blob([svgResult.svg], { type: "image/svg+xml;charset=utf-8" });
      setExportPage(2);
      setExportProgress(0.95);
      const filename = buildExportFilename(doc.title, "svg");
      triggerBrowserDownload(svgBlob, filename);
      setExportProgress(1);
      onExportComplete?.({
        format: "svg",
        filename,
        mimeType: "image/svg+xml",
        sizeBytes: svgBlob.size,
      });
      onClose();
    } catch {
      setErrorMessage(LL.export.exportError());
      setExportProgress(0);
    } finally {
      setExporting(false);
    }
  }, [exporting, activePage, doc, onExportComplete, onClose, LL]);

  const downloadJson = useCallback(() => {
    if (exporting) return;
    setErrorMessage(null);
    try {
      const serialized = serializeDocument(doc, { pretty: true });
      const blob = new Blob([serialized], {
        type: "application/json;charset=utf-8",
      });
      const filename = buildExportFilename(doc.title, "fumetto.json");
      triggerBrowserDownload(blob, filename);
      onExportComplete?.({
        format: "json",
        filename,
        mimeType: "application/json",
        sizeBytes: blob.size,
      });
      onClose();
    } catch {
      setErrorMessage(LL.export.exportError());
    }
  }, [exporting, doc, onExportComplete, onClose, LL]);

  return (
    <>
      <InkModal
        visible={open}
        width={540}
        closeButton={!exporting}
        closeOnClickMask={!exporting}
        closeOnEsc={!exporting}
        ariaLabelledBy={titleId}
        onUpdateVisible={(nextVisible) => {
          if (!nextVisible && !exporting) {
            setErrorMessage(null);
            onClose();
          }
        }}
      >
        <div
          className={[styles["export-dialog"], className ?? ""]
            .filter(Boolean)
            .join(" ")}
        >
          <div className={styles.intro}>
            <div className={styles.title} id={titleId}>
              {copy.title}
            </div>
            <div className={styles.subtitle}>{copy.subtitle}</div>
          </div>

          <div className={styles.formats}>
            {showPdf ? (
              <article
                className={[
                  styles["format-card"],
                  exporting ? styles.busy : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => void downloadPdf()}
              >
                <div className={styles.glyph} aria-hidden="true">
                  PDF
                </div>
                <div className={styles.body}>
                  <div className={styles.name}>{copy.pdfTitle}</div>
                  <div className={styles.desc}>{copy.pdfDesc}</div>
                  <div className={styles.meta}>{pageCountLabel}</div>
                </div>
                <div
                  className={styles.btns}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.export}`}
                    data-export-format="pdf"
                    disabled={exporting}
                    onClick={() => void downloadPdf()}
                  >
                    <Download size={14} strokeWidth={2} />
                    <span>{copy.pdfButton}</span>
                  </button>
                </div>
              </article>
            ) : null}

            {showPng ? (
              <article
                className={[
                  styles["format-card"],
                  exporting ? styles.busy : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => void downloadPng()}
              >
                <div className={styles.glyph} aria-hidden="true">
                  PNG
                </div>
                <div className={styles.body}>
                  <div className={styles.name}>{copy.pngTitle}</div>
                  <div className={styles.desc}>{copy.pngDesc}</div>
                  <div className={styles.meta}>{currentPageLabel}</div>
                </div>
                <div
                  className={styles.btns}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.export}`}
                    data-export-format="png"
                    disabled={exporting}
                    onClick={() => void downloadPng()}
                  >
                    <Download size={14} strokeWidth={2} />
                    <span>{copy.pngButton}</span>
                  </button>
                </div>
              </article>
            ) : null}

            {showSvg ? (
              <article
                className={[
                  styles["format-card"],
                  exporting ? styles.busy : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => void downloadSvg()}
              >
                <div className={styles.glyph} aria-hidden="true">
                  SVG
                </div>
                <div className={styles.body}>
                  <div className={styles.name}>{copy.svgTitle}</div>
                  <div className={styles.desc}>{copy.svgDesc}</div>
                  <div className={styles.meta}>{currentPageLabel}</div>
                </div>
                <div
                  className={styles.btns}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.export}`}
                    data-export-format="svg"
                    disabled={exporting}
                    onClick={() => void downloadSvg()}
                  >
                    <Download size={14} strokeWidth={2} />
                    <span>{copy.svgButton}</span>
                  </button>
                </div>
              </article>
            ) : null}

            {showJson ? (
              <article
                className={[
                  styles["format-card"],
                  exporting ? styles.busy : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => downloadJson()}
              >
                <div
                  className={`${styles.glyph} ${styles["glyph-json"]}`}
                  aria-hidden="true"
                >
                  {"{ }"}
                </div>
                <div className={styles.body}>
                  <div className={styles.name}>{copy.jsonTitle}</div>
                  <div className={styles.desc}>{copy.jsonDesc}</div>
                  <div className={styles.meta}>{pageCountLabel}</div>
                </div>
                <div
                  className={styles.btns}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.export}`}
                    data-export-format="json"
                    disabled={exporting}
                    onClick={downloadJson}
                  >
                    <Download size={14} strokeWidth={2} />
                    <span>{copy.jsonButton}</span>
                  </button>
                </div>
              </article>
            ) : null}
          </div>

          {errorMessage ? (
            <div className={styles.error} role="alert">
              {errorMessage}
            </div>
          ) : null}
        </div>
      </InkModal>

      <JobProgressOverlay
        loading={exporting}
        progress={exportProgress}
        current={exportPage}
        total={exportPageTotal}
        labels={progressLabels}
      />
    </>
  );
});

ExportModal.displayName = "ExportModal";

export default ExportModal;
