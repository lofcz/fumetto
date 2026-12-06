import { afterEach, beforeEach, describe, expect, it } from "@rstest/core";
import {
  buildPageThumbPaintKey,
  clearThumbBitmapCache,
  evictCachedThumbsForPage,
  getCachedThumbEntry,
  putCachedThumbSurface,
  readThumbBitmapCacheStats,
  subscribeThumbCacheEviction,
  THUMB_BITMAP_CACHE_MAX_BYTES,
  type ThumbSurface,
} from "@/components/Editor/thumbnails/thumbBitmapCache";
import {
  clearThumbPaintQueue,
  flushThumbPaintQueue,
  isLeftPaneDragging,
  isThumbnailScrolling,
  notifyThumbnailScrollActivity,
  reprioritizeThumbPaint,
  resetThumbnailScrollState,
  scheduleThumbPaint,
  setLeftPaneDragging,
  subscribeLeftPaneDragging,
  subscribeThumbnailScrollIdle,
  THUMB_SCROLL_SETTLE_MS,
} from "@/components/Editor/thumbnails/thumbScheduler";
import { computeThumbnailMetrics } from "@/components/Editor/thumbnails/useThumbnailVirtualizer";
import { getPageFormat } from "@/model/pageFormats";
import { createBlankDocument } from "@/model/presets";
import type { ComicPage, ComicStyleOptions } from "@/types/comic";

function makeMockSurface(width: number, height: number): ThumbSurface {
  return { width, height } as unknown as ThumbSurface;
}

function createFixture() {
  const doc = createBlankDocument({
    title: "Thumb Cache Fixture",
    format: "a4-portrait",
    themeId: "classroom-clean",
  });
  const page = doc.pages[0];
  return { doc, page };
}

describe("thumbBitmapCache", () => {
  beforeEach(() => {
    clearThumbBitmapCache();
  });

  afterEach(() => {
    clearThumbBitmapCache();
  });

  it("uses a 32 MB default byte budget", () => {
    expect(THUMB_BITMAP_CACHE_MAX_BYTES).toBe(32 * 1024 * 1024);
    expect(readThumbBitmapCacheStats().maxBytes).toBe(32 * 1024 * 1024);
  });

  it("evicts least-recently-used entries when exceeding the byte budget", () => {
    // Each 10x10 RGBA surface is 10 * 10 * 4 = 400 bytes.
    const maxBytes = 1000; // Fits at most 2 entries (800 bytes), evicts on 3rd.
    const s1 = makeMockSurface(10, 10);
    const s2 = makeMockSurface(10, 10);
    const s3 = makeMockSurface(10, 10);

    expect(putCachedThumbSurface("page-1\0v1", s1, maxBytes, 0, "page-1")).toBe(true);
    expect(putCachedThumbSurface("page-2\0v1", s2, maxBytes, 0, "page-2")).toBe(true);
    expect(readThumbBitmapCacheStats().entries).toBe(2);
    expect(readThumbBitmapCacheStats().bytes).toBe(800);

    // Promote page-1 to MRU so page-2 becomes the oldest entry.
    expect(getCachedThumbEntry("page-1\0v1")?.surface).toBe(s1);

    // Inserting page-3 must evict page-2 (LRU) while keeping page-1 (MRU).
    expect(putCachedThumbSurface("page-3\0v1", s3, maxBytes, 0, "page-3")).toBe(true);
    expect(getCachedThumbEntry("page-2\0v1")).toBeUndefined();
    expect(getCachedThumbEntry("page-1\0v1")?.surface).toBe(s1);
    expect(getCachedThumbEntry("page-3\0v1")?.surface).toBe(s3);
    expect(readThumbBitmapCacheStats().bytes).toBe(800);
    expect(readThumbBitmapCacheStats().entries).toBe(2);
  });

  it("rejects surfaces that exceed maxBytes on their own", () => {
    const huge = makeMockSurface(100, 100); // 40,000 bytes
    expect(putCachedThumbSurface("huge-key", huge, 1024, 0, "p-huge")).toBe(false);
    expect(readThumbBitmapCacheStats().entries).toBe(0);
    expect(readThumbBitmapCacheStats().bytes).toBe(0);
  });

  it("evicts superseded bitmaps for the same page and pixel size on edit", () => {
    const sOld = makeMockSurface(20, 20); // 1600 bytes
    const sNew = makeMockSurface(20, 20);
    putCachedThumbSurface("page-a\0rev1", sOld, THUMB_BITMAP_CACHE_MAX_BYTES, 0, "page-a");
    putCachedThumbSurface("page-a\0rev2", sNew, THUMB_BITMAP_CACHE_MAX_BYTES, 0, "page-a");

    expect(getCachedThumbEntry("page-a\0rev1")).toBeUndefined();
    expect(getCachedThumbEntry("page-a\0rev2")?.surface).toBe(sNew);
    expect(readThumbBitmapCacheStats().entries).toBe(1);
    expect(readThumbBitmapCacheStats().bytes).toBe(1600);
  });

  it("evicts all cached sizes for a page via evictCachedThumbsForPage", () => {
    const evictedKeys: string[] = [];
    const unsub = subscribeThumbCacheEviction((key) => evictedKeys.push(key));

    putCachedThumbSurface("p1\0small", makeMockSurface(10, 10), THUMB_BITMAP_CACHE_MAX_BYTES, 0, "p1");
    putCachedThumbSurface("p1\0large", makeMockSurface(20, 20), THUMB_BITMAP_CACHE_MAX_BYTES, 0, "p1");
    putCachedThumbSurface("p2\0small", makeMockSurface(10, 10), THUMB_BITMAP_CACHE_MAX_BYTES, 0, "p2");

    const removed = evictCachedThumbsForPage("p1");
    unsub();

    expect(removed).toBe(2);
    expect(evictedKeys).toEqual(["p1\0small", "p1\0large"]);
    expect(getCachedThumbEntry("p1\0small")).toBeUndefined();
    expect(getCachedThumbEntry("p1\0large")).toBeUndefined();
    expect(getCachedThumbEntry("p2\0small")).toBeDefined();
    expect(readThumbBitmapCacheStats().entries).toBe(1);
    expect(readThumbBitmapCacheStats().bytes).toBe(400);
  });

  it("invalidates buildPageThumbPaintKey when modes, style, dimensions, or page identity change", () => {
    const { doc, page } = createFixture();
    const baseInput = {
      page,
      docFormat: doc.format,
      themeId: doc.themeId,
      styleOptions: doc.styleOptions,
      pixelWidth: 280,
      pixelHeight: 396,
      fontRevision: 1,
    };

    const baseKey = buildPageThumbPaintKey(baseInput);
    expect(buildPageThumbPaintKey({ ...baseInput })).toBe(baseKey);

    // Mode toggles
    const coloringKey = buildPageThumbPaintKey({
      ...baseInput,
      styleOptions: { ...doc.styleOptions, coloringMode: true },
    });
    expect(coloringKey).not.toBe(baseKey);

    const halftoneKey = buildPageThumbPaintKey({
      ...baseInput,
      styleOptions: {
        ...doc.styleOptions,
        coloringMode: true,
        coloringStyle: "comic-halftone",
      } as ComicStyleOptions,
    });
    expect(halftoneKey).not.toBe(coloringKey);

    const wordlessKey = buildPageThumbPaintKey({
      ...baseInput,
      styleOptions: { ...doc.styleOptions, wordlessMode: true },
    });
    expect(wordlessKey).not.toBe(baseKey);

    const worksheetKey = buildPageThumbPaintKey({
      ...baseInput,
      styleOptions: { ...doc.styleOptions, worksheetBlankBubbles: true },
    });
    expect(worksheetKey).not.toBe(baseKey);

    // Page object identity change (Immer immutable update)
    const clonedPage: ComicPage = { ...page };
    expect(
      buildPageThumbPaintKey({ ...baseInput, page: clonedPage }),
    ).not.toBe(baseKey);

    // Sub-tree mutations (panels, bubbles, stickers, inkStrokes)
    expect(
      buildPageThumbPaintKey({
        ...baseInput,
        page: { ...page, panels: { ...page.panels } },
      }),
    ).not.toBe(baseKey);
    expect(
      buildPageThumbPaintKey({
        ...baseInput,
        page: { ...page, bubbles: [...page.bubbles] },
      }),
    ).not.toBe(baseKey);
    expect(
      buildPageThumbPaintKey({
        ...baseInput,
        page: { ...page, stickers: [...page.stickers] },
      }),
    ).not.toBe(baseKey);
    expect(
      buildPageThumbPaintKey({
        ...baseInput,
        page: { ...page, inkStrokes: [...page.inkStrokes] },
      }),
    ).not.toBe(baseKey);

    // Format, theme, dimensions, fontRevision
    expect(
      buildPageThumbPaintKey({ ...baseInput, docFormat: "classroom-16x9" }),
    ).not.toBe(baseKey);
    expect(
      buildPageThumbPaintKey({ ...baseInput, themeId: "franco-belgian" }),
    ).not.toBe(baseKey);
    expect(
      buildPageThumbPaintKey({ ...baseInput, pixelWidth: 320 }),
    ).not.toBe(baseKey);
    expect(
      buildPageThumbPaintKey({ ...baseInput, fontRevision: 2 }),
    ).not.toBe(baseKey);
  });
});

describe("thumbScheduler", () => {
  beforeEach(() => {
    clearThumbPaintQueue();
    resetThumbnailScrollState();
    setLeftPaneDragging(false);
  });

  afterEach(() => {
    clearThumbPaintQueue();
    resetThumbnailScrollState();
    setLeftPaneDragging(false);
  });

  it("executes visible jobs strictly before nearby jobs, preserving FIFO per priority", () => {
    const executed: string[] = [];

    scheduleThumbPaint("nearby-1", () => { executed.push("nearby-1"); }, "nearby");
    scheduleThumbPaint("nearby-2", () => { executed.push("nearby-2"); }, "nearby");
    scheduleThumbPaint("visible-1", () => { executed.push("visible-1"); }, "visible");
    scheduleThumbPaint("visible-2", () => { executed.push("visible-2"); }, "visible");
    scheduleThumbPaint("nearby-3", () => { executed.push("nearby-3"); }, "nearby");

    const count = flushThumbPaintQueue({ ignoreBudget: true });
    expect(count).toBe(5);
    expect(executed).toEqual([
      "visible-1",
      "visible-2",
      "nearby-1",
      "nearby-2",
      "nearby-3",
    ]);
  });

  it("supports reprioritizing a queued nearby job to visible and cancelling jobs", () => {
    const executed: string[] = [];

    scheduleThumbPaint("n1", () => { executed.push("n1"); }, "nearby");
    const cancelN2 = scheduleThumbPaint("n2", () => { executed.push("n2"); }, "nearby");
    scheduleThumbPaint("n3", () => { executed.push("n3"); }, "nearby");

    cancelN2();
    reprioritizeThumbPaint("n3", "visible");

    flushThumbPaintQueue({ ignoreBudget: true });
    expect(executed).toEqual(["n3", "n1"]);
  });

  it("defers nearby cold paints during active scrolling and resumes after 140ms settle window", async () => {
    expect(THUMB_SCROLL_SETTLE_MS).toBe(140);
    const executed: string[] = [];
    let idleFired = 0;
    const unsubIdle = subscribeThumbnailScrollIdle(() => {
      idleFired++;
    });

    notifyThumbnailScrollActivity();
    expect(isThumbnailScrolling()).toBe(true);

    scheduleThumbPaint("cold-nearby", () => { executed.push("cold-nearby"); }, "nearby");
    scheduleThumbPaint("hot-visible", () => { executed.push("hot-visible"); }, "visible");

    // During active scroll, only visible jobs run; nearby cold jobs wait for settle.
    flushThumbPaintQueue({ ignoreBudget: true });
    expect(executed).toEqual(["hot-visible"]);

    // Wait past the 140ms settle window
    await new Promise((resolve) => setTimeout(resolve, THUMB_SCROLL_SETTLE_MS + 40));
    unsubIdle();

    expect(isThumbnailScrolling()).toBe(false);
    expect(idleFired).toBe(1);
    expect(executed).toEqual(["hot-visible", "cold-nearby"]);
  });

  it("tracks left pane drag state and notifies listeners cleanly", () => {
    const events: boolean[] = [];
    const unsub = subscribeLeftPaneDragging((dragging) => events.push(dragging));

    expect(isLeftPaneDragging()).toBe(false);
    setLeftPaneDragging(true);
    expect(isLeftPaneDragging()).toBe(true);

    const ranDuringDrag: string[] = [];
    scheduleThumbPaint("deferred-while-dragging", () => {
      ranDuringDrag.push("painted");
    }, "visible");
    flushThumbPaintQueue({ ignoreBudget: true });
    expect(ranDuringDrag).toEqual([]);

    setLeftPaneDragging(false);
    expect(isLeftPaneDragging()).toBe(false);
    flushThumbPaintQueue({ ignoreBudget: true });
    expect(ranDuringDrag).toEqual(["painted"]);
    expect(events).toEqual([true, false]);

    unsub();
  });
});

describe("computeThumbnailMetrics", () => {
  it("computes format-accurate thumbnail heights from live pane width", () => {
    const portrait = computeThumbnailMetrics("a4-portrait", 176);
    const landscape = computeThumbnailMetrics("classroom-16x9", 176);
    const widePanePortrait = computeThumbnailMetrics("a4-portrait", 280);

    const a4 = getPageFormat("a4-portrait");
    const wide16x9 = getPageFormat("classroom-16x9");

    expect(portrait.thumbWidth).toBe(140);
    expect(portrait.thumbHeight).toBe(Math.round(140 * (a4.height / a4.width)));
    expect(portrait.thumbHeight).toBeGreaterThan(portrait.thumbWidth);

    expect(landscape.thumbWidth).toBe(140);
    expect(landscape.thumbHeight).toBe(
      Math.round(140 * (wide16x9.height / wide16x9.width)),
    );
    expect(landscape.thumbHeight).toBeLessThan(landscape.thumbWidth);

    expect(widePanePortrait.thumbWidth).toBeGreaterThan(portrait.thumbWidth);
    expect(widePanePortrait.rowHeight).toBeGreaterThan(portrait.rowHeight);
  });
});
