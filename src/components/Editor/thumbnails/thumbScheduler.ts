/**
 * Priority Canvas2D thumbnail paint scheduler, shared IntersectionObserver,
 * scroll-activity gate, and left-pane drag bridge for the virtualized page rail.
 */

export type ThumbPaintPriority = "visible" | "nearby" | "background";

export type ThumbPaintTask = () => void | Promise<void>;

interface PaintJob {
  key: string;
  priority: number;
  paint: ThumbPaintTask;
  seq: number;
}

/** Max synchronous work per animation frame so 50+ pages never block the UI thread. */
export const THUMB_FRAME_BUDGET_MS = 8;

/** Debounce window after the last scroll event before cold paints resume. */
export const THUMB_SCROLL_SETTLE_MS = 140;

/** Cap concurrent async Canvas2D page renders to avoid spiking decode/draw bursts. */
const MAX_CONCURRENT_ASYNC_PAINTS = 2;

const PRIORITY_RANK: Readonly<Record<ThumbPaintPriority, number>> = {
  visible: 0,
  nearby: 1,
  background: 2,
};

const jobs = new Map<string, PaintJob>();
let nextJobSeq = 1;
let scheduledHandle: number | ReturnType<typeof setTimeout> | null = null;
let scheduledViaRaf = false;
let inFlightAsync = 0;

export const thumbPaintStats = {
  paints: 0,
  cancelled: 0,
  maxQueue: 0,
  paintMs: [] as number[],
};

// ---------------------------------------------------------------------------
// Scroll activity detector (140ms settle window)
// ---------------------------------------------------------------------------

let scrollActive = false;
let scrollIdleTimer: ReturnType<typeof setTimeout> | null = null;
const scrollIdleListeners = new Set<() => void>();

export function isThumbnailScrolling(): boolean {
  return scrollActive;
}

export function subscribeThumbnailScrollIdle(listener: () => void): () => void {
  scrollIdleListeners.add(listener);
  return () => {
    scrollIdleListeners.delete(listener);
  };
}

export function notifyThumbnailScrollActivity(): void {
  scrollActive = true;
  if (scrollIdleTimer !== null) {
    clearTimeout(scrollIdleTimer);
  }
  scrollIdleTimer = setTimeout(() => {
    scrollIdleTimer = null;
    scrollActive = false;
    for (const listener of Array.from(scrollIdleListeners)) {
      listener();
    }
    if (jobs.size > 0) {
      requestDrain();
    }
  }, THUMB_SCROLL_SETTLE_MS);
}

export function resetThumbnailScrollState(): void {
  if (scrollIdleTimer !== null) {
    clearTimeout(scrollIdleTimer);
    scrollIdleTimer = null;
  }
  scrollActive = false;
}

// ---------------------------------------------------------------------------
// Left pane drag bridge (CSS-scales bitmaps smoothly during separator drag)
// ---------------------------------------------------------------------------

let leftPaneDragging = false;
const leftPaneDragListeners = new Set<(dragging: boolean) => void>();

export function isLeftPaneDragging(): boolean {
  return leftPaneDragging;
}

export function setLeftPaneDragging(dragging: boolean): void {
  if (leftPaneDragging === dragging) return;
  leftPaneDragging = dragging;
  for (const listener of Array.from(leftPaneDragListeners)) {
    listener(dragging);
  }
  if (!dragging && jobs.size > 0) {
    requestDrain();
  }
}

export function subscribeLeftPaneDragging(
  listener: (dragging: boolean) => void,
): () => void {
  leftPaneDragListeners.add(listener);
  return () => {
    leftPaneDragListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Shared IntersectionObserver singleton for thumbnail visibility priority
// ---------------------------------------------------------------------------

type VisibilityCallback = (visible: boolean) => void;

let sharedVisibilityObserver: IntersectionObserver | null = null;
const visibilityCallbacks = new WeakMap<Element, VisibilityCallback>();

function ensureVisibilityObserver(): IntersectionObserver | null {
  if (sharedVisibilityObserver) return sharedVisibilityObserver;
  if (typeof IntersectionObserver === "undefined") return null;
  sharedVisibilityObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        visibilityCallbacks.get(entry.target)?.(entry.isIntersecting);
      }
    },
    { rootMargin: "240px" },
  );
  return sharedVisibilityObserver;
}

export function observeThumbVisibility(
  el: Element,
  onVisibleChange: VisibilityCallback,
): () => void {
  const observer = ensureVisibilityObserver();
  if (!observer) return () => {};
  visibilityCallbacks.set(el, onVisibleChange);
  observer.observe(el);
  return () => {
    visibilityCallbacks.delete(el);
    observer.unobserve(el);
  };
}

// ---------------------------------------------------------------------------
// Shared DPR & webfont revision hub (one listener set for the entire rail)
// ---------------------------------------------------------------------------

const dprListeners = new Set<(dpr: number) => void>();
const fontRevisionListeners = new Set<(revision: number) => void>();
let fontRevision = 0;
let dprWatcherStarted = false;
let fontWatcherStarted = false;

export function getCurrentDpr(): number {
  if (typeof window === "undefined") return 1;
  return window.devicePixelRatio || 1;
}

let lastKnownDpr = getCurrentDpr();

function ensureDprWatcher(): void {
  if (dprWatcherStarted || typeof window === "undefined") return;
  dprWatcherStarted = true;
  let media: MediaQueryList | undefined;
  const syncDpr = () => {
    const nextDpr = getCurrentDpr();
    if (nextDpr !== lastKnownDpr) {
      lastKnownDpr = nextDpr;
      for (const listener of Array.from(dprListeners)) {
        listener(nextDpr);
      }
    }
    if (typeof window.matchMedia === "function") {
      const nextMedia = window.matchMedia(`(resolution: ${nextDpr}dppx)`);
      if (nextMedia !== media) {
        media?.removeEventListener?.("change", syncDpr);
        media = nextMedia;
        media.addEventListener?.("change", syncDpr);
      }
    }
  };
  window.addEventListener("resize", syncDpr, { passive: true });
  window.visualViewport?.addEventListener("resize", syncDpr, { passive: true });
  syncDpr();
}

export function subscribeDprChange(listener: (dpr: number) => void): () => void {
  ensureDprWatcher();
  dprListeners.add(listener);
  return () => {
    dprListeners.delete(listener);
  };
}

export function getFontRevision(): number {
  return fontRevision;
}

export function bumpFontRevision(): number {
  fontRevision++;
  for (const listener of Array.from(fontRevisionListeners)) {
    listener(fontRevision);
  }
  return fontRevision;
}

function ensureFontWatcher(): void {
  if (
    fontWatcherStarted ||
    typeof document === "undefined" ||
    !("fonts" in document) ||
    !document.fonts
  ) {
    return;
  }
  fontWatcherStarted = true;
  const fontSet = document.fonts;
  const onFontsLoaded = () => {
    bumpFontRevision();
  };
  if (typeof fontSet.addEventListener === "function") {
    fontSet.addEventListener("loadingdone", onFontsLoaded);
  }
  if (fontSet.status === "loading" && fontSet.ready) {
    void fontSet.ready
      .then(() => {
        bumpFontRevision();
      })
      .catch(() => {});
  }
}

export function subscribeFontRevision(
  listener: (revision: number) => void,
): () => void {
  ensureFontWatcher();
  fontRevisionListeners.add(listener);
  return () => {
    fontRevisionListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Time-sliced priority paint scheduler
// ---------------------------------------------------------------------------

function cancelScheduledDrain(): void {
  if (scheduledHandle === null) return;
  if (scheduledViaRaf && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(scheduledHandle as number);
  } else {
    clearTimeout(scheduledHandle as ReturnType<typeof setTimeout>);
  }
  scheduledHandle = null;
  scheduledViaRaf = false;
}

function hasEligibleJob(): boolean {
  if (jobs.size === 0) return false;
  if (leftPaneDragging) return false;
  if (!scrollActive) return true;
  for (const candidate of jobs.values()) {
    if (candidate.priority === 0) return true;
  }
  return false;
}

function requestDrain(): void {
  if (scheduledHandle !== null) return;
  if (!hasEligibleJob()) return;
  if (inFlightAsync >= MAX_CONCURRENT_ASYNC_PAINTS) return;

  if (typeof requestAnimationFrame === "function") {
    scheduledViaRaf = true;
    scheduledHandle = requestAnimationFrame(() => {
      scheduledHandle = null;
      scheduledViaRaf = false;
      drain(false);
    });
  } else {
    scheduledViaRaf = false;
    scheduledHandle = setTimeout(() => {
      scheduledHandle = null;
      scheduledViaRaf = false;
      drain(false);
    }, 0);
  }
}

function pickNextJob(scrolling: boolean): PaintJob | undefined {
  let best: PaintJob | undefined;
  for (const candidate of jobs.values()) {
    if (scrolling && candidate.priority > 0) continue;
    if (
      !best ||
      candidate.priority < best.priority ||
      (candidate.priority === best.priority && candidate.seq < best.seq)
    ) {
      best = candidate;
    }
  }
  return best;
}

function drain(ignoreBudget: boolean): number {
  const started = performance.now();
  const scrolling = scrollActive;
  let ran = 0;

  while (jobs.size > 0) {
    if (leftPaneDragging) break;
    if (inFlightAsync >= MAX_CONCURRENT_ASYNC_PAINTS) break;

    const next = pickNextJob(scrolling);
    if (!next) break;
    jobs.delete(next.key);

    const paintStarted = performance.now();
    let maybePromise: void | Promise<void>;
    try {
      maybePromise = next.paint();
    } finally {
      const elapsed = performance.now() - paintStarted;
      thumbPaintStats.paints++;
      thumbPaintStats.paintMs.push(elapsed);
      if (thumbPaintStats.paintMs.length > 300) {
        thumbPaintStats.paintMs.shift();
      }
      ran++;
    }

    if (
      maybePromise &&
      typeof (maybePromise as Promise<void>).finally === "function"
    ) {
      inFlightAsync++;
      void maybePromise
        .catch(() => {})
        .finally(() => {
          inFlightAsync = Math.max(0, inFlightAsync - 1);
          if (jobs.size > 0) {
            requestDrain();
          }
        });
    }

    if (
      !ignoreBudget &&
      (scrolling || performance.now() - started >= THUMB_FRAME_BUDGET_MS)
    ) {
      break;
    }
  }

  if (hasEligibleJob() && inFlightAsync < MAX_CONCURRENT_ASYNC_PAINTS) {
    requestDrain();
  }
  return ran;
}

export function scheduleThumbPaint(
  key: string,
  paint: ThumbPaintTask,
  priority: ThumbPaintPriority = "visible",
): () => void {
  const existing = jobs.get(key);
  jobs.set(key, {
    key,
    paint,
    priority: PRIORITY_RANK[priority],
    seq: existing ? existing.seq : nextJobSeq++,
  });
  thumbPaintStats.maxQueue = Math.max(thumbPaintStats.maxQueue, jobs.size);
  requestDrain();
  return () => {
    if (jobs.delete(key)) {
      thumbPaintStats.cancelled++;
    }
  };
}

export function reprioritizeThumbPaint(
  key: string,
  priority: ThumbPaintPriority,
): void {
  const existing = jobs.get(key);
  if (!existing) return;
  const nextRank = PRIORITY_RANK[priority];
  if (existing.priority === nextRank) return;
  existing.priority = nextRank;
  if (nextRank === 0) {
    requestDrain();
  }
}

/**
 * Synchronously drains eligible queued thumbnail paint jobs.
 * Pass `{ ignoreBudget: true }` in unit tests to flush all eligible jobs in priority order.
 */
export function flushThumbPaintQueue(options?: {
  ignoreBudget?: boolean;
}): number {
  cancelScheduledDrain();
  return drain(Boolean(options?.ignoreBudget));
}

export function clearThumbPaintQueue(): void {
  cancelScheduledDrain();
  jobs.clear();
  inFlightAsync = 0;
}

export function readThumbPaintStats(): {
  paints: number;
  cancelled: number;
  maxQueue: number;
  queued: number;
  inFlightAsync: number;
  scrolling: boolean;
  leftPaneDragging: boolean;
  paintMsAvg: number;
  paintMsMax: number;
} {
  const ms = thumbPaintStats.paintMs;
  return {
    paints: thumbPaintStats.paints,
    cancelled: thumbPaintStats.cancelled,
    maxQueue: thumbPaintStats.maxQueue,
    queued: jobs.size,
    inFlightAsync,
    scrolling: scrollActive,
    leftPaneDragging,
    paintMsAvg: ms.length
      ? +(ms.reduce((sum, value) => sum + value, 0) / ms.length).toFixed(2)
      : 0,
    paintMsMax: ms.length ? +Math.max(...ms).toFixed(2) : 0,
  };
}
