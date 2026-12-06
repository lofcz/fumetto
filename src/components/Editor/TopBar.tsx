import {
  AlignLeft,
  Check,
  ChevronDown,
  ClipboardList,
  Cloud,
  Download,
  FilePlus2,
  FolderOpen,
  Hand,
  LayoutGrid,
  MessageCircle,
  MessageSquareDashed,
  MessageSquareOff,
  MousePointer2,
  Palette,
  PenTool,
  Play,
  Redo2,
  Scissors,
  Sparkles,
  Sticker,
  Undo2,
  Upload,
  Users,
  Zap,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  EDUCATIONAL_STICKERS,
  renderStickerGraphic,
} from "@/components/Canvas/StickerLayer";
import {
  DEMO_STARTER_IDS,
  getDemoStarterMeta,
  type DemoStarterId,
} from "@/demo/DemoGallery";
import { getLL } from "@/i18n/getLL";
import { FUMETTO_LOCALES } from "@/i18n/locale";
import { useI18nContext } from "@/i18n/useI18n";
import { PAGE_FORMAT_IDS } from "@/model/pageFormats";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicBatchOptions,
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type {
  FumettoLocale,
  ComicPage,
  EditorTool,
  PageFormatId,
} from "@/types/comic";
import {
  applyTopBarLocaleChange,
  getStickerLabel,
  type ApplyTopBarLocaleChangeParams,
} from "./editorHelpers";
import { LayoutPickerPopover } from "./LayoutPickerPopover";
import styles from "./EditorShell.module.scss";

export { applyTopBarLocaleChange, getStickerLabel, type ApplyTopBarLocaleChangeParams };

export interface TopBarProps {
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  activePage?: ComicPage;
  activeStarterId?: DemoStarterId | null;
  activeStickerKind?: string;
  onSelectStickerKind?: (kind: string) => void;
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
  onLocaleChange?: (locale: FumettoLocale) => void;
  /** @deprecated Sidebar toggles are now Fika edge chevron pills; kept for caller compatibility. */
  hideSidebarToggles?: boolean;
}

interface FileMenuCopy {
  tooltip: string;
  examplesHeading: string;
  newBlank: string;
  importJson: string;
  beesLabel: string;
}

const FILE_MENU_COPY: Readonly<Record<FumettoLocale, FileMenuCopy>> = {
  en: {
    tooltip: "File & examples",
    examplesHeading: "Examples",
    newBlank: "New blank comic",
    importJson: "Import JSON…",
    beesLabel: "Honeybees Worksheet",
  },
  cs: {
    tooltip: "Soubor a ukázky",
    examplesHeading: "Ukázky",
    newBlank: "Nový prázdný komiks",
    importJson: "Importovat JSON…",
    beesLabel: "Včely (pracovní list)",
  },
  sk: {
    tooltip: "Súbor a ukážky",
    examplesHeading: "Ukážky",
    newBlank: "Nový prázdny komiks",
    importJson: "Importovať JSON…",
    beesLabel: "Včely (pracovný list)",
  },
  pl: {
    tooltip: "Plik i przykłady",
    examplesHeading: "Przykłady",
    newBlank: "Nowy pusty komiks",
    importJson: "Importuj JSON…",
    beesLabel: "Pszczoły (karta pracy)",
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

interface ToolSpec {
  id: EditorTool;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  group: "nav" | "bubble" | "draw";
}

const TOOL_SPECS: readonly ToolSpec[] = [
  { id: "select", icon: MousePointer2, group: "nav" },
  { id: "pan", icon: Hand, group: "nav" },
  { id: "bubble", icon: MessageCircle, group: "bubble" },
  { id: "thought", icon: Cloud, group: "bubble" },
  { id: "shout", icon: Zap, group: "bubble" },
  { id: "caption", icon: AlignLeft, group: "bubble" },
  { id: "sfx", icon: Sparkles, group: "bubble" },
  { id: "blank-fill", icon: MessageSquareDashed, group: "bubble" },
  { id: "knife", icon: Scissors, group: "draw" },
  { id: "ink", icon: PenTool, group: "draw" },
  { id: "sticker", icon: Sticker, group: "draw" },
];

export const TopBar: React.FC<TopBarProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  activePage,
  activeStarterId = null,
  activeStickerKind = "star",
  onSelectStickerKind,
  onSelectStarter,
  onOpenImport,
  onExecuteCommand,
  onExecuteBatch,
  onUndo,
  onRedo,
  onLocaleChange,
}) => {
  const doc = useStore(comicStore, (s) => s.document);
  const canUndo = useStore(comicStore, (s) => s.canUndo);
  const canRedo = useStore(comicStore, (s) => s.canRedo);
  const undoCount = useStore(comicStore, (s) => s.undoCount);
  const redoCount = useStore(comicStore, (s) => s.redoCount);

  const activeTool = useStore(uiStore, (s) => s.activeTool);
  const locale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const setActiveTool = useStore(uiStore, (s) => s.setActiveTool);
  const setLocale = useStore(uiStore, (s) => s.setLocale);
  const setPlaybackOpen = useStore(uiStore, (s) => s.setPlaybackOpen);
  const setExportModalOpen = useStore(uiStore, (s) => s.setExportModalOpen);
  const setCharacterBibleOpen = useStore(uiStore, (s) => s.setCharacterBibleOpen);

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

  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const [fileMenuPos, setFileMenuPos] = useState<{ top: number; left: number }>({
    top: 56,
    left: 12,
  });

  const [bubblesMenuOpen, setBubblesMenuOpen] = useState(false);
  const bubblesMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const bubblesMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const [bubblesMenuPos, setBubblesMenuPos] = useState<{ top: number; left: number }>({
    top: 56,
    left: 640,
  });

  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutAnchorEl, setLayoutAnchorEl] = useState<HTMLButtonElement | null>(null);

  const [stickerMenuOpen, setStickerMenuOpen] = useState(false);
  const stickerBtnRef = useRef<HTMLButtonElement | null>(null);
  const stickerPopoverRef = useRef<HTMLDivElement | null>(null);
  const [stickerPos, setStickerPos] = useState<{ top: number; left: number }>({
    top: 60,
    left: 240,
  });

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
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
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
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", update);
    };
  }, [bubblesMenuOpen]);

  // Sticker popover positioning & dismiss
  useEffect(() => {
    if (!stickerMenuOpen || !stickerBtnRef.current) return;
    const update = () => {
      const rect = stickerBtnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
      setStickerPos({
        top: rect.bottom + 8,
        left: Math.max(12, Math.min(rect.left - 80, vw - 260)),
      });
    };
    update();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        stickerPopoverRef.current?.contains(target) ||
        stickerBtnRef.current?.contains(target)
      ) {
        return;
      }
      setStickerMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setStickerMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", update);
    };
  }, [stickerMenuOpen]);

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

  const handleFormatChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      if (readOnly) return;
      const nextFormat = event.target.value as PageFormatId;
      dispatchCommand({
        type: "comic.setFormat",
        payload: { format: nextFormat },
        meta: { source: "ui", label: "Change format", commit: true },
      });
    },
    [readOnly, dispatchCommand],
  );

  const handleLocaleChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextLocale = event.target.value as FumettoLocale;
      applyTopBarLocaleChange({
        nextLocale,
        readOnly,
        comicStore,
        setStoreLocale: setLocale,
        setI18nLocale:
          typeof i18nCtx?.setLocale === "function" ? i18nCtx.setLocale : undefined,
        onLocaleChange,
        dispatchCommand,
      });
    },
    [readOnly, comicStore, setLocale, i18nCtx, onLocaleChange, dispatchCommand],
  );

  const getToolLabel = useCallback(
    (tool: EditorTool): string => {
      switch (tool) {
        case "select":
          return LL.tools.select();
        case "pan":
          return LL.tools.pan();
        case "bubble":
          return LL.tools.bubble();
        case "thought":
          return LL.tools.thought();
        case "shout":
          return LL.tools.shout();
        case "caption":
          return LL.tools.caption();
        case "sfx":
          return LL.tools.sfx();
        case "blank-fill":
          return LL.tools.blankFill();
        case "knife":
          return LL.tools.knife();
        case "ink":
          return LL.tools.ink();
        case "sticker":
          return LL.tools.sticker();
      }
    },
    [LL],
  );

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

  return (
    <header className={styles.topBarHost}>
      <div className={styles.topBar} role="toolbar" aria-label={doc.title || LL.untitledComic()}>
        {/* Left: File / Examples Dropdown, Editable Title, Undo/Redo */}
        <div className={`${styles.topBarSection} ${styles.topBarLeft}`}>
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
            onClick={() => setFileMenuOpen((prev) => !prev)}
          >
            <FolderOpen size={15} strokeWidth={2} />
            <ChevronDown size={12} strokeWidth={2.2} />
          </button>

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
              data-tooltip={`${LL.topBar.undo()} (${undoCount})`}
              data-tooltip-placement="bottom"
              aria-label={LL.topBar.undo()}
            >
              <Undo2 size={15} strokeWidth={2} />
              {undoCount > 0 && (
                <span className={styles.stepBadge} aria-hidden="true">
                  {undoCount > 99 ? "99+" : undoCount}
                </span>
              )}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={readOnly || !canRedo}
              onClick={handleRedo}
              data-tooltip={`${LL.topBar.redo()} (${redoCount})`}
              data-tooltip-placement="bottom"
              aria-label={LL.topBar.redo()}
            >
              <Redo2 size={15} strokeWidth={2} />
              {redoCount > 0 && (
                <span className={styles.stepBadge} aria-hidden="true">
                  {redoCount > 99 ? "99+" : redoCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Center: Complete Ink Tool Rail + Layout Picker + Format Selector */}
        <div className={styles.topBarCenter}>
          <div className={styles.toolRail} role="group" aria-label={LL.tools.select()}>
            {TOOL_SPECS.map((tool, index) => {
              const Icon = tool.icon;
              const isActive = activeTool === tool.id;
              const label = getToolLabel(tool.id);
              const prevGroup = index > 0 ? TOOL_SPECS[index - 1]?.group : tool.group;
              const disabled = readOnly && tool.id !== "select" && tool.id !== "pan";

              return (
                <span
                  key={tool.id}
                  style={{ display: "inline-flex", alignItems: "center" }}
                >
                  {index > 0 && prevGroup !== tool.group && (
                    <span className={styles.toolGroupDivider} aria-hidden="true" />
                  )}
                  <button
                    ref={tool.id === "sticker" ? stickerBtnRef : undefined}
                    type="button"
                    className={`${styles.toolBtn} ${isActive ? styles.toolBtnActive : ""}`}
                    disabled={disabled}
                    aria-pressed={isActive}
                    data-overlay-open={
                      tool.id === "sticker" && stickerMenuOpen ? "" : undefined
                    }
                    data-tooltip={label}
                    data-tooltip-placement="bottom"
                    aria-label={label}
                    onClick={() => {
                      setActiveTool(tool.id);
                      if (tool.id === "sticker") {
                        setStickerMenuOpen((prev) => !prev);
                      } else {
                        setStickerMenuOpen(false);
                      }
                    }}
                  >
                    <Icon size={15} strokeWidth={2} />
                  </button>
                </span>
              );
            })}
          </div>

          <div className={styles.topBarDivider} />

          {/* Layout Picker Trigger & Format Selector */}
          <button
            ref={setLayoutAnchorEl}
            type="button"
            className={styles.chipBtn}
            disabled={readOnly}
            data-overlay-open={layoutOpen ? "" : undefined}
            aria-expanded={layoutOpen}
            aria-label={LL.topBar.layout()}
            data-tooltip={LL.layouts.title()}
            data-tooltip-placement="bottom"
            onClick={() => setLayoutOpen((prev) => !prev)}
          >
            <LayoutGrid size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {LL.topBar.layout()}
            </span>
          </button>

          <select
            className={styles.compactSelect}
            value={doc.format}
            disabled={readOnly}
            aria-label={LL.topBar.format()}
            data-tooltip={LL.topBar.format()}
            data-tooltip-placement="bottom"
            onChange={handleFormatChange}
          >
            {PAGE_FORMAT_IDS.map((formatId) => {
              const key = FORMAT_I18N_KEY[formatId];
              return (
                <option key={formatId} value={formatId}>
                  {LL.formats[key]()}
                </option>
              );
            })}
          </select>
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
                meta: { source: "ui", label: "Toggle coloring mode", commit: true },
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
            onClick={() => setBubblesMenuOpen((prev) => !prev)}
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

          <button
            type="button"
            className={styles.primaryBtn}
            aria-label={LL.topBar.export()}
            data-tooltip={LL.topBar.export()}
            data-tooltip-placement="bottom"
            onClick={() => setExportModalOpen(true)}
          >
            <Download size={14} strokeWidth={2} />
            <span className={styles.exportLabelOptional}>{LL.topBar.export()}</span>
          </button>

          <select
            className={styles.localeSelect}
            value={effectiveLocale}
            aria-label={LL.topBar.locale()}
            data-tooltip={LL.topBar.locale()}
            data-tooltip-placement="bottom"
            onChange={handleLocaleChange}
          >
            {FUMETTO_LOCALES.map((loc) => (
              <option key={loc} value={loc}>
                {loc.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* File / Examples Ink Popover */}
      {fileMenuOpen && (
        <div
          ref={fileMenuPopoverRef}
          className={styles.fileMenuPopover}
          role="menu"
          aria-label={fileMenuCopy.tooltip}
          style={{ top: fileMenuPos.top, left: fileMenuPos.left }}
        >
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
                {isActive && <Check size={14} strokeWidth={2.2} aria-hidden="true" />}
              </button>
            );
          })}

          <div className={styles.fileMenuDivider} role="separator" />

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
                {fileMenuCopy.importJson}
              </span>
            </span>
          </button>
        </div>
      )}

      {/* Dialogue / Bubbles Mode 3-option Ink Popover */}
      {bubblesMenuOpen && (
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
        </div>
      )}

      {/* Layout Picker Popover */}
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

      {/* Sticker Kind Picker Popover */}
      {stickerMenuOpen && (
        <div
          ref={stickerPopoverRef}
          className={styles.stickerPopover}
          role="dialog"
          aria-label={LL.tools.sticker()}
          style={{ top: stickerPos.top, left: stickerPos.left }}
        >
          <span className={styles.stickerPopoverTitle}>{LL.tools.sticker()}</span>
          <div className={styles.stickerGrid}>
            {EDUCATIONAL_STICKERS.map((sticker) => {
              const selected = activeStickerKind === sticker.kind;
              const stickerLabel = getStickerLabel(sticker.kind, LL);
              return (
                <button
                  key={sticker.kind}
                  type="button"
                  className={`${styles.stickerOptionBtn} ${
                    selected ? styles.stickerOptionActive : ""
                  }`}
                  data-tooltip={stickerLabel}
                  data-tooltip-placement="top"
                  aria-label={stickerLabel}
                  aria-pressed={selected}
                  onClick={() => {
                    onSelectStickerKind?.(sticker.kind);
                    setActiveTool("sticker");
                    setStickerMenuOpen(false);
                  }}
                >
                  <svg viewBox="0 0 64 64" width={28} height={28} aria-hidden="true">
                    {renderStickerGraphic(sticker.kind, sticker.defaultColor)}
                  </svg>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
};
