import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { InkSkeleton } from "@/components/ui/InkSkeleton";
import { renderPageToCanvas } from "@/export/exportImage";
import { getPageFormat } from "@/model/pageFormats";
import type {
  ComicPage,
  ComicStyleOptions,
  FumettoDocument,
} from "@/types/comic";
import styles from "./CanvasPageThumb.module.scss";
import {
  blitCachedThumb,
  buildPageThumbPaintKey,
  getCachedThumbEntry,
  putCachedThumbFromCanvas,
  subscribeThumbCacheEviction,
} from "./thumbBitmapCache";
import {
  getCurrentDpr,
  getFontRevision,
  isLeftPaneDragging,
  isThumbnailScrolling,
  observeThumbVisibility,
  reprioritizeThumbPaint,
  scheduleThumbPaint,
  subscribeDprChange,
  subscribeFontRevision,
  subscribeLeftPaneDragging,
  subscribeThumbnailScrollIdle,
  type ThumbPaintPriority,
} from "./thumbScheduler";

export interface CanvasPageThumbProps {
  doc: FumettoDocument;
  page: ComicPage;
  width: number;
  height: number;
  /** Optional hint indicating this page is active in the main stage. */
  isActive?: boolean;
  /** Render placeholder prompts on empty panels (matches main stage). Default: true. */
  showPlaceholders?: boolean;
  className?: string;
}

const EDIT_DEBOUNCE_MS = 100;
const OVERSCAN_IDLE_STAGGER_MS = 120;

function styleOptionsEqual(
  a: ComicStyleOptions,
  b: ComicStyleOptions,
): boolean {
  if (a === b) return true;
  return (
    a.coloringMode === b.coloringMode &&
    (a.coloringStyle ?? "coloring") === (b.coloringStyle ?? "coloring") &&
    a.wordlessMode === b.wordlessMode &&
    a.worksheetBlankBubbles === b.worksheetBlankBubbles &&
    a.borderStyle === b.borderStyle &&
    a.borderWidth === b.borderWidth &&
    a.borderColor === b.borderColor &&
    a.roughSeed === b.roughSeed &&
    a.defaultFontFamily === b.defaultFontFamily &&
    a.defaultFontSize === b.defaultFontSize
  );
}

/**
 * Memoized final-DPR Canvas2D thumbnail rendering 1:1 comic reality via
 * `renderPageToCanvas` (real panel artwork, FDoG coloring/halftone modes,
 * bubbles, tails, captions, stickers, and ink strokes — zero DOM cloning).
 *
 * Backed by the 32 MB LRU bitmap cache and priority frame-budgeted scheduler
 * so virtualizer remounts and warm scrolls blit synchronously (<0.2 ms) with
 * zero blank frames.
 */
export const CanvasPageThumb = memo(
  ({
    doc,
    page,
    width,
    height,
    isActive = false,
    showPlaceholders = true,
    className,
  }: CanvasPageThumbProps) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const paintKey = useId();

    const latestRef = useRef({
      doc,
      page,
      width,
      height,
      isActive,
      showPlaceholders,
    });
    latestRef.current = { doc, page, width, height, isActive, showPlaceholders };

    // Default to offscreen 'nearby' until IntersectionObserver confirms visibility
    // so overscan rows mounted during fast scroll never steal visible paint budget.
    const priorityRef = useRef<ThumbPaintPriority>("nearby");
    const mountedRef = useRef(true);
    const lastPaintedSigRef = useRef("");
    const lastDprRef = useRef<number | null>(null);
    const renderSeqRef = useRef(0);
    const cancelScheduledRef = useRef<(() => void) | null>(null);

    // Synchronous LRU cache probe so warm thumbnails skip the InkSkeleton completely (zero flicker).
    const [canvasPainted, setCanvasPainted] = useState<boolean>(() => {
      const dpr = getCurrentDpr();
      const pixelWidth = Math.max(1, Math.round(Math.max(1, width) * dpr));
      const pixelHeight = Math.max(1, Math.round(Math.max(1, height) * dpr));
      const sig = buildPageThumbPaintKey({
        page,
        docFormat: doc.format,
        themeId: doc.themeId,
        styleOptions: doc.styleOptions,
        pixelWidth,
        pixelHeight,
        fontRevision: getFontRevision(),
        showPlaceholders,
      });
      return Boolean(getCachedThumbEntry(sig));
    });

    const computePaintTarget = useCallback(() => {
      const cur = latestRef.current;
      const dpr = getCurrentDpr();
      const cssWidth = Math.max(1, cur.width);
      const cssHeight = Math.max(1, cur.height);
      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
      const sig = buildPageThumbPaintKey({
        page: cur.page,
        docFormat: cur.doc.format,
        themeId: cur.doc.themeId,
        styleOptions: cur.doc.styleOptions,
        pixelWidth,
        pixelHeight,
        fontRevision: getFontRevision(),
        showPlaceholders: cur.showPlaceholders,
      });
      return {
        cur,
        dpr,
        cssWidth,
        cssHeight,
        pixelWidth,
        pixelHeight,
        sig,
      };
    }, []);

    const scheduleRef = useRef<
      (
        force?: boolean,
        precomputed?: ReturnType<typeof computePaintTarget>,
      ) => () => void
    >(() => () => {});

    const schedule = useCallback(
      (
        force = false,
        precomputed?: ReturnType<typeof computePaintTarget>,
      ): (() => void) => {
        const target = precomputed ?? computePaintTarget();
        const canvas = canvasRef.current;

        // During left-pane separator drag, CSS smoothly scales the already-painted
        // bitmap without thrashing the LRU cache with intermediate sizes.
        if (
          isLeftPaneDragging() &&
          canvas?.dataset.canvasPainted === target.cur.page.id
        ) {
          return () => {};
        }

        if (
          !force &&
          lastPaintedSigRef.current === target.sig &&
          canvas?.dataset.canvasPainted === target.cur.page.id
        ) {
          return () => {};
        }

        // Fast synchronous cache hit path (<0.2 ms)
        if (!force && canvas) {
          const cached = getCachedThumbEntry(target.sig);
          if (
            cached &&
            blitCachedThumb(
              canvas,
              cached.surface,
              target.pixelWidth,
              target.pixelHeight,
            )
          ) {
            canvas.dataset.canvasPainted = target.cur.page.id;
            lastPaintedSigRef.current = target.sig;
            lastDprRef.current = target.dpr;
            setCanvasPainted(true);
            cancelScheduledRef.current?.();
            cancelScheduledRef.current = null;
            return () => {};
          }
        }

        cancelScheduledRef.current?.();

        // While actively scrolling, defer cold paints to 'nearby' so active
        // scrolling only blits warm cached bitmaps and never drops frames.
        const effectivePriority: ThumbPaintPriority =
          isThumbnailScrolling() && !force ? "nearby" : priorityRef.current;

        const cancel = scheduleThumbPaint(
          paintKey,
          async () => {
            cancelScheduledRef.current = null;
            const liveCanvas = canvasRef.current;
            if (!liveCanvas || !mountedRef.current) return;

            const live = computePaintTarget();
            if (
              isLeftPaneDragging() &&
              liveCanvas.dataset.canvasPainted === live.cur.page.id
            ) {
              return;
            }
            if (
              !force &&
              lastPaintedSigRef.current === live.sig &&
              liveCanvas.dataset.canvasPainted === live.cur.page.id
            ) {
              return;
            }

            if (!force) {
              const hit = getCachedThumbEntry(live.sig);
              if (
                hit &&
                blitCachedThumb(
                  liveCanvas,
                  hit.surface,
                  live.pixelWidth,
                  live.pixelHeight,
                )
              ) {
                liveCanvas.dataset.canvasPainted = live.cur.page.id;
                lastPaintedSigRef.current = live.sig;
                lastDprRef.current = live.dpr;
                setCanvasPainted(true);
                return;
              }
            }

            const seq = ++renderSeqRef.current;
            const capturedSig = live.sig;
            const formatSpec = getPageFormat(live.cur.doc.format);
            // Render at thumbnail scale with automatic downsampled panel bitmaps (`preferThumbnails`).
            const renderScale = Math.max(
              0.25,
              Math.min(2, live.pixelWidth / Math.max(1, formatSpec.width)),
            );

            let rendered: HTMLCanvasElement | null = null;
            try {
              rendered = await renderPageToCanvas(live.cur.page, live.cur.doc, {
                scale: renderScale,
                preferSnapdom: false,
                preferThumbnails: true,
                showPlaceholders: live.cur.showPlaceholders,
              });

              if (
                !mountedRef.current ||
                seq !== renderSeqRef.current ||
                canvasRef.current !== liveCanvas
              ) {
                return;
              }

              if (liveCanvas.width !== live.pixelWidth) {
                liveCanvas.width = live.pixelWidth;
              }
              if (liveCanvas.height !== live.pixelHeight) {
                liveCanvas.height = live.pixelHeight;
              }
              const ctx =
                liveCanvas.getContext("2d", { alpha: false }) ??
                liveCanvas.getContext("2d");
              if (!ctx) return;

              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = "high";
              ctx.drawImage(
                rendered,
                0,
                0,
                live.pixelWidth,
                live.pixelHeight,
              );

              liveCanvas.dataset.canvasPainted = live.cur.page.id;
              lastPaintedSigRef.current = capturedSig;
              lastDprRef.current = live.dpr;
              setCanvasPainted(true);

              if (!isLeftPaneDragging()) {
                putCachedThumbFromCanvas(
                  capturedSig,
                  liveCanvas,
                  0,
                  live.cur.page.id,
                );
              }
            } catch {
              // Non-fatal: keep previous bitmap if transient render fails.
            } finally {
              if (rendered) {
                rendered.width = 0;
                rendered.height = 0;
              }
            }
          },
          effectivePriority,
        );

        cancelScheduledRef.current = cancel;
        return cancel;
      },
      [computePaintTarget, paintKey],
    );
    scheduleRef.current = schedule;

    // Clean abort & cancellation on unmount (also guards React StrictMode remounts)
    useEffect(() => {
      mountedRef.current = true;
      renderSeqRef.current += 1;
      return () => {
        mountedRef.current = false;
        cancelScheduledRef.current?.();
        cancelScheduledRef.current = null;
      };
    }, []);

    const layoutTargetRef = useRef<ReturnType<typeof computePaintTarget> | null>(
      null,
    );

    // Synchronous cache blit before first browser paint so scroll remounts never flash blank.
    useLayoutEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const target = computePaintTarget();
      layoutTargetRef.current = target;
      if (
        lastPaintedSigRef.current === target.sig &&
        canvas.dataset.canvasPainted === target.cur.page.id
      ) {
        return;
      }
      const cached = getCachedThumbEntry(target.sig);
      if (
        cached &&
        blitCachedThumb(
          canvas,
          cached.surface,
          target.pixelWidth,
          target.pixelHeight,
        )
      ) {
        canvas.dataset.canvasPainted = target.cur.page.id;
        lastPaintedSigRef.current = target.sig;
        lastDprRef.current = target.dpr;
        setCanvasPainted(true);
      } else if (canvas.dataset.canvasPainted !== target.cur.page.id) {
        setCanvasPainted(false);
      }
    }, [
      page,
      doc.format,
      doc.themeId,
      doc.styleOptions,
      width,
      height,
      showPlaceholders,
      computePaintTarget,
    ]);

    // Schedule cold paint immediately on first mount, or debounce 100ms during live edits.
    useEffect(() => {
      const canvas = canvasRef.current;
      const target = layoutTargetRef.current ?? computePaintTarget();
      layoutTargetRef.current = null;
      if (lastDprRef.current === null) {
        lastDprRef.current = target.dpr;
      }
      if (
        lastPaintedSigRef.current === target.sig &&
        canvas?.dataset.canvasPainted === target.cur.page.id
      ) {
        return;
      }

      const isFirstPaintForPage =
        canvas?.dataset.canvasPainted !== target.cur.page.id;
      if (isFirstPaintForPage) {
        return schedule(false, target);
      }

      const timer = setTimeout(() => {
        if (!mountedRef.current) return;
        schedule();
      }, EDIT_DEBOUNCE_MS);
      return () => {
        clearTimeout(timer);
      };
    }, [
      page,
      doc.format,
      doc.themeId,
      doc.styleOptions,
      width,
      height,
      showPlaceholders,
      computePaintTarget,
      schedule,
    ]);

    // Shared rail runtime subscriptions: visibility, scroll-idle, pane-drag, DPR, fonts, eviction.
    useEffect(() => {
      let overscanTimer: ReturnType<typeof setTimeout> | null = null;
      if (lastDprRef.current === null) {
        lastDprRef.current = getCurrentDpr();
      }

      const unsubDpr = subscribeDprChange((nextDpr) => {
        if (!mountedRef.current || nextDpr === lastDprRef.current) return;
        lastDprRef.current = nextDpr;
        scheduleRef.current();
      });

      const unsubPaneDrag = subscribeLeftPaneDragging((dragging) => {
        if (!dragging && mountedRef.current) {
          scheduleRef.current();
        }
      });

      const unsubScrollIdle = subscribeThumbnailScrollIdle(() => {
        if (!mountedRef.current) return;
        const target = computePaintTarget();
        if (
          lastPaintedSigRef.current === target.sig &&
          canvasRef.current?.dataset.canvasPainted === target.cur.page.id
        ) {
          return;
        }
        if (priorityRef.current === "visible") {
          reprioritizeThumbPaint(paintKey, "visible");
          if (!cancelScheduledRef.current) {
            scheduleRef.current(false, target);
          }
          return;
        }
        if (overscanTimer !== null) clearTimeout(overscanTimer);
        overscanTimer = setTimeout(() => {
          overscanTimer = null;
          if (
            mountedRef.current &&
            !isThumbnailScrolling() &&
            !cancelScheduledRef.current
          ) {
            scheduleRef.current();
          }
        }, OVERSCAN_IDLE_STAGGER_MS);
      });

      const unsubEviction = subscribeThumbCacheEviction((evictedKey) => {
        if (!mountedRef.current) return;
        if (lastPaintedSigRef.current === evictedKey) {
          lastPaintedSigRef.current = "";
          scheduleRef.current();
        }
      });

      const unsubFonts = subscribeFontRevision(() => {
        if (mountedRef.current) {
          scheduleRef.current();
        }
      });

      const host = hostRef.current;
      const unsubVisibility = host
        ? observeThumbVisibility(host, (visible) => {
            priorityRef.current = visible ? "visible" : "nearby";
            reprioritizeThumbPaint(paintKey, priorityRef.current);
            if (!visible || !mountedRef.current) return;
            const target = computePaintTarget();
            if (
              lastPaintedSigRef.current !== target.sig ||
              canvasRef.current?.dataset.canvasPainted !== target.cur.page.id
            ) {
              scheduleRef.current(false, target);
            }
          })
        : () => {};

      if (
        typeof document !== "undefined" &&
        document.fonts?.status === "loading" &&
        document.fonts.ready
      ) {
        void document.fonts.ready
          .then(() => {
            if (mountedRef.current) {
              scheduleRef.current();
            }
          })
          .catch(() => {});
      }

      return () => {
        unsubDpr();
        unsubPaneDrag();
        unsubScrollIdle();
        unsubEviction();
        unsubFonts();
        unsubVisibility();
        if (overscanTimer !== null) {
          clearTimeout(overscanTimer);
        }
      };
    }, [computePaintTarget, paintKey]);

    const cssWidth = Math.max(1, Math.round(width));
    const cssHeight = Math.max(1, Math.round(height));

    return (
      <div
        ref={hostRef}
        className={className}
        data-canvas-page-thumb=""
        data-page-id={page.id}
        data-active-page={isActive ? "true" : undefined}
        style={{
          width: `${cssWidth}px`,
          height: `${cssHeight}px`,
          position: "relative",
          overflow: "hidden",
        }}
        aria-hidden="true"
      >
        {!canvasPainted ? (
          <InkSkeleton
            variant="card"
            className={styles.thumbSkeleton}
            data-fumetto-ui-chrome="true"
          />
        ) : null}
        <canvas
          ref={canvasRef}
          className={styles.thumbCanvas}
          data-painted={canvasPainted ? "true" : "false"}
        />
      </div>
    );
  },
  (prev, next) =>
    prev.width === next.width &&
    prev.height === next.height &&
    prev.page === next.page &&
    prev.doc.format === next.doc.format &&
    prev.doc.themeId === next.doc.themeId &&
    styleOptionsEqual(prev.doc.styleOptions, next.doc.styleOptions) &&
    (prev.isActive ?? false) === (next.isActive ?? false) &&
    (prev.showPlaceholders ?? true) === (next.showPlaceholders ?? true) &&
    prev.className === next.className,
);

CanvasPageThumb.displayName = "CanvasPageThumb";

export default CanvasPageThumb;
