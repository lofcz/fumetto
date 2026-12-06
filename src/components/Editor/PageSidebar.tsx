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
import { useCallback, useMemo } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { resolveFrameTree } from "@/geometry/frameTree";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPageFormat } from "@/model/pageFormats";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandResult,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { ComicPage, PageFormatId, Point2D } from "@/types/comic";
import styles from "./EditorShell.module.scss";

export interface PageSidebarProps {
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => ComicCommandResult | unknown;
  className?: string;
}

function pointsToSvg(points: readonly Point2D[]): string {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

interface PageThumbnailSvgProps {
  page: ComicPage;
  format: PageFormatId;
  borderColor: string;
}

const PageThumbnailSvg: React.FC<PageThumbnailSvgProps> = ({
  page,
  format,
  borderColor,
}) => {
  const { width, height, resolvedPanels } = useMemo(() => {
    const spec = getPageFormat(format);
    const panels = resolveFrameTree(page.frameTree, {
      pageRect: { x: 0, y: 0, width: spec.width, height: spec.height },
      margin: page.margin,
      gutter: page.gutter,
      sortReadingOrder: true,
    });
    return {
      width: spec.width,
      height: spec.height,
      resolvedPanels: panels,
    };
  }, [page.frameTree, page.margin, page.gutter, format]);

  const maxPreviewW = 112;
  const maxPreviewH = 108;
  const scale = Math.min(maxPreviewW / width, maxPreviewH / height);
  const svgW = Math.max(44, Math.round(width * scale));
  const svgH = Math.max(36, Math.round(height * scale));
  const strokeW = Math.max(4, Math.round(Math.max(width, height) * 0.008));

  return (
    <svg
      className={styles.pagePreviewSvg}
      width={svgW}
      height={svgH}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        fill={page.backgroundColor || "#ffffff"}
      />
      {resolvedPanels.map((geom) => {
        const panel = page.panels[geom.panelId];
        const hasImage = Boolean(panel?.imageUrl);
        const clipId = `thumb-clip-${page.id}-${geom.panelId}`;
        return (
          <g key={geom.panelId}>
            {hasImage && (
              <defs>
                <clipPath id={clipId}>
                  <polygon points={pointsToSvg(geom.polygon)} />
                </clipPath>
              </defs>
            )}
            <polygon
              points={pointsToSvg(geom.polygon)}
              fill={panel?.backgroundColor ?? (hasImage ? "#e4e4e7" : "#f4f4f5")}
              stroke={borderColor || "#18181b"}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            {hasImage && panel?.imageUrl && (
              <image
                href={panel.imageUrl}
                x={geom.bounds.x}
                y={geom.bounds.y}
                width={geom.bounds.width}
                height={geom.bounds.height}
                preserveAspectRatio="xMidYMid slice"
                clipPath={`url(#${clipId})`}
              />
            )}
            <polygon
              points={pointsToSvg(geom.polygon)}
              fill="none"
              stroke={borderColor || "#18181b"}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
          </g>
        );
      })}
      {page.bubbles.map((bubble) => (
        <rect
          key={bubble.id}
          x={bubble.x}
          y={bubble.y}
          width={Math.max(16, bubble.width)}
          height={Math.max(12, bubble.height)}
          rx={bubble.variant === "caption" || bubble.variant === "narration" ? 4 : 24}
          fill={bubble.fill || "#ffffff"}
          stroke={bubble.stroke || "#18181b"}
          strokeWidth={strokeW * 0.7}
          opacity={0.92}
        />
      ))}
    </svg>
  );
};

interface SortablePageCardProps {
  page: ComicPage;
  index: number;
  isActive: boolean;
  canDelete: boolean;
  readOnly: boolean;
  format: PageFormatId;
  borderColor: string;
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
  page,
  index,
  isActive,
  canDelete,
  readOnly,
  format,
  borderColor,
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
        <PageThumbnailSvg
          page={page}
          format={format}
          borderColor={borderColor}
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
      className={className ? `${styles.leftRail} ${className}` : styles.leftRail}
      aria-label={LL.a11y.pageList()}
    >
      <div className={styles.railHeader}>
        <span className={styles.railTitle}>{LL.pages.title()}</span>
        <span className={styles.railCount}>{doc.pages.length}</span>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={pageIds} strategy={verticalListSortingStrategy}>
          <div className={styles.railList} role="list">
            {doc.pages.map((page, idx) => {
              const panelCount = Object.keys(page.panels).length;
              const pageLabel = LL.pages.pageNumber({ index: idx + 1 });
              return (
                <SortablePageCard
                  key={page.id}
                  page={page}
                  index={idx}
                  isActive={page.id === resolvedActivePageId}
                  canDelete={doc.pages.length > 1}
                  readOnly={readOnly}
                  format={doc.format}
                  borderColor={doc.styleOptions.borderColor}
                  pageLabel={pageLabel}
                  reorderLabel={LL.pages.reorderPage({ page: pageLabel })}
                  panelsCountLabel={LL.pages.panelsCount({ count: panelCount })}
                  duplicateLabel={LL.pages.duplicatePage()}
                  deleteLabel={LL.pages.deletePage()}
                  onSelect={handleSelectPage}
                  onDuplicate={handleDuplicatePage}
                  onDelete={handleDeletePage}
                />
              );
            })}
          </div>
        </SortableContext>
      </DndContext>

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
