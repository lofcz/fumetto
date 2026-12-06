import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  Copy,
  Eraser,
  ImagePlus,
  RotateCcw,
  SplitSquareHorizontal,
  SplitSquareVertical,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  EDUCATIONAL_STICKERS,
  renderStickerGraphic,
} from "@/components/Canvas/StickerLayer";
import { InkSwitch } from "@/components/ui";
import {
  COMIC_FONTS,
  FONT_SIZE_PRESETS,
  getComicFont,
} from "@/configs/fonts";
import { COMIC_THEME_LIST } from "@/configs/themes";
import { resolveFrameTree } from "@/geometry/frameTree";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPageFormat, PAGE_FORMAT_IDS } from "@/model/pageFormats";
import { DEFAULT_IMAGE_TRANSFORM } from "@/model/presets";
import type { ColoringFilterStyle } from "@/playback/coloringFilter";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type {
  FumettoLocale,
  BubbleTailStyle,
  BubbleVariant,
  ComicPage,
  ComicThemeId,
  PageFormatId,
  PanelBorderStyle,
  PanelFilterKind,
} from "@/types/comic";
import { getStickerLabel } from "./editorHelpers";
import styles from "./EditorShell.module.scss";

export interface InspectorPanelProps {
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  activePage?: ComicPage;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => unknown;
  onDropPanelImageFile?: (panelId: string, file: File) => void | Promise<void>;
  className?: string;
}

const COLORING_STYLE_COPY: Readonly<
  Record<
    FumettoLocale,
    {
      label: string;
      coloringBook: string;
      comicHalftone: string;
    }
  >
> = {
  en: {
    label: "B&W ink style",
    coloringBook: "Coloring Book",
    comicHalftone: "Comic Halftone",
  },
  cs: {
    label: "Styl černobílé kresby",
    coloringBook: "Omalovánka",
    comicHalftone: "Komiksový rastr",
  },
  sk: {
    label: "Štýl čiernobielej kresby",
    coloringBook: "Omaľovanka",
    comicHalftone: "Komiksový raster",
  },
  pl: {
    label: "Styl tuszu cz.-b.",
    coloringBook: "Kolorowanka",
    comicHalftone: "Raster komiksowy",
  },
};

const FORMAT_I18N_KEY: Record<
  PageFormatId,
  | "a4Portrait"
  | "a4Landscape"
  | "letterPortrait"
  | "classroom16x9"
  | "classroom4x3"
  | "squareStrip"
> = {
  "a4-portrait": "a4Portrait",
  "a4-landscape": "a4Landscape",
  "letter-portrait": "letterPortrait",
  "classroom-16x9": "classroom16x9",
  "classroom-4x3": "classroom4x3",
  "square-strip": "squareStrip",
};

const BUBBLE_VARIANTS: readonly BubbleVariant[] = [
  "speech",
  "thought",
  "shout",
  "whisper",
  "caption",
  "narration",
  "sfx",
  "blank-fill",
];

const PANEL_FILTERS: readonly PanelFilterKind[] = [
  "none",
  "coloring",
  "sepia",
  "grayscale",
];

const PAGE_BG_SWATCHES = [
  "#ffffff",
  "#fdfbf7",
  "#faf6ee",
  "#fffbeb",
  "#f4f4f5",
  "#1e293b",
];

const BUBBLE_FILL_SWATCHES = [
  "#ffffff",
  "#fef9c3",
  "#fef3c7",
  "#dbeafe",
  "#dcfce7",
  "#fee2e2",
  "#18181b",
];

const INK_COLOR_SWATCHES = [
  "#18181b",
  "#3f3f46",
  "#1d4ed8",
  "#dc2626",
  "#15803d",
  "#b45309",
  "#ffffff",
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read file as data URL"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  activePage: explicitPage,
  onExecuteCommand,
  onDropPanelImageFile,
  className,
}) => {
  const doc = useStore(comicStore, (s) => s.document);
  const activePageId = useStore(uiStore, (s) => s.activePageId);
  const activePageIndex = useStore(uiStore, (s) => s.activePageIndex);
  const selectedPanelId = useStore(uiStore, (s) => s.selectedPanelId);
  const selectedBubbleIds = useStore(uiStore, (s) => s.selectedBubbleIds);
  const selectedStickerId = useStore(uiStore, (s) => s.selectedStickerId);
  const locale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const showGrid = useStore(uiStore, (s) => s.showGrid);
  const showReadingOrderBadges = useStore(
    uiStore,
    (s) => s.showReadingOrderBadges,
  );
  const clearSelection = useStore(uiStore, (s) => s.clearSelection);
  const selectBubble = useStore(uiStore, (s) => s.selectBubble);
  const setPreference = useStore(uiStore, (s) => s.setPreference);
  const setCharacterBibleOpen = useStore(
    uiStore,
    (s) => s.setCharacterBibleOpen,
  );

  const i18nCtx = useI18nContext();
  const effectiveLocale: FumettoLocale = locale ?? doc.locale ?? "en";
  const LL = i18nCtx?.LL?.inspector ? i18nCtx.LL : getLL(effectiveLocale);
  const coloringStyleCopy =
    COLORING_STYLE_COPY[effectiveLocale] ?? COLORING_STYLE_COPY.en;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imageUrlEdit, setImageUrlEdit] = useState<{
    panelId: string;
    value: string;
  } | null>(null);

  const activePage = useMemo(() => {
    if (explicitPage) return explicitPage;
    if (activePageId) {
      const found = doc.pages.find((p) => p.id === activePageId);
      if (found) return found;
    }
    return doc.pages[activePageIndex] ?? doc.pages[0];
  }, [explicitPage, activePageId, activePageIndex, doc.pages]);

  const resolvedPanels = useMemo(() => {
    if (!activePage) return [];
    const spec = getPageFormat(doc.format);
    return resolveFrameTree(activePage.frameTree, {
      pageRect: { x: 0, y: 0, width: spec.width, height: spec.height },
      margin: activePage.margin,
      gutter: activePage.gutter,
      sortReadingOrder: true,
    });
  }, [activePage, doc.format]);

  const selectedBubble = useMemo(() => {
    if (!activePage || selectedBubbleIds.length === 0) return null;
    const primaryId = selectedBubbleIds[0];
    return activePage.bubbles.find((b) => b.id === primaryId) ?? null;
  }, [activePage, selectedBubbleIds]);

  const selectedSticker = useMemo(() => {
    if (!activePage || !selectedStickerId) return null;
    return activePage.stickers.find((s) => s.id === selectedStickerId) ?? null;
  }, [activePage, selectedStickerId]);

  const selectedPanel = useMemo(() => {
    if (!activePage || !selectedPanelId) return null;
    return activePage.panels[selectedPanelId] ?? null;
  }, [activePage, selectedPanelId]);

  const selectedPanelOrder = useMemo(() => {
    if (!selectedPanel) return -1;
    const geom = resolvedPanels.find((g) => g.panelId === selectedPanel.id);
    return geom ? geom.readingOrder + 1 : -1;
  }, [selectedPanel, resolvedPanels]);

  const imageUrlDraft =
    selectedPanel && imageUrlEdit?.panelId === selectedPanel.id
      ? imageUrlEdit.value
      : (selectedPanel?.imageUrl ?? "");

  const dispatchCommand = useCallback(
    <T extends ComicCommandType>(command: ComicCommandEnvelope<T>) => {
      if (onExecuteCommand) return onExecuteCommand(command);
      return comicStore.getState().execute(command);
    },
    [onExecuteCommand, comicStore],
  );

  const activeColoringStyle: ColoringFilterStyle =
    doc.styleOptions.coloringStyle === "comic-halftone"
      ? "comic-halftone"
      : "coloring";

  const handleChangeColoringStyle = useCallback(
    (nextStyle: ColoringFilterStyle) => {
      if (readOnly || nextStyle === activeColoringStyle) return;
      dispatchCommand({
        type: "comic.setStyleOptions",
        payload: {
          coloringStyle: nextStyle,
        },
        meta: { source: "ui", label: "Change B&W ink style", commit: true },
      });
    },
    [readOnly, activeColoringStyle, dispatchCommand],
  );

  const handlePanelFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || !activePage || !selectedPanel || readOnly) return;

      if (onDropPanelImageFile) {
        await onDropPanelImageFile(selectedPanel.id, file);
        return;
      }

      try {
        const dataUrl = await readFileAsDataUrl(file);
        dispatchCommand({
          type: "panels.setImage",
          payload: {
            pageId: activePage.id,
            panelId: selectedPanel.id,
            imageUrl: dataUrl,
          },
          meta: { source: "ui", label: "Upload panel image", commit: true },
        });
      } catch {
        // Ignore unreadable local files
      }
    },
    [activePage, selectedPanel, readOnly, onDropPanelImageFile, dispatchCommand],
  );

  const handleApplyImageUrl = useCallback(() => {
    if (!activePage || !selectedPanel || readOnly) return;
    const trimmed = imageUrlDraft.trim();
    setImageUrlEdit(null);
    if (!trimmed) {
      dispatchCommand({
        type: "panels.clearImage",
        payload: { pageId: activePage.id, panelId: selectedPanel.id },
        meta: { source: "ui", label: "Remove panel image", commit: true },
      });
      return;
    }
    dispatchCommand({
      type: "panels.setImage",
      payload: {
        pageId: activePage.id,
        panelId: selectedPanel.id,
        imageUrl: trimmed,
      },
      meta: { source: "ui", label: "Set panel image URL", commit: true },
    });
  }, [activePage, selectedPanel, readOnly, imageUrlDraft, dispatchCommand]);

  const getBubbleVariantLabel = useCallback(
    (variant: BubbleVariant): string => {
      switch (variant) {
        case "speech":
          return LL.bubbles.speech();
        case "thought":
          return LL.bubbles.thought();
        case "shout":
          return LL.bubbles.shout();
        case "whisper":
          return LL.bubbles.whisper();
        case "caption":
          return LL.bubbles.caption();
        case "narration":
          return LL.bubbles.narration();
        case "sfx":
          return LL.bubbles.sfx();
        case "blank-fill":
          return LL.bubbles.blankFill();
      }
    },
    [LL],
  );

  const getFilterLabel = useCallback(
    (filter: PanelFilterKind): string => {
      switch (filter) {
        case "none":
          return LL.inspector.filterNone();
        case "coloring":
          return LL.inspector.filterColoring();
        case "sepia":
          return LL.inspector.filterSepia();
        case "grayscale":
          return LL.inspector.filterGrayscale();
      }
    },
    [LL],
  );

  if (!activePage) {
    return (
      <aside
        className={className ? `${styles.rightDrawer} ${className}` : styles.rightDrawer}
        aria-label={LL.a11y.inspectorRegion()}
      >
        <div className={styles.inspectorHeader}>
          <span className={styles.inspectorTitle}>{LL.inspector.title()}</span>
        </div>
        <div className={styles.inspectorBody}>
          <p className={styles.fieldLabel}>{LL.inspector.noSelection()}</p>
        </div>
      </aside>
    );
  }

  const contextKind: "bubble" | "sticker" | "panel" | "page" = selectedBubble
    ? "bubble"
    : selectedSticker
      ? "sticker"
      : selectedPanel
        ? "panel"
        : "page";

  const contextBadge =
    contextKind === "bubble"
      ? LL.inspector.bubbleTab()
      : contextKind === "sticker"
        ? LL.inspector.stickerTab()
        : contextKind === "panel"
          ? selectedPanelOrder > 0
            ? `${LL.inspector.panelTab()} #${selectedPanelOrder}`
            : LL.inspector.panelTab()
          : LL.inspector.pageTab();

  const resolvedDefaultFont =
    getComicFont(doc.styleOptions.defaultFontFamily)?.family ??
    COMIC_FONTS[0].family;

  const panelCount = Object.keys(activePage.panels).length;

  return (
    <aside
      className={className ? `${styles.rightDrawer} ${className}` : styles.rightDrawer}
      aria-label={LL.a11y.inspectorRegion()}
    >
      <div className={styles.inspectorHeader}>
        <div className={styles.inspectorHeadingWrap}>
          <span className={styles.inspectorTitle}>{LL.inspector.title()}</span>
          <span className={styles.inspectorContextPill}>{contextBadge}</span>
        </div>
        {contextKind !== "page" && (
          <button
            type="button"
            className={styles.inspectorBackBtn}
            onClick={clearSelection}
            data-tooltip={LL.inspector.pageTab()}
            data-tooltip-placement="bottom"
          >
            <ChevronLeft size={12} />
            <span>{LL.inspector.pageTab()}</span>
          </button>
        )}
      </div>

      <div className={styles.inspectorBody}>
        {/* ================================================================ */}
        {/* PAGE SETTINGS                                                    */}
        {/* ================================================================ */}
        {contextKind === "page" && (
          <>
            <section className={styles.inspectorSection}>
              <span className={styles.sectionTitle}>{LL.inspector.pageTab()}</span>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-page-format">
                  {LL.inspector.formatLabel()}
                </label>
                <select
                  id="fumetto-page-format"
                  className={styles.selectInput}
                  value={doc.format}
                  disabled={readOnly}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "comic.setFormat",
                      payload: { format: e.target.value as PageFormatId },
                      meta: { source: "ui", label: "Change page format", commit: true },
                    })
                  }
                >
                  {PAGE_FORMAT_IDS.map((formatId) => (
                    <option key={formatId} value={formatId}>
                      {LL.formats[FORMAT_I18N_KEY[formatId]]()}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-page-title">
                  {LL.inspector.titleLabel()}
                </label>
                <input
                  id="fumetto-page-title"
                  type="text"
                  className={styles.textInput}
                  value={activePage.title ?? ""}
                  disabled={readOnly}
                  placeholder={LL.pages.pageNumber({
                    index:
                      Math.max(
                        0,
                        doc.pages.findIndex((p) => p.id === activePage.id),
                      ) + 1,
                  })}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "pages.update",
                      payload: {
                        pageId: activePage.id,
                        title: e.target.value || undefined,
                      },
                      meta: {
                        source: "ui",
                        label: "Edit page title",
                        commit: true,
                        coalesceKey: `page-title:${activePage.id}`,
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <label className={styles.fieldLabel} htmlFor="fumetto-page-margin">
                    {LL.inspector.margin()}
                  </label>
                  <span className={styles.fieldValue}>{activePage.margin} px</span>
                </div>
                <input
                  id="fumetto-page-margin"
                  type="range"
                  className={styles.rangeSlider}
                  min={0}
                  max={72}
                  step={2}
                  disabled={readOnly}
                  value={activePage.margin}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "pages.update",
                      payload: {
                        pageId: activePage.id,
                        margin: Number(e.target.value),
                      },
                      meta: {
                        source: "ui",
                        label: "Adjust page margin",
                        commit: true,
                        coalesceKey: `page-margin:${activePage.id}`,
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <label className={styles.fieldLabel} htmlFor="fumetto-page-gutter">
                    {LL.inspector.gutter()}
                  </label>
                  <span className={styles.fieldValue}>{activePage.gutter} px</span>
                </div>
                <input
                  id="fumetto-page-gutter"
                  type="range"
                  className={styles.rangeSlider}
                  min={0}
                  max={44}
                  step={2}
                  disabled={readOnly}
                  value={activePage.gutter}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "pages.update",
                      payload: {
                        pageId: activePage.id,
                        gutter: Number(e.target.value),
                      },
                      meta: {
                        source: "ui",
                        label: "Adjust panel gutter",
                        commit: true,
                        coalesceKey: `page-gutter:${activePage.id}`,
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.backgroundColor()}</span>
                <div className={styles.colorFieldRow}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    disabled={readOnly}
                    aria-label={LL.inspector.backgroundColor()}
                    value={activePage.backgroundColor || "#ffffff"}
                    onChange={(e) =>
                      dispatchCommand({
                        type: "pages.update",
                        payload: {
                          pageId: activePage.id,
                          backgroundColor: e.target.value,
                        },
                        meta: {
                          source: "ui",
                          label: "Change page background",
                          commit: true,
                          coalesceKey: `page-bg:${activePage.id}`,
                        },
                      })
                    }
                  />
                  <div className={styles.swatchRow}>
                    {PAGE_BG_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.swatchBtn} ${
                          activePage.backgroundColor?.toLowerCase() === swatch
                            ? styles.swatchBtnActive
                            : ""
                        }`}
                        style={{ backgroundColor: swatch }}
                        data-tooltip={swatch.toUpperCase()}
                        data-tooltip-placement="top"
                        aria-label={swatch}
                        onClick={() =>
                          dispatchCommand({
                            type: "pages.update",
                            payload: {
                              pageId: activePage.id,
                              backgroundColor: swatch,
                            },
                            meta: {
                              source: "ui",
                              label: "Change page background",
                              commit: true,
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* Theme & Global Comic Style */}
            <section className={styles.inspectorSection}>
              <span className={styles.sectionTitle}>{LL.inspector.themeLabel()}</span>
              <div className={styles.themeGrid}>
                {COMIC_THEME_LIST.map((theme) => {
                  const isActive = doc.themeId === theme.id;
                  const label = LL.themes[theme.labelKey]();
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={isActive}
                      className={`${styles.themeCard} ${
                        isActive ? styles.themeCardActive : ""
                      }`}
                      onClick={() =>
                        dispatchCommand({
                          type: "comic.setTheme",
                          payload: {
                            themeId: theme.id as ComicThemeId,
                            syncStyle: true,
                            syncPageBackgrounds: true,
                          },
                          meta: { source: "ui", label: "Change theme", commit: true },
                        })
                      }
                    >
                      <div className={styles.themeSwatches}>
                        <span
                          className={styles.themeDot}
                          style={{ backgroundColor: theme.pageBg }}
                        />
                        <span
                          className={styles.themeDot}
                          style={{ backgroundColor: theme.borderColor }}
                        />
                        <span
                          className={styles.themeDot}
                          style={{ backgroundColor: theme.captionFill }}
                        />
                      </div>
                      <span className={styles.themeName}>{label}</span>
                    </button>
                  );
                })}
              </div>

              {doc.styleOptions.coloringMode && (
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>{coloringStyleCopy.label}</span>
                  <div className={styles.segmentedGroup}>
                    {(
                      [
                        {
                          id: "coloring",
                          label: coloringStyleCopy.coloringBook,
                        },
                        {
                          id: "comic-halftone",
                          label: coloringStyleCopy.comicHalftone,
                        },
                      ] as Array<{ id: ColoringFilterStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={activeColoringStyle === opt.id}
                        className={`${styles.segmentedBtn} ${
                          activeColoringStyle === opt.id
                            ? styles.segmentedBtnActive
                            : ""
                        }`}
                        onClick={() => handleChangeColoringStyle(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.borderStyle()}</span>
                <div className={styles.segmentedGroup}>
                  {(
                    [
                      { id: "clean", label: LL.inspector.borderClean() },
                      { id: "rough", label: LL.inspector.borderRough() },
                      { id: "none", label: LL.inspector.borderNone() },
                    ] as Array<{ id: PanelBorderStyle; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={doc.styleOptions.borderStyle === opt.id}
                      className={`${styles.segmentedBtn} ${
                        doc.styleOptions.borderStyle === opt.id
                          ? styles.segmentedBtnActive
                          : ""
                      }`}
                      onClick={() =>
                        dispatchCommand({
                          type: "comic.setStyleOptions",
                          payload: { borderStyle: opt.id },
                          meta: { source: "ui", label: "Change border style", commit: true },
                        })
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <label className={styles.fieldLabel} htmlFor="fumetto-border-width">
                    {LL.inspector.borderWidth()}
                  </label>
                  <span className={styles.fieldValue}>
                    {doc.styleOptions.borderWidth} px
                  </span>
                </div>
                <input
                  id="fumetto-border-width"
                  type="range"
                  className={styles.rangeSlider}
                  min={0}
                  max={6}
                  step={0.5}
                  disabled={readOnly}
                  value={doc.styleOptions.borderWidth}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "comic.setStyleOptions",
                      payload: { borderWidth: Number(e.target.value) },
                      meta: {
                        source: "ui",
                        label: "Change border width",
                        commit: true,
                        coalesceKey: "style-border-width",
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-default-font">
                  {LL.inspector.fontFamily()}
                </label>
                <select
                  id="fumetto-default-font"
                  className={styles.selectInput}
                  disabled={readOnly}
                  value={resolvedDefaultFont}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "comic.setStyleOptions",
                      payload: { defaultFontFamily: e.target.value },
                      meta: { source: "ui", label: "Change default font", commit: true },
                    })
                  }
                >
                  {COMIC_FONTS.map((font) => (
                    <option
                      key={font.id}
                      value={font.family}
                      style={{ fontFamily: font.stack }}
                    >
                      {font.label}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            {/* Stage Display Aids & Ink Cleanup */}
            <section className={styles.inspectorSection}>
              <div className={styles.toggleRow}>
                <span className={styles.toggleLabel}>
                  {LL.export.wireframeShowOrder()}
                </span>
                <InkSwitch
                  checked={showReadingOrderBadges}
                  aria-label={LL.export.wireframeShowOrder()}
                  onChange={(next) =>
                    setPreference("showReadingOrderBadges", next)
                  }
                />
              </div>

              <div className={styles.toggleRow}>
                <span className={styles.toggleLabel}>{LL.layouts.categoryGrid()}</span>
                <InkSwitch
                  checked={showGrid}
                  aria-label={LL.layouts.categoryGrid()}
                  onChange={(next) => setPreference("showGrid", next)}
                />
              </div>

              {!readOnly && activePage.inkStrokes.length > 0 && (
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={() =>
                    dispatchCommand({
                      type: "ink.clearPageStrokes",
                      payload: { pageId: activePage.id },
                      meta: { source: "ui", label: "Clear ink strokes", commit: true },
                    })
                  }
                >
                  <Eraser size={14} />
                  <span>
                    {LL.common.delete()} ({activePage.inkStrokes.length})
                  </span>
                </button>
              )}
            </section>
          </>
        )}

        {/* ================================================================ */}
        {/* PANEL SETTINGS                                                   */}
        {/* ================================================================ */}
        {contextKind === "panel" && selectedPanel && (
          <>
            <section className={styles.inspectorSection}>
              <span className={styles.sectionTitle}>{LL.inspector.imageFit()}</span>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className={styles.hiddenFileInput}
                onChange={handlePanelFileChange}
              />

              {selectedPanel.imageUrl && (
                <div className={styles.imagePreviewCard}>
                  <img
                    src={selectedPanel.imageUrl}
                    alt={selectedPanel.altText ?? ""}
                    className={styles.imagePreviewImg}
                  />
                </div>
              )}

              <div className={styles.buttonRowSpread}>
                <button
                  type="button"
                  disabled={readOnly}
                  className={styles.btnSecondary}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {selectedPanel.imageUrl ? (
                    <Upload size={13} />
                  ) : (
                    <ImagePlus size={13} />
                  )}
                  <span>
                    {selectedPanel.imageUrl
                      ? LL.inspector.imageReplace()
                      : LL.inspector.imageUpload()}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={readOnly || !selectedPanel.imageUrl}
                  className={styles.btnDanger}
                  onClick={() =>
                    dispatchCommand({
                      type: "panels.clearImage",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                      },
                      meta: { source: "ui", label: "Remove panel image", commit: true },
                    })
                  }
                >
                  <Trash2 size={13} />
                  <span>{LL.common.remove()}</span>
                </button>
              </div>

              <div className={styles.urlApplyRow}>
                <input
                  type="url"
                  className={styles.textInput}
                  disabled={readOnly}
                  placeholder="https://…"
                  aria-label={LL.inspector.imageUrl()}
                  value={imageUrlDraft}
                  onChange={(e) =>
                    setImageUrlEdit({
                      panelId: selectedPanel.id,
                      value: e.target.value,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleApplyImageUrl();
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={readOnly}
                  className={styles.btnSecondary}
                  onClick={handleApplyImageUrl}
                >
                  {LL.common.apply()}
                </button>
              </div>

              {selectedPanel.imageUrl && (
                <>
                  <div className={styles.field}>
                    <div className={styles.fieldLabelRow}>
                      <label className={styles.fieldLabel} htmlFor="fumetto-panel-zoom">
                        {LL.inspector.imageZoom()}
                      </label>
                      <span className={styles.fieldValue}>
                        {Math.round(selectedPanel.imageTransform.scale * 100)}%
                      </span>
                    </div>
                    <input
                      id="fumetto-panel-zoom"
                      type="range"
                      className={styles.rangeSlider}
                      min={0.5}
                      max={3}
                      step={0.05}
                      disabled={readOnly}
                      value={selectedPanel.imageTransform.scale}
                      onChange={(e) =>
                        dispatchCommand({
                          type: "panels.setImageTransform",
                          payload: {
                            pageId: activePage.id,
                            panelId: selectedPanel.id,
                            scale: Number(e.target.value),
                          },
                          meta: {
                            source: "ui",
                            label: "Zoom panel image",
                            commit: true,
                            coalesceKey: `panel-scale:${selectedPanel.id}`,
                          },
                        })
                      }
                    />
                  </div>

                  <div className={styles.fieldRow}>
                    <div className={styles.field}>
                      <div className={styles.fieldLabelRow}>
                        <label className={styles.fieldLabel} htmlFor="fumetto-panel-panx">
                          X
                        </label>
                        <span className={styles.fieldValue}>
                          {Math.round(selectedPanel.imageTransform.x)}
                        </span>
                      </div>
                      <input
                        id="fumetto-panel-panx"
                        type="range"
                        className={styles.rangeSlider}
                        min={-240}
                        max={240}
                        step={2}
                        disabled={readOnly}
                        value={selectedPanel.imageTransform.x}
                        onChange={(e) =>
                          dispatchCommand({
                            type: "panels.setImageTransform",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              x: Number(e.target.value),
                            },
                            meta: {
                              source: "ui",
                              label: "Pan panel image X",
                              commit: true,
                              coalesceKey: `panel-panx:${selectedPanel.id}`,
                            },
                          })
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <div className={styles.fieldLabelRow}>
                        <label className={styles.fieldLabel} htmlFor="fumetto-panel-pany">
                          Y
                        </label>
                        <span className={styles.fieldValue}>
                          {Math.round(selectedPanel.imageTransform.y)}
                        </span>
                      </div>
                      <input
                        id="fumetto-panel-pany"
                        type="range"
                        className={styles.rangeSlider}
                        min={-240}
                        max={240}
                        step={2}
                        disabled={readOnly}
                        value={selectedPanel.imageTransform.y}
                        onChange={(e) =>
                          dispatchCommand({
                            type: "panels.setImageTransform",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              y: Number(e.target.value),
                            },
                            meta: {
                              source: "ui",
                              label: "Pan panel image Y",
                              commit: true,
                              coalesceKey: `panel-pany:${selectedPanel.id}`,
                            },
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className={styles.field}>
                    <div className={styles.fieldLabelRow}>
                      <label className={styles.fieldLabel} htmlFor="fumetto-panel-rot">
                        {LL.inspector.imageRotation()}
                      </label>
                      <span className={styles.fieldValue}>
                        {Math.round(selectedPanel.imageTransform.rotation)}°
                      </span>
                    </div>
                    <input
                      id="fumetto-panel-rot"
                      type="range"
                      className={styles.rangeSlider}
                      min={-180}
                      max={180}
                      step={1}
                      disabled={readOnly}
                      value={selectedPanel.imageTransform.rotation}
                      onChange={(e) =>
                        dispatchCommand({
                          type: "panels.setImageTransform",
                          payload: {
                            pageId: activePage.id,
                            panelId: selectedPanel.id,
                            rotation: Number(e.target.value),
                          },
                          meta: {
                            source: "ui",
                            label: "Rotate panel image",
                            commit: true,
                            coalesceKey: `panel-rot:${selectedPanel.id}`,
                          },
                        })
                      }
                    />
                  </div>

                  <button
                    type="button"
                    disabled={readOnly}
                    className={styles.btnGhost}
                    onClick={() =>
                      dispatchCommand({
                        type: "panels.setImageTransform",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          transform: { ...DEFAULT_IMAGE_TRANSFORM },
                        },
                        meta: { source: "ui", label: "Reset image crop", commit: true },
                      })
                    }
                  >
                    <RotateCcw size={13} />
                    <span>{LL.inspector.imageReset()}</span>
                  </button>
                </>
              )}
            </section>

            {/* Filter & Background */}
            <section className={styles.inspectorSection}>
              <span className={styles.sectionTitle}>{LL.inspector.panelFilter()}</span>
              <div className={styles.pillGrid}>
                {PANEL_FILTERS.map((filterKind) => {
                  const active = (selectedPanel.filter ?? "none") === filterKind;
                  return (
                    <button
                      key={filterKind}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={active}
                      className={`${styles.pillBtn} ${
                        active ? styles.pillBtnActive : ""
                      }`}
                      onClick={() =>
                        dispatchCommand({
                          type: "panels.setFilter",
                          payload: {
                            pageId: activePage.id,
                            panelId: selectedPanel.id,
                            filter: filterKind,
                          },
                          meta: { source: "ui", label: "Set panel filter", commit: true },
                        })
                      }
                    >
                      {getFilterLabel(filterKind)}
                    </button>
                  );
                })}
              </div>

              {(doc.styleOptions.coloringMode ||
                selectedPanel.filter === "coloring") && (
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>{coloringStyleCopy.label}</span>
                  <div className={styles.segmentedGroup}>
                    {(
                      [
                        {
                          id: "coloring",
                          label: coloringStyleCopy.coloringBook,
                        },
                        {
                          id: "comic-halftone",
                          label: coloringStyleCopy.comicHalftone,
                        },
                      ] as Array<{ id: ColoringFilterStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={activeColoringStyle === opt.id}
                        className={`${styles.segmentedBtn} ${
                          activeColoringStyle === opt.id
                            ? styles.segmentedBtnActive
                            : ""
                        }`}
                        onClick={() => handleChangeColoringStyle(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.backgroundColor()}</span>
                <div className={styles.colorFieldRow}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    disabled={readOnly}
                    aria-label={LL.inspector.backgroundColor()}
                    value={selectedPanel.backgroundColor ?? "#fafafa"}
                    onChange={(e) =>
                      dispatchCommand({
                        type: "panels.update",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          patch: { backgroundColor: e.target.value },
                        },
                        meta: {
                          source: "ui",
                          label: "Panel background color",
                          commit: true,
                          coalesceKey: `panel-bg:${selectedPanel.id}`,
                        },
                      })
                    }
                  />
                  <div className={styles.swatchRow}>
                    {PAGE_BG_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.swatchBtn} ${
                          selectedPanel.backgroundColor?.toLowerCase() === swatch
                            ? styles.swatchBtnActive
                            : ""
                        }`}
                        style={{ backgroundColor: swatch }}
                        aria-label={swatch}
                        onClick={() =>
                          dispatchCommand({
                            type: "panels.update",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              patch: { backgroundColor: swatch },
                            },
                            meta: {
                              source: "ui",
                              label: "Panel background color",
                              commit: true,
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* Caption & Prompts */}
            <section className={styles.inspectorSection}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-panel-caption">
                  {LL.inspector.panelCaption()}
                </label>
                <input
                  id="fumetto-panel-caption"
                  type="text"
                  className={styles.textInput}
                  disabled={readOnly}
                  value={selectedPanel.caption ?? ""}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "panels.setCaption",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                        caption: e.target.value,
                        captionPosition: selectedPanel.captionPosition ?? "top",
                      },
                      meta: {
                        source: "ui",
                        label: "Edit panel caption",
                        commit: true,
                        coalesceKey: `panel-caption:${selectedPanel.id}`,
                      },
                    })
                  }
                />
                <div className={styles.segmentedGroup}>
                  {(["top", "bottom"] as const).map((pos) => {
                    const active = (selectedPanel.captionPosition ?? "top") === pos;
                    return (
                      <button
                        key={pos}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={active}
                        className={`${styles.segmentedBtn} ${
                          active ? styles.segmentedBtnActive : ""
                        }`}
                        onClick={() =>
                          dispatchCommand({
                            type: "panels.setCaption",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              caption: selectedPanel.caption ?? "",
                              captionPosition: pos,
                            },
                            meta: {
                              source: "ui",
                              label: "Change caption position",
                              commit: true,
                            },
                          })
                        }
                      >
                        {pos === "top"
                          ? LL.inspector.captionTop()
                          : LL.inspector.captionBottom()}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-panel-placeholder">
                  {LL.inspector.placeholderPrompt()}
                </label>
                <textarea
                  id="fumetto-panel-placeholder"
                  className={styles.textArea}
                  disabled={readOnly}
                  value={selectedPanel.placeholderPrompt ?? ""}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "panels.update",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                        patch: {
                          placeholderPrompt: e.target.value || undefined,
                        },
                      },
                      meta: {
                        source: "ui",
                        label: "Edit placeholder prompt",
                        commit: true,
                        coalesceKey: `panel-placeholder:${selectedPanel.id}`,
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-panel-alt">
                  {LL.inspector.altText()}
                </label>
                <input
                  id="fumetto-panel-alt"
                  type="text"
                  className={styles.textInput}
                  disabled={readOnly}
                  value={selectedPanel.altText ?? ""}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "panels.update",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                        patch: { altText: e.target.value || undefined },
                      },
                      meta: {
                        source: "ui",
                        label: "Edit panel alt text",
                        commit: true,
                        coalesceKey: `panel-alt:${selectedPanel.id}`,
                      },
                    })
                  }
                />
              </div>
            </section>

            {/* Linked Characters */}
            <section className={styles.inspectorSection}>
              <div className={styles.fieldLabelRow}>
                <span className={styles.sectionTitle}>
                  {LL.inspector.panelCharacters()}
                </span>
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ height: 22, minHeight: 22, padding: "0 6px", fontSize: 11 }}
                  onClick={() => setCharacterBibleOpen(true)}
                >
                  <Users size={12} />
                  <span>{LL.common.edit()}</span>
                </button>
              </div>

              {doc.characters.length === 0 ? (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setCharacterBibleOpen(true)}
                >
                  <Users size={13} />
                  <span>{LL.characters.addCharacter()}</span>
                </button>
              ) : (
                <div className={styles.characterChipGrid}>
                  {doc.characters.map((char) => {
                    const linked =
                      selectedPanel.characterIds?.includes(char.id) ?? false;
                    return (
                      <button
                        key={char.id}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={linked}
                        className={`${styles.characterChip} ${
                          linked ? styles.characterChipActive : ""
                        }`}
                        onClick={() => {
                          const current = selectedPanel.characterIds ?? [];
                          const next = linked
                            ? current.filter((id) => id !== char.id)
                            : [...current, char.id];
                          dispatchCommand({
                            type: "panels.update",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              patch: {
                                characterIds: next.length > 0 ? next : undefined,
                              },
                            },
                            meta: {
                              source: "ui",
                              label: "Toggle panel character",
                              commit: true,
                            },
                          });
                        }}
                      >
                        {char.palette?.[0] && (
                          <span
                            className={styles.charSwatchDot}
                            style={{ backgroundColor: char.palette[0] }}
                          />
                        )}
                        <span>{char.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Split & Delete Panel */}
            {!readOnly && (
              <section className={styles.inspectorSection}>
                <div className={styles.buttonRowSpread}>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() =>
                      dispatchCommand({
                        type: "panels.split",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          direction: "vertical",
                          ratio: 0.5,
                        },
                        meta: { source: "ui", label: "Split panel vertically", commit: true },
                      })
                    }
                  >
                    <SplitSquareHorizontal size={13} />
                    <span>{LL.inspector.splitVertical()}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() =>
                      dispatchCommand({
                        type: "panels.split",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          direction: "horizontal",
                          ratio: 0.5,
                        },
                        meta: { source: "ui", label: "Split panel horizontally", commit: true },
                      })
                    }
                  >
                    <SplitSquareVertical size={13} />
                    <span>{LL.inspector.splitHorizontal()}</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={panelCount <= 1}
                  className={styles.btnDanger}
                  onClick={() => {
                    dispatchCommand({
                      type: "panels.delete",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                      },
                      meta: { source: "ui", label: "Delete panel", commit: true },
                    });
                    clearSelection();
                  }}
                >
                  <Trash2 size={13} />
                  <span>{LL.common.delete()}</span>
                </button>
              </section>
            )}
          </>
        )}

        {/* ================================================================ */}
        {/* BUBBLE SETTINGS                                                  */}
        {/* ================================================================ */}
        {contextKind === "bubble" && selectedBubble && (
          <>
            <section className={styles.inspectorSection}>
              <span className={styles.sectionTitle}>{LL.inspector.bubbleVariant()}</span>
              <div className={styles.pillGrid}>
                {BUBBLE_VARIANTS.map((variant) => {
                  const active = selectedBubble.variant === variant;
                  return (
                    <button
                      key={variant}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={active}
                      className={`${styles.pillBtn} ${
                        active ? styles.pillBtnActive : ""
                      }`}
                      onClick={() =>
                        dispatchCommand({
                          type: "bubbles.update",
                          payload: {
                            pageId: activePage.id,
                            bubbleId: selectedBubble.id,
                            patch: { variant },
                          },
                          meta: { source: "ui", label: "Change bubble style", commit: true },
                        })
                      }
                    >
                      {getBubbleVariantLabel(variant)}
                    </button>
                  );
                })}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-bubble-text">
                  {LL.inspector.bubbleText()}
                </label>
                <textarea
                  id="fumetto-bubble-text"
                  className={styles.textArea}
                  disabled={readOnly}
                  value={selectedBubble.text}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { text: e.target.value },
                      },
                      meta: {
                        source: "ui",
                        label: "Edit bubble text",
                        commit: true,
                        coalesceKey: `bubble-text:${selectedBubble.id}`,
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-bubble-speaker">
                  {LL.inspector.bubbleSpeaker()}
                </label>
                <input
                  id="fumetto-bubble-speaker"
                  type="text"
                  list="fumetto-speaker-suggestions"
                  className={styles.textInput}
                  disabled={readOnly}
                  value={selectedBubble.speaker ?? ""}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { speaker: e.target.value || undefined },
                      },
                      meta: {
                        source: "ui",
                        label: "Edit bubble speaker",
                        commit: true,
                        coalesceKey: `bubble-speaker:${selectedBubble.id}`,
                      },
                    })
                  }
                />
                {doc.characters.length > 0 && (
                  <datalist id="fumetto-speaker-suggestions">
                    {doc.characters.map((char) => (
                      <option key={char.id} value={char.name} />
                    ))}
                  </datalist>
                )}
              </div>
            </section>

            {/* Typography (CS/SK/PL Verified Fonts Only) */}
            <section className={styles.inspectorSection}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-bubble-font">
                  {LL.inspector.fontFamily()}
                </label>
                <select
                  id="fumetto-bubble-font"
                  className={styles.selectInput}
                  disabled={readOnly}
                  value={
                    getComicFont(
                      selectedBubble.fontFamily ??
                        doc.styleOptions.defaultFontFamily,
                    )?.family ?? COMIC_FONTS[0].family
                  }
                  onChange={(e) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { fontFamily: e.target.value },
                      },
                      meta: { source: "ui", label: "Change bubble font", commit: true },
                    })
                  }
                >
                  {COMIC_FONTS.map((font) => (
                    <option
                      key={font.id}
                      value={font.family}
                      style={{ fontFamily: font.stack }}
                    >
                      {font.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <label className={styles.fieldLabel} htmlFor="fumetto-bubble-size">
                    {LL.inspector.fontSize()}
                  </label>
                  <span className={styles.fieldValue}>
                    {selectedBubble.fontSize ?? doc.styleOptions.defaultFontSize} px
                  </span>
                </div>
                <input
                  id="fumetto-bubble-size"
                  type="range"
                  className={styles.rangeSlider}
                  min={10}
                  max={48}
                  step={1}
                  disabled={readOnly}
                  value={
                    selectedBubble.fontSize ?? doc.styleOptions.defaultFontSize
                  }
                  onChange={(e) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { fontSize: Number(e.target.value) },
                      },
                      meta: {
                        source: "ui",
                        label: "Change bubble font size",
                        commit: true,
                        coalesceKey: `bubble-size:${selectedBubble.id}`,
                      },
                    })
                  }
                />
                <div className={styles.buttonRow}>
                  {FONT_SIZE_PRESETS.map((preset) => {
                    const active =
                      (selectedBubble.fontSize ??
                        doc.styleOptions.defaultFontSize) === preset.size;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.pillBtn} ${
                          active ? styles.pillBtnActive : ""
                        }`}
                        style={{ height: 22, padding: "0 6px", fontSize: 10.5 }}
                        onClick={() =>
                          dispatchCommand({
                            type: "bubbles.update",
                            payload: {
                              pageId: activePage.id,
                              bubbleId: selectedBubble.id,
                              patch: { fontSize: preset.size },
                            },
                            meta: {
                              source: "ui",
                              label: "Change bubble font size",
                              commit: true,
                            },
                          })
                        }
                      >
                        {preset.size}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.textAlign()}</span>
                <div className={styles.segmentedGroup}>
                  {(
                    [
                      { id: "left", icon: AlignLeft, label: LL.inspector.alignLeft() },
                      { id: "center", icon: AlignCenter, label: LL.inspector.alignCenter() },
                      { id: "right", icon: AlignRight, label: LL.inspector.alignRight() },
                    ] as const
                  ).map((align) => {
                    const Icon = align.icon;
                    const active = (selectedBubble.textAlign ?? "center") === align.id;
                    return (
                      <button
                        key={align.id}
                        type="button"
                        disabled={readOnly}
                        data-tooltip={align.label}
                        data-tooltip-placement="top"
                        aria-label={align.label}
                        aria-pressed={active}
                        className={`${styles.segmentedBtn} ${
                          active ? styles.segmentedBtnActive : ""
                        }`}
                        onClick={() =>
                          dispatchCommand({
                            type: "bubbles.update",
                            payload: {
                              pageId: activePage.id,
                              bubbleId: selectedBubble.id,
                              patch: { textAlign: align.id },
                            },
                            meta: {
                              source: "ui",
                              label: "Change text alignment",
                              commit: true,
                            },
                          })
                        }
                      >
                        <Icon size={14} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Colors & Rough Edge */}
            <section className={styles.inspectorSection}>
              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.fillColor()}</span>
                <div className={styles.colorFieldRow}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    disabled={readOnly}
                    aria-label={LL.inspector.fillColor()}
                    value={selectedBubble.fill ?? "#ffffff"}
                    onChange={(e) =>
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { fill: e.target.value },
                        },
                        meta: {
                          source: "ui",
                          label: "Change bubble fill",
                          commit: true,
                          coalesceKey: `bubble-fill:${selectedBubble.id}`,
                        },
                      })
                    }
                  />
                  <div className={styles.swatchRow}>
                    {BUBBLE_FILL_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.swatchBtn} ${
                          selectedBubble.fill?.toLowerCase() === swatch
                            ? styles.swatchBtnActive
                            : ""
                        }`}
                        style={{ backgroundColor: swatch }}
                        aria-label={swatch}
                        onClick={() =>
                          dispatchCommand({
                            type: "bubbles.update",
                            payload: {
                              pageId: activePage.id,
                              bubbleId: selectedBubble.id,
                              patch: { fill: swatch },
                            },
                            meta: {
                              source: "ui",
                              label: "Change bubble fill",
                              commit: true,
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.strokeColor()}</span>
                <div className={styles.colorFieldRow}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    disabled={readOnly}
                    aria-label={LL.inspector.strokeColor()}
                    value={selectedBubble.stroke ?? "#18181b"}
                    onChange={(e) =>
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { stroke: e.target.value },
                        },
                        meta: {
                          source: "ui",
                          label: "Change bubble outline",
                          commit: true,
                          coalesceKey: `bubble-stroke:${selectedBubble.id}`,
                        },
                      })
                    }
                  />
                  <div className={styles.swatchRow}>
                    {INK_COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.swatchBtn} ${
                          selectedBubble.stroke?.toLowerCase() === swatch
                            ? styles.swatchBtnActive
                            : ""
                        }`}
                        style={{ backgroundColor: swatch }}
                        aria-label={swatch}
                        onClick={() =>
                          dispatchCommand({
                            type: "bubbles.update",
                            payload: {
                              pageId: activePage.id,
                              bubbleId: selectedBubble.id,
                              patch: { stroke: swatch },
                            },
                            meta: {
                              source: "ui",
                              label: "Change bubble outline",
                              commit: true,
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.textColor()}</span>
                <div className={styles.colorFieldRow}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    disabled={readOnly}
                    aria-label={LL.inspector.textColor()}
                    value={selectedBubble.textColor ?? "#18181b"}
                    onChange={(e) =>
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { textColor: e.target.value },
                        },
                        meta: {
                          source: "ui",
                          label: "Change bubble text color",
                          commit: true,
                          coalesceKey: `bubble-txtc:${selectedBubble.id}`,
                        },
                      })
                    }
                  />
                  <div className={styles.swatchRow}>
                    {INK_COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.swatchBtn} ${
                          selectedBubble.textColor?.toLowerCase() === swatch
                            ? styles.swatchBtnActive
                            : ""
                        }`}
                        style={{ backgroundColor: swatch }}
                        aria-label={swatch}
                        onClick={() =>
                          dispatchCommand({
                            type: "bubbles.update",
                            payload: {
                              pageId: activePage.id,
                              bubbleId: selectedBubble.id,
                              patch: { textColor: swatch },
                            },
                            meta: {
                              source: "ui",
                              label: "Change bubble text color",
                              commit: true,
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className={styles.toggleRow}>
                <span className={styles.toggleLabel}>{LL.inspector.roughEdge()}</span>
                <InkSwitch
                  checked={Boolean(selectedBubble.rough)}
                  disabled={readOnly}
                  aria-label={LL.inspector.roughEdge()}
                  onChange={(next) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { rough: next },
                      },
                      meta: { source: "ui", label: "Toggle rough ink edge", commit: true },
                    })
                  }
                />
              </div>
            </section>

            {/* Tail Controls */}
            <section className={styles.inspectorSection}>
              <div className={styles.toggleRow}>
                <span className={styles.toggleLabel}>{LL.inspector.tailEnabled()}</span>
                <InkSwitch
                  checked={Boolean(selectedBubble.tail?.enabled)}
                  disabled={readOnly}
                  aria-label={LL.inspector.tailEnabled()}
                  onChange={(next) =>
                    dispatchCommand({
                      type: "bubbles.setTail",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        tail: { enabled: next },
                      },
                      meta: { source: "ui", label: "Toggle bubble tail", commit: true },
                    })
                  }
                />
              </div>

              {selectedBubble.tail?.enabled && (
                <>
                  <div className={styles.field}>
                    <span className={styles.fieldLabel}>{LL.inspector.tailStyle()}</span>
                    <div className={styles.segmentedGroup}>
                      {(
                        [
                          { id: "curved", label: LL.inspector.tailCurved() },
                          { id: "straight", label: LL.inspector.tailStraight() },
                          { id: "thought", label: LL.inspector.tailThought() },
                        ] as Array<{ id: BubbleTailStyle; label: string }>
                      ).map((opt) => {
                        const active =
                          (selectedBubble.tail?.style ?? "curved") === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={readOnly}
                            aria-pressed={active}
                            className={`${styles.segmentedBtn} ${
                              active ? styles.segmentedBtnActive : ""
                            }`}
                            onClick={() =>
                              dispatchCommand({
                                type: "bubbles.setTail",
                                payload: {
                                  pageId: activePage.id,
                                  bubbleId: selectedBubble.id,
                                  tail: { style: opt.id },
                                },
                                meta: {
                                  source: "ui",
                                  label: "Change tail style",
                                  commit: true,
                                },
                              })
                            }
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={styles.field}>
                    <div className={styles.fieldLabelRow}>
                      <label className={styles.fieldLabel} htmlFor="fumetto-tail-bend">
                        {LL.inspector.tailBend()}
                      </label>
                      <span className={styles.fieldValue}>
                        {Math.round(selectedBubble.tail.bend)}
                      </span>
                    </div>
                    <input
                      id="fumetto-tail-bend"
                      type="range"
                      className={styles.rangeSlider}
                      min={-120}
                      max={120}
                      step={2}
                      disabled={readOnly}
                      value={selectedBubble.tail.bend}
                      onChange={(e) =>
                        dispatchCommand({
                          type: "bubbles.setTail",
                          payload: {
                            pageId: activePage.id,
                            bubbleId: selectedBubble.id,
                            tail: { bend: Number(e.target.value) },
                          },
                          meta: {
                            source: "ui",
                            label: "Adjust tail bend",
                            commit: true,
                            coalesceKey: `bubble-bend:${selectedBubble.id}`,
                          },
                        })
                      }
                    />
                  </div>
                </>
              )}
            </section>

            {/* Z-Order, Lock, Duplicate & Delete */}
            {!readOnly && (
              <section className={styles.inspectorSection}>
                <div className={styles.toggleRow}>
                  <span className={styles.toggleLabel}>{LL.inspector.lockItem()}</span>
                  <InkSwitch
                    checked={Boolean(selectedBubble.locked)}
                    aria-label={LL.inspector.lockItem()}
                    onChange={(next) =>
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { locked: next },
                        },
                        meta: { source: "ui", label: "Toggle lock bubble", commit: true },
                      })
                    }
                  />
                </div>

                <div className={styles.buttonRowSpread}>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() =>
                      dispatchCommand({
                        type: "bubbles.bringForward",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                        },
                        meta: { source: "ui", label: "Bring bubble forward", commit: true },
                      })
                    }
                  >
                    <ArrowUp size={13} />
                    <span>{LL.inspector.bringForward()}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() =>
                      dispatchCommand({
                        type: "bubbles.sendBackward",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                        },
                        meta: { source: "ui", label: "Send bubble backward", commit: true },
                      })
                    }
                  >
                    <ArrowDown size={13} />
                    <span>{LL.inspector.sendBackward()}</span>
                  </button>
                </div>

                <div className={styles.buttonRowSpread}>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => {
                      const res = dispatchCommand({
                        type: "bubbles.duplicate",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                        },
                        meta: { source: "ui", label: "Duplicate bubble", commit: true },
                      }) as { ok?: boolean; data?: { bubbleId?: string } } | undefined;
                      if (res?.ok && res.data?.bubbleId) {
                        selectBubble(res.data.bubbleId);
                      }
                    }}
                  >
                    <Copy size={13} />
                    <span>{LL.common.duplicate()}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.btnDanger}
                    onClick={() => {
                      dispatchCommand({
                        type: "bubbles.delete",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                        },
                        meta: { source: "ui", label: "Delete bubble", commit: true },
                      });
                      clearSelection();
                    }}
                  >
                    <Trash2 size={13} />
                    <span>{LL.common.delete()}</span>
                  </button>
                </div>
              </section>
            )}
          </>
        )}

        {/* ================================================================ */}
        {/* STICKER SETTINGS                                                 */}
        {/* ================================================================ */}
        {contextKind === "sticker" && selectedSticker && (
          <>
            <section className={styles.inspectorSection}>
              <span className={styles.sectionTitle}>{LL.inspector.stickerKind()}</span>
              <div className={styles.stickerGrid}>
                {EDUCATIONAL_STICKERS.map((spec) => {
                  const active = selectedSticker.kind === spec.kind;
                  const stickerLabel = getStickerLabel(spec.kind, LL);
                  return (
                    <button
                      key={spec.kind}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={active}
                      data-tooltip={stickerLabel}
                      data-tooltip-placement="top"
                      aria-label={stickerLabel}
                      className={`${styles.stickerOptionBtn} ${
                        active ? styles.stickerOptionActive : ""
                      }`}
                      onClick={() =>
                        dispatchCommand({
                          type: "stickers.update",
                          payload: {
                            pageId: activePage.id,
                            stickerId: selectedSticker.id,
                            patch: { kind: spec.kind },
                          },
                          meta: { source: "ui", label: "Change sticker", commit: true },
                        })
                      }
                    >
                      <svg viewBox="0 0 64 64" width={26} height={26} aria-hidden="true">
                        {renderStickerGraphic(spec.kind, selectedSticker.color ?? spec.defaultColor)}
                      </svg>
                    </button>
                  );
                })}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="fumetto-sticker-label">
                  {LL.inspector.stickerLabel()}
                </label>
                <input
                  id="fumetto-sticker-label"
                  type="text"
                  className={styles.textInput}
                  disabled={readOnly}
                  value={selectedSticker.label ?? ""}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "stickers.update",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                        patch: { label: e.target.value || undefined },
                      },
                      meta: {
                        source: "ui",
                        label: "Edit sticker label",
                        commit: true,
                        coalesceKey: `sticker-label:${selectedSticker.id}`,
                      },
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <span className={styles.fieldLabel}>{LL.inspector.stickerColor()}</span>
                <div className={styles.colorFieldRow}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    disabled={readOnly}
                    aria-label={LL.inspector.stickerColor()}
                    value={selectedSticker.color ?? "#f59e0b"}
                    onChange={(e) =>
                      dispatchCommand({
                        type: "stickers.update",
                        payload: {
                          pageId: activePage.id,
                          stickerId: selectedSticker.id,
                          patch: { color: e.target.value },
                        },
                        meta: {
                          source: "ui",
                          label: "Change sticker color",
                          commit: true,
                          coalesceKey: `sticker-color:${selectedSticker.id}`,
                        },
                      })
                    }
                  />
                  <div className={styles.swatchRow}>
                    {INK_COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        className={`${styles.swatchBtn} ${
                          selectedSticker.color?.toLowerCase() === swatch
                            ? styles.swatchBtnActive
                            : ""
                        }`}
                        style={{ backgroundColor: swatch }}
                        aria-label={swatch}
                        onClick={() =>
                          dispatchCommand({
                            type: "stickers.update",
                            payload: {
                              pageId: activePage.id,
                              stickerId: selectedSticker.id,
                              patch: { color: swatch },
                            },
                            meta: {
                              source: "ui",
                              label: "Change sticker color",
                              commit: true,
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className={styles.field}>
                <div className={styles.fieldLabelRow}>
                  <label className={styles.fieldLabel} htmlFor="fumetto-sticker-rot">
                    {LL.inspector.imageRotation()}
                  </label>
                  <span className={styles.fieldValue}>
                    {Math.round(selectedSticker.rotation ?? 0)}°
                  </span>
                </div>
                <input
                  id="fumetto-sticker-rot"
                  type="range"
                  className={styles.rangeSlider}
                  min={-180}
                  max={180}
                  step={1}
                  disabled={readOnly}
                  value={selectedSticker.rotation ?? 0}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "stickers.update",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                        patch: { rotation: Number(e.target.value) },
                      },
                      meta: {
                        source: "ui",
                        label: "Rotate sticker",
                        commit: true,
                        coalesceKey: `sticker-rot:${selectedSticker.id}`,
                      },
                    })
                  }
                />
              </div>

              {!readOnly && (
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={() => {
                    dispatchCommand({
                      type: "stickers.delete",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                      },
                      meta: { source: "ui", label: "Delete sticker", commit: true },
                    });
                    clearSelection();
                  }}
                >
                  <Trash2 size={13} />
                  <span>{LL.common.delete()}</span>
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
