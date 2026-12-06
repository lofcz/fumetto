import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Combine,
  Copy,
  Eraser,
  ImagePlus,
  Plus,
  RotateCcw,
  Sigma,
  Slash,
  SplitSquareHorizontal,
  SplitSquareVertical,
  SquareDashed,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type React from "react";
import { useCallback, useMemo, useRef, useState, type CSSProperties } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  EDUCATIONAL_STICKERS,
  renderStickerGraphic,
} from "@/components/Canvas/StickerLayer";
import { InkSwitch } from "@/components/ui";
import { InkScrollArea } from "@/components/ui/InkScrollArea";
import { InkTabs, type InkTabItem } from "@/components/ui/InkTabs";
import { PanelSection, panelSectionStyles } from "@/components/ui/PanelSection";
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
import { getStickerLabel } from "./editorHelpers";
import styles from "./InspectorPanel.module.scss";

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

function isLightHex(hex: string | undefined): boolean {
  if (!hex || !hex.startsWith("#")) return false;
  const clean = hex.slice(1);
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness > 205;
}

function sliderFillStyle(value: number, min: number, max: number): CSSProperties {
  const span = max - min;
  const pct =
    span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  return { "--ink-slider-pct": `${pct}%` } as CSSProperties;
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

interface ColorSwatchRowProps {
  swatches: readonly string[];
  value: string;
  customLabel: string;
  disabled?: boolean;
  onChange: (color: string, coalesce: boolean) => void;
}

const ColorSwatchRow: React.FC<ColorSwatchRowProps> = ({
  swatches,
  value,
  customLabel,
  disabled,
  onChange,
}) => {
  const normalized = value.toLowerCase();
  const isCustomSelected =
    Boolean(normalized) && !swatches.some((s) => s.toLowerCase() === normalized);
  const customPreview = value || "#ffffff";
  const customLight = isLightHex(customPreview);

  return (
    <div className={styles.swatchRow}>
      {swatches.map((swatch) => {
        const selected = normalized === swatch.toLowerCase();
        const light = isLightHex(swatch);
        return (
          <button
            key={swatch}
            type="button"
            disabled={disabled}
            aria-label={swatch}
            aria-pressed={selected}
            data-tooltip={swatch.toUpperCase()}
            data-tooltip-placement="top"
            className={[
              styles.swatch,
              light ? styles.swatchLight : "",
              selected ? styles.swatchSelected : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ backgroundColor: swatch }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(swatch, false)}
          />
        );
      })}
      <span
        className={[
          styles.customSwatch,
          customLight ? styles.swatchLight : "",
          isCustomSelected ? styles.swatchSelected : "",
          disabled ? styles.customSwatchDisabled : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{
          backgroundColor: customPreview,
          color: customLight ? "#18181b" : "#ffffff",
        }}
        data-tooltip={customLabel}
        data-tooltip-placement="top"
      >
        <Plus size={12} strokeWidth={2.4} className={styles.customSwatchIcon} />
        <input
          type="color"
          className={styles.nativeColorInput}
          disabled={disabled}
          aria-label={customLabel}
          value={customPreview}
          onChange={(e) => onChange(e.target.value, true)}
        />
      </span>
    </div>
  );
};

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
                <div className={panelSectionStyles.fieldRow}>
                  <span className={panelSectionStyles.fieldLabel}>
                    {LL.inspector.bwInkLabel()}
                  </span>
                  <div className={styles.segmented}>
                    {(
                      [
                        {
                          id: "coloring",
                          label: LL.inspector.bwInkColoring(),
                        },
                        {
                          id: "comic-halftone",
                          label: LL.inspector.bwInkHalftone(),
                        },
                      ] as Array<{ id: ColoringFilterStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={activeColoringStyle === opt.id}
                        className={[
                          styles.segmentedBtn,
                          activeColoringStyle === opt.id
                            ? styles.segmentedBtnActive
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => handleChangeColoringStyle(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.bordersLabel()}
                </span>
                <div className={styles.segmented}>
                  {(
                    [
                      { id: "clean", label: LL.inspector.borderShortClean() },
                      { id: "rough", label: LL.inspector.borderShortRough() },
                      { id: "none", label: LL.inspector.borderShortNone() },
                    ] as Array<{ id: PanelBorderStyle; label: string }>
                  ).map((opt) => {
                    const active = doc.styleOptions.borderStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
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
                            type: "comic.setStyleOptions",
                            payload: { borderStyle: opt.id },
                            meta: {
                              source: "ui",
                              label: "Change border style",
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

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-border-width"
                >
                  {LL.inspector.widthShort()}
                </label>
                <div className={styles.sliderControl}>
                  <input
                    id="fumetto-border-width"
                    type="range"
                    className={panelSectionStyles.inkSlider}
                    style={sliderFillStyle(doc.styleOptions.borderWidth, 0, 6)}
                    min={0}
                    max={6}
                    step={0.5}
                    disabled={
                      readOnly || doc.styleOptions.borderStyle === "none"
                    }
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
                  <span className={styles.sliderValue}>
                    {doc.styleOptions.borderWidth} px
                  </span>
                </div>
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-default-font"
                >
                  {LL.inspector.fontFamily()}
                </label>
                <select
                  id="fumetto-default-font"
                  className={panelSectionStyles.quietSelect}
                  disabled={readOnly}
                  value={resolvedDefaultFont}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "comic.setStyleOptions",
                      payload: { defaultFontFamily: e.target.value },
                      meta: {
                        source: "ui",
                        label: "Change default font",
                        commit: true,
                      },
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionPaper()}>
              <ColorSwatchRow
                swatches={PAGE_BG_SWATCHES}
                value={activePage.backgroundColor || "#ffffff"}
                customLabel={LL.inspector.customColor()}
                disabled={readOnly}
                onChange={(color, coalesce) =>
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
                      ...(coalesce
                        ? { coalesceKey: `page-bg:${activePage.id}` }
                        : {}),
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
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-page-format"
                >
                  {LL.inspector.formatShort()}
                </label>
                <select
                  id="fumetto-page-format"
                  className={panelSectionStyles.quietSelect}
                  value={doc.format}
                  disabled={readOnly}
                  onChange={(e) =>
                    dispatchCommand({
                      type: "comic.setFormat",
                      payload: { format: e.target.value as PageFormatId },
                      meta: {
                        source: "ui",
                        label: "Change page format",
                        commit: true,
                      },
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

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-page-title"
                >
                  {LL.inspector.titleLabel()}
                </label>
                <input
                  id="fumetto-page-title"
                  type="text"
                  className={panelSectionStyles.quietInput}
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
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-page-margin"
                >
                  {LL.inspector.marginShort()}
                </label>
                <div className={styles.sliderControl}>
                  <input
                    id="fumetto-page-margin"
                    type="range"
                    className={panelSectionStyles.inkSlider}
                    style={sliderFillStyle(activePage.margin, 0, 72)}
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
                  <span className={styles.sliderValue}>
                    {activePage.margin} px
                  </span>
                </div>
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-page-gutter"
                >
                  {LL.inspector.gutterShort()}
                </label>
                <div className={styles.sliderControl}>
                  <input
                    id="fumetto-page-gutter"
                    type="range"
                    className={panelSectionStyles.inkSlider}
                    style={sliderFillStyle(activePage.gutter, 0, 44)}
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
                  <span className={styles.sliderValue}>
                    {activePage.gutter} px
                  </span>
                </div>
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
                <input
                  type="url"
                  className={panelSectionStyles.quietInput}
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
                    <label
                      className={panelSectionStyles.fieldLabel}
                      htmlFor="fumetto-panel-zoom"
                    >
                      {LL.inspector.imageZoom()}
                    </label>
                    <div className={styles.sliderControl}>
                      <input
                        id="fumetto-panel-zoom"
                        type="range"
                        className={panelSectionStyles.inkSlider}
                        style={sliderFillStyle(
                          selectedPanel.imageTransform.scale,
                          0.5,
                          3,
                        )}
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
                      <span className={styles.sliderValue}>
                        {Math.round(selectedPanel.imageTransform.scale * 100)}%
                      </span>
                    </div>
                  </div>

                  <div className={panelSectionStyles.fieldRow}>
                    <label
                      className={panelSectionStyles.fieldLabel}
                      htmlFor="fumetto-panel-rot"
                    >
                      {LL.inspector.imageRotation()}
                    </label>
                    <div className={styles.sliderControl}>
                      <input
                        id="fumetto-panel-rot"
                        type="range"
                        className={panelSectionStyles.inkSlider}
                        style={sliderFillStyle(
                          selectedPanel.imageTransform.rotation,
                          -180,
                          180,
                        )}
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
                      <span className={styles.sliderValue}>
                        {Math.round(selectedPanel.imageTransform.rotation)}°
                      </span>
                    </div>
                  </div>

                  <div className={styles.dualSliderGrid}>
                    <div className={styles.miniSliderField}>
                      <div className={styles.miniSliderHead}>
                        <label htmlFor="fumetto-panel-panx">X</label>
                        <span>{Math.round(selectedPanel.imageTransform.x)}</span>
                      </div>
                      <input
                        id="fumetto-panel-panx"
                        type="range"
                        className={panelSectionStyles.inkSlider}
                        style={sliderFillStyle(
                          selectedPanel.imageTransform.x,
                          -240,
                          240,
                        )}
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
                    <div className={styles.miniSliderField}>
                      <div className={styles.miniSliderHead}>
                        <label htmlFor="fumetto-panel-pany">Y</label>
                        <span>{Math.round(selectedPanel.imageTransform.y)}</span>
                      </div>
                      <input
                        id="fumetto-panel-pany"
                        type="range"
                        className={panelSectionStyles.inkSlider}
                        style={sliderFillStyle(
                          selectedPanel.imageTransform.y,
                          -240,
                          240,
                        )}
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
                </>
              )}
            </PanelSection>

            <PanelSection label={LL.inspector.panelFilter()}>
              <div className={styles.pillGrid2}>
                {PANEL_FILTERS.map((filterKind) => {
                  const active = (selectedPanel.filter ?? "none") === filterKind;
                  return (
                    <button
                      key={filterKind}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={active}
                      className={[
                        styles.choiceChip,
                        active ? styles.choiceChipActive : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() =>
                        dispatchCommand({
                          type: "panels.setFilter",
                          payload: {
                            pageId: activePage.id,
                            panelId: selectedPanel.id,
                            filter: filterKind,
                          },
                          meta: {
                            source: "ui",
                            label: "Set panel filter",
                            commit: true,
                          },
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
                <div className={panelSectionStyles.fieldRow}>
                  <span className={panelSectionStyles.fieldLabel}>
                    {LL.inspector.bwInkLabel()}
                  </span>
                  <div className={styles.segmented}>
                    {(
                      [
                        {
                          id: "coloring",
                          label: LL.inspector.bwInkColoring(),
                        },
                        {
                          id: "comic-halftone",
                          label: LL.inspector.bwInkHalftone(),
                        },
                      ] as Array<{ id: ColoringFilterStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={activeColoringStyle === opt.id}
                        className={[
                          styles.segmentedBtn,
                          activeColoringStyle === opt.id
                            ? styles.segmentedBtnActive
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => handleChangeColoringStyle(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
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
              <input
                id="fumetto-panel-caption"
                type="text"
                className={panelSectionStyles.quietInput}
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
              <ColorSwatchRow
                swatches={PAGE_BG_SWATCHES}
                value={selectedPanel.backgroundColor ?? "#fafafa"}
                customLabel={LL.inspector.customColor()}
                disabled={readOnly}
                onChange={(color, coalesce) =>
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
                      ...(coalesce
                        ? { coalesceKey: `panel-bg:${selectedPanel.id}` }
                        : {}),
                    },
                  })
                }
              />
            </PanelSection>

            {!readOnly && (
              <PanelSection label={LL.inspector.sectionLayout()}>
                <div className={styles.layoutActionRow}>
                  <button
                    type="button"
                    className={styles.layoutActionBtn}
                    aria-label={LL.inspector.splitHorizontal()}
                    data-tooltip={LL.inspector.splitHorizontal()}
                    data-tooltip-placement="top"
                    onClick={() =>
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
                  >
                    <SplitSquareVertical size={15} />
                  </button>

                  <button
                    type="button"
                    className={styles.layoutActionBtn}
                    aria-label={LL.inspector.splitVertical()}
                    data-tooltip={LL.inspector.splitVertical()}
                    data-tooltip-placement="top"
                    onClick={() =>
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
                  >
                    <SplitSquareHorizontal size={15} />
                  </button>

                  <button
                    type="button"
                    className={styles.layoutActionBtn}
                    aria-label={LL.inspector.splitDiagonalTooltip()}
                    data-tooltip={LL.inspector.splitDiagonalTooltip()}
                    data-tooltip-placement="top"
                    onClick={() =>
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
                  >
                    <Slash size={14} />
                  </button>

                  <button
                    type="button"
                    disabled={!mergeableSiblingId}
                    className={styles.layoutActionBtn}
                    aria-label={LL.inspector.mergePanelTooltip()}
                    data-tooltip={LL.inspector.mergePanelTooltip()}
                    data-tooltip-placement="top"
                    onClick={() => {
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
                  >
                    <Combine size={15} />
                  </button>

                  <button
                    type="button"
                    disabled={panelCount <= 1}
                    className={`${styles.layoutActionBtn} ${styles.layoutActionDanger}`}
                    aria-label={LL.common.delete()}
                    data-tooltip={LL.common.delete()}
                    data-tooltip-placement="top"
                    onClick={() => {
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
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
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

              <textarea
                id="fumetto-panel-placeholder"
                className={panelSectionStyles.quietInput}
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

              <input
                id="fumetto-panel-alt"
                type="text"
                className={panelSectionStyles.quietInput}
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
              <div className={styles.bubbleTypeGrid}>
                {BUBBLE_VARIANTS.map((variant) => {
                  const active = selectedBubble.variant === variant;
                  const label = getBubbleVariantLabel(variant);
                  return (
                    <button
                      key={variant}
                      type="button"
                      disabled={readOnly}
                      aria-pressed={active}
                      data-tooltip={label}
                      data-tooltip-placement="top"
                      className={[
                        styles.choiceChip,
                        active ? styles.choiceChipActive : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() =>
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
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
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
                  <div className={panelSectionStyles.fieldRow}>
                    <span className={panelSectionStyles.fieldLabel}>
                      {LL.inspector.tailStyle()}
                    </span>
                    <div className={styles.segmented}>
                      {(
                        [
                          { id: "curved", label: LL.inspector.tailCurved() },
                          { id: "straight", label: LL.inspector.tailStraight() },
                          {
                            id: "thought",
                            label: LL.inspector.tailThoughtShort(),
                          },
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
                            className={[
                              styles.segmentedBtn,
                              active ? styles.segmentedBtnActive : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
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

                  <div className={panelSectionStyles.fieldRow}>
                    <label
                      className={panelSectionStyles.fieldLabel}
                      htmlFor="fumetto-tail-bend"
                    >
                      {LL.inspector.tailBend()}
                    </label>
                    <div className={styles.sliderControl}>
                      <input
                        id="fumetto-tail-bend"
                        type="range"
                        className={panelSectionStyles.inkSlider}
                        style={sliderFillStyle(
                          selectedBubble.tail.bend,
                          -120,
                          120,
                        )}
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
                      <span className={styles.sliderValue}>
                        {Math.round(selectedBubble.tail.bend)}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </PanelSection>

            <PanelSection label={LL.inspector.sectionColors()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.fillShort()}
                </span>
                <ColorSwatchRow
                  swatches={BUBBLE_FILL_SWATCHES}
                  value={selectedBubble.fill ?? "#ffffff"}
                  customLabel={LL.inspector.fillColor()}
                  disabled={readOnly}
                  onChange={(color, coalesce) =>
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
                        ...(coalesce
                          ? { coalesceKey: `bubble-fill:${selectedBubble.id}` }
                          : {}),
                      },
                    })
                  }
                />
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.borderShort()}
                </span>
                <ColorSwatchRow
                  swatches={INK_COLOR_SWATCHES}
                  value={selectedBubble.stroke ?? "#18181b"}
                  customLabel={LL.inspector.strokeColor()}
                  disabled={readOnly}
                  onChange={(color, coalesce) =>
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
                        ...(coalesce
                          ? {
                              coalesceKey: `bubble-stroke:${selectedBubble.id}`,
                            }
                          : {}),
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

                <div className={styles.btnRow}>
                  <button
                    type="button"
                    className={styles.btnQuiet}
                    data-tooltip={LL.inspector.bringForward()}
                    data-tooltip-placement="top"
                    aria-label={LL.inspector.bringForward()}
                    onClick={() =>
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
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className={styles.btnQuiet}
                    data-tooltip={LL.inspector.sendBackward()}
                    data-tooltip-placement="top"
                    aria-label={LL.inspector.sendBackward()}
                    onClick={() =>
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
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    className={styles.btnQuiet}
                    data-tooltip={LL.common.duplicate()}
                    data-tooltip-placement="top"
                    aria-label={LL.common.duplicate()}
                    onClick={() => {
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
                      }) as { ok?: boolean; data?: { bubbleId?: string } } | undefined;
                      if (res?.ok && res.data?.bubbleId) {
                        selectBubble(res.data.bubbleId);
                      }
                    }}
                  >
                    <Copy size={13} />
                  </button>
                </div>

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
                      meta: {
                        source: "ui",
                        label: "Delete bubble",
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

        {/* ================================================================ */}
        {/* BUBBLE CONTEXT — TEXT TAB                                        */}
        {/* ================================================================ */}
        {contextKind === "bubble" && selectedBubble && activeTab === "text" && (
          <>
            <PanelSection label={LL.inspector.bubbleText()}>
              <textarea
                ref={bubbleTextRef}
                id="fumetto-bubble-text"
                className={panelSectionStyles.quietInput}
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
                <input
                  id="fumetto-bubble-speaker"
                  type="text"
                  list="fumetto-speaker-suggestions"
                  className={panelSectionStyles.quietInput}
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
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-bubble-font"
                >
                  {LL.inspector.fontFamily()}
                </label>
                <select
                  id="fumetto-bubble-font"
                  className={panelSectionStyles.quietSelect}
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
                      meta: {
                        source: "ui",
                        label: "Change bubble font",
                        commit: true,
                      },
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

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-bubble-size"
                >
                  {LL.inspector.sizeShort()}
                </label>
                <div className={styles.sliderControl}>
                  <input
                    id="fumetto-bubble-size"
                    type="range"
                    className={panelSectionStyles.inkSlider}
                    style={sliderFillStyle(
                      selectedBubble.fontSize ?? doc.styleOptions.defaultFontSize,
                      10,
                      48,
                    )}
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
                  <span className={styles.sliderValue}>
                    {selectedBubble.fontSize ?? doc.styleOptions.defaultFontSize}{" "}
                    px
                  </span>
                </div>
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
              <ColorSwatchRow
                swatches={INK_COLOR_SWATCHES}
                value={selectedBubble.textColor ?? "#18181b"}
                customLabel={LL.inspector.textColor()}
                disabled={readOnly}
                onChange={(color, coalesce) =>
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
                      ...(coalesce
                        ? { coalesceKey: `bubble-txtc:${selectedBubble.id}` }
                        : {}),
                    },
                  })
                }
              />
            </PanelSection>
          </>
        )}

        {/* ================================================================ */}
        {/* STICKER CONTEXT — STICKER TAB                                    */}
        {/* ================================================================ */}
        {contextKind === "sticker" && selectedSticker && (
          <>
            <PanelSection label={LL.inspector.stickerKind()}>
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
            </PanelSection>

            <PanelSection label={LL.inspector.sectionAppearance()}>
              <div className={panelSectionStyles.fieldRow}>
                <span className={panelSectionStyles.fieldLabel}>
                  {LL.inspector.colorShort()}
                </span>
                <ColorSwatchRow
                  swatches={INK_COLOR_SWATCHES}
                  value={selectedSticker.color ?? "#f59e0b"}
                  customLabel={LL.inspector.stickerColor()}
                  disabled={readOnly}
                  onChange={(color, coalesce) =>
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
                        ...(coalesce
                          ? {
                              coalesceKey: `sticker-color:${selectedSticker.id}`,
                            }
                          : {}),
                      },
                    })
                  }
                />
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-sticker-size"
                >
                  {LL.inspector.sizeShort()}
                </label>
                <div className={styles.sliderControl}>
                  <input
                    id="fumetto-sticker-size"
                    type="range"
                    className={panelSectionStyles.inkSlider}
                    style={sliderFillStyle(
                      Math.round(
                        Math.max(selectedSticker.width, selectedSticker.height),
                      ),
                      24,
                      240,
                    )}
                    min={24}
                    max={240}
                    step={2}
                    disabled={readOnly}
                    value={Math.round(
                      Math.max(selectedSticker.width, selectedSticker.height),
                    )}
                    onChange={(e) => {
                      const nextSize = Number(e.target.value);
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
                  <span className={styles.sliderValue}>
                    {Math.round(
                      Math.max(selectedSticker.width, selectedSticker.height),
                    )}{" "}
                    px
                  </span>
                </div>
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-sticker-rot"
                >
                  {LL.inspector.imageRotation()}
                </label>
                <div className={styles.sliderControl}>
                  <input
                    id="fumetto-sticker-rot"
                    type="range"
                    className={panelSectionStyles.inkSlider}
                    style={sliderFillStyle(
                      selectedSticker.rotation ?? 0,
                      -180,
                      180,
                    )}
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
                  <span className={styles.sliderValue}>
                    {Math.round(selectedSticker.rotation ?? 0)}°
                  </span>
                </div>
              </div>

              <div className={panelSectionStyles.fieldRow}>
                <label
                  className={panelSectionStyles.fieldLabel}
                  htmlFor="fumetto-sticker-label"
                >
                  {LL.inspector.labelShort()}
                </label>
                <input
                  id="fumetto-sticker-label"
                  type="text"
                  className={panelSectionStyles.quietInput}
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
