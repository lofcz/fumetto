import {
  useVirtualizer,
  type VirtualItem,
  type Virtualizer,
} from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { getPageFormat } from "@/model/pageFormats";
import type { ComicPage, PageFormatId } from "@/types/comic";
import { LEFT_PANE_DEFAULT } from "../paneSize";
import { notifyThumbnailScrollActivity } from "./thumbScheduler";

/** Horizontal padding/border inset between the left rail edge and the page canvas. */
export const DEFAULT_THUMB_HORIZONTAL_INSET = 36;

/** Non-thumbnail card chrome (footer metadata, card padding, vertical row gap). */
export const DEFAULT_THUMB_ROW_CHROME = 56;

const MIN_THUMB_WIDTH = 64;
const MIN_THUMB_HEIGHT = 40;

export interface ThumbnailMetrics {
  thumbWidth: number;
  thumbHeight: number;
  rowHeight: number;
}

/**
 * Computes live thumbnail pixel dimensions and virtualized row height from the
 * document's page format aspect ratio and current left-pane width.
 */
export function computeThumbnailMetrics(
  format: PageFormatId,
  paneWidth: number = LEFT_PANE_DEFAULT,
  options?: {
    horizontalInset?: number;
    rowChromeHeight?: number;
  },
): ThumbnailMetrics {
  const horizontalInset =
    options?.horizontalInset ?? DEFAULT_THUMB_HORIZONTAL_INSET;
  const rowChromeHeight =
    options?.rowChromeHeight ?? DEFAULT_THUMB_ROW_CHROME;

  const safePaneWidth =
    Number.isFinite(paneWidth) && paneWidth > 0 ? paneWidth : LEFT_PANE_DEFAULT;
  const thumbWidth = Math.max(
    MIN_THUMB_WIDTH,
    Math.round(safePaneWidth - horizontalInset),
  );
  const spec = getPageFormat(format);
  const heightRatio = spec.height / Math.max(1, spec.width);
  const thumbHeight = Math.max(
    MIN_THUMB_HEIGHT,
    Math.round(thumbWidth * heightRatio),
  );
  const rowHeight = thumbHeight + Math.max(0, Math.round(rowChromeHeight));

  return {
    thumbWidth,
    thumbHeight,
    rowHeight,
  };
}

export interface UseThumbnailVirtualizerOptions {
  pages: readonly ComicPage[];
  format: PageFormatId;
  /** Live width of the left page rail in CSS pixels. Defaults to `LEFT_PANE_DEFAULT`. */
  paneWidth?: number;
  /** Horizontal inset subtracted from `paneWidth` to compute thumbnail canvas width. */
  horizontalInset?: number;
  /** Extra vertical chrome per row (card footer + padding + row gap). */
  rowChromeHeight?: number;
  /** Number of overscan rows above/below viewport. Default: 3. */
  overscan?: number;
  /** Optional external scroll viewport element (e.g. from OverlayScrollbars). */
  scrollElement?: HTMLElement | null;
}

export interface ThumbnailVirtualizerApi {
  scrollRef: RefObject<HTMLDivElement | null>;
  virtualizer: Virtualizer<HTMLElement, Element>;
  virtualItems: VirtualItem[];
  totalSize: number;
  thumbWidth: number;
  thumbHeight: number;
  rowHeight: number;
}

/**
 * Virtualizes the page thumbnail rail using `@tanstack/react-virtual` with
 * capture-phase scroll activity detection and live format-aware sizing.
 */
export function useThumbnailVirtualizer({
  pages,
  format,
  paneWidth = LEFT_PANE_DEFAULT,
  horizontalInset = DEFAULT_THUMB_HORIZONTAL_INSET,
  rowChromeHeight = DEFAULT_THUMB_ROW_CHROME,
  overscan = 3,
  scrollElement,
}: UseThumbnailVirtualizerOptions): ThumbnailVirtualizerApi {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const metrics = useMemo(
    () =>
      computeThumbnailMetrics(format, paneWidth, {
        horizontalInset,
        rowChromeHeight,
      }),
    [format, paneWidth, horizontalInset, rowChromeHeight],
  );

  const latestRef = useRef({
    pages,
    rowHeight: metrics.rowHeight,
    scrollElement,
  });
  latestRef.current = {
    pages,
    rowHeight: metrics.rowHeight,
    scrollElement,
  };

  const getScrollElement = useMemo(
    () => () => latestRef.current.scrollElement ?? scrollRef.current,
    [],
  );
  const estimateSize = useMemo(
    () => () => latestRef.current.rowHeight,
    [],
  );
  const getItemKey = useMemo(
    () => (index: number) => latestRef.current.pages[index]?.id ?? index,
    [],
  );

  const virtualizer = useVirtualizer<HTMLElement, Element>({
    count: pages.length,
    getScrollElement,
    estimateSize,
    overscan,
    getItemKey,
    // Never invoke ReactDOM.flushSync synchronously inside scroll events.
    useFlushSync: false,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [
    virtualizer,
    metrics.thumbWidth,
    metrics.thumbHeight,
    metrics.rowHeight,
    format,
    pages,
  ]);

  useEffect(() => {
    const el = scrollElement ?? scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      notifyThumbnailScrollActivity();
    };
    // Capture phase flips `isThumbnailScrolling()` true before the virtualizer's
    // scroll listener mounts newly visible thumbnail rows.
    el.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      el.removeEventListener("scroll", onScroll, true);
    };
  }, [scrollElement]);

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  return {
    scrollRef,
    virtualizer,
    virtualItems,
    totalSize,
    thumbWidth: metrics.thumbWidth,
    thumbHeight: metrics.thumbHeight,
    rowHeight: metrics.rowHeight,
  };
}
