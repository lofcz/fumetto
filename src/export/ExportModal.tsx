import {
  AlertCircle,
  BookOpen,
  Braces,
  Check,
  ClipboardList,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Palette,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { getComicTheme } from "@/configs/themes";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { serializeDocument } from "@/model/serialization";
import type { BublaDocument } from "@/types/comic";
import {
  buildExportFilename,
  exportPagePng,
  exportPageSvg,
  triggerBrowserDownload,
} from "./exportImage";
import { exportComicPdf, type PdfExportMode } from "./exportPdf";
import { exportWireframeBlob } from "./exportWireframe";

export type ExportFormatId =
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

export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  document: BublaDocument;
  /** 0-based active page index for single-page exports. Defaults to 0. */
  activePageIndex?: number;
  /** Optional live stage DOM element for SnapDOM capture when applicable. */
  stageElement?: Element | null;
  /** Initial selected export format. Defaults to `"pdf-standard"`. */
  defaultFormat?: ExportFormatId;
  /** Optional callback fired after download is triggered. */
  onExportComplete?: (event: ExportCompletedEvent) => void;
}

interface FormatOptionMeta {
  id: ExportFormatId;
  badge: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  isPdf: boolean;
  isRaster: boolean;
}

const FORMAT_OPTIONS: readonly FormatOptionMeta[] = [
  {
    id: "pdf-standard",
    badge: "PDF",
    icon: FileText,
    isPdf: true,
    isRaster: true,
  },
  {
    id: "pdf-two-up",
    badge: "2-UP",
    icon: BookOpen,
    isPdf: true,
    isRaster: true,
  },
  {
    id: "pdf-coloring",
    badge: "B&W",
    icon: Palette,
    isPdf: true,
    isRaster: true,
  },
  {
    id: "pdf-worksheet",
    badge: "WORKSHEET",
    icon: ClipboardList,
    isPdf: true,
    isRaster: true,
  },
  {
    id: "png",
    badge: "PNG",
    icon: ImageIcon,
    isPdf: false,
    isRaster: true,
  },
  {
    id: "svg",
    badge: "SVG",
    icon: FileCode2,
    isPdf: false,
    isRaster: false,
  },
  {
    id: "wireframe",
    badge: "PNG",
    icon: LayoutGrid,
    isPdf: false,
    isRaster: true,
  },
  {
    id: "json",
    badge: "JSON",
    icon: Braces,
    isPdf: false,
    isRaster: false,
  },
];

function getDefaultFilename(title: string | undefined, format: ExportFormatId): string {
  switch (format) {
    case "pdf-standard":
      return buildExportFilename(title, "pdf");
    case "pdf-two-up":
      return buildExportFilename(title, "pdf", "2up");
    case "pdf-coloring":
      return buildExportFilename(title, "pdf", "coloring");
    case "pdf-worksheet":
      return buildExportFilename(title, "pdf", "worksheet");
    case "png":
      return buildExportFilename(title, "png");
    case "svg":
      return buildExportFilename(title, "svg");
    case "wireframe":
      return buildExportFilename(title, "png", "wireframe");
    case "json":
      return buildExportFilename(title, "bubla.json");
  }
}

function getExtensionForFormat(format: ExportFormatId): string {
  switch (format) {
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
      return ".bubla.json";
  }
}

/**
 * Rewrites a user-edited export filename's extension when switching export formats
 * so exported bytes never receive a mismatched stale extension (e.g. PNG saved as `.pdf`).
 */
export function rewriteFilenameForFormat(
  filename: string,
  nextFormat: ExportFormatId,
): string {
  const trimmed = filename.trim();
  if (!trimmed) return trimmed;
  const nextExt = getExtensionForFormat(nextFormat);
  const stripped = trimmed.replace(/\.(?:bubla\.json|pdf|png|svg|json)$/i, "");
  const base = stripped.length > 0 ? stripped : "bubla-comic";
  return `${base}${nextExt}`;
}

function pdfModeForFormat(format: ExportFormatId): PdfExportMode {
  switch (format) {
    case "pdf-two-up":
      return "two-up";
    case "pdf-coloring":
      return "coloring";
    case "pdf-worksheet":
      return "worksheet";
    default:
      return "standard";
  }
}

export const ExportModal: React.FC<ExportModalProps> = (props) => {
  if (!props.open) {
    return null;
  }
  return <ExportModalDialog {...props} />;
};

const ExportModalDialog: React.FC<ExportModalProps> = ({
  onClose,
  document: doc,
  activePageIndex = 0,
  stageElement = null,
  defaultFormat = "pdf-standard",
  onExportComplete,
}) => {
  const i18n = useI18nContext();
  const LL = i18n?.LL ?? getLL(doc.locale);
  const titleId = useId();
  const filenameId = useId();

  const safePageIndex = Math.max(
    0,
    Math.min(activePageIndex, Math.max(0, doc.pages.length - 1)),
  );
  const activePage = doc.pages[safePageIndex] ?? doc.pages[0];

  const [selectedFormat, setSelectedFormat] =
    useState<ExportFormatId>(defaultFormat);
  const [scope, setScope] = useState<"all" | "current">(
    doc.pages.length > 1 ? "all" : "current",
  );
  const [dpi, setDpi] = useState<150 | 300>(300);
  const [includeBleed, setIncludeBleed] = useState(false);
  const themeForcesColoring = Boolean(
    getComicTheme(doc.themeId).forceColoringMode,
  );
  const [coloringOverride, setColoringOverride] = useState(
    Boolean(doc.styleOptions.coloringMode) || themeForcesColoring,
  );
  const [wordlessOverride, setWordlessOverride] = useState(
    Boolean(doc.styleOptions.wordlessMode),
  );
  const [worksheetOverride, setWorksheetOverride] = useState(
    Boolean(doc.styleOptions.worksheetBlankBubbles),
  );
  const [wireframeShowOrder, setWireframeShowOrder] = useState(false);
  const [wireframeShowPrompts, setWireframeShowPrompts] = useState(false);
  const [wireframeShowBleed, setWireframeShowBleed] = useState(false);

  const [customFilename, setCustomFilename] = useState<string | null>(null);
  const filename =
    customFilename ?? getDefaultFilename(doc.title, selectedFormat);

  const [exporting, setExporting] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Close on Escape unless currently exporting
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !exporting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [exporting, onClose]);

  const currentMeta = useMemo(
    () =>
      FORMAT_OPTIONS.find((item) => item.id === selectedFormat) ??
      FORMAT_OPTIONS[0],
    [selectedFormat],
  );

  const getFormatLabel = useCallback(
    (id: ExportFormatId): string => {
      switch (id) {
        case "pdf-standard":
          return LL.export.pdfA4();
        case "pdf-two-up":
          return LL.export.pdfTwoUp();
        case "pdf-coloring":
          return LL.export.pdfColoring();
        case "pdf-worksheet":
          return LL.export.pdfWorksheet();
        case "png":
          return LL.export.png();
        case "svg":
          return LL.export.svg();
        case "wireframe":
          return LL.export.wireframe();
        case "json":
          return LL.export.json();
      }
    },
    [LL],
  );

  const handleExport = useCallback(async () => {
    if (!activePage || exporting) return;
    setExporting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setProgressPercent(8);

    const targetFilename =
      filename.trim() || getDefaultFilename(doc.title, selectedFormat);

    try {
      if (currentMeta.isPdf) {
        const mode = pdfModeForFormat(selectedFormat);
        const pageIndices =
          scope === "current" ? [safePageIndex] : undefined;

        const pdfResult = await exportComicPdf(doc, {
          mode,
          pageIndices,
          dpi,
          includeBleed: mode !== "two-up" && includeBleed,
          coloringMode: mode === "coloring" ? true : coloringOverride,
          wordlessMode: mode === "worksheet" ? false : wordlessOverride,
          worksheetBlankBubbles:
            mode === "worksheet" ? true : worksheetOverride,
          onProgress: (progress) => {
            setProgressPercent(Math.max(8, progress.percent));
          },
        });

        triggerBrowserDownload(pdfResult.blob, targetFilename);
        setProgressPercent(100);
        setStatusMessage(LL.export.downloadReady());
        onExportComplete?.({
          format: selectedFormat,
          filename: targetFilename,
          mimeType: "application/pdf",
          sizeBytes: pdfResult.blob.size,
        });
      } else if (selectedFormat === "png") {
        setProgressPercent(35);
        const pngResult = await exportPagePng(activePage, doc, {
          dpi,
          includeBleed,
          coloringMode: coloringOverride,
          wordlessMode: wordlessOverride,
          worksheetBlankBubbles: worksheetOverride,
          stageElement,
        });
        setProgressPercent(92);
        triggerBrowserDownload(pngResult.blob, targetFilename);
        setProgressPercent(100);
        setStatusMessage(LL.export.downloadReady());
        onExportComplete?.({
          format: selectedFormat,
          filename: targetFilename,
          mimeType: pngResult.mimeType,
          sizeBytes: pngResult.blob.size,
        });
      } else if (selectedFormat === "svg") {
        setProgressPercent(40);
        const svgResult = await exportPageSvg(activePage, doc, {
          includeBleed,
          coloringMode: coloringOverride,
          wordlessMode: wordlessOverride,
          worksheetBlankBubbles: worksheetOverride,
        });
        const svgBlob =
          svgResult.blob ??
          new Blob([svgResult.svg], { type: "image/svg+xml;charset=utf-8" });
        setProgressPercent(92);
        triggerBrowserDownload(svgBlob, targetFilename);
        setProgressPercent(100);
        setStatusMessage(LL.export.downloadReady());
        onExportComplete?.({
          format: selectedFormat,
          filename: targetFilename,
          mimeType: "image/svg+xml",
          sizeBytes: svgBlob.size,
        });
      } else if (selectedFormat === "wireframe") {
        setProgressPercent(45);
        const wireResult = await exportWireframeBlob(activePage, doc.format, {
          scale: dpi === 300 ? 2 : 1,
          showReadingOrder: wireframeShowOrder,
          showPrompts: wireframeShowPrompts,
          showBleedGuides: wireframeShowBleed,
        });
        setProgressPercent(92);
        triggerBrowserDownload(wireResult.blob, targetFilename);
        setProgressPercent(100);
        setStatusMessage(LL.export.downloadReady());
        onExportComplete?.({
          format: selectedFormat,
          filename: targetFilename,
          mimeType: "image/png",
          sizeBytes: wireResult.blob.size,
        });
      } else if (selectedFormat === "json") {
        setProgressPercent(50);
        const serialized = serializeDocument(doc, { pretty: true });
        const jsonBlob = new Blob([serialized], {
          type: "application/json;charset=utf-8",
        });
        setProgressPercent(95);
        triggerBrowserDownload(jsonBlob, targetFilename);
        setProgressPercent(100);
        setStatusMessage(LL.export.downloadReady());
        onExportComplete?.({
          format: selectedFormat,
          filename: targetFilename,
          mimeType: "application/json",
          sizeBytes: jsonBlob.size,
        });
      }
    } catch {
      setErrorMessage(LL.export.exportError());
      setProgressPercent(0);
    } finally {
      setExporting(false);
    }
  }, [
    activePage,
    exporting,
    filename,
    doc,
    selectedFormat,
    currentMeta.isPdf,
    scope,
    safePageIndex,
    dpi,
    includeBleed,
    coloringOverride,
    wordlessOverride,
    worksheetOverride,
    stageElement,
    wireframeShowOrder,
    wireframeShowPrompts,
    wireframeShowBleed,
    LL,
    onExportComplete,
  ]);

  const effectiveColoringChecked =
    selectedFormat === "pdf-coloring" ? true : coloringOverride;
  const effectiveWordlessChecked =
    selectedFormat === "pdf-worksheet" ? false : wordlessOverride;
  const effectiveWorksheetChecked =
    selectedFormat === "pdf-worksheet" ? true : worksheetOverride;
  const showStyleOverrides =
    selectedFormat !== "wireframe" && selectedFormat !== "json";
  const showBleedOption =
    selectedFormat !== "pdf-two-up" &&
    selectedFormat !== "wireframe" &&
    selectedFormat !== "json";

  return (
    <div
      className="bubla-export-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !exporting) {
          onClose();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        backgroundColor: "rgba(24, 24, 27, 0.42)",
        backdropFilter: "blur(3px)",
      }}
    >
      <div
        className="bubla-export-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{
          width: "100%",
          maxWidth: 620,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "var(--bubla-paper, #ffffff)",
          color: "var(--bubla-text, #3f3f46)",
          borderRadius: "var(--bubla-pane-radius, 12px)",
          border: "1px solid var(--bubla-border, #e4e4e7)",
          boxShadow:
            "0 20px 50px rgba(24, 24, 27, 0.16), 0 4px 12px rgba(24, 24, 27, 0.08)",
          overflow: "hidden",
          fontFamily: "var(--bubla-font-ui, sans-serif)",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "16px 20px",
            borderBottom: "1px solid var(--bubla-border, #e4e4e7)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Download size={18} strokeWidth={2} color="var(--bubla-ink, #18181b)" />
            <h2
              id={titleId}
              style={{
                margin: 0,
                fontSize: 16,
                fontWeight: 600,
                color: "var(--bubla-ink, #18181b)",
              }}
            >
              {LL.export.title()}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            aria-label={LL.common.close()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 32,
              height: 32,
              borderRadius: 8,
              border: "none",
              background: "transparent",
              color: "var(--bubla-muted, #71717a)",
              cursor: exporting ? "not-allowed" : "pointer",
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: "18px 20px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 18,
          }}
        >
          {/* Format Grid */}
          <div
            role="radiogroup"
            aria-label={LL.export.title()}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 8,
            }}
          >
            {FORMAT_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isSelected = option.id === selectedFormat;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={exporting}
                  onClick={() => {
                    setSelectedFormat(option.id);
                    setCustomFilename((prev) =>
                      prev !== null
                        ? rewriteFilenameForFormat(prev, option.id)
                        : null,
                    );
                    setStatusMessage(null);
                    setErrorMessage(null);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: "var(--bubla-radius, 8px)",
                    border: isSelected
                      ? "1.5px solid var(--bubla-ink, #18181b)"
                      : "1px solid var(--bubla-border, #e4e4e7)",
                    backgroundColor: isSelected
                      ? "var(--bubla-surface, #f4f4f5)"
                      : "var(--bubla-paper, #ffffff)",
                    color: "var(--bubla-ink, #18181b)",
                    textAlign: "left",
                    cursor: exporting ? "not-allowed" : "pointer",
                    transition: "background-color 140ms ease, border-color 140ms ease",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 9,
                      minWidth: 0,
                    }}
                  >
                    <Icon size={16} strokeWidth={2} />
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: isSelected ? 600 : 500,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {getFormatLabel(option.id)}
                    </span>
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 600,
                      letterSpacing: "0.04em",
                      padding: "2px 6px",
                      borderRadius: 5,
                      backgroundColor: isSelected
                        ? "var(--bubla-ink, #18181b)"
                        : "var(--bubla-surface, #f4f4f5)",
                      color: isSelected
                        ? "var(--bubla-paper, #ffffff)"
                        : "var(--bubla-muted, #71717a)",
                      flexShrink: 0,
                    }}
                  >
                    {option.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Scope & DPI Controls */}
          {(currentMeta.isPdf || currentMeta.isRaster) && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns:
                  currentMeta.isPdf && doc.pages.length > 1
                    ? "repeat(2, minmax(0, 1fr))"
                    : "minmax(0, 1fr)",
                gap: 12,
              }}
            >
              {currentMeta.isPdf && doc.pages.length > 1 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--bubla-muted, #71717a)",
                    }}
                  >
                    {LL.pages.title()}
                  </span>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 4,
                      padding: 3,
                      borderRadius: 8,
                      backgroundColor: "var(--bubla-surface, #f4f4f5)",
                    }}
                  >
                    {(["all", "current"] as const).map((nextScope) => {
                      const active = scope === nextScope;
                      return (
                        <button
                          key={nextScope}
                          type="button"
                          disabled={exporting}
                          onClick={() => setScope(nextScope)}
                          style={{
                            padding: "6px 8px",
                            borderRadius: 6,
                            border: "none",
                            fontSize: 12,
                            fontWeight: active ? 600 : 500,
                            backgroundColor: active
                              ? "var(--bubla-paper, #ffffff)"
                              : "transparent",
                            color: active
                              ? "var(--bubla-ink, #18181b)"
                              : "var(--bubla-muted, #71717a)",
                            boxShadow: active
                              ? "0 1px 2px rgba(24, 24, 27, 0.08)"
                              : "none",
                            cursor: exporting ? "not-allowed" : "pointer",
                          }}
                        >
                          {nextScope === "all"
                            ? LL.export.scopeAllPages()
                            : LL.export.scopeCurrentPage()}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {currentMeta.isRaster && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--bubla-muted, #71717a)",
                    }}
                  >
                    {LL.export.dpi()}
                  </span>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 4,
                      padding: 3,
                      borderRadius: 8,
                      backgroundColor: "var(--bubla-surface, #f4f4f5)",
                    }}
                  >
                    {([150, 300] as const).map((nextDpi) => {
                      const active = dpi === nextDpi;
                      return (
                        <button
                          key={nextDpi}
                          type="button"
                          disabled={exporting}
                          onClick={() => setDpi(nextDpi)}
                          style={{
                            padding: "6px 8px",
                            borderRadius: 6,
                            border: "none",
                            fontSize: 12,
                            fontWeight: active ? 600 : 500,
                            backgroundColor: active
                              ? "var(--bubla-paper, #ffffff)"
                              : "transparent",
                            color: active
                              ? "var(--bubla-ink, #18181b)"
                              : "var(--bubla-muted, #71717a)",
                            boxShadow: active
                              ? "0 1px 2px rgba(24, 24, 27, 0.08)"
                              : "none",
                            cursor: exporting ? "not-allowed" : "pointer",
                          }}
                        >
                          {nextDpi === 150
                            ? LL.export.dpiScreen()
                            : LL.export.dpiPrint()}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Style Overrides */}
          {showStyleOverrides && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                padding: 12,
                borderRadius: "var(--bubla-radius, 8px)",
                backgroundColor: "var(--bubla-surface, #f4f4f5)",
                border: "1px solid var(--bubla-border, #e4e4e7)",
              }}
            >
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--bubla-ink, #18181b)",
                  cursor:
                    exporting || selectedFormat === "pdf-coloring"
                      ? "default"
                      : "pointer",
                  opacity: selectedFormat === "pdf-coloring" ? 0.78 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={effectiveColoringChecked}
                  disabled={exporting || selectedFormat === "pdf-coloring"}
                  onChange={(e) => setColoringOverride(e.target.checked)}
                />
                <span>{LL.export.coloringOverride()}</span>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--bubla-ink, #18181b)",
                  cursor:
                    exporting || selectedFormat === "pdf-worksheet"
                      ? "default"
                      : "pointer",
                  opacity: selectedFormat === "pdf-worksheet" ? 0.78 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={effectiveWordlessChecked}
                  disabled={exporting || selectedFormat === "pdf-worksheet"}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setWordlessOverride(checked);
                    if (checked) {
                      setWorksheetOverride(false);
                    }
                  }}
                />
                <span>{LL.export.wordlessOverride()}</span>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--bubla-ink, #18181b)",
                  cursor:
                    exporting || selectedFormat === "pdf-worksheet"
                      ? "default"
                      : "pointer",
                  opacity: selectedFormat === "pdf-worksheet" ? 0.78 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={effectiveWorksheetChecked}
                  disabled={exporting || selectedFormat === "pdf-worksheet"}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setWorksheetOverride(checked);
                    if (checked) {
                      setWordlessOverride(false);
                    }
                  }}
                />
                <span>{LL.export.worksheetOverride()}</span>
              </label>

              {showBleedOption && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 9,
                    fontSize: 13,
                    color: "var(--bubla-ink, #18181b)",
                    cursor: exporting ? "default" : "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeBleed}
                    disabled={exporting}
                    onChange={(e) => setIncludeBleed(e.target.checked)}
                  />
                  <span>{LL.export.includeBleed()}</span>
                </label>
              )}
            </div>
          )}

          {/* Wireframe-specific Options */}
          {selectedFormat === "wireframe" && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                padding: 12,
                borderRadius: "var(--bubla-radius, 8px)",
                backgroundColor: "var(--bubla-surface, #f4f4f5)",
                border: "1px solid var(--bubla-border, #e4e4e7)",
              }}
            >
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--bubla-ink, #18181b)",
                  cursor: exporting ? "default" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={wireframeShowOrder}
                  disabled={exporting}
                  onChange={(e) => setWireframeShowOrder(e.target.checked)}
                />
                <span>{LL.export.wireframeShowOrder()}</span>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--bubla-ink, #18181b)",
                  cursor: exporting ? "default" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={wireframeShowPrompts}
                  disabled={exporting}
                  onChange={(e) => setWireframeShowPrompts(e.target.checked)}
                />
                <span>{LL.export.wireframeShowPrompts()}</span>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  color: "var(--bubla-ink, #18181b)",
                  cursor: exporting ? "default" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={wireframeShowBleed}
                  disabled={exporting}
                  onChange={(e) => setWireframeShowBleed(e.target.checked)}
                />
                <span>{LL.export.wireframeShowBleed()}</span>
              </label>
            </div>
          )}

          {/* Filename Input */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label
              htmlFor={filenameId}
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: "var(--bubla-muted, #71717a)",
              }}
            >
              {LL.export.filename()}
            </label>
            <input
              id={filenameId}
              type="text"
              value={filename}
              disabled={exporting}
              onChange={(event) => {
                setCustomFilename(event.target.value);
              }}
              style={{
                width: "100%",
                padding: "8px 11px",
                borderRadius: "var(--bubla-radius, 8px)",
                border: "1px solid var(--bubla-border, #e4e4e7)",
                backgroundColor: "var(--bubla-paper, #ffffff)",
                color: "var(--bubla-ink, #18181b)",
                fontSize: 13,
                outline: "none",
              }}
            />
          </div>

          {/* Live Progress Bar */}
          {(exporting || progressPercent > 0) && (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent}
              style={{ display: "flex", flexDirection: "column", gap: 6 }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 12,
                  color: "var(--bubla-muted, #71717a)",
                }}
              >
                <span>
                  {exporting
                    ? LL.export.exporting()
                    : statusMessage ?? LL.export.downloadReady()}
                </span>
                <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
                  {progressPercent}%
                </span>
              </div>
              <div
                style={{
                  height: 6,
                  width: "100%",
                  borderRadius: 999,
                  backgroundColor: "var(--bubla-surface, #f4f4f5)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${progressPercent}%`,
                    backgroundColor: "var(--bubla-ink, #18181b)",
                    borderRadius: 999,
                    transition: "width 200ms cubic-bezier(0.16, 1, 0.3, 1)",
                  }}
                />
              </div>
            </div>
          )}

          {/* Status / Error Banner */}
          {statusMessage && !exporting && !errorMessage && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 12px",
                borderRadius: 8,
                backgroundColor: "var(--bubla-surface, #f4f4f5)",
                border: "1px solid var(--bubla-border, #e4e4e7)",
                color: "var(--bubla-ink, #18181b)",
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              <Check size={15} />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 12px",
                borderRadius: 8,
                backgroundColor: "var(--bubla-danger-surface, #fef2f2)",
                border: "1px solid var(--bubla-danger, #dc2626)",
                color: "var(--bubla-danger, #dc2626)",
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              <AlertCircle size={15} />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 10,
            padding: "14px 20px",
            borderTop: "1px solid var(--bubla-border, #e4e4e7)",
            backgroundColor: "var(--bubla-surface, #f4f4f5)",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            style={{
              padding: "8px 14px",
              borderRadius: "var(--bubla-radius, 8px)",
              border: "1px solid var(--bubla-border, #e4e4e7)",
              backgroundColor: "var(--bubla-paper, #ffffff)",
              color: "var(--bubla-text, #3f3f46)",
              fontSize: 13,
              fontWeight: 500,
              cursor: exporting ? "not-allowed" : "pointer",
            }}
          >
            {LL.common.cancel()}
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || !activePage}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 16px",
              borderRadius: "var(--bubla-radius, 8px)",
              border: "1px solid var(--bubla-ink, #18181b)",
              backgroundColor: "var(--bubla-ink, #18181b)",
              color: "var(--bubla-paper, #ffffff)",
              fontSize: 13,
              fontWeight: 600,
              cursor: exporting || !activePage ? "not-allowed" : "pointer",
              opacity: exporting || !activePage ? 0.7 : 1,
            }}
          >
            {exporting ? (
              <>
                <Loader2 size={15} className="bubla-spin" />
                <span>{LL.export.exporting()}</span>
              </>
            ) : (
              <>
                <Download size={15} />
                <span>{LL.export.exportAction()}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ExportModal;
