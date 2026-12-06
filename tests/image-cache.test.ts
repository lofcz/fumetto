import { afterEach, beforeEach, describe, expect, it } from "@rstest/core";
import {
  BoundedLruCache,
  clearImageCache,
  computeThumbnailDimensions,
  DECODED_IMAGE_CACHE_MAX_ENTRIES,
  DEFAULT_THUMB_MAX_DIM,
  getCachedDecodedImage,
  getCachedOptimizedImageThumb,
  getOptimizedImageThumb,
  isBrowserImageEnvironment,
  loadDecodedImage,
  OPTIMIZED_THUMB_CACHE_MAX_ENTRIES,
  preloadPageImages,
  readImageCacheStats,
  releaseImageSurface,
} from "@/utils/imageCache";

describe("computeThumbnailDimensions", () => {
  it("preserves landscape aspect ratio when downsampling", () => {
    expect(computeThumbnailDimensions(1600, 900, 320)).toEqual({
      width: 320,
      height: 180,
    });
    expect(computeThumbnailDimensions(2000, 1000)).toEqual({
      width: DEFAULT_THUMB_MAX_DIM,
      height: 160,
    });
  });

  it("preserves portrait and square aspect ratios when downsampling", () => {
    expect(computeThumbnailDimensions(900, 1800, 320)).toEqual({
      width: 160,
      height: 320,
    });
    expect(computeThumbnailDimensions(1024, 1024, 256)).toEqual({
      width: 256,
      height: 256,
    });
  });

  it("never upscales images smaller than or equal to maxDim", () => {
    expect(computeThumbnailDimensions(200, 120, 320)).toEqual({
      width: 200,
      height: 120,
    });
    expect(computeThumbnailDimensions(320, 240, 320)).toEqual({
      width: 320,
      height: 240,
    });
    expect(computeThumbnailDimensions(80, 319, 320)).toEqual({
      width: 80,
      height: 319,
    });
  });

  it("clamps extreme panoramas to at least 1px and rejects non-positive inputs", () => {
    expect(computeThumbnailDimensions(10000, 10, 320)).toEqual({
      width: 320,
      height: 1,
    });
    expect(computeThumbnailDimensions(0, 400, 320)).toEqual({
      width: 0,
      height: 0,
    });
    expect(computeThumbnailDimensions(-100, 200, 320)).toEqual({
      width: 0,
      height: 0,
    });
    expect(computeThumbnailDimensions(Number.NaN, 200, 320)).toEqual({
      width: 0,
      height: 0,
    });
  });
});

describe("BoundedLruCache", () => {
  it("enforces maxEntries cap, promotes hits to MRU, and runs onEvict", () => {
    const evicted: Array<{ key: string; value: number }> = [];
    const lru = new BoundedLruCache<string, number>(3, (value, key) => {
      evicted.push({ key, value });
    });

    lru.set("a", 1);
    lru.set("b", 2);
    lru.set("c", 3);
    expect(lru.size).toBe(3);

    // Promote "a" so "b" becomes the oldest entry
    expect(lru.get("a")).toBe(1);

    // Inserting "d" must evict "b"
    lru.set("d", 4);
    expect(lru.size).toBe(3);
    expect(lru.has("b")).toBe(false);
    expect(lru.has("a")).toBe(true);
    expect(lru.has("c")).toBe(true);
    expect(lru.has("d")).toBe(true);
    expect(evicted).toEqual([{ key: "b", value: 2 }]);

    lru.clear();
    expect(lru.size).toBe(0);
    expect(evicted.length).toBe(4);
  });

  it("closes evicted ImageBitmap-like surfaces via releaseImageSurface", () => {
    let closedCount = 0;
    const makeBitmap = (id: number) => ({
      id,
      width: 320,
      height: 180,
      close() {
        closedCount += 1;
      },
    });

    const lru = new BoundedLruCache<string, ReturnType<typeof makeBitmap>>(
      2,
      (bmp) => releaseImageSurface(bmp),
    );
    lru.set("k1", makeBitmap(1));
    lru.set("k2", makeBitmap(2));
    expect(closedCount).toBe(0);

    lru.set("k3", makeBitmap(3));
    expect(closedCount).toBe(1);

    lru.clear();
    expect(closedCount).toBe(3);
  });
});

describe("imageCache SSR safety", () => {
  beforeEach(() => {
    clearImageCache();
  });

  afterEach(() => {
    clearImageCache();
  });

  it("handles missing DOM globals safely without throwing", async () => {
    expect(isBrowserImageEnvironment()).toBe(false);
    expect(getCachedDecodedImage("https://example.com/panel.png")).toBeUndefined();
    expect(
      getCachedOptimizedImageThumb("https://example.com/panel.png", 320),
    ).toBeUndefined();

    await expect(
      preloadPageImages(["https://example.com/a.png", "https://example.com/b.png"]),
    ).resolves.toBeUndefined();

    await expect(
      loadDecodedImage("https://example.com/panel.png"),
    ).rejects.toThrow(/browser DOM environment/i);

    await expect(
      getOptimizedImageThumb("https://example.com/panel.png", 320),
    ).rejects.toThrow(/browser DOM environment/i);

    expect(readImageCacheStats()).toEqual({
      decodedEntries: 0,
      decodedCapacity: DECODED_IMAGE_CACHE_MAX_ENTRIES,
      thumbEntries: 0,
      thumbCapacity: OPTIMIZED_THUMB_CACHE_MAX_ENTRIES,
      inflightDecoded: 0,
      inflightThumbs: 0,
    });
  });
});

describe("imageCache deduplication & LRU eviction with mocked DOM", () => {
  const originalImage = globalThis.Image;
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  beforeEach(() => {
    clearImageCache();
  });

  afterEach(() => {
    clearImageCache();
    globalThis.Image = originalImage;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  it("deduplicates concurrent loads, caches decoded images up to 48, and evicts downsampled ImageBitmaps past 96", async () => {
    let imageInstances = 0;
    let decodedCalls = 0;

    class MockImage {
      src = "";
      crossOrigin: string | null = null;
      decoding = "auto";
      complete = false;
      naturalWidth = 1200;
      naturalHeight = 800;
      width = 1200;
      height = 800;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor() {
        imageInstances += 1;
        queueMicrotask(() => {
          this.complete = true;
          this.onload?.();
        });
      }

      async decode(): Promise<void> {
        decodedCalls += 1;
      }
    }

    let closedBitmaps = 0;
    const resizeCalls: Array<{ width?: number; height?: number; quality?: string }> = [];

    globalThis.Image = MockImage as unknown as typeof Image;
    globalThis.createImageBitmap = (async (
      _source: ImageBitmapSource,
      options?: ImageBitmapOptions,
    ) => {
      resizeCalls.push({
        width: options?.resizeWidth,
        height: options?.resizeHeight,
        quality: options?.resizeQuality,
      });
      return {
        width: options?.resizeWidth ?? 1200,
        height: options?.resizeHeight ?? 800,
        close() {
          closedBitmaps += 1;
        },
      } as unknown as ImageBitmap;
    }) as typeof createImageBitmap;

    // Concurrent deduplication for the same URL
    const [imgA, imgB] = await Promise.all([
      loadDecodedImage("data:image/png;base64,AAA"),
      loadDecodedImage("data:image/png;base64,AAA"),
    ]);
    expect(imgA).toBe(imgB);
    expect(imageInstances).toBe(1);
    expect(decodedCalls).toBe(1);
    expect(getCachedDecodedImage("data:image/png;base64,AAA")).toBe(imgA);

    // Optimized thumbnail uses createImageBitmap with high-quality aspect-preserving resize
    const thumb = await getOptimizedImageThumb("data:image/png;base64,AAA", 320);
    expect(thumb.width).toBe(320);
    expect(thumb.height).toBe(213);
    expect(resizeCalls[0]).toEqual({
      width: 320,
      height: 213,
      quality: "high",
    });
    expect(
      getCachedOptimizedImageThumb("data:image/png;base64,AAA", 320),
    ).toBe(thumb);

    // Fill decoded cache beyond 48 entries -> capped at 48
    for (let i = 0; i < DECODED_IMAGE_CACHE_MAX_ENTRIES + 5; i++) {
      await loadDecodedImage(`data:image/png;base64,DEC_${i}`);
    }
    expect(readImageCacheStats().decodedEntries).toBe(
      DECODED_IMAGE_CACHE_MAX_ENTRIES,
    );

    // Fill thumbnail cache beyond 96 entries -> capped at 96 & evicted bitmaps closed
    for (let i = 0; i < OPTIMIZED_THUMB_CACHE_MAX_ENTRIES + 4; i++) {
      await getOptimizedImageThumb(`data:image/png;base64,THUMB_${i}`, 320);
    }
    expect(readImageCacheStats().thumbEntries).toBe(
      OPTIMIZED_THUMB_CACHE_MAX_ENTRIES,
    );
    expect(closedBitmaps).toBeGreaterThanOrEqual(5);

    clearImageCache();
    expect(readImageCacheStats().decodedEntries).toBe(0);
    expect(readImageCacheStats().thumbEntries).toBe(0);
  });
});
