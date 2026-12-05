import {
  AlignLeft,
  ClipboardList,
  Cloud,
  Download,
  Hand,
  LayoutGrid,
  MessageCircle,
  MessageSquareDashed,
  MessageSquareOff,
  MousePointer2,
  Palette,
  PanelLeft,
  PanelRight,
  PenTool,
  Play,
  Redo2,
  Scissors,
  Sparkles,
  Sticker,
  Undo2,
  Users,
  Zap,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  EDUCATIONAL_STICKERS,
  renderStickerGraphic,
} from "@/components/Canvas/StickerLayer";
import { getLL } from "@/i18n/getLL";
import { BUBLA_LOCALES } from "@/i18n/locale";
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
  BublaLocale,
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
  activeStickerKind?: string;
  onSelectStickerKind?: (kind: string) => void;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => unknown;
  onExecuteBatch?: (
    commands: readonly ComicCommandEnvelope[],
    options?: ComicBatchOptions,
  ) => unknown;
  onUndo?: () => unknown;
  onRedo?: () => unknown;
  onLocaleChange?: (locale: BublaLocale) => void;
  hideSidebarToggles?: boolean;
}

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
  activeStickerKind = "star",
  onSelectStickerKind,
  onExecuteCommand,
  onExecuteBatch,
  onUndo,
  onRedo,
  onLocaleChange,
  hideSidebarToggles = false,
}) => {
  const doc = useStore(comicStore, (s) => s.document);
  const canUndo = useStore(comicStore, (s) => s.canUndo);
  const canRedo = useStore(comicStore, (s) => s.canRedo);
  const undoCount = useStore(comicStore, (s) => s.undoCount);
  const redoCount = useStore(comicStore, (s) => s.redoCount);

  const activeTool = useStore(uiStore, (s) => s.activeTool);
  const locale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const leftSidebarOpen = useStore(uiStore, (s) => s.leftSidebarOpen);
  const rightSidebarOpen = useStore(uiStore, (s) => s.rightSidebarOpen);
  const setActiveTool = useStore(uiStore, (s) => s.setActiveTool);
  const setLocale = useStore(uiStore, (s) => s.setLocale);
  const setPreference = useStore(uiStore, (s) => s.setPreference);
  const setPlaybackOpen = useStore(uiStore, (s) => s.setPlaybackOpen);
  const setExportModalOpen = useStore(uiStore, (s) => s.setExportModalOpen);
  const setCharacterBibleOpen = useStore(uiStore, (s) => s.setCharacterBibleOpen);

  const i18nCtx = useI18nContext();
  const effectiveLocale = locale ?? doc.locale;
  const LL = i18nCtx?.LL?.topBar ? i18nCtx.LL : getLL(effectiveLocale);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(doc.title);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutAnchorEl, setLayoutAnchorEl] = useState<HTMLButtonElement | null>(null);

  const [stickerMenuOpen, setStickerMenuOpen] = useState(false);
  const stickerBtnRef = useRef<HTMLButtonElement | null>(null);
  const stickerPopoverRef = useRef<HTMLDivElement | null>(null);
  const [stickerPos, setStickerPos] = useState<{ top: number; left: number }>({
    top: 60,
    left: 240,
  });

  useEffect(() => {
    if (editingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [editingTitle]);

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

  const commitTitle = useCallback(() => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(doc.title);
      return;
    }
    if (trimmed !== doc.title) {
      dispatchCommand({
        type: "comic.setTitle",
        payload: { title: trimmed },
        meta: { source: "ui", label: "Rename comic", commit: true },
      });
    }
  }, [titleDraft, doc.title, dispatchCommand]);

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
      const nextLocale = event.target.value as BublaLocale;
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

  return (
    <header className={styles.topBarHost}>
      <div className={styles.topBar} role="toolbar" aria-label={doc.title || LL.untitledComic()}>
        {/* Left: Brand, Sidebar Toggle, Inline Title, Undo/Redo */}
        <div className={`${styles.topBarSection} ${styles.topBarLeft}`}>
          {!hideSidebarToggles && (
            <button
              type="button"
              className={styles.iconBtn}
              aria-pressed={leftSidebarOpen}
              title={LL.pages.title()}
              aria-label={LL.pages.title()}
              onClick={() => setPreference("leftSidebarOpen", !leftSidebarOpen)}
            >
              <PanelLeft size={16} strokeWidth={2} />
            </button>
          )}

          <span className={styles.brandMark} aria-hidden="true">
            B
          </span>

          <div className={styles.titleWrap}>
            {editingTitle && !readOnly ? (
              <input
                ref={titleInputRef}
                type="text"
                className={styles.titleInput}
                value={titleDraft}
                aria-label={LL.inspector.titleLabel()}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitTitle();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setTitleDraft(doc.title);
                    setEditingTitle(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className={styles.titleButton}
                disabled={readOnly}
                title={doc.title || LL.untitledComic()}
                onClick={() => {
                  if (!readOnly) {
                    setTitleDraft(doc.title);
                    setEditingTitle(true);
                  }
                }}
              >
                {doc.title || LL.untitledComic()}
              </button>
            )}
          </div>

          <div className={styles.topBarDivider} />

          <div className={styles.undoRedoGroup}>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={readOnly || !canUndo}
              onClick={handleUndo}
              title={`${LL.topBar.undo()} (${undoCount})`}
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
              title={`${LL.topBar.redo()} (${redoCount})`}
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

        {/* Center: Complete Tool Rail */}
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
                    title={label}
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
            title={LL.layouts.title()}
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
            title={LL.topBar.format()}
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
            title={LL.topBar.coloringMode()}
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
            type="button"
            className={`${styles.chipBtn} ${wordlessMode ? styles.chipBtnActive : ""}`}
            disabled={readOnly}
            aria-pressed={wordlessMode}
            aria-label={LL.topBar.wordlessMode()}
            title={LL.topBar.wordlessMode()}
            onClick={() =>
              dispatchCommand({
                type: "comic.toggleWordlessMode",
                payload: { enabled: !wordlessMode },
                meta: { source: "ui", label: "Toggle wordless mode", commit: true },
              })
            }
          >
            <MessageSquareOff size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {LL.topBar.wordlessMode()}
            </span>
          </button>

          <button
            type="button"
            className={`${styles.chipBtn} ${
              worksheetBlankBubbles ? styles.chipBtnActive : ""
            }`}
            disabled={readOnly}
            aria-pressed={worksheetBlankBubbles}
            aria-label={LL.topBar.worksheetMode()}
            title={LL.topBar.worksheetMode()}
            onClick={() =>
              dispatchCommand({
                type: "comic.toggleWorksheetBlankBubbles",
                payload: { enabled: !worksheetBlankBubbles },
                meta: { source: "ui", label: "Toggle worksheet mode", commit: true },
              })
            }
          >
            <ClipboardList size={14} strokeWidth={2} />
            <span className={`${styles.chipLabel} ${styles.chipLabelOptional}`}>
              {LL.topBar.worksheetMode()}
            </span>
          </button>

          <div className={styles.topBarDivider} />

          <button
            type="button"
            className={styles.chipBtn}
            aria-label={LL.topBar.playback()}
            title={LL.topBar.playback()}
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
            title={LL.topBar.characters()}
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
            title={LL.topBar.export()}
            onClick={() => setExportModalOpen(true)}
          >
            <Download size={14} strokeWidth={2} />
            <span className={styles.exportLabelOptional}>{LL.topBar.export()}</span>
          </button>

          <select
            className={styles.localeSelect}
            value={effectiveLocale}
            aria-label={LL.topBar.locale()}
            title={LL.topBar.locale()}
            onChange={handleLocaleChange}
          >
            {BUBLA_LOCALES.map((loc) => (
              <option key={loc} value={loc}>
                {loc.toUpperCase()}
              </option>
            ))}
          </select>

          {!hideSidebarToggles && (
            <button
              type="button"
              className={styles.iconBtn}
              aria-pressed={rightSidebarOpen}
              title={LL.inspector.title()}
              aria-label={LL.inspector.title()}
              onClick={() => setPreference("rightSidebarOpen", !rightSidebarOpen)}
            >
              <PanelRight size={16} strokeWidth={2} />
            </button>
          )}
        </div>
      </div>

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
                  title={stickerLabel}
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
