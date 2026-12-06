import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDown,
  Copy,
  GripVertical,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { nanoid } from "nanoid";
import type React from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { InkScrollArea } from "@/components/ui/InkScrollArea";
import {
  buildPageGapAnchor,
  emitFumettoAiPageInsertRequest,
  isFumettoAiPageInsertEnabled,
  useAiPageInsert,
  type FumettoAiPageInsertLabels,
  type FumettoPageGapPosition,
} from "@/configs/aiPageInsert";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicBatchOptions,
  ComicCommandEnvelope,
  ComicCommandResult,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { ComicPage, FumettoDocument, FumettoLocale } from "@/types/comic";
import {
  LayoutPickerPopover,
  type EducationalLayoutItem,
} from "./LayoutPickerPopover";
import { LEFT_PANE_DEFAULT } from "./paneSize";
import { CanvasPageThumb } from "./thumbnails/CanvasPageThumb";
import { useThumbnailVirtualizer } from "./thumbnails/useThumbnailVirtualizer";
import styles from "./EditorShell.module.scss";

export interface PageSidebarProps {
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => ComicCommandResult | unknown;
  onExecuteBatch?: (
    commands: readonly ComicCommandEnvelope[],
    options?: ComicBatchOptions,
  ) => unknown;
  /** Live left-rail width in CSS pixels from EditorShell for 1:1 DPR thumbnail sizing. */
  paneWidth?: number;
  className?: string;
}

const SIDEBAR_THUMB_HORIZONTAL_INSET = 42;
const SIDEBAR_THUMB_ROW_CHROME = 70;

type GapLabels = {
  addWithAi: string;
  addWithAiBeforeFirst: string;
  addWithAiBetween: (after: number, before: number) => string;
  addWithAiAfterLast: string;
  addBlankPage: string;
  cancel: string;
};

function formatBetweenLabel(
  template: string,
  after: number,
  before: number,
): string {
  return template
    .replace(/\{after\}/g, String(after))
    .replace(/\{before\}/g, String(before));
}

function stopGapPointer(event: React.PointerEvent | React.MouseEvent): void {
  event.stopPropagation();
}

interface PageGapBarProps {
  position: FumettoPageGapPosition;
  spliceIndex: number;
  afterPageId: string | null;
  beforePageId: string | null;
  showAi: boolean;
  aiDisabled: boolean;
  standalone?: boolean;
  labels: GapLabels;
  onRequestAi: (spliceIndex: number) => void;
  onInsertBlank: (spliceIndex: number) => void;
}

const PageGapBar = memo(function PageGapBar({
  position,
  spliceIndex,
  afterPageId,
  beforePageId,
  showAi,
  aiDisabled,
  standalone = false,
  labels,
  onRequestAi,
  onInsertBlank,
}: PageGapBarProps) {
  const aiAriaLabel =
    position === "before-first"
      ? labels.addWithAiBeforeFirst
      : position === "after-last"
        ? labels.addWithAiAfterLast
        : labels.addWithAiBetween(spliceIndex, spliceIndex + 1);

  const positionClass =
    position === "before-first"
      ? styles.gapBeforeFirst
      : position === "after-last"
        ? styles.gapAfterLast
        : styles.gapBetween;

  return (
    <div
      className={`${styles.gapBar} ${positionClass} ${
        standalone ? styles.gapStandalone : ""
      }`}
      data-fumetto-page-gap={position}
      data-after-page-id={afterPageId ?? ""}
      data-before-page-id={beforePageId ?? ""}
      onPointerDown={stopGapPointer}
      onMouseDown={stopGapPointer}
    >
      <div className={styles.gapActions}>
        {showAi ? (
          <button
            type="button"
            className={`${styles.gapBtn} ${styles.gapAiBtn}`}
            data-fumetto-gap-action="ai"
            data-fumetto-page-gap={position}
            data-after-page-id={afterPageId ?? ""}
            data-before-page-id={beforePageId ?? ""}
            aria-label={aiAriaLabel}
            data-tooltip={aiAriaLabel}
            data-tooltip-placement="top"
            disabled={aiDisabled}
            onPointerDown={stopGapPointer}
            onMouseDown={stopGapPointer}
            onClick={(event) => {
              event.stopPropagation();
              onRequestAi(spliceIndex);
            }}
          >
            <Sparkles size={11} strokeWidth={2} className={styles.gapIcon} />
            <span className={styles.gapBtnLabel}>{labels.addWithAi}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={`${styles.gapBtn} ${styles.gapBlankBtn}`}
          data-fumetto-gap-action="blank"
          data-fumetto-page-gap={position}
          data-after-page-id={afterPageId ?? ""}
          data-before-page-id={beforePageId ?? ""}
          aria-label={labels.addBlankPage}
          data-tooltip={labels.addBlankPage}
          data-tooltip-placement="top"
          onPointerDown={stopGapPointer}
          onMouseDown={stopGapPointer}
          onClick={(event) => {
            event.stopPropagation();
            onInsertBlank(spliceIndex);
          }}
        >
          <Plus size={11} strokeWidth={2.2} className={styles.gapIcon} />
        </button>
      </div>
    </div>
  );
});

PageGapBar.displayName = "PageGapBar";

interface SortablePageCardProps {
  doc: FumettoDocument;
  page: ComicPage;
  index: number;
  isActive: boolean;
  canDelete: boolean;
  readOnly: boolean;
  thumbWidth: number;
  thumbHeight: number;
  pageLabel: string;
  reorderLabel: string;
  panelsCountLabel: string;
  duplicateLabel: string;
  deleteLabel: string;
  onSelect: (pageId: string, index: number) => void;
  onDuplicate: (pageId: string) => void;
  onDelete: (pageId: string, index: number) => void;
}

const SortablePageCard: React.FC<SortablePageCardProps> = ({
  doc,
  page,
  index,
  isActive,
  canDelete,
  readOnly,
  thumbWidth,
  thumbHeight,
  pageLabel,
  reorderLabel,
  panelsCountLabel,
  duplicateLabel,
  deleteLabel,
  onSelect,
  onDuplicate,
  onDelete,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: page.id, disabled: readOnly });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      role="listitem"
      tabIndex={0}
      aria-current={isActive ? "page" : undefined}
      className={`${styles.pageCard} ${isActive ? styles.pageCardActive : ""} ${
        isDragging ? styles.pageCardDragging : ""
      }`}
      onClick={() => onSelect(page.id, index)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(page.id, index);
        }
      }}
    >
      <div className={styles.pagePreviewWrap}>
        <CanvasPageThumb
          doc={doc}
          page={page}
          width={thumbWidth}
          height={thumbHeight}
          isActive={isActive}
          className={styles.pagePreviewCanvas}
        />
        <span className={styles.pageIndexPill} aria-hidden="true">
          {index + 1}
        </span>
        {!readOnly && (
          <button
            type="button"
            className={styles.dragHandleBtn}
            data-tooltip={reorderLabel}
            data-tooltip-placement="right"
            aria-label={reorderLabel}
            onClick={(e) => e.stopPropagation()}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={12} />
          </button>
        )}
      </div>

      <div className={styles.pageCardFooter}>
        <div className={styles.pageCardMeta}>
          <span className={styles.pageCardLabel}>
            {page.title?.trim() || pageLabel}
          </span>
          <span className={styles.pageCardSub}>{panelsCountLabel}</span>
        </div>

        {!readOnly && (
          <div
            className={styles.pageCardActions}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={styles.pageMiniBtn}
              data-tooltip={duplicateLabel}
              data-tooltip-placement="top"
              aria-label={duplicateLabel}
              onClick={() => onDuplicate(page.id)}
            >
              <Copy size={12} />
            </button>
            <button
              type="button"
              className={`${styles.pageMiniBtn} ${styles.pageMiniBtnDanger}`}
              disabled={!canDelete}
              data-tooltip={deleteLabel}
              data-tooltip-placement="top"
              aria-label={deleteLabel}
              onClick={() => onDelete(page.id, index)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

function resolveGapLabels(
  hostLabels: FumettoAiPageInsertLabels | undefined,
  LL: ReturnType<typeof getLL>,
): GapLabels {
  const t = LL.pages;
  return {
    addWithAi: hostLabels?.addWithAi || t.addWithAi(),
    addWithAiBeforeFirst:
      hostLabels?.addWithAiBeforeFirst || t.addWithAiBeforeFirst(),
    addWithAiBetween: (after, before) =>
      hostLabels?.addWithAiBetween
        ? formatBetweenLabel(hostLabels.addWithAiBetween, after, before)
        : t.addWithAiBetween({ after, before }),
    addWithAiAfterLast: hostLabels?.addWithAiAfterLast || t.addWithAiAfterLast(),
    addBlankPage: hostLabels?.addBlankPage || t.addBlankPageHere(),
    cancel: hostLabels?.cancel || t.cancelAiPage(),
  };
}

export const PageSidebar: React.FC<PageSidebarProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  onExecuteCommand,
  onExecuteBatch,
  paneWidth,
  className,
}) => {
  const doc = useStore(comicStore, (s) => s.document);
  const activePageId = useStore(uiStore, (s) => s.activePageId);
  const activePageIndex = useStore(uiStore, (s) => s.activePageIndex);
  const locale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const setActivePageId = useStore(uiStore, (s) => s.setActivePageId);
  const setActivePageIndex = useStore(uiStore, (s) => s.setActivePageIndex);

  const aiPageInsertConfig = useAiPageInsert((s) => s.config);
  const showAiGapAction =
    !readOnly && isFumettoAiPageInsertEnabled(aiPageInsertConfig);
  const aiDisabled = Boolean(aiPageInsertConfig?.disabled);

  const effectiveLocale: FumettoLocale = locale ?? doc.locale ?? "en";
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.pages ? i18nCtx.LL : getLL(effectiveLocale);

  const gapLabels = useMemo(
    () => resolveGapLabels(aiPageInsertConfig?.labels, LL),
    [aiPageInsertConfig?.labels, LL],
  );

  const asideRef = useRef<HTMLElement | null>(null);
  const [layoutTriggerEl, setLayoutTriggerEl] =
    useState<HTMLButtonElement | null>(null);
  const [layoutPickerOpen, setLayoutPickerOpen] = useState(false);
  const [isDraggingPage, setIsDraggingPage] = useState(false);

  const [measuredPaneWidth, setMeasuredPaneWidth] = useState<number>(
    paneWidth ?? LEFT_PANE_DEFAULT,
  );

  useEffect(() => {
    if (typeof paneWidth === "number" && paneWidth > 0) {
      return;
    }
    const el = asideRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      if (w > 0) setMeasuredPaneWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [paneWidth]);

  const effectivePaneWidth =
    typeof paneWidth === "number" && paneWidth > 0
      ? paneWidth
      : measuredPaneWidth;

  const { scrollRef, virtualItems, totalSize, thumbWidth, thumbHeight } =
    useThumbnailVirtualizer({
      pages: doc.pages,
      format: doc.format,
      paneWidth: effectivePaneWidth,
      horizontalInset: SIDEBAR_THUMB_HORIZONTAL_INSET,
      rowChromeHeight: SIDEBAR_THUMB_ROW_CHROME,
      overscan: 3,
    });

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const dispatchCommand = useCallback(
    <T extends ComicCommandType>(command: ComicCommandEnvelope<T>) => {
      if (onExecuteCommand) return onExecuteCommand(command);
      return comicStore.getState().execute(command);
    },
    [onExecuteCommand, comicStore],
  );

  const dispatchBatch = useCallback(
    (
      commands: readonly ComicCommandEnvelope[],
      options?: ComicBatchOptions,
    ) => {
      if (onExecuteBatch) return onExecuteBatch(commands, options);
      return comicStore.getState().executeBatch(commands, options);
    },
    [onExecuteBatch, comicStore],
  );

  const { resolvedActivePageId, resolvedActivePageIndex } = useMemo(() => {
    if (doc.pages.length === 0) {
      return { resolvedActivePageId: null, resolvedActivePageIndex: -1 };
    }
    if (activePageId) {
      const foundIdx = doc.pages.findIndex((p) => p.id === activePageId);
      if (foundIdx !== -1) {
        return {
          resolvedActivePageId: doc.pages[foundIdx].id,
          resolvedActivePageIndex: foundIdx,
        };
      }
    }
    const clampedIdx = Math.max(
      0,
      Math.min(activePageIndex, doc.pages.length - 1),
    );
    return {
      resolvedActivePageId: doc.pages[clampedIdx]?.id ?? null,
      resolvedActivePageIndex: clampedIdx,
    };
  }, [activePageId, activePageIndex, doc.pages]);

  const handleSelectPage = useCallback(
    (pageId: string, index: number) => {
      setActivePageIndex(index);
      setActivePageId(pageId);
    },
    [setActivePageId, setActivePageIndex],
  );

  const insertBlankPageAt = useCallback(
    (spliceIndex: number) => {
      if (readOnly) return;
      const result = dispatchCommand({
        type: "pages.add",
        payload: { layoutId: "four-grid", atIndex: spliceIndex },
        meta: { source: "ui", label: "Add page", commit: true },
      }) as
        | ComicCommandResult<{ pageId: string; pageIndex: number }>
        | undefined;

      if (result?.ok && result.data?.pageId) {
        setActivePageIndex(result.data.pageIndex);
        setActivePageId(result.data.pageId);
      } else {
        const pages = comicStore.getState().document.pages;
        const clamped = Math.max(
          0,
          Math.min(spliceIndex, Math.max(0, pages.length - 1)),
        );
        const target = pages[clamped] ?? pages[pages.length - 1];
        if (target) {
          setActivePageIndex(clamped);
          setActivePageId(target.id);
        }
      }
    },
    [
      readOnly,
      dispatchCommand,
      setActivePageId,
      setActivePageIndex,
      comicStore,
    ],
  );

  const handleAddPageAfterActive = useCallback(() => {
    const pages = comicStore.getState().document.pages;
    const insertIndex =
      pages.length > 0 && resolvedActivePageIndex >= 0
        ? resolvedActivePageIndex + 1
        : pages.length;
    insertBlankPageAt(insertIndex);
  }, [comicStore, resolvedActivePageIndex, insertBlankPageAt]);

  const handleAddPageWithLayout = useCallback(
    (item: EducationalLayoutItem) => {
      if (readOnly) return;
      const pages = comicStore.getState().document.pages;
      const insertIndex =
        pages.length > 0 && resolvedActivePageIndex >= 0
          ? resolvedActivePageIndex + 1
          : pages.length;

      if (item.canonicalPresetId && !item.buildExtendedCommands) {
        const result = dispatchCommand({
          type: "pages.add",
          payload: {
            layoutId: item.canonicalPresetId,
            atIndex: insertIndex,
            ...(item.margin !== undefined ? { margin: item.margin } : {}),
            ...(item.gutter !== undefined ? { gutter: item.gutter } : {}),
          },
          meta: {
            source: "ui",
            label: `Add page (${item.id})`,
            commit: true,
          },
        }) as
          | ComicCommandResult<{ pageId: string; pageIndex: number }>
          | undefined;

        if (result?.ok && result.data?.pageId) {
          setActivePageIndex(result.data.pageIndex);
          setActivePageId(result.data.pageId);
        }
        return;
      }

      if (item.buildExtendedCommands) {
        const newPageId = `page_${nanoid(8)}`;
        const rawCommands = item.buildExtendedCommands(newPageId, [], false);
        const usesRootPlaceholder = rawCommands.some(
          (cmd) =>
            (cmd.payload as { panelId?: string } | undefined)?.panelId ===
            "__ROOT__",
        );

        if (!usesRootPlaceholder) {
          dispatchBatch(
            [
              {
                type: "pages.add",
                payload: {
                  id: newPageId,
                  layoutId: "single-splash",
                  atIndex: insertIndex,
                },
              },
              ...rawCommands,
            ],
            {
              atomic: true,
              commit: true,
              source: "ui",
              label: `Add page (${item.id})`,
            },
          );
        } else {
          const addRes = dispatchCommand({
            type: "pages.add",
            payload: {
              id: newPageId,
              layoutId: "single-splash",
              atIndex: insertIndex,
            },
            meta: {
              source: "ui",
              label: `Add page (${item.id})`,
              commit: false,
            },
          }) as
            | ComicCommandResult<{
                pageId: string;
                pageIndex: number;
                panelIds: string[];
              }>
            | undefined;

          const addedPage = comicStore
            .getState()
            .document.pages.find((p) => p.id === newPageId);
          const rootPanelId =
            addRes?.data?.panelIds?.[0] ??
            (addedPage ? Object.keys(addedPage.panels)[0] : undefined);

          if (rootPanelId) {
            const followUpCommands = rawCommands
              .filter((cmd) => cmd.type !== "pages.applyLayout")
              .map((cmd) => {
                const payload = cmd.payload as
                  | Record<string, unknown>
                  | undefined;
                if (payload && payload.panelId === "__ROOT__") {
                  return {
                    ...cmd,
                    payload: {
                      ...payload,
                      panelId: rootPanelId,
                    },
                  } as ComicCommandEnvelope;
                }
                return cmd;
              });

            dispatchBatch(followUpCommands, {
              atomic: true,
              commit: true,
              source: "ui",
              label: `Add page (${item.id})`,
            });
          }
        }

        const updatedPages = comicStore.getState().document.pages;
        const addedIndex = updatedPages.findIndex((p) => p.id === newPageId);
        if (addedIndex !== -1) {
          setActivePageIndex(addedIndex);
          setActivePageId(newPageId);
        }
      }
    },
    [
      readOnly,
      comicStore,
      resolvedActivePageIndex,
      dispatchCommand,
      dispatchBatch,
      setActivePageIndex,
      setActivePageId,
    ],
  );

  const handleRequestAiInsertAtGap = useCallback(
    (spliceIndex: number) => {
      if (readOnly) return;
      const pages = comicStore.getState().document.pages;
      const anchor = buildPageGapAnchor(
        pages,
        spliceIndex,
        resolvedActivePageId,
      );
      emitFumettoAiPageInsertRequest(anchor);
    },
    [readOnly, comicStore, resolvedActivePageId],
  );

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      if (readOnly) return;
      const result = dispatchCommand({
        type: "pages.duplicate",
        payload: { pageId },
        meta: { source: "ui", label: "Duplicate page", commit: true },
      }) as
        | ComicCommandResult<{ pageId: string; pageIndex: number }>
        | undefined;

      if (result?.ok && result.data?.pageId) {
        setActivePageIndex(result.data.pageIndex);
        setActivePageId(result.data.pageId);
      }
    },
    [readOnly, dispatchCommand, setActivePageId, setActivePageIndex],
  );

  const handleDeletePage = useCallback(
    (pageId: string, index: number) => {
      if (readOnly || doc.pages.length <= 1) return;
      dispatchCommand({
        type: "pages.delete",
        payload: { pageId },
        meta: { source: "ui", label: "Delete page", commit: true },
      });
      const remaining = comicStore.getState().document.pages;
      if (resolvedActivePageId === pageId && remaining.length > 0) {
        const nextIdx = Math.min(index, remaining.length - 1);
        setActivePageIndex(nextIdx);
        setActivePageId(remaining[nextIdx].id);
      }
    },
    [
      readOnly,
      doc.pages.length,
      dispatchCommand,
      comicStore,
      resolvedActivePageId,
      setActivePageId,
      setActivePageIndex,
    ],
  );

  const handleDragStart = useCallback(() => {
    setIsDraggingPage(true);
  }, []);

  const handleDragCancel = useCallback(() => {
    setIsDraggingPage(false);
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setIsDraggingPage(false);
      if (readOnly) return;
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const fromIndex = doc.pages.findIndex((p) => p.id === active.id);
      const toIndex = doc.pages.findIndex((p) => p.id === over.id);
      if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return;

      dispatchCommand({
        type: "pages.reorder",
        payload: {
          pageId: String(active.id),
          fromIndex,
          toIndex,
        },
        meta: { source: "ui", label: "Reorder pages", commit: true },
      });

      if (resolvedActivePageId) {
        const nextIdx = comicStore
          .getState()
          .document.pages.findIndex((p) => p.id === resolvedActivePageId);
        if (nextIdx !== -1) {
          setActivePageIndex(nextIdx);
          setActivePageId(resolvedActivePageId);
        }
      }
    },
    [
      readOnly,
      doc.pages,
      dispatchCommand,
      resolvedActivePageId,
      comicStore,
      setActivePageIndex,
      setActivePageId,
    ],
  );

  const pageIds = useMemo(() => doc.pages.map((p) => p.id), [doc.pages]);

  return (
    <aside
      ref={asideRef}
      className={className ? `${styles.leftRail} ${className}` : styles.leftRail}
      aria-label={LL.a11y.pageList()}
    >
      {!readOnly && (
        <div className={styles.addPageHeader}>
          <button
            type="button"
            className={styles.addPagePrimaryBtn}
            onClick={handleAddPageAfterActive}
          >
            <Plus size={13} strokeWidth={2.2} className={styles.addPageIcon} />
            <span className={styles.addPageLabel}>{LL.pages.addPage()}</span>
          </button>
          <button
            ref={setLayoutTriggerEl}
            type="button"
            className={styles.addPageLayoutBtn}
            data-overlay-open={layoutPickerOpen ? "" : undefined}
            data-tooltip={LL.pages.addPageWithLayout()}
            data-tooltip-placement="bottom"
            aria-label={LL.pages.addPageWithLayout()}
            aria-expanded={layoutPickerOpen}
            aria-haspopup="dialog"
            onClick={() => setLayoutPickerOpen((prev) => !prev)}
          >
            <ChevronDown size={14} strokeWidth={2} />
          </button>
          <LayoutPickerPopover
            open={layoutPickerOpen && !readOnly}
            onClose={() => setLayoutPickerOpen(false)}
            anchorEl={layoutTriggerEl}
            page={doc.pages[resolvedActivePageIndex]}
            format={doc.format}
            locale={effectiveLocale}
            readOnly={readOnly}
            mode="add-page"
            onAddPageWithLayout={handleAddPageWithLayout}
          />
        </div>
      )}

      <InkScrollArea
        className={styles.railScroll}
        scrollRef={scrollRef}
        axis="y"
        autoHide="leave"
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragCancel={handleDragCancel}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={pageIds} strategy={verticalListSortingStrategy}>
            <div
              className={styles.railVirtualWrap}
              data-dragging={isDraggingPage ? "true" : undefined}
            >
              {doc.pages.length === 0 && !readOnly ? (
                <PageGapBar
                  position="before-first"
                  spliceIndex={0}
                  afterPageId={null}
                  beforePageId={null}
                  showAi={showAiGapAction}
                  aiDisabled={aiDisabled}
                  standalone
                  labels={gapLabels}
                  onRequestAi={handleRequestAiInsertAtGap}
                  onInsertBlank={insertBlankPageAt}
                />
              ) : (
                <div
                  className={styles.railVirtualList}
                  role="list"
                  style={{ height: `${totalSize}px` }}
                >
                  {virtualItems.map((virtualRow) => {
                    const idx = virtualRow.index;
                    const page = doc.pages[idx];
                    if (!page) return null;
                    const isLast = idx === doc.pages.length - 1;
                    const nextPageId = doc.pages[idx + 1]?.id ?? null;
                    const panelCount = Object.keys(page.panels).length;
                    const pageLabel = LL.pages.pageNumber({ index: idx + 1 });
                    return (
                      <div
                        key={page.id}
                        className={styles.railVirtualRow}
                        style={{
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      >
                        <div className={styles.pageRowContainer}>
                          {!readOnly && idx === 0 ? (
                            <PageGapBar
                              position="before-first"
                              spliceIndex={0}
                              afterPageId={null}
                              beforePageId={page.id}
                              showAi={showAiGapAction}
                              aiDisabled={aiDisabled}
                              labels={gapLabels}
                              onRequestAi={handleRequestAiInsertAtGap}
                              onInsertBlank={insertBlankPageAt}
                            />
                          ) : null}
                          <SortablePageCard
                            doc={doc}
                            page={page}
                            index={idx}
                            isActive={page.id === resolvedActivePageId}
                            canDelete={doc.pages.length > 1}
                            readOnly={readOnly}
                            thumbWidth={thumbWidth}
                            thumbHeight={thumbHeight}
                            pageLabel={pageLabel}
                            reorderLabel={LL.pages.reorderPage({
                              page: pageLabel,
                            })}
                            panelsCountLabel={LL.pages.panelsCount({
                              count: panelCount,
                            })}
                            duplicateLabel={LL.pages.duplicatePage()}
                            deleteLabel={LL.pages.deletePage()}
                            onSelect={handleSelectPage}
                            onDuplicate={handleDuplicatePage}
                            onDelete={handleDeletePage}
                          />
                          {!readOnly ? (
                            <PageGapBar
                              position={isLast ? "after-last" : "between"}
                              spliceIndex={idx + 1}
                              afterPageId={page.id}
                              beforePageId={isLast ? null : nextPageId}
                              showAi={showAiGapAction}
                              aiDisabled={aiDisabled}
                              labels={gapLabels}
                              onRequestAi={handleRequestAiInsertAtGap}
                              onInsertBlank={insertBlankPageAt}
                            />
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </SortableContext>
        </DndContext>
      </InkScrollArea>
    </aside>
  );
};
