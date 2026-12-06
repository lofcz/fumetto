import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  ImagePlus,
  RotateCcw,
  Sigma,
  SquareDashed,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  EDUCATIONAL_STICKERS,
  normalizeStickerKind,
  renderImageTextArtwork,
  renderStickerGraphic,
} from "@/components/Canvas/StickerLayer";
import {
  InkColorSwatchRow,
  InkInput,
  InkScrollArea,
  InkSelect,
  InkSlider,
  InkSwitch,
  InkTabs,
  InkTextarea,
  PanelSection,
  panelSectionStyles,
  type InkSelectOption,
  type InkTabItem,
} from "@/components/ui";
import {
  COMIC_FONTS,
  FONT_SIZE_PRESETS,
  getComicFont,
} from "@/configs/fonts";
import { COMIC_THEME_LIST, type ComicThemeSpec } from "@/configs/themes";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { PAGE_FORMAT_IDS } from "@/model/pageFormats";
import { DEFAULT_IMAGE_TRANSFORM } from "@/model/presets";
import type { ColoringFilterStyle } from "@/playback/coloringFilter";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type {
  BubbleTailStyle,
  BubbleVariant,
  ComicPage,
  ComicThemeId,
  FrameNode,
  FumettoLocale,
  PageFormatId,
  PanelBorderStyle,
  PanelFilterKind,
} from "@/types/comic";
import {
  findMathRanges,
  wrapSelectionAsFimBlank,
} from "@/utils/bubbleMathFim";
import {
  computeImageTextLayout,
  getDefaultImageTextLabel,
  IMAGE_TEXT_PRESET_SPECS,
  isImageTextStickerKind,
} from "@/utils/stickerArtwork";
import { getStickerLabel } from "./editorHelpers";
import styles from "./InspectorPanel.module.scss";
import {
  ArrangeBar,
  BorderStylePicker,
  BubbleTypePicker,
  InkStylePicker,
  PageFormatIcon,
  PanelSplitActions,
  TailStylePicker,
} from "./pickers/ComicVisualPickers";
import {
  PanelEffectPicker,
  PanelTonePicker,
} from "./pickers/ToneEffectPickers";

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

type InspectorContextKind = "page" | "panel" | "bubble" | "sticker";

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
] as const;

const BUBBLE_FILL_SWATCHES = [
  "#ffffff",
  "#fef9c3",
  "#fef3c7",
  "#dbeafe",
  "#dcfce7",
  "#fee2e2",
  "#18181b",
] as const;

const INK_COLOR_SWATCHES = [
  "#18181b",
  "#3f3f46",
  "#1d4ed8",
  "#dc2626",
  "#15803d",
  "#b45309",
  "#ffffff",
] as const;

interface InspectorExtraCopy {
  sectionToneEffects: string;
  screentoneLabel: string;
  actionEffectLabel: string;
  imageTextLabel: string;
}

const INSPECTOR_EXTRA_COPY: Readonly<Record<FumettoLocale, InspectorExtraCopy>> =
  {
    en: {
      sectionToneEffects: "Tone & Effects",
      screentoneLabel: "Screentone",
      actionEffectLabel: "Action effect",
      imageTextLabel: "Image text",
    },
    cs: {
      sectionToneEffects: "Rastr a efekty",
      screentoneLabel: "Komiksový rastr",
      actionEffectLabel: "Akční efekt",
      imageTextLabel: "Text v obraze",
    },
    sk: {
      sectionToneEffects: "Raster a efekty",
      screentoneLabel: "Komiksový raster",
      actionEffectLabel: "Akčný efekt",
      imageTextLabel: "Text v obraze",
    },
    pl: {
      sectionToneEffects: "Raster i efekty",
      screentoneLabel: "Raster komiksowy",
      actionEffectLabel: "Efekt akcji",
      imageTextLabel: "Tekst na obrazie",
    },
  };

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

/**
 * Finds a directly mergeable sibling leaf panel in the BSP tree so merging
 * removes the sibling and expands the selected panel to fill their shared split.
 */
function findMergeableSiblingPanelId(
  root: FrameNode,
  panelId: string,
): string | null {
  if (root.kind === "leaf") return null;
  if (root.first.kind === "leaf" && root.second.kind === "leaf") {
    if (root.first.panelId === panelId) return root.second.panelId;
    if (root.second.panelId === panelId) return root.first.panelId;
    return null;
  }
  return (
    findMergeableSiblingPanelId(root.first, panelId) ??
    findMergeableSiblingPanelId(root.second, panelId)
  );
}

const ThemePreviewArtwork: React.FC<{ theme: ComicThemeSpec }> = ({ theme }) => {
  const isRough = theme.borderStyle === "rough";
  const strokeDash = isRough ? "6 1.2" : undefined;
  const sw = Math.min(2.4, Math.max(1.4, theme.borderWidth * 0.72));

  return (
    <svg
      viewBox="0 0 128 80"
      className={styles.themePreviewSvg}
      aria-hidden="true"
    >
      <rect x={0} y={0} width={128} height={80} fill={theme.pageBg} />

      {/* Top-left frame with caption bar */}
      <rect
        x={8}
        y={8}
        width={60}
        height={30}
        rx={isRough ? 2 : 1}
        fill={theme.panelBg}
        stroke={theme.borderColor}
        strokeWidth={sw}
        strokeDasharray={strokeDash}
      />
      <rect
        x={12}
        y={12}
        width={30}
        height={7}
        rx={1.5}
        fill={theme.captionFill}
        stroke={theme.forceColoringMode ? theme.borderColor : "none"}
        strokeWidth={theme.forceColoringMode ? 0.8 : 0}
      />
      <line
        x1={15}
        y1={15.5}
        x2={38}
        y2={15.5}
        stroke={theme.captionTextColor}
        strokeWidth={1.6}
        strokeLinecap="round"
        opacity={0.75}
      />

      {/* Top-right frame with speech bubble */}
      <rect
        x={73}
        y={8}
        width={47}
        height={30}
        rx={isRough ? 2 : 1}
        fill={theme.panelBg}
        stroke={theme.borderColor}
        strokeWidth={sw}
        strokeDasharray={strokeDash}
      />
      <rect
        x={81}
        y={13}
        width={31}
        height={16}
        rx={7}
        fill={theme.bubbleFill}
        stroke={theme.bubbleStroke}
        strokeWidth={1.3}
      />
      <polygon
        points="92,28 97,28 91,34"
        fill={theme.bubbleFill}
        stroke={theme.bubbleStroke}
        strokeWidth={1.1}
        strokeLinejoin="round"
      />
      <line
        x1={88}
        y1={19}
        x2={105}
        y2={19}
        stroke={theme.bubbleTextColor}
        strokeWidth={1.5}
        strokeLinecap="round"
        opacity={0.85}
      />
      <line
        x1={90}
        y1={23}
        x2={102}
        y2={23}
        stroke={theme.bubbleTextColor}
        strokeWidth={1.5}
        strokeLinecap="round"
        opacity={0.55}
      />

      {/* Bottom-left frame with SFX accent */}
      <rect
        x={8}
        y={43}
        width={44}
        height={29}
        rx={isRough ? 2 : 1}
        fill={theme.panelBg}
        stroke={theme.borderColor}
        strokeWidth={sw}
        strokeDasharray={strokeDash}
      />
      <polygon
        points="22,50 26,54 32,51 30,57 36,61 29,62 28,67 23,63 17,65 19,59 15,55 21,55"
        fill={theme.forceColoringMode ? "none" : theme.sfxColor}
        stroke={theme.forceColoringMode ? theme.borderColor : "none"}
        strokeWidth={1.3}
        opacity={theme.forceColoringMode ? 0.9 : 0.88}
      />

      {/* Bottom-right frame with dialogue bubble */}
      <rect
        x={57}
        y={43}
        width={63}
        height={29}
        rx={isRough ? 2 : 1}
        fill={theme.panelBg}
        stroke={theme.borderColor}
        strokeWidth={sw}
        strokeDasharray={strokeDash}
      />
      <rect
        x={64}
        y={49}
        width={48}
        height={17}
        rx={8}
        fill={theme.bubbleFill}
        stroke={theme.bubbleStroke}
        strokeWidth={1.3}
      />
      <line
        x1={73}
        y1={55.5}
        x2={103}
        y2={55.5}
        stroke={theme.bubbleTextColor}
        strokeWidth={1.6}
        strokeLinecap="round"
        opacity={0.85}
      />
      <line
        x1={77}
        y1={60}
        x2={98}
        y2={60}
        stroke={theme.bubbleTextColor}
        strokeWidth={1.5}
        strokeLinecap="round"
        opacity={0.5}
      />
    </svg>
  );
};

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
  const extraCopy =
    INSPECTOR_EXTRA_COPY[effectiveLocale] ?? INSPECTOR_EXTRA_COPY.en;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bubbleTextRef = useRef<HTMLTextAreaElement | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [imageUrlEdit, setImageUrlEdit] = useState<{
    panelId: string;
    value: string;
  } | null>(null);
  const [tabsByContext, setTabsByContext] = useState<
    Record<InspectorContextKind, string>
  >({
    page: "design",
    panel: "image",
    bubble: "style",
    sticker: "sticker",
  });

  const activePage = useMemo(() => {
    if (explicitPage) return explicitPage;
    if (activePageId) {
      const found = doc.pages.find((p) => p.id === activePageId);
      if (found) return found;
    }
    return doc.pages[activePageIndex] ?? doc.pages[0];
  }, [explicitPage, activePageId, activePageIndex, doc.pages]);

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

  const contextKind: InspectorContextKind = selectedBubble
    ? "bubble"
    : selectedSticker
      ? "sticker"
      : selectedPanel
        ? "panel"
        : "page";

  const contextTabs = useMemo<ReadonlyArray<InkTabItem>>(() => {
    switch (contextKind) {
      case "page":
        return [
          { key: "design", label: LL.inspector.designTab() },
          { key: "page", label: LL.inspector.pageTab() },
        ];
      case "panel":
        return [
          { key: "image", label: LL.inspector.imageTab() },
          { key: "panel", label: LL.inspector.panelTab() },
        ];
      case "bubble":
        return [
          { key: "style", label: LL.inspector.styleTab() },
          { key: "text", label: LL.inspector.textTab() },
        ];
      case "sticker":
        return [{ key: "sticker", label: LL.inspector.stickerTab() }];
    }
  }, [contextKind, LL]);

  const activeTab = useMemo(() => {
    const saved = tabsByContext[contextKind];
    if (contextTabs.some((t) => t.key === saved)) return saved;
    return contextTabs[0]?.key ?? "design";
  }, [tabsByContext, contextKind, contextTabs]);

  const handleTabChange = useCallback(
    (nextKey: string) => {
      setTabsByContext((prev) =>
        prev[contextKind] === nextKey ? prev : { ...prev, [contextKind]: nextKey },
      );
    },
    [contextKind],
  );

  const mergeableSiblingId = useMemo(() => {
    if (!activePage || !selectedPanel) return null;
    return findMergeableSiblingPanelId(activePage.frameTree, selectedPanel.id);
  }, [activePage, selectedPanel]);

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
        payload: { coloringStyle: nextStyle },
        meta: { source: "ui", label: "Change B&W ink style", commit: true },
      });
    },
    [readOnly, activeColoringStyle, dispatchCommand],
  );

  const handlePanelImageFile = useCallback(
    async (file: File) => {
      if (!activePage || !selectedPanel || readOnly) return;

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

  const handlePanelFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      await handlePanelImageFile(file);
    },
    [handlePanelImageFile],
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

  const bubbleVariantLabels = useMemo<Record<BubbleVariant, string>>(
    () => ({
      speech: LL.bubbles.speech(),
      thought: LL.bubbles.thought(),
      shout: LL.bubbles.shout(),
      whisper: LL.bubbles.whisper(),
      caption: LL.bubbles.caption(),
      narration: LL.bubbles.narration(),
      sfx: LL.bubbles.sfx(),
      "blank-fill": LL.bubbles.blankFill(),
      "round-rect": LL.bubbles.roundRect(),
      radio: LL.bubbles.radio(),
      wavy: LL.bubbles.wavy(),
      burst: LL.bubbles.burst(),
      "double-border": LL.bubbles.doubleBorder(),
      ribbon: LL.bubbles.ribbon(),
      "sticky-note": LL.bubbles.stickyNote(),
      "focus-lines": LL.bubbles.focusLines(),
    }),
    [LL],
  );

  const tailStyleLabels = useMemo<Record<BubbleTailStyle, string>>(
    () => ({
      curved: LL.inspector.tailCurved(),
      straight: LL.inspector.tailStraight(),
      thought: LL.inspector.tailThoughtShort(),
    }),
    [LL],
  );

  const borderStyleLabels = useMemo<Record<PanelBorderStyle, string>>(
    () => ({
      clean: LL.inspector.borderShortClean(),
      rough: LL.inspector.borderShortRough(),
      none: LL.inspector.borderShortNone(),
    }),
    [LL],
  );

  const inkStyleLabels = useMemo(
    () => ({
      coloring: LL.inspector.bwInkColoring(),
      halftone: LL.inspector.bwInkHalftone(),
    }),
    [LL],
  );

  const fontOptions = useMemo<ReadonlyArray<InkSelectOption<string>>>(
    () =>
      COMIC_FONTS.map((font) => ({
        value: font.family,
        label: font.label,
        style: { fontFamily: font.stack },
      })),
    [],
  );

  const formatOptions = useMemo<ReadonlyArray<InkSelectOption<PageFormatId>>>(
    () =>
      PAGE_FORMAT_IDS.map((formatId) => ({
        value: formatId,
        label: LL.formats[FORMAT_I18N_KEY[formatId]](),
        icon: <PageFormatIcon formatId={formatId} size={15} />,
      })),
    [LL],
  );

  const filterOptions = useMemo<
    ReadonlyArray<InkSelectOption<PanelFilterKind>>
  >(
    () =>
      PANEL_FILTERS.map((filterKind) => ({
        value: filterKind,
        label:
          filterKind === "none"
            ? LL.inspector.filterNone()
            : filterKind === "coloring"
              ? LL.inspector.filterColoring()
              : filterKind === "sepia"
                ? LL.inspector.filterSepia()
                : LL.inspector.filterGrayscale(),
      })),
    [LL],
  );

  const rootClassName = [styles.inspector, className].filter(Boolean).join(" ");

  if (!activePage) {
    return (
      <aside className={rootClassName} aria-label={LL.a11y.inspectorRegion()}>
        <div className={styles.emptyState}>{LL.inspector.noSelection()}</div>
      </aside>
    );
  }

  const resolvedDefaultFont =
    getComicFont(doc.styleOptions.defaultFontFamily)?.family ??
    COMIC_FONTS[0].family;
  const panelCount = Object.keys(activePage.panels).length;
  const pageNumberIndex =
    Math.max(
      0,
      doc.pages.findIndex((p) => p.id === activePage.id),
    ) + 1;

  const isImageContain =
    selectedPanel != null && selectedPanel.imageTransform.scale < 0.99;

  const selectedStickerNormKind = selectedSticker
    ? normalizeStickerKind(selectedSticker.kind)
    : null;
  const selectedImageTextKind =
    selectedStickerNormKind && isImageTextStickerKind(selectedStickerNormKind)
      ? selectedStickerNormKind
      : null;

  return (
    <aside className={rootClassName} aria-label={LL.a11y.inspectorRegion()}>
      <InkTabs
        card
        tabs={contextTabs}
        value={activeTab}
        onChange={handleTabChange}
      />

      <InkScrollArea
        className={styles.scrollArea}
        viewportClassName={styles.scrollViewport}
        axis="y"
      >
        {/* ================================================================ */}
        {/* PAGE CONTEXT — DESIGN TAB                                        */}
        {/* ================================================================ */}
        {contextKind === "page" && activeTab === "design" && (
          <>
            <PanelSection label={LL.inspector.sectionTheme()}>
              <div className={styles.themeGrid}>
                {COMIC_THEME_LIST.map((theme) => {
                  const isActive = doc.themeId === theme.id;
                  const label = LL.themes[theme.labelKey]();
                  return (
                    <div
                      key={theme.id}
                      className={[
                        styles.themeItem,
                        isActive ? styles.themeItemSelected : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <button
                        type="button"
                        disabled={readOnly}
                        aria-label={label}
                        aria-pressed={isActive}
                        className={[
                          styles.themeCard,
                          isActive ? styles.themeCardSelected : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          dispatchCommand({
                            type: "comic.setTheme",
                            payload: {
                              themeId: theme.id as ComicThemeId,
                              syncStyle: true,
                              syncPageBackgrounds: true,
                            },
                            meta: {
                              source: "ui",
                              label: "Change theme",
                              commit: true,
                            },
                          })
                        }
                      >
                        <ThemePreviewArtwork theme={theme} />
                      </button>
                      <span className={styles.themeName}>{label}</span>
                    </div>
                  );
                })}
              </div>
            </PanelSection>

            <PanelSection label={LL.inspector.sectionInkStyle()}>
              {doc.styleOptions.coloringMode && (
                <div className={styles.toneEffectGroup}>
                  <span className={styles.subFieldLabel}>
                    {LL.inspector.bwInkLabel()}
                  </span>
                  <InkStylePicker
                    value={activeColoringStyle}
                    labels={inkStyleLabels}
                    disabled={readOnly}
                    ariaLabel={LL.inspector.bwInkLabel()}
                    onChange={handleChangeColoringStyle}
                  />
                </div>
              )}

              <div className={styles.toneEffectGroup}>
                <span className={styles.subFieldLabel}>
                  {LL.inspector.bordersLabel()}
                </span>
                <BorderStylePicker
                  value={doc.styleOptions.borderStyle}
                  labels={borderStyleLabels}
                  disabled={readOnly}
                  ariaLabel={LL.inspector.bordersLabel()}
                  onChange={(borderStyle) =>
                    dispatchCommand({
                      type: "comic.setStyleOptions",
                      payload: { borderStyle },
                      meta: {
                        source: "ui",
                        label: "Change border style",
                        commit: true,
                      },
                    })
                  }
                />
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.widthShort()}
                </span>
                <InkSlider
                  id="fumetto-border-width"
                  value={doc.styleOptions.borderWidth}
                  min={0}
                  max={6}
                  step={0.5}
                  suffix="px"
                  ariaLabel={LL.inspector.borderWidth()}
                  disabled={
                    readOnly || doc.styleOptions.borderStyle === "none"
                  }
                  onChange={(borderWidth) =>
                    dispatchCommand({
                      type: "comic.setStyleOptions",
                      payload: { borderWidth },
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

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.fontFamily()}
                </span>
                <InkSelect
                  id="fumetto-default-font"
                  variant="quiet"
                  value={resolvedDefaultFont}
                  options={fontOptions}
                  disabled={readOnly}
                  ariaLabel={LL.inspector.fontFamily()}
                  onChange={(defaultFontFamily) =>
                    dispatchCommand({
                      type: "comic.setStyleOptions",
                      payload: { defaultFontFamily },
                      meta: {
                        source: "ui",
                        label: "Change default font",
                        commit: true,
                      },
                    })
                  }
                />
              </div>
            </PanelSection>

            <PanelSection label={LL.inspector.sectionPaper()}>
              <InkColorSwatchRow
                swatches={PAGE_BG_SWATCHES}
                value={activePage.backgroundColor || "#ffffff"}
                customLabel={LL.inspector.customColor()}
                disabled={readOnly}
                onChange={(color) =>
                  dispatchCommand({
                    type: "pages.update",
                    payload: {
                      pageId: activePage.id,
                      backgroundColor: color,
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
            </PanelSection>
          </>
        )}

        {/* ================================================================ */}
        {/* PAGE CONTEXT — PAGE TAB                                          */}
        {/* ================================================================ */}
        {contextKind === "page" && activeTab === "page" && (
          <>
            <PanelSection label={LL.inspector.sectionFormatTitle()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.formatShort()}
                </span>
                <InkSelect
                  id="fumetto-page-format"
                  variant="quiet"
                  value={doc.format}
                  options={formatOptions}
                  disabled={readOnly}
                  ariaLabel={LL.inspector.formatLabel()}
                  onChange={(format) =>
                    dispatchCommand({
                      type: "comic.setFormat",
                      payload: { format },
                      meta: {
                        source: "ui",
                        label: "Change page format",
                        commit: true,
                      },
                    })
                  }
                />
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-page-title"
                >
                  {LL.inspector.titleLabel()}
                </label>
                <InkInput
                  id="fumetto-page-title"
                  value={activePage.title ?? ""}
                  disabled={readOnly}
                  placeholder={LL.pages.pageNumber({ index: pageNumberIndex })}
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionSpacing()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.marginShort()}
                </span>
                <InkSlider
                  id="fumetto-page-margin"
                  value={activePage.margin}
                  min={0}
                  max={72}
                  step={2}
                  suffix="px"
                  ariaLabel={LL.inspector.margin()}
                  disabled={readOnly}
                  onChange={(margin) =>
                    dispatchCommand({
                      type: "pages.update",
                      payload: {
                        pageId: activePage.id,
                        margin,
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

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.gutterShort()}
                </span>
                <InkSlider
                  id="fumetto-page-gutter"
                  value={activePage.gutter}
                  min={0}
                  max={44}
                  step={2}
                  suffix="px"
                  ariaLabel={LL.inspector.gutter()}
                  disabled={readOnly}
                  onChange={(gutter) =>
                    dispatchCommand({
                      type: "pages.update",
                      payload: {
                        pageId: activePage.id,
                        gutter,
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionGuides()}>
              <div className={styles.switchRow}>
                <span className={styles.switchLabel}>
                  {LL.inspector.readingOrderShort()}
                </span>
                <InkSwitch
                  checked={showReadingOrderBadges}
                  aria-label={LL.export.wireframeShowOrder()}
                  onChange={(next) =>
                    setPreference("showReadingOrderBadges", next)
                  }
                />
              </div>

              <div className={styles.switchRow}>
                <span className={styles.switchLabel}>
                  {LL.inspector.gridShort()}
                </span>
                <InkSwitch
                  checked={showGrid}
                  aria-label={LL.inspector.gridShort()}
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
                      meta: {
                        source: "ui",
                        label: "Clear ink strokes",
                        commit: true,
                      },
                    })
                  }
                >
                  <Eraser size={13} />
                  <span>
                    {LL.inspector.clearInkStrokes({
                      count: activePage.inkStrokes.length,
                    })}
                  </span>
                </button>
              )}
            </PanelSection>
          </>
        )}

        {/* ================================================================ */}
        {/* PANEL CONTEXT — IMAGE TAB                                        */}
        {/* ================================================================ */}
        {contextKind === "panel" && selectedPanel && activeTab === "image" && (
          <>
            <PanelSection
              label={LL.inspector.imageTab()}
              action={
                selectedPanel.imageUrl && !readOnly ? (
                  <button
                    type="button"
                    className={styles.sectionActionBtn}
                    onClick={() =>
                      dispatchCommand({
                        type: "panels.setImageTransform",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          transform: { ...DEFAULT_IMAGE_TRANSFORM },
                        },
                        meta: {
                          source: "ui",
                          label: "Reset image crop",
                          commit: true,
                        },
                      })
                    }
                  >
                    <RotateCcw size={11} />
                    <span>{LL.common.reset()}</span>
                  </button>
                ) : undefined
              }
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className={styles.hiddenFileInput}
                onChange={handlePanelFileChange}
              />

              {selectedPanel.imageUrl ? (
                <button
                  type="button"
                  disabled={readOnly}
                  className={styles.imagePreviewCard}
                  aria-label={LL.inspector.imageReplace()}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <img
                    src={selectedPanel.imageUrl}
                    alt={selectedPanel.altText ?? ""}
                    className={[
                      styles.imagePreviewImg,
                      isImageContain ? styles.imagePreviewContain : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  />
                  {!readOnly && (
                    <span className={styles.imagePreviewOverlay}>
                      <Upload size={13} />
                      <span>{LL.common.replace()}</span>
                    </span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={readOnly}
                  className={[
                    styles.imageDropzone,
                    dropActive ? styles.imageDropzoneDrag : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    if (readOnly) return;
                    e.preventDefault();
                    setDropActive(true);
                  }}
                  onDragLeave={() => setDropActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropActive(false);
                    if (readOnly) return;
                    const file = e.dataTransfer.files?.[0];
                    if (file && file.type.startsWith("image/")) {
                      void handlePanelImageFile(file);
                    }
                  }}
                >
                  <ImagePlus size={18} strokeWidth={1.8} />
                  <span className={styles.imageDropzoneText}>
                    {LL.inspector.dropzoneHint()}
                  </span>
                </button>
              )}

              <div className={styles.btnRow}>
                <button
                  type="button"
                  disabled={readOnly}
                  className={styles.btnQuiet}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {selectedPanel.imageUrl ? (
                    <Upload size={13} />
                  ) : (
                    <ImagePlus size={13} />
                  )}
                  <span>
                    {selectedPanel.imageUrl
                      ? LL.common.replace()
                      : LL.common.upload()}
                  </span>
                </button>

                {selectedPanel.imageUrl && (
                  <button
                    type="button"
                    disabled={readOnly}
                    className={styles.btnDanger}
                    onClick={() =>
                      dispatchCommand({
                        type: "panels.clearImage",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                        },
                        meta: {
                          source: "ui",
                          label: "Remove panel image",
                          commit: true,
                        },
                      })
                    }
                  >
                    <Trash2 size={13} />
                    <span>{LL.common.remove()}</span>
                  </button>
                )}
              </div>

              <div className={styles.urlRow}>
                <InkInput
                  type="url"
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
                  className={styles.btnQuiet}
                  onClick={handleApplyImageUrl}
                >
                  {LL.common.apply()}
                </button>
              </div>

              {selectedPanel.imageUrl && (
                <>
                  <div className={panelSectionStyles.fieldRow}>
                    <span className={panelSectionStyles.fieldLabel}>
                      {LL.inspector.imageFitShort()}
                    </span>
                    <div className={styles.segmented}>
                      {(
                        [
                          {
                            id: "cover",
                            label: LL.inspector.fitCover(),
                            active: !isImageContain,
                            scale: 1,
                          },
                          {
                            id: "contain",
                            label: LL.inspector.fitContain(),
                            active: isImageContain,
                            scale: 0.85,
                          },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={readOnly}
                          aria-pressed={opt.active}
                          className={[
                            styles.segmentedBtn,
                            opt.active ? styles.segmentedBtnActive : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() =>
                            dispatchCommand({
                              type: "panels.setImageTransform",
                              payload: {
                                pageId: activePage.id,
                                panelId: selectedPanel.id,
                                transform: {
                                  ...selectedPanel.imageTransform,
                                  x: 0,
                                  y: 0,
                                  scale: opt.scale,
                                },
                              },
                              meta: {
                                source: "ui",
                                label: `Fit panel image (${opt.id})`,
                                commit: true,
                              },
                            })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={panelSectionStyles.fieldRow}>
                    <span className={panelSectionStyles.fieldLabel}>
                      {LL.inspector.imageZoom()}
                    </span>
                    <InkSlider
                      id="fumetto-panel-zoom"
                      value={Math.round(
                        selectedPanel.imageTransform.scale * 100,
                      )}
                      min={50}
                      max={300}
                      step={5}
                      suffix="%"
                      ariaLabel={LL.inspector.imageZoom()}
                      disabled={readOnly}
                      onChange={(pct) =>
                        dispatchCommand({
                          type: "panels.setImageTransform",
                          payload: {
                            pageId: activePage.id,
                            panelId: selectedPanel.id,
                            scale: Math.round(pct) / 100,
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

                  <div className={panelSectionStyles.fieldRow}>
                    <span className={panelSectionStyles.fieldLabel}>
                      {LL.inspector.imageRotation()}
                    </span>
                    <InkSlider
                      id="fumetto-panel-rot"
                      value={Math.round(selectedPanel.imageTransform.rotation)}
                      min={-180}
                      max={180}
                      step={1}
                      suffix="°"
                      ariaLabel={LL.inspector.imageRotation()}
                      disabled={readOnly}
                      onChange={(rotation) =>
                        dispatchCommand({
                          type: "panels.setImageTransform",
                          payload: {
                            pageId: activePage.id,
                            panelId: selectedPanel.id,
                            rotation,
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

                  <div className={styles.dualSliderGrid}>
                    <div className={styles.miniSliderField}>
                      <div className={styles.miniSliderHead}>
                        <span>X</span>
                      </div>
                      <InkSlider
                        id="fumetto-panel-panx"
                        value={Math.round(selectedPanel.imageTransform.x)}
                        min={-240}
                        max={240}
                        step={2}
                        ariaLabel="Pan X"
                        disabled={readOnly}
                        onChange={(x) =>
                          dispatchCommand({
                            type: "panels.setImageTransform",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              x,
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
                    <div className={styles.miniSliderField}>
                      <div className={styles.miniSliderHead}>
                        <span>Y</span>
                      </div>
                      <InkSlider
                        id="fumetto-panel-pany"
                        value={Math.round(selectedPanel.imageTransform.y)}
                        min={-240}
                        max={240}
                        step={2}
                        ariaLabel="Pan Y"
                        disabled={readOnly}
                        onChange={(y) =>
                          dispatchCommand({
                            type: "panels.setImageTransform",
                            payload: {
                              pageId: activePage.id,
                              panelId: selectedPanel.id,
                              y,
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
                </>
              )}
            </PanelSection>

            <PanelSection label={LL.inspector.panelFilter()}>
              <InkSelect
                id="fumetto-panel-filter"
                variant="quiet"
                value={selectedPanel.filter ?? "none"}
                options={filterOptions}
                disabled={readOnly}
                ariaLabel={LL.inspector.panelFilter()}
                onChange={(filter) =>
                  dispatchCommand({
                    type: "panels.setFilter",
                    payload: {
                      pageId: activePage.id,
                      panelId: selectedPanel.id,
                      filter,
                    },
                    meta: {
                      source: "ui",
                      label: "Set panel filter",
                      commit: true,
                    },
                  })
                }
              />

              {(doc.styleOptions.coloringMode ||
                selectedPanel.filter === "coloring") && (
                <div className={styles.toneEffectGroup}>
                  <span className={styles.subFieldLabel}>
                    {LL.inspector.bwInkLabel()}
                  </span>
                  <InkStylePicker
                    value={activeColoringStyle}
                    labels={inkStyleLabels}
                    disabled={readOnly}
                    ariaLabel={LL.inspector.bwInkLabel()}
                    onChange={handleChangeColoringStyle}
                  />
                </div>
              )}
            </PanelSection>
          </>
        )}

        {/* ================================================================ */}
        {/* PANEL CONTEXT — PANEL TAB                                        */}
        {/* ================================================================ */}
        {contextKind === "panel" && selectedPanel && activeTab === "panel" && (
          <>
            <PanelSection label={LL.inspector.sectionCaption()}>
              <InkInput
                id="fumetto-panel-caption"
                disabled={readOnly}
                placeholder={LL.inspector.panelCaption()}
                aria-label={LL.inspector.panelCaption()}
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

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.positionShort()}
                </span>
                <div className={styles.segmented}>
                  {(["top", "bottom"] as const).map((pos) => {
                    const active =
                      (selectedPanel.captionPosition ?? "top") === pos;
                    return (
                      <button
                        key={pos}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={active}
                        className={[
                          styles.segmentedBtn,
                          active ? styles.segmentedBtnActive : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionBackground()}>
              <InkColorSwatchRow
                swatches={PAGE_BG_SWATCHES}
                value={selectedPanel.backgroundColor ?? "#fafafa"}
                customLabel={LL.inspector.customColor()}
                disabled={readOnly}
                onChange={(color) =>
                  dispatchCommand({
                    type: "panels.update",
                    payload: {
                      pageId: activePage.id,
                      panelId: selectedPanel.id,
                      patch: { backgroundColor: color },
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
            </PanelSection>

            <PanelSection label={extraCopy.sectionToneEffects}>
              <div className={styles.toneEffectStack}>
                <div className={styles.toneEffectGroup}>
                  <span className={styles.subFieldLabel}>
                    {extraCopy.screentoneLabel}
                  </span>
                  <PanelTonePicker
                    value={selectedPanel.tone ?? "none"}
                    opacity={selectedPanel.toneOpacity}
                    locale={effectiveLocale}
                    disabled={readOnly}
                    onChange={(tone) =>
                      dispatchCommand({
                        type: "panels.update",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          patch: { tone },
                        },
                        meta: {
                          source: "ui",
                          label: "Change panel tone",
                          commit: true,
                        },
                      })
                    }
                    onChangeOpacity={(toneOpacity) =>
                      dispatchCommand({
                        type: "panels.update",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          patch: { toneOpacity },
                        },
                        meta: {
                          source: "ui",
                          label: "Adjust panel tone opacity",
                          commit: true,
                          coalesceKey: `panel-tone-opacity:${selectedPanel.id}`,
                        },
                      })
                    }
                  />
                </div>

                <div className={styles.toneEffectGroup}>
                  <span className={styles.subFieldLabel}>
                    {extraCopy.actionEffectLabel}
                  </span>
                  <PanelEffectPicker
                    value={selectedPanel.effect ?? "none"}
                    opacity={selectedPanel.effectOpacity}
                    locale={effectiveLocale}
                    disabled={readOnly}
                    onChange={(effect) =>
                      dispatchCommand({
                        type: "panels.update",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          patch: { effect },
                        },
                        meta: {
                          source: "ui",
                          label: "Change panel effect",
                          commit: true,
                        },
                      })
                    }
                    onChangeOpacity={(effectOpacity) =>
                      dispatchCommand({
                        type: "panels.update",
                        payload: {
                          pageId: activePage.id,
                          panelId: selectedPanel.id,
                          patch: { effectOpacity },
                        },
                        meta: {
                          source: "ui",
                          label: "Adjust panel effect opacity",
                          commit: true,
                          coalesceKey: `panel-effect-opacity:${selectedPanel.id}`,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </PanelSection>

            {!readOnly && (
              <PanelSection label={LL.inspector.sectionLayout()}>
                <PanelSplitActions
                  ariaLabel={LL.inspector.sectionLayout()}
                  canMerge={Boolean(mergeableSiblingId)}
                  canDelete={panelCount > 1}
                  labels={{
                    splitH: LL.inspector.splitHorizontal(),
                    splitV: LL.inspector.splitVertical(),
                    splitDiag: LL.inspector.splitDiagonalTooltip(),
                    merge: LL.inspector.mergePanelTooltip(),
                    delete: LL.common.delete(),
                  }}
                  onSplitH={() =>
                    dispatchCommand({
                      type: "panels.split",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                        direction: "horizontal",
                        ratio: 0.5,
                      },
                      meta: {
                        source: "ui",
                        label: "Split panel horizontally",
                        commit: true,
                      },
                    })
                  }
                  onSplitV={() =>
                    dispatchCommand({
                      type: "panels.split",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                        direction: "vertical",
                        ratio: 0.5,
                      },
                      meta: {
                        source: "ui",
                        label: "Split panel vertically",
                        commit: true,
                      },
                    })
                  }
                  onSplitDiag={() =>
                    dispatchCommand({
                      type: "panels.split",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                        direction: "vertical",
                        ratio: 0.5,
                        slant: 0.14,
                      },
                      meta: {
                        source: "ui",
                        label: "Split panel diagonally",
                        commit: true,
                      },
                    })
                  }
                  onMerge={() => {
                    if (!mergeableSiblingId) return;
                    dispatchCommand({
                      type: "panels.delete",
                      payload: {
                        pageId: activePage.id,
                        panelId: mergeableSiblingId,
                      },
                      meta: {
                        source: "ui",
                        label: "Merge adjacent panel",
                        commit: true,
                      },
                    });
                  }}
                  onDelete={() => {
                    dispatchCommand({
                      type: "panels.delete",
                      payload: {
                        pageId: activePage.id,
                        panelId: selectedPanel.id,
                      },
                      meta: {
                        source: "ui",
                        label: "Delete panel",
                        commit: true,
                      },
                    });
                    clearSelection();
                  }}
                />
              </PanelSection>
            )}

            <PanelSection
              label={LL.inspector.panelCharacters()}
              action={
                <button
                  type="button"
                  className={styles.sectionActionBtn}
                  onClick={() => setCharacterBibleOpen(true)}
                >
                  <Users size={12} />
                  <span>{LL.common.edit()}</span>
                </button>
              }
            >
              {doc.characters.length === 0 ? (
                <button
                  type="button"
                  className={styles.btnQuiet}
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
                        className={[
                          styles.characterChip,
                          linked ? styles.characterChipActive : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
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
                                characterIds:
                                  next.length > 0 ? next : undefined,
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

              <InkTextarea
                id="fumetto-panel-placeholder"
                minRows={2}
                maxRows={5}
                disabled={readOnly}
                placeholder={LL.inspector.placeholderPrompt()}
                aria-label={LL.inspector.placeholderPrompt()}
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

              <InkInput
                id="fumetto-panel-alt"
                disabled={readOnly}
                placeholder={LL.inspector.altText()}
                aria-label={LL.inspector.altText()}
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
            </PanelSection>
          </>
        )}

        {/* ================================================================ */}
        {/* BUBBLE CONTEXT — STYLE TAB                                       */}
        {/* ================================================================ */}
        {contextKind === "bubble" && selectedBubble && activeTab === "style" && (
          <>
            <PanelSection label={LL.inspector.bubbleVariant()}>
              <BubbleTypePicker
                value={selectedBubble.variant}
                labels={bubbleVariantLabels}
                columns={4}
                disabled={readOnly}
                ariaLabel={LL.inspector.bubbleVariant()}
                onChange={(variant) =>
                  dispatchCommand({
                    type: "bubbles.update",
                    payload: {
                      pageId: activePage.id,
                      bubbleId: selectedBubble.id,
                      patch: { variant },
                    },
                    meta: {
                      source: "ui",
                      label: "Change bubble style",
                      commit: true,
                    },
                  })
                }
              />
            </PanelSection>

            <PanelSection label={LL.inspector.sectionTail()}>
              <div className={styles.switchRow}>
                <span className={styles.switchLabel}>
                  {LL.inspector.tailShort()}
                </span>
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
                      meta: {
                        source: "ui",
                        label: "Toggle bubble tail",
                        commit: true,
                      },
                    })
                  }
                />
              </div>

              {selectedBubble.tail?.enabled && (
                <>
                  <div className={styles.toneEffectGroup}>
                    <span className={styles.subFieldLabel}>
                      {LL.inspector.tailStyle()}
                    </span>
                    <TailStylePicker
                      value={selectedBubble.tail.style ?? "curved"}
                      labels={tailStyleLabels}
                      disabled={readOnly}
                      ariaLabel={LL.inspector.tailStyle()}
                      onChange={(style) =>
                        dispatchCommand({
                          type: "bubbles.setTail",
                          payload: {
                            pageId: activePage.id,
                            bubbleId: selectedBubble.id,
                            tail: { style },
                          },
                          meta: {
                            source: "ui",
                            label: "Change tail style",
                            commit: true,
                          },
                        })
                      }
                    />
                  </div>

                  <div className={panelSectionStyles.fieldRow}>
                    <span className={panelSectionStyles.fieldLabel}>
                      {LL.inspector.tailBend()}
                    </span>
                    <InkSlider
                      id="fumetto-tail-bend"
                      value={Math.round(selectedBubble.tail.bend)}
                      min={-120}
                      max={120}
                      step={2}
                      ariaLabel={LL.inspector.tailBend()}
                      disabled={readOnly}
                      onChange={(bend) =>
                        dispatchCommand({
                          type: "bubbles.setTail",
                          payload: {
                            pageId: activePage.id,
                            bubbleId: selectedBubble.id,
                            tail: { bend },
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionColors()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.fillShort()}
                </span>
                <InkColorSwatchRow
                  swatches={BUBBLE_FILL_SWATCHES}
                  value={selectedBubble.fill ?? "#ffffff"}
                  customLabel={LL.inspector.fillColor()}
                  disabled={readOnly}
                  onChange={(color) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { fill: color },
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
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.borderShort()}
                </span>
                <InkColorSwatchRow
                  swatches={INK_COLOR_SWATCHES}
                  value={selectedBubble.stroke ?? "#18181b"}
                  customLabel={LL.inspector.strokeColor()}
                  disabled={readOnly}
                  onChange={(color) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { stroke: color },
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
              </div>

              <div className={styles.switchRow}>
                <span className={styles.switchLabel}>
                  {LL.inspector.roughEdge()}
                </span>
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
                      meta: {
                        source: "ui",
                        label: "Toggle rough ink edge",
                        commit: true,
                      },
                    })
                  }
                />
              </div>
            </PanelSection>

            {!readOnly && (
              <PanelSection label={LL.inspector.sectionActions()}>
                <div className={styles.switchRow}>
                  <span className={styles.switchLabel}>
                    {LL.inspector.lockItem()}
                  </span>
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
                        meta: {
                          source: "ui",
                          label: "Toggle lock bubble",
                          commit: true,
                        },
                      })
                    }
                  />
                </div>

                <ArrangeBar
                  ariaLabel={LL.inspector.sectionActions()}
                  labels={{
                    bringForward: LL.inspector.bringForward(),
                    sendBackward: LL.inspector.sendBackward(),
                    duplicate: LL.common.duplicate(),
                    delete: LL.common.delete(),
                  }}
                  onBringForward={() =>
                    dispatchCommand({
                      type: "bubbles.bringForward",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                      },
                      meta: {
                        source: "ui",
                        label: "Bring bubble forward",
                        commit: true,
                      },
                    })
                  }
                  onSendBackward={() =>
                    dispatchCommand({
                      type: "bubbles.sendBackward",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                      },
                      meta: {
                        source: "ui",
                        label: "Send bubble backward",
                        commit: true,
                      },
                    })
                  }
                  onDuplicate={() => {
                    const res = dispatchCommand({
                      type: "bubbles.duplicate",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                      },
                      meta: {
                        source: "ui",
                        label: "Duplicate bubble",
                        commit: true,
                      },
                    }) as
                      | { ok?: boolean; data?: { bubbleId?: string } }
                      | undefined;
                    if (res?.ok && res.data?.bubbleId) {
                      selectBubble(res.data.bubbleId);
                    }
                  }}
                  onDelete={() => {
                    dispatchCommand({
                      type: "bubbles.delete",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                      },
                      meta: {
                        source: "ui",
                        label: "Delete bubble",
                        commit: true,
                      },
                    });
                    clearSelection();
                  }}
                />
              </PanelSection>
            )}
          </>
        )}

        {/* ================================================================ */}
        {/* BUBBLE CONTEXT — TEXT TAB                                        */}
        {/* ================================================================ */}
        {contextKind === "bubble" && selectedBubble && activeTab === "text" && (
          <>
            <PanelSection label={LL.inspector.bubbleText()}>
              <InkTextarea
                ref={bubbleTextRef}
                id="fumetto-bubble-text"
                minRows={3}
                maxRows={7}
                disabled={readOnly}
                aria-label={LL.inspector.bubbleText()}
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

              {!readOnly && (
                <div className={styles.fimChipRow}>
                  <button
                    type="button"
                    className={styles.fimChipBtn}
                    data-tooltip={LL.inspector.fimMaskSelectionTooltip()}
                    data-tooltip-placement="top"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      const ta = bubbleTextRef.current;
                      const currentText = selectedBubble.text;
                      const start = ta?.selectionStart ?? currentText.length;
                      const end = ta?.selectionEnd ?? start;
                      const result = wrapSelectionAsFimBlank(
                        currentText,
                        start,
                        end,
                      );
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { text: result.text },
                        },
                        meta: {
                          source: "ui",
                          label: "Mask selection as FIM blank",
                          commit: true,
                        },
                      });
                      requestAnimationFrame(() => {
                        const liveTa = bubbleTextRef.current;
                        if (!liveTa) return;
                        liveTa.focus();
                        liveTa.setSelectionRange(
                          result.selectionStart,
                          result.selectionEnd,
                        );
                      });
                    }}
                  >
                    <SquareDashed size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{LL.inspector.fimMaskSelection()}</span>
                  </button>

                  <button
                    type="button"
                    className={styles.fimChipBtn}
                    data-tooltip={LL.inspector.fimInsertMathBoxTooltip()}
                    data-tooltip-placement="top"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      const ta = bubbleTextRef.current;
                      const currentText = selectedBubble.text;
                      const start = ta?.selectionStart ?? currentText.length;
                      const end = ta?.selectionEnd ?? start;
                      const ranges = findMathRanges(currentText);
                      const insideMath = ranges.some(
                        (r) => start >= r.contentStart && end <= r.contentEnd,
                      );
                      const token = insideMath ? "\\box" : "$\\box$";
                      const nextText = `${currentText.slice(0, start)}${token}${currentText.slice(end)}`;
                      const nextCaret = start + token.length;
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { text: nextText },
                        },
                        meta: {
                          source: "ui",
                          label: "Insert math blank box",
                          commit: true,
                        },
                      });
                      requestAnimationFrame(() => {
                        const liveTa = bubbleTextRef.current;
                        if (!liveTa) return;
                        liveTa.focus();
                        liveTa.setSelectionRange(nextCaret, nextCaret);
                      });
                    }}
                  >
                    <Sigma size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{LL.inspector.fimInsertMathBox()}</span>
                  </button>
                </div>
              )}

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-bubble-speaker"
                >
                  {LL.inspector.bubbleSpeaker()}
                </label>
                <InkInput
                  id="fumetto-bubble-speaker"
                  list="fumetto-speaker-suggestions"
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionTypography()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.fontFamily()}
                </span>
                <InkSelect
                  id="fumetto-bubble-font"
                  variant="quiet"
                  disabled={readOnly}
                  ariaLabel={LL.inspector.fontFamily()}
                  value={
                    getComicFont(
                      selectedBubble.fontFamily ??
                        doc.styleOptions.defaultFontFamily,
                    )?.family ?? COMIC_FONTS[0].family
                  }
                  options={fontOptions}
                  onChange={(fontFamily) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { fontFamily },
                      },
                      meta: {
                        source: "ui",
                        label: "Change bubble font",
                        commit: true,
                      },
                    })
                  }
                />
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.sizeShort()}
                </span>
                <InkSlider
                  id="fumetto-bubble-size"
                  value={
                    selectedBubble.fontSize ?? doc.styleOptions.defaultFontSize
                  }
                  min={10}
                  max={48}
                  step={1}
                  suffix="px"
                  ariaLabel={LL.inspector.fontSize()}
                  disabled={readOnly}
                  onChange={(fontSize) =>
                    dispatchCommand({
                      type: "bubbles.update",
                      payload: {
                        pageId: activePage.id,
                        bubbleId: selectedBubble.id,
                        patch: { fontSize },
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
              </div>

              <div className={styles.sizePresetRow}>
                {FONT_SIZE_PRESETS.map((preset) => {
                  const active =
                    (selectedBubble.fontSize ??
                      doc.styleOptions.defaultFontSize) === preset.size;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={active}
                      className={[
                        styles.sizePresetChip,
                        active ? styles.sizePresetChipActive : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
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

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.formatTextShort()}
                </span>
                <div className={styles.formatChipRow}>
                  <button
                    type="button"
                    disabled={readOnly}
                    aria-label={LL.inspector.boldText()}
                    aria-pressed={(selectedBubble.fontWeight ?? 500) >= 700}
                    data-tooltip={LL.inspector.boldText()}
                    data-tooltip-placement="top"
                    className={[
                      styles.formatIconBtn,
                      (selectedBubble.fontWeight ?? 500) >= 700
                        ? styles.formatIconBtnActive
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => {
                      const isBold = (selectedBubble.fontWeight ?? 500) >= 700;
                      dispatchCommand({
                        type: "bubbles.update",
                        payload: {
                          pageId: activePage.id,
                          bubbleId: selectedBubble.id,
                          patch: { fontWeight: isBold ? 500 : 700 },
                        },
                        meta: {
                          source: "ui",
                          label: "Toggle bubble bold text",
                          commit: true,
                        },
                      });
                    }}
                  >
                    <Bold size={14} strokeWidth={2.4} />
                  </button>

                  <div className={styles.segmented}>
                    {(
                      [
                        {
                          id: "left",
                          icon: AlignLeft,
                          label: LL.inspector.alignLeft(),
                        },
                        {
                          id: "center",
                          icon: AlignCenter,
                          label: LL.inspector.alignCenter(),
                        },
                        {
                          id: "right",
                          icon: AlignRight,
                          label: LL.inspector.alignRight(),
                        },
                      ] as const
                    ).map((align) => {
                      const Icon = align.icon;
                      const active =
                        (selectedBubble.textAlign ?? "center") === align.id;
                      return (
                        <button
                          key={align.id}
                          type="button"
                          disabled={readOnly}
                          data-tooltip={align.label}
                          data-tooltip-placement="top"
                          aria-label={align.label}
                          aria-pressed={active}
                          className={[
                            styles.segmentedBtn,
                            active ? styles.segmentedBtnActive : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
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
              </div>
            </PanelSection>

            <PanelSection label={LL.inspector.textColor()}>
              <InkColorSwatchRow
                swatches={INK_COLOR_SWATCHES}
                value={selectedBubble.textColor ?? "#18181b"}
                customLabel={LL.inspector.textColor()}
                disabled={readOnly}
                onChange={(color) =>
                  dispatchCommand({
                    type: "bubbles.update",
                    payload: {
                      pageId: activePage.id,
                      bubbleId: selectedBubble.id,
                      patch: { textColor: color },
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
            </PanelSection>
          </>
        )}

        {/* ================================================================ */}
        {/* STICKER / SHAPE / IMAGE-TEXT CONTEXT                             */}
        {/* ================================================================ */}
        {contextKind === "sticker" && selectedSticker && (
          <>
            {selectedImageTextKind && (
              <PanelSection label={extraCopy.imageTextLabel}>
                <InkTextarea
                  id="fumetto-image-text-content"
                  minRows={2}
                  maxRows={5}
                  disabled={readOnly}
                  aria-label={extraCopy.imageTextLabel}
                  placeholder={getDefaultImageTextLabel(selectedImageTextKind)}
                  value={selectedSticker.label ?? ""}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "stickers.update",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                        patch: { label: e.target.value },
                      },
                      meta: {
                        source: "ui",
                        label: "Edit image text",
                        commit: true,
                        coalesceKey: `sticker-label:${selectedSticker.id}`,
                      },
                    })
                  }
                />
              </PanelSection>
            )}

            <PanelSection
              label={
                isImageTextStickerKind(selectedSticker.kind)
                  ? LL.tools.text()
                  : LL.inspector.stickerKind()
              }
            >
              {isImageTextStickerKind(selectedSticker.kind) ? (
                <div className={styles.imageTextStyleGrid}>
                  {IMAGE_TEXT_PRESET_SPECS.map((spec) => {
                    const active =
                      normalizeStickerKind(selectedSticker.kind) === spec.kind;
                    const labelText = spec.labels[effectiveLocale] ?? spec.labels.en;
                    const sample =
                      spec.samples[effectiveLocale] ?? spec.samples.en;
                    const previewW = 148;
                    const previewH =
                      spec.kind === "image-text-burst" ||
                      spec.kind === "image-text-arched"
                        ? 64
                        : 54;
                    const previewLayout = computeImageTextLayout(
                      spec.kind,
                      previewW,
                      previewH,
                      spec.defaultColor,
                      sample,
                      false,
                    );
                    return (
                      <button
                        key={spec.kind}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={active}
                        aria-label={labelText}
                        className={[
                          styles.imageTextStyleTile,
                          active ? styles.stickerTileSelected : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() =>
                          dispatchCommand({
                            type: "stickers.update",
                            payload: {
                              pageId: activePage.id,
                              stickerId: selectedSticker.id,
                              patch: {
                                kind: spec.kind,
                                color: spec.defaultColor,
                              },
                            },
                            meta: {
                              source: "ui",
                              label: "Change text style",
                              commit: true,
                            },
                          })
                        }
                      >
                        <svg
                          viewBox={`0 0 ${previewW} ${previewH}`}
                          className={styles.imageTextPreviewSvg}
                          aria-hidden="true"
                        >
                          {renderImageTextArtwork(
                            previewLayout,
                            previewW,
                            previewH,
                            {
                              uniqueId: `insp-text-${spec.kind}`,
                            },
                          )}
                        </svg>
                        <span className={styles.imageTextStyleLabel}>
                          {labelText}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.stickerGrid}>
                  {EDUCATIONAL_STICKERS.filter(
                    (spec) => !isImageTextStickerKind(spec.kind),
                  ).map((spec) => {
                    const active = selectedSticker.kind === spec.kind;
                    const stickerLabel = getStickerLabel(
                      spec.kind,
                      LL,
                      effectiveLocale,
                    );
                    return (
                      <button
                        key={spec.kind}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={active}
                        data-tooltip={stickerLabel}
                        data-tooltip-placement="top"
                        aria-label={stickerLabel}
                        className={[
                          styles.stickerTile,
                          active ? styles.stickerTileSelected : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() =>
                          dispatchCommand({
                            type: "stickers.update",
                            payload: {
                              pageId: activePage.id,
                              stickerId: selectedSticker.id,
                              patch: { kind: spec.kind },
                            },
                            meta: {
                              source: "ui",
                              label: "Change sticker",
                              commit: true,
                            },
                          })
                        }
                      >
                        <svg
                          viewBox="0 0 64 64"
                          width={28}
                          height={28}
                          aria-hidden="true"
                        >
                          {renderStickerGraphic(
                            spec.kind,
                            selectedSticker.color ?? spec.defaultColor,
                          )}
                        </svg>
                      </button>
                    );
                  })}
                </div>
              )}
            </PanelSection>

            <PanelSection label={LL.inspector.sectionAppearance()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.colorShort()}
                </span>
                <InkColorSwatchRow
                  swatches={INK_COLOR_SWATCHES}
                  value={selectedSticker.color ?? "#f59e0b"}
                  customLabel={LL.inspector.stickerColor()}
                  disabled={readOnly}
                  onChange={(color) =>
                    dispatchCommand({
                      type: "stickers.update",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                        patch: { color },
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
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.sizeShort()}
                </span>
                <InkSlider
                  id="fumetto-sticker-size"
                  value={Math.round(
                    Math.max(selectedSticker.width, selectedSticker.height),
                  )}
                  min={24}
                  max={240}
                  step={2}
                  suffix="px"
                  ariaLabel={LL.inspector.sizeShort()}
                  disabled={readOnly}
                  onChange={(nextSize) => {
                    const aspect =
                      selectedSticker.height > 0
                        ? selectedSticker.width / selectedSticker.height
                        : 1;
                    const width =
                      aspect >= 1
                        ? nextSize
                        : Math.max(16, Math.round(nextSize * aspect));
                    const height =
                      aspect >= 1
                        ? Math.max(16, Math.round(nextSize / aspect))
                        : nextSize;
                    dispatchCommand({
                      type: "stickers.update",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                        patch: { width, height },
                      },
                      meta: {
                        source: "ui",
                        label: "Resize sticker",
                        commit: true,
                        coalesceKey: `sticker-size:${selectedSticker.id}`,
                      },
                    });
                  }}
                />
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.imageRotation()}
                </span>
                <InkSlider
                  id="fumetto-sticker-rot"
                  value={Math.round(selectedSticker.rotation ?? 0)}
                  min={-180}
                  max={180}
                  step={1}
                  suffix="°"
                  ariaLabel={LL.inspector.imageRotation()}
                  disabled={readOnly}
                  onChange={(rotation) =>
                    dispatchCommand({
                      type: "stickers.update",
                      payload: {
                        pageId: activePage.id,
                        stickerId: selectedSticker.id,
                        patch: { rotation },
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

              {!selectedImageTextKind && (
                <div className={panelSectionStyles.fieldRow}>
                  <label
                    className={panelSectionStyles.fieldLabel}
                    htmlFor="fumetto-sticker-label"
                  >
                    {LL.inspector.labelShort()}
                  </label>
                  <InkInput
                    id="fumetto-sticker-label"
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
              )}
            </PanelSection>

            {!readOnly && (
              <PanelSection>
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
                      meta: {
                        source: "ui",
                        label: "Delete sticker",
                        commit: true,
                      },
                    });
                    clearSelection();
                  }}
                >
                  <Trash2 size={13} />
                  <span>{LL.common.delete()}</span>
                </button>
              </PanelSection>
            )}
          </>
        )}
      </InkScrollArea>
    </aside>
  );
};
