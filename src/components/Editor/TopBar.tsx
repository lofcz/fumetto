import {
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  FilePlus2,
  FolderOpen,
  LayoutGrid,
  MessageCircle,
  MessageSquareOff,
  MousePointer2,
  Palette,
  PenTool,
  Play,
  Redo2,
  Scissors,
  Shapes,
  Type,
  Undo2,
  Upload,
  Users,
} from "lucide-react";
import type React from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { isBubblePlacementTool } from "@/components/Canvas/BubbleLayer";
import { InkSelect, type InkSelectOption } from "@/components/ui";
import {
  DEMO_STARTER_IDS,
  getDemoStarterMeta,
  type DemoStarterId,
} from "@/demo/DemoGallery";
import { getLL } from "@/i18n/getLL";
import { FUMETTO_LOCALES } from "@/i18n/locale";
import { useI18nContext } from "@/i18n/useI18n";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicBatchOptions,
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type {
  BubbleVariant,
  ComicPage,
  EditorTool,
  FumettoLocale,
  InkBrushMode,
} from "@/types/comic";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import { isImageTextKind } from "@/utils/stickerArtwork";
import { BubblePoolPopover } from "./BubblePoolPopover";
import {
  applyTopBarLocaleChange,
  getStickerLabel,
  type ApplyTopBarLocaleChangeParams,
} from "./editorHelpers";
import { HistoryPopover } from "./HistoryPopover";
import { InkBrushPopover } from "./InkBrushPopover";
import { LayoutPickerPopover } from "./LayoutPickerPopover";
import { ShapesStickersPopover } from "./ShapesStickersPopover";
import { TextPoolPopover } from "./TextPoolPopover";
import styles from "./EditorShell.module.scss";

export {
  applyTopBarLocaleChange,
  getStickerLabel,
  type ApplyTopBarLocaleChangeParams,
};

export interface TopBarProps {
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  activePage?: ComicPage;
  activeStarterId?: DemoStarterId | null;
  activeStickerKind?: string;
  onSelectStickerKind?: (kind: string) => void;
  inkBrushMode?: InkBrushMode;
  inkColor?: string;
  inkSize?: number;
  inkOpacity?: number;
  onChangeInkBrushMode?: (mode: InkBrushMode) => void;
  onChangeInkColor?: (color: string) => void;
  onChangeInkSize?: (size: number) => void;
  onChangeInkOpacity?: (opacity: number) => void;
  onClearPageInk?: () => void;
  onSelectStarter?: (id: DemoStarterId) => void;
  onOpenImport?: () => void;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => unknown;
  onExecuteBatch?: (
    commands: readonly ComicCommandEnvelope[],
    options?: ComicBatchOptions,
  ) => unknown;
  onUndo?: () => unknown;
  onRedo?: () => unknown;
  onJumpToHistory?: (index: number) => unknown;
  onLocaleChange?: (locale: FumettoLocale) => void;
  /** Show or hide the locale switcher dropdown (default: `true` in standalone). */
  showLocaleSwitcher?: boolean;
  /** Show or hide built-in demo examples inside the File menu (default: `true` in standalone). */
  showExamples?: boolean;
  /** Show or hide the File / Examples menu button (default: `true` in standalone). */
  showFileMenu?: boolean;
  /** Show or hide the Export button (default: `true`). */
  showExportButton?: boolean;
  /** @deprecated Sidebar toggles are now Fika edge chevron pills; kept for caller compatibility. */
  hideSidebarToggles?: boolean;
}

interface FileMenuCopy {
  tooltip: string;
  examplesHeading: string;
  newBlank: string;
  importFile: string;
  beesLabel: string;
  historyTooltip: string;
  bubblesTool: string;
  drawTool: string;
  shapesStampsTool: string;
}

const FILE_MENU_COPY: Readonly<Record<FumettoLocale, FileMenuCopy>> = {
  en: {
    tooltip: "File & examples",
    examplesHeading: "Examples",
    newBlank: "New blank comic",
    importFile: "Import file…",
    beesLabel: "Honeybees Worksheet",
    historyTooltip: "History",
    bubblesTool: "Bubbles",
    drawTool: "Draw",
    shapesStampsTool: "Shapes & Stamps",
  },
  cs: {
    tooltip: "Soubor a ukázky",
    examplesHeading: "Ukázky",
    newBlank: "Nový prázdný komiks",
    importFile: "Importovat soubor…",
    beesLabel: "Včely (pracovní list)",
    historyTooltip: "Historie",
    bubblesTool: "Bubliny",
    drawTool: "Kreslení",
    shapesStampsTool: "Tvary a razítka",
  },
  sk: {
    tooltip: "Súbor a ukážky",
    examplesHeading: "Ukážky",
    newBlank: "Nový prázdny komiks",
    importFile: "Importovať súbor…",
    beesLabel: "Včely (pracovný list)",
    historyTooltip: "História",
    bubblesTool: "Bubliny",
    drawTool: "Kreslenie",
    shapesStampsTool: "Tvary a pečiatky",
  },
  pl: {
    tooltip: "Plik i przykłady",
    examplesHeading: "Przykłady",
    newBlank: "Nowy pusty komiks",
    importFile: "Importuj plik…",
    beesLabel: "Pszczoły (karta pracy)",
    historyTooltip: "Historia",
    bubblesTool: "Dymki",
    drawTool: "Rysowanie",
    shapesStampsTool: "Kształty i pieczątki",
  },
};

interface ToolSpec {
  id: EditorTool;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  hasPopover?: boolean;
}

export const TOOL_SPECS: readonly ToolSpec[] = [
  { id: "select", icon: MousePointer2 },
  { id: "bubble", icon: MessageCircle, hasPopover: true },
  { id: "sticker", icon: Shapes, hasPopover: true },
  { id: "ink", icon: PenTool, hasPopover: true },
  { id: "knife", icon: Scissors },
];

export const TopBar: React.FC<TopBarProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  activePage,
  activeStarterId = null,
  activeStickerKind = "star",
  onSelectStickerKind,
  inkBrushMode = "g-pen",
  inkColor = "#18181b",
  inkSize = 5,
  inkOpacity = 1,
  onChangeInkBrushMode,
  onChangeInkColor,
  onChangeInkSize,
  onChangeInkOpacity,
  onClearPageInk,
  onSelectStarter,
  onOpenImport,
  onExecuteCommand,
  onExecuteBatch,
  onUndo,
  onRedo,
  onJumpToHistory,
  onLocaleChange,
  showLocaleSwitcher = true,
  showExamples = true,
  showFileMenu = true,
  showExportButton = true,
}) => {
  const doc = useStore(comicStore, (s) => s.document);
  const canUndo = useStore(comicStore, (s) => s.canUndo);
  const canRedo = useStore(comicStore, (s) => s.canRedo);
  const historyEntries = useStore(comicStore, (s) => s.historyEntries);

  const activeTool = useStore(uiStore, (s) => s.activeTool);
  const pendingBubbleVariant = useStore(uiStore, (s) => s.pendingBubbleVariant);
  const locale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const setActiveTool = useStore(uiStore, (s) => s.setActiveTool);
  const setPendingBubbleVariant = useStore(
    uiStore,
    (s) => s.setPendingBubbleVariant,
  );
  const setLocale = useStore(uiStore, (s) => s.setLocale);
  const setPlaybackOpen = useStore(uiStore, (s) => s.setPlaybackOpen);
  const setExportModalOpen = useStore(uiStore, (s) => s.setExportModalOpen);
  const setCharacterBibleOpen = useStore(
    uiStore,
    (s) => s.setCharacterBibleOpen,
  );

  const i18nCtx = useI18nContext();
  const effectiveLocale = locale ?? doc.locale;
  const LL = i18nCtx?.LL?.topBar ? i18nCtx.LL : getLL(effectiveLocale);
  const fileMenuCopy = FILE_MENU_COPY[effectiveLocale] ?? FILE_MENU_COPY.en;

  const exampleItems = useMemo(
    () =>
      DEMO_STARTER_IDS.map((id) => {
        const meta = getDemoStarterMeta(id, effectiveLocale);
        return {
          ...meta,
          menuLabel:
            id === "bees-worksheet" ? fileMenuCopy.beesLabel : meta.shortLabel,
        };
      }),
    [effectiveLocale, fileMenuCopy.beesLabel],
  );

  // Clean Fika HeaderTitle inline-grid auto-sizing title input
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const editingTitle = titleDraft !== null;
  const titleValue = titleDraft ?? doc.title;
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const commitTitleOnBlurRef = useRef(true);
  const titleActivatedByPointerRef = useRef(false);

  // Popover open states & anchor refs
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const [fileMenuPortalTarget, setFileMenuPortalTarget] =
    useState<HTMLElement | null>(null);
  const [fileMenuPos, setFileMenuPos] = useState<{ top: number; left: number }>({
    top: 56,
    left: 12,
  });

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyAnchorEl, setHistoryAnchorEl] =
    useState<HTMLButtonElement | null>(null);

  const [bubblePoolOpen, setBubblePoolOpen] = useState(false);
  const [bubblePoolAnchorEl, setBubblePoolAnchorEl] =
    useState<HTMLButtonElement | null>(null);

  const [textPoolOpen, setTextPoolOpen] = useState(false);
  const [textPoolAnchorEl, setTextPoolAnchorEl] =
    useState<HTMLButtonElement | null>(null);

  const [inkBrushOpen, setInkBrushOpen] = useState(false);
  const [inkBrushAnchorEl, setInkBrushAnchorEl] =
    useState<HTMLButtonElement | null>(null);

  const [shapesMenuOpen, setShapesMenuOpen] = useState(false);
  const [shapesAnchorEl, setShapesAnchorEl] =
    useState<HTMLButtonElement | null>(null);

  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutAnchorEl, setLayoutAnchorEl] =
    useState<HTMLButtonElement | null>(null);

  const [bubblesMenuOpen, setBubblesMenuOpen] = useState(false);
  const bubblesMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const bubblesMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const [bubblesMenuPortalTarget, setBubblesMenuPortalTarget] =
    useState<HTMLElement | null>(null);
  const [bubblesMenuPos, setBubblesMenuPos] = useState<{
    top: number;
    left: number;
  }>({
    top: 56,
    left: 640,
  });

  const closeAllPopovers = useCallback(() => {
    setFileMenuOpen(false);
    setHistoryOpen(false);
    setBubblePoolOpen(false);
    setTextPoolOpen(false);
    setInkBrushOpen(false);
    setShapesMenuOpen(false);
    setLayoutOpen(false);
    setBubblesMenuOpen(false);
  }, []);

  // Portal targets for File and Bubbles Mode menus
  useLayoutEffect(() => {
    if (!fileMenuOpen || typeof document === "undefined") return;
    setFileMenuPortalTarget(resolveFumettoPortalTarget(fileMenuBtnRef.current));
  }, [fileMenuOpen]);

  useLayoutEffect(() => {
    if (!bubblesMenuOpen || typeof document === "undefined") return;
    setBubblesMenuPortalTarget(
      resolveFumettoPortalTarget(bubblesMenuBtnRef.current),
    );
  }, [bubblesMenuOpen]);

  // File / Examples popover positioning & dismiss
  useEffect(() => {
    if (!fileMenuOpen || !fileMenuBtnRef.current) return;
    const update = () => {
      const rect = fileMenuBtnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
      setFileMenuPos({
        top: rect.bottom + 8,
        left: Math.max(12, Math.min(rect.left, vw - 248)),
      });
    };
    update();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        fileMenuPopoverRef.current?.contains(target) ||
        fileMenuBtnRef.current?.contains(target)
      ) {
        return;
      }
      setFileMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setFileMenuOpen(false);
        fileMenuBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", update);
    };
  }, [fileMenuOpen]);

  // Bubbles / Dialogue mode popover positioning & dismiss
  useEffect(() => {
    if (!bubblesMenuOpen || !bubblesMenuBtnRef.current) return;
    const update = () => {
      const rect = bubblesMenuBtnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
      setBubblesMenuPos({
        top: rect.bottom + 8,
        left: Math.max(12, Math.min(rect.right - 244, vw - 256)),
      });
    };
    update();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        bubblesMenuPopoverRef.current?.contains(target) ||
        bubblesMenuBtnRef.current?.contains(target)
      ) {
        return;
      }
      setBubblesMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setBubblesMenuOpen(false);
        bubblesMenuBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", update);
    };
  }, [bubblesMenuOpen]);

  const dispatchCommand = useCallback(
    <T extends ComicCommandType>(command: ComicCommandEnvelope<T>) => {
      if (onExecuteCommand) return onExecuteCommand(command);
      return comicStore.getState().execute(command);
    },
    [onExecuteCommand, comicStore],
  );

  const dispatchBatch = useCallback(
    (commands: readonly ComicCommandEnvelope[], options?: ComicBatchOptions) => {
      if (onExecuteBatch) return onExecuteBatch(commands, options);
      return comicStore.getState().executeBatch(commands, options);
    },
    [onExecuteBatch, comicStore],
  );

  const startEditTitle = useCallback(() => {
    if (readOnly) return;
    const byPointer = titleActivatedByPointerRef.current;
    titleActivatedByPointerRef.current = false;
    if (editingTitle) return;
    setTitleDraft(doc.title);
    commitTitleOnBlurRef.current = true;
    if (byPointer) return;
    Promise.resolve().then(() => {
      const input = titleInputRef.current;
      if (!input) return;
      const end = input.value.length;
      input.setSelectionRange(end, end);
    });
  }, [editingTitle, readOnly, doc.title]);

  const commitTitle = useCallback(() => {
    if (commitTitleOnBlurRef.current && titleDraft !== null) {
      const trimmed = titleDraft.trim();
      if (trimmed && trimmed !== doc.title) {
        dispatchCommand({
          type: "comic.setTitle",
          payload: { title: trimmed },
          meta: { source: "ui", label: "Rename comic", commit: true },
        });
      }
    }
    commitTitleOnBlurRef.current = true;
    setTitleDraft(null);
  }, [titleDraft, doc.title, dispatchCommand]);

  const cancelEditTitle = useCallback(() => {
    commitTitleOnBlurRef.current = false;
    setTitleDraft(null);
    titleInputRef.current?.blur();
  }, []);

  const handleUndo = useCallback(() => {
    if (readOnly || !canUndo) return;
    if (onUndo) {
      onUndo();
    } else {
      comicStore.getState().undo();
    }
  }, [readOnly, canUndo, onUndo, comicStore]);

  const handleRedo = useCallback(() => {
    if (readOnly || !canRedo) return;
    if (onRedo) {
      onRedo();
    } else {
      comicStore.getState().redo();
    }
  }, [readOnly, canRedo, onRedo, comicStore]);

  const handleJumpToHistory = useCallback(
    (index: number) => {
      if (readOnly) return;
      if (onJumpToHistory) {
        onJumpToHistory(index);
      } else {
        comicStore.getState().jumpToHistory(index);
      }
    },
    [readOnly, onJumpToHistory, comicStore],
  );

  const handleLocaleChange = useCallback(
    (nextLocale: FumettoLocale) => {
      applyTopBarLocaleChange({
        nextLocale,
        readOnly,
        comicStore,
        setStoreLocale: setLocale,
        setI18nLocale:
          typeof i18nCtx?.setLocale === "function"
            ? i18nCtx.setLocale
            : undefined,
        onLocaleChange,
        dispatchCommand,
      });
    },
    [readOnly, comicStore, setLocale, i18nCtx, onLocaleChange, dispatchCommand],
  );

  const handleSelectBubbleVariant = useCallback(
    (variant: BubbleVariant) => {
      if (readOnly) return;
      setPendingBubbleVariant(variant);
      setActiveTool("bubble");
      if (doc.styleOptions.wordlessMode) {
        dispatchCommand({
          type: "comic.setStyleOptions",
          payload: { wordlessMode: false },
          meta: { source: "ui", label: "Show bubbles", commit: true },
        });
      }
    },
    [
      readOnly,
      setPendingBubbleVariant,
      setActiveTool,
      doc.styleOptions.wordlessMode,
      dispatchCommand,
    ],
  );

  const handleClearPageInk = useCallback(() => {
    if (readOnly || !activePage) return;
    if (onClearPageInk) {
      onClearPageInk();
      return;
    }
    dispatchCommand({
      type: "ink.clearPageStrokes",
      payload: { pageId: activePage.id },
      meta: { source: "ui", label: "Clear page ink", commit: true },
    });
  }, [readOnly, activePage, onClearPageInk, dispatchCommand]);

  const localeOptions = useMemo<ReadonlyArray<InkSelectOption<FumettoLocale>>>(
    () =>
      FUMETTO_LOCALES.map((loc) => ({
        value: loc,
        label: loc.toUpperCase(),
      })),
    [],
  );

  const isImageTextSticker = isImageTextKind(activeStickerKind);
  const isSelectActive = activeTool === "select";
  const isBubbleActive = isBubblePlacementTool(activeTool);
  const isTextActive = activeTool === "sticker" && isImageTextSticker;
  const isShapesActive = activeTool === "sticker" && !isImageTextSticker;
  const isDrawActive = activeTool === "ink";
  const isKnifeActive = activeTool === "knife";

  const { coloringMode, wordlessMode, worksheetBlankBubbles } = doc.styleOptions;
  const activeBubblesMode: "show" | "worksheet" | "wordless" = wordlessMode
    ? "wordless"
    : worksheetBlankBubbles
      ? "worksheet"
      : "show";
  const BubblesModeIcon =
    activeBubblesMode === "wordless"
      ? MessageSquareOff
      : activeBubblesMode === "worksheet"
        ? ClipboardList
        : MessageCircle;
  const bubblesModeShortLabel =
    activeBubblesMode === "wordless"
      ? LL.topBar.bubblesModeWordlessShort()
      : activeBubblesMode === "worksheet"
        ? LL.topBar.bubblesModeWorksheetShort()
        : LL.topBar.bubblesModeShowShort();

  const handleSelectBubblesMode = useCallback(
    (mode: "show" | "worksheet" | "wordless") => {
      setBubblesMenuOpen(false);
      if (readOnly) return;
      dispatchCommand({
        type: "comic.setStyleOptions",
        payload: {
          wordlessMode: mode === "wordless",
          worksheetBlankBubbles: mode === "worksheet",
        },
        meta: { source: "ui", label: "Change bubbles mode", commit: true },
      });
    },
    [dispatchCommand, readOnly],
  );

  const displayTitle = titleValue || LL.untitledComic();
  const titleSizer = `${displayTitle}\u00a0`;

  const showExamplesSection = showExamples && Boolean(onSelectStarter);
  const showNewBlankAction = Boolean(onSelectStarter);
  const showImportAction = Boolean(onOpenImport);

  const fileMenuNode =
    showFileMenu && fileMenuOpen && fileMenuPortalTarget
      ? createPortal(
          <div
            ref={fileMenuPopoverRef}
            className={styles.fileMenuPopover}
            role="menu"
            aria-label={fileMenuCopy.tooltip}
            style={{ top: fileMenuPos.top, left: fileMenuPos.left }}
          >
            {showExamplesSection && (
              <>
                <div className={styles.fileMenuSectionTitle}>
                  {fileMenuCopy.examplesHeading}
                </div>
                {exampleItems.map((starter) => {
                  const isActive = activeStarterId === starter.id;
                  return (
                    <button
                      key={starter.id}
                      type="button"
                      role="menuitem"
                      className={`${styles.fileMenuItem} ${
                        isActive ? styles.fileMenuItemActive : ""
                      }`}
                      onClick={() => {
                        setFileMenuOpen(false);
                        onSelectStarter?.(starter.id);
                      }}
                    >
                      <span className={styles.fileMenuItemLabel}>
                        {starter.menuLabel}
                      </span>
                      {isActive && (
                        <Check size={14} strokeWidth={2.2} aria-hidden="true" />
                      )}
                    </button>
                  );
                })}

                {(showNewBlankAction || showImportAction) && (
                  <div className={styles.fileMenuDivider} role="separator" />
                )}
              </>
            )}

            {showNewBlankAction && (
              <button
                type="button"
                role="menuitem"
                className={styles.fileMenuItem}
                onClick={() => {
                  setFileMenuOpen(false);
                  onSelectStarter?.("blank");
                }}
              >
                <span className={styles.fileMenuItemLead}>
                  <FilePlus2 size={14} strokeWidth={2} aria-hidden="true" />
                  <span className={styles.fileMenuItemLabel}>
                    {fileMenuCopy.newBlank}
                  </span>
                </span>
              </button>
            )}

            {showImportAction && (
              <button
                type="button"
                role="menuitem"
                className={styles.fileMenuItem}
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenImport?.();
                }}
              >
                <span className={styles.fileMenuItemLead}>
                  <Upload size={14} strokeWidth={2} aria-hidden="true" />
                  <span className={styles.fileMenuItemLabel}>
                    {fileMenuCopy.importFile}
                  </span>
                </span>
              </button>
            )}
          </div>,
          fileMenuPortalTarget,
        )
      : null;

  const bubblesMenuNode =
    bubblesMenuOpen && bubblesMenuPortalTarget
      ? createPortal(
          <div
            ref={bubblesMenuPopoverRef}
            className={styles.fileMenuPopover}
            role="menu"
            aria-label={LL.topBar.bubblesMode()}
            style={{ top: bubblesMenuPos.top, left: bubblesMenuPos.left }}
          >
            <div className={styles.fileMenuSectionTitle}>
              {LL.topBar.bubblesMode()}
            </div>
            {(
              [
                {
                  id: "show",
                  label: LL.topBar.bubblesModeShow(),
                  Icon: MessageCircle,
                },
                {
                  id: "worksheet",
                  label: LL.topBar.bubblesModeWorksheet(),
                  Icon: ClipboardList,
                },
                {
                  id: "wordless",
                  label: LL.topBar.bubblesModeWordless(),
                  Icon: MessageSquareOff,
                },
              ] as const
            ).map(({ id, label, Icon }) => {
              const isSelected = activeBubblesMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  className={`${styles.fileMenuItem} ${
                    isSelected ? styles.fileMenuItemActive : ""
                  }`}
                  onClick={() => handleSelectBubblesMode(id)}
                >
                  <span className={styles.fileMenuItemLead}>
                    <Icon size={14} strokeWidth={2} aria-hidden="true" />
                    <span className={styles.fileMenuItemLabel}>{label}</span>
                  </span>
                  {isSelected && (
                    <Check size={14} strokeWidth={2.2} aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>,
          bubblesMenuPortalTarget,
        )
      : null;

  return (
    <header className={styles.topBarHost}>
      <div
        className={styles.topBar}
        role="toolbar"
        aria-label={doc.title || LL.untitledComic()}
      >
        {/* Left: File / Examples Dropdown, Editable Title, Undo / History / Redo */}
        <div className={`${styles.topBarSection} ${styles.topBarLeft}`}>
          {showFileMenu && (
            <button
              ref={fileMenuBtnRef}
              type="button"
              className={styles.fileMenuBtn}
              disabled={readOnly}
              data-overlay-open={fileMenuOpen ? "" : undefined}
              data-tooltip={fileMenuCopy.tooltip}
              data-tooltip-placement="bottom"
              aria-label={fileMenuCopy.tooltip}
              aria-haspopup="menu"
              aria-expanded={fileMenuOpen}
              onClick={() => {
                const next = !fileMenuOpen;
                closeAllPopovers();
                setFileMenuOpen(next);
              }}
            >
              <FolderOpen size={15} strokeWidth={2} />
              <ChevronDown size={12} strokeWidth={2.2} />
            </button>
          )}

          <div className={styles.titleWrap} data-value={titleSizer}>
            <input
              ref={titleInputRef}
              type="text"
              className={`${styles.titleField} ${
                editingTitle ? styles.titleFieldEditing : ""
              }`}
              value={editingTitle ? titleValue : displayTitle}
              readOnly={readOnly}
              maxLength={200}
              spellCheck={false}
              data-tooltip={doc.title || LL.untitledComic()}
              data-tooltip-placement="bottom"
              aria-label={LL.inspector.titleLabel()}
              onMouseDown={() => {
                titleActivatedByPointerRef.current = true;
              }}
              onFocus={startEditTitle}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  titleInputRef.current?.blur();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelEditTitle();
                }
              }}
            />
          </div>

          <div className={styles.topBarDivider} />

          <div className={styles.undoRedoGroup}>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={readOnly || !canUndo}
              onClick={handleUndo}
              data-tooltip={LL.topBar.undo()}
              data-tooltip-placement="bottom"
              aria-label={LL.topBar.undo()}
            >
              <Undo2 size={15} strokeWidth={2} />
            </button>
            <button
              ref={setHistoryAnchorEl}
              type="button"
              className={styles.historyBtn}
              disabled={readOnly}
              data-overlay-open={historyOpen ? "" : undefined}
              data-tooltip={fileMenuCopy.historyTooltip}
              data-tooltip-placement="bottom"
              aria-label={fileMenuCopy.historyTooltip}
              aria-haspopup="dialog"
              aria-expanded={historyOpen}
              onClick={() => {
                const next = !historyOpen;
                closeAllPopovers();
                setHistoryOpen(next);
              }}
            >
              <ChevronDown size={12} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={readOnly || !canRedo}
              onClick={handleRedo}
              data-tooltip={LL.topBar.redo()}
              data-tooltip-placement="bottom"
              aria-label={LL.topBar.redo()}
            >
              <Redo2 size={15} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Center: Unified Divider-Free Ink Tool Rail */}
        <div className={styles.topBarCenter}>
          <div
            className={styles.toolRail}
            role="group"
            aria-label={LL.tools.select()}
          >
            {/* 1. Select */}
            <button
              type="button"
              className={[
                styles.toolBtn,
                isSelectActive ? styles.toolBtnActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-pressed={isSelectActive}
              data-tooltip={LL.tools.select()}
              data-tooltip-placement="bottom"
              aria-label={LL.tools.select()}
              onClick={() => {
                closeAllPopovers();
                setActiveTool("select");
              }}
            >
              <MousePointer2 size={15} strokeWidth={2} />
            </button>

            {/* 2. Bubbles ▾ */}
            <button
              ref={setBubblePoolAnchorEl}
              type="button"
              className={[
                styles.toolBtn,
                styles.toolBtnDropdown,
                isBubbleActive ? styles.toolBtnActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={readOnly}
              aria-pressed={isBubbleActive}
              aria-haspopup="dialog"
              aria-expanded={bubblePoolOpen}
              data-overlay-open={bubblePoolOpen ? "" : undefined}
              data-tooltip={fileMenuCopy.bubblesTool}
              data-tooltip-placement="bottom"
              aria-label={fileMenuCopy.bubblesTool}
              onClick={() => {
                const next = !bubblePoolOpen;
                closeAllPopovers();
                setBubblePoolOpen(next);
              }}
            >
              <MessageCircle size={15} strokeWidth={2} />
              <ChevronDown
                size={10}
                strokeWidth={2.4}
                className={styles.toolChevron}
                aria-hidden="true"
              />
            </button>

            {/* 3. Text ▾ */}
            <button
              ref={setTextPoolAnchorEl}
              type="button"
              className={[
                styles.toolBtn,
                styles.toolBtnDropdown,
                isTextActive ? styles.toolBtnActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={readOnly}
              aria-pressed={isTextActive}
              aria-haspopup="dialog"
              aria-expanded={textPoolOpen}
              data-overlay-open={textPoolOpen ? "" : undefined}
              data-tooltip={LL.tools.text()}
              data-tooltip-placement="bottom"
              aria-label={LL.tools.text()}
              onClick={() => {
                const next = !textPoolOpen;
                closeAllPopovers();
                setTextPoolOpen(next);
              }}
            >
              <Type size={15} strokeWidth={2} />
              <ChevronDown
                size={10}
                strokeWidth={2.4}
                className={styles.toolChevron}
                aria-hidden="true"
              />
            </button>

            {/* 4. Shapes & Stamps ▾ */}
            <button
              ref={setShapesAnchorEl}
              type="button"
              className={[
                styles.toolBtn,
                styles.toolBtnDropdown,
                isShapesActive ? styles.toolBtnActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={readOnly}
              aria-pressed={isShapesActive}
              aria-haspopup="dialog"
              aria-expanded={shapesMenuOpen}
              data-overlay-open={shapesMenuOpen ? "" : undefined}
              data-tooltip={fileMenuCopy.shapesStampsTool}
              data-tooltip-placement="bottom"
              aria-label={fileMenuCopy.shapesStampsTool}
              onClick={() => {
                const next = !shapesMenuOpen;
                closeAllPopovers();
                setShapesMenuOpen(next);
              }}
            >
              <Shapes size={15} strokeWidth={2} />
              <ChevronDown
                size={10}
                strokeWidth={2.4}
                className={styles.toolChevron}
                aria-hidden="true"
              />
            </button>

            {/* 5. Draw ▾ */}
            <button
              ref={setInkBrushAnchorEl}
              type="button"
              className={[
                styles.toolBtn,
                styles.toolBtnDropdown,
                isDrawActive ? styles.toolBtnActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={readOnly}
              aria-pressed={isDrawActive}
              aria-haspopup="dialog"
              aria-expanded={inkBrushOpen}
              data-overlay-open={inkBrushOpen ? "" : undefined}
              data-tooltip={fileMenuCopy.drawTool}
              data-tooltip-placement="bottom"
              aria-label={fileMenuCopy.drawTool}
              onClick={() => {
                const wasInk = activeTool === "ink";
                const nextOpen = wasInk ? !inkBrushOpen : true;
                closeAllPopovers();
                setActiveTool("ink");
                setInkBrushOpen(nextOpen);
              }}
            >
              <PenTool size={15} strokeWidth={2} />
              <ChevronDown
                size={10}
                strokeWidth={2.4}
                className={styles.toolChevron}
                aria-hidden="true"
              />
            </button>

            {/* 6. Knife */}
            <button
              type="button"
              className={[
                styles.toolBtn,
                isKnifeActive ? styles.toolBtnActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={readOnly}
              aria-pressed={isKnifeActive}
              data-tooltip={LL.tools.knife()}
              data-tooltip-placement="bottom"
              aria-label={LL.tools.knife()}
              onClick={() => {
                closeAllPopovers();
                setActiveTool("knife");
              }}
            >
              <Scissors size={15} strokeWidth={2} />
            </button>

            {/* 7. Layout */}
            <button
              ref={setLayoutAnchorEl}
              type="button"
              className={styles.toolBtn}
              disabled={readOnly}
              data-overlay-open={layoutOpen ? "" : undefined}
              aria-haspopup="dialog"
              aria-expanded={layoutOpen}
              aria-label={LL.topBar.layout()}
              data-tooltip={LL.layouts.title()}
              data-tooltip-placement="bottom"
              onClick={() => {
                const next = !layoutOpen;
                closeAllPopovers();
                setLayoutOpen(next);
              }}
            >
              <LayoutGrid size={15} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Right: Quick Teacher Toggles, Playback, Characters, Export, Locale */}
        <div className={`${styles.topBarSection} ${styles.topBarRight}`}>
          <button
            type="button"
            className={`${styles.chipBtn} ${coloringMode ? styles.chipBtnActive : ""}`}
            disabled={readOnly}
            aria-pressed={coloringMode}
            aria-label={LL.topBar.coloringMode()}
            data-tooltip={LL.topBar.coloringMode()}
            data-tooltip-placement="bottom"
            onClick={() =>
              dispatchCommand({
                type: "comic.toggleColoringMode",
                payload: { enabled: !coloringMode },
                meta: {
                  source: "ui",
                  label: "Toggle coloring mode",
                  commit: true,
                },
              })
            }
          >
            <Palette size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {LL.topBar.coloringMode()}
            </span>
          </button>

          <button
            ref={bubblesMenuBtnRef}
            type="button"
            className={`${styles.chipBtn} ${
              activeBubblesMode !== "show" ? styles.chipBtnActive : ""
            }`}
            disabled={readOnly}
            data-overlay-open={bubblesMenuOpen ? "" : undefined}
            data-tooltip={LL.topBar.bubblesMode()}
            data-tooltip-placement="bottom"
            aria-label={LL.topBar.bubblesMode()}
            aria-haspopup="menu"
            aria-expanded={bubblesMenuOpen}
            onClick={() => {
              const next = !bubblesMenuOpen;
              closeAllPopovers();
              setBubblesMenuOpen(next);
            }}
          >
            <BubblesModeIcon size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {bubblesModeShortLabel}
            </span>
            <ChevronDown size={12} strokeWidth={2.2} aria-hidden="true" />
          </button>

          <div className={styles.topBarDivider} />

          <button
            type="button"
            className={styles.chipBtn}
            aria-label={LL.topBar.playback()}
            data-tooltip={LL.topBar.playback()}
            data-tooltip-placement="bottom"
            onClick={() => setPlaybackOpen(true)}
          >
            <Play size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {LL.topBar.playback()}
            </span>
          </button>

          <button
            type="button"
            className={styles.chipBtn}
            aria-label={LL.topBar.characters()}
            data-tooltip={LL.topBar.characters()}
            data-tooltip-placement="bottom"
            onClick={() => setCharacterBibleOpen(true)}
          >
            <Users size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {LL.topBar.characters()}
            </span>
            {doc.characters.length > 0 && (
              <span className={styles.chipCount} aria-hidden="true">
                {doc.characters.length}
              </span>
            )}
          </button>

          {showExportButton && (
            <button
              type="button"
              className={styles.primaryBtn}
              aria-label={LL.topBar.export()}
              data-tooltip={LL.topBar.export()}
              data-tooltip-placement="bottom"
              onClick={() => setExportModalOpen(true)}
            >
              <Download size={14} strokeWidth={2} />
              <span className={styles.exportLabelOptional}>
                {LL.topBar.export()}
              </span>
            </button>
          )}

          {showLocaleSwitcher && (
            <InkSelect
              variant="outline"
              size="sm"
              className={styles.localeSelect}
              menuWidth={84}
              value={effectiveLocale}
              options={localeOptions}
              ariaLabel={LL.topBar.locale()}
              tooltip={LL.topBar.locale()}
              tooltipPlacement="bottom"
              onChange={handleLocaleChange}
            />
          )}
        </div>
      </div>

      {/* Portaled File / Examples Ink Popover */}
      {fileMenuNode}

      {/* Portaled Dialogue / Bubbles Mode 3-option Ink Popover */}
      {bubblesMenuNode}

      {/* Portaled Time-Travel History Popover */}
      <HistoryPopover
        open={historyOpen}
        anchorEl={historyAnchorEl}
        entries={historyEntries}
        locale={effectiveLocale}
        readOnly={readOnly}
        onJumpTo={handleJumpToHistory}
        onClose={() => setHistoryOpen(false)}
      />

      {/* Portaled 16-Shape Bubble Pool Popover */}
      <BubblePoolPopover
        open={bubblePoolOpen}
        anchorEl={bubblePoolAnchorEl}
        activeVariant={
          isBubblePlacementTool(activeTool) ? pendingBubbleVariant : null
        }
        locale={effectiveLocale}
        disabled={readOnly}
        onSelectVariant={handleSelectBubbleVariant}
        onClose={() => setBubblePoolOpen(false)}
      />

      {/* Portaled Standalone Text Pool Popover (14 lettering & display presets) */}
      <TextPoolPopover
        open={textPoolOpen}
        anchorEl={textPoolAnchorEl}
        activeKind={isTextActive ? activeStickerKind : null}
        locale={effectiveLocale}
        disabled={readOnly}
        onSelectKind={(kind) => {
          onSelectStickerKind?.(kind);
          setActiveTool("sticker");
        }}
        onClose={() => setTextPoolOpen(false)}
      />

      {/* Portaled Ink Brush Popover */}
      <InkBrushPopover
        open={inkBrushOpen}
        anchorEl={inkBrushAnchorEl}
        brushMode={inkBrushMode}
        color={inkColor}
        size={inkSize}
        opacity={inkOpacity}
        strokeCount={activePage?.inkStrokes.length ?? 0}
        locale={effectiveLocale}
        disabled={readOnly}
        onChangeBrushMode={(mode) => onChangeInkBrushMode?.(mode)}
        onChangeColor={(color) => onChangeInkColor?.(color)}
        onChangeSize={(size) => onChangeInkSize?.(size)}
        onChangeOpacity={(opacity) => onChangeInkOpacity?.(opacity)}
        onClearPageInk={handleClearPageInk}
        onClose={() => setInkBrushOpen(false)}
      />

      {/* Portaled Shapes / Image Text / Stamps Popover */}
      <ShapesStickersPopover
        open={shapesMenuOpen}
        anchorEl={shapesAnchorEl}
        activeKind={activeStickerKind}
        locale={effectiveLocale}
        disabled={readOnly}
        onSelectKind={(kind) => {
          onSelectStickerKind?.(kind);
          setActiveTool("sticker");
        }}
        onClose={() => setShapesMenuOpen(false)}
      />

      {/* Portaled Layout Picker Popover */}
      <LayoutPickerPopover
        open={layoutOpen}
        onClose={() => setLayoutOpen(false)}
        anchorEl={layoutAnchorEl}
        page={activePage}
        format={doc.format}
        locale={effectiveLocale}
        readOnly={readOnly}
        onExecuteCommand={dispatchCommand}
        onExecuteBatch={dispatchBatch}
      />
    </header>
  );
};
