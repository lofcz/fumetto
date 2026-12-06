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
import { Copy, GripVertical, Plus, Trash2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { InkScrollArea } from "@/components/ui/InkScrollArea";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandResult,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { ComicPage, FumettoDocument } from "@/types/comic";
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
  /** Live left-rail width in CSS pixels from EditorShell for 1:1 DPR thumbnail sizing. */
  paneWidth?: number;
  className?: string;
}

const SIDEBAR_THUMB_HORIZONTAL_INSET = 42;
const SIDEBAR_THUMB_ROW_CHROME = 68;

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

export const PageSidebar: React.FC<PageSidebarProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  onExecuteCommand,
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

  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.pages ? i18nCtx.LL : getLL(locale ?? doc.locale);

  const asideRef = useRef<HTMLElement | null>(null);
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

  const resolvedActivePageId = useMemo(() => {
    if (activePageId && doc.pages.some((p) => p.id === activePageId)) {
      return activePageId;
    }
    return doc.pages[activePageIndex]?.id ?? doc.pages[0]?.id ?? null;
  }, [activePageId, activePageIndex, doc.pages]);

  const handleSelectPage = useCallback(
    (pageId: string, index: number) => {
      setActivePageIndex(index);
      setActivePageId(pageId);
    },
    [setActivePageId, setActivePageIndex],
  );

  const handleAddPage = useCallback(() => {
    if (readOnly) return;
    const result = dispatchCommand({
      type: "pages.add",
      payload: { layoutId: "four-grid" },
      meta: { source: "ui", label: "Add page", commit: true },
    }) as ComicCommandResult<{ pageId: string; pageIndex: number }> | undefined;

    if (result?.ok && result.data?.pageId) {
      setActivePageIndex(result.data.pageIndex);
      setActivePageId(result.data.pageId);
    } else {
      const pages = comicStore.getState().document.pages;
      const last = pages[pages.length - 1];
      if (last) {
        setActivePageIndex(pages.length - 1);
        setActivePageId(last.id);
      }
    }
  }, [readOnly, dispatchCommand, setActivePageId, setActivePageIndex, comicStore]);

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      if (readOnly) return;
      const result = dispatchCommand({
        type: "pages.duplicate",
        payload: { pageId },
        meta: { source: "ui", label: "Duplicate page", commit: true },
      }) as ComicCommandResult<{ pageId: string; pageIndex: number }> | undefined;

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

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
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
      <div className={styles.railHeader}>
        <span className={styles.railTitle}>{LL.pages.title()}</span>
        <span className={styles.railCount}>{doc.pages.length}</span>
      </div>

      <InkScrollArea
        className={styles.railScroll}
        scrollRef={scrollRef}
        axis="y"
        autoHide="leave"
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={pageIds} strategy={verticalListSortingStrategy}>
            <div className={styles.railVirtualWrap}>
              <div
                className={styles.railVirtualList}
                role="list"
                style={{ height: `${totalSize}px` }}
              >
                {virtualItems.map((virtualRow) => {
                  const idx = virtualRow.index;
                  const page = doc.pages[idx];
                  if (!page) return null;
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
                        reorderLabel={LL.pages.reorderPage({ page: pageLabel })}
                        panelsCountLabel={LL.pages.panelsCount({ count: panelCount })}
                        duplicateLabel={LL.pages.duplicatePage()}
                        deleteLabel={LL.pages.deletePage()}
                        onSelect={handleSelectPage}
                        onDuplicate={handleDuplicatePage}
                        onDelete={handleDeletePage}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </SortableContext>
        </DndContext>
      </InkScrollArea>

      {!readOnly && (
        <div className={styles.railFooter}>
          <button
            type="button"
            className={styles.addPageBtn}
            onClick={handleAddPage}
          >
            <Plus size={14} strokeWidth={2.2} />
            <span>{LL.pages.addPage()}</span>
          </button>
        </div>
      )}
    </aside>
  );
};
