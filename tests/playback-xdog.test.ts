import { describe, expect, it } from "@rstest/core";
import {
  clearColoringFilterCache,
  extractSvgViewBoxSize,
  isCrossOriginUrl,
  renderColoringCanvas,
  renderColoringLineArt,
} from "@/playback/coloringFilter";
import {
  createProceduralPainterlyRevealStrokes,
  extractColorWashStrokes,
} from "@/playback/colorRegions";
import {
  buildCubicArcLengthLUT,
  chainInkStrokesFromEdgeField,
  computeStage1EdgeField,
  extractCenterlineStrokes,
  extractInkStrokes,
  sampleCubicAtLength,
  tracePanelStrokes,
} from "@/playback/skeleton";
import { tracePanelRgba } from "@/playback/traceWorker";
import {
  buildInlineTraceWorkerSource,
  createCorsFallbackPlaybackPlan,
  disposeSharedTraceWorkerClient,
  TraceWorkerClient,
  tracePanelInWorker,
} from "@/playback/workerClient";
import {
  bilateralFilter,
  computeDistanceTransform,
  computeFlowXDoG,
  computeInkWidthMap,
  computeStructureTensor,
  computeXDoG,
  DEFAULT_MAX_TRACE_SIDE,
  downscaleRgba,
} from "@/playback/xdog";

type RgbaTuple = readonly [number, number, number, number];

const WHITE: RgbaTuple = [255, 255, 255, 255];
const BLACK_INK: RgbaTuple = [18, 18, 22, 255];
const DARK_NAVY: RgbaTuple = [16, 26, 62, 255];
const SKY_BLUE: RgbaTuple = [118, 194, 248, 255];
const MEADOW_GREEN: RgbaTuple = [96, 184, 94, 255];
const CRIMSON_RED: RgbaTuple = [214, 54, 54, 255];

function createRgbaCanvas(
  width: number,
  height: number,
  fill: RgbaTuple = WHITE,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    rgba[p] = fill[0];
    rgba[p + 1] = fill[1];
    rgba[p + 2] = fill[2];
    rgba[p + 3] = fill[3];
  }
  return rgba;
}

function setPixel(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  color: RgbaTuple,
): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
  const p = (iy * width + ix) * 4;
  rgba[p] = color[0];
  rgba[p + 1] = color[1];
  rgba[p + 2] = color[2];
  rgba[p + 3] = color[3];
}

function fillRect(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RgbaTuple,
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      setPixel(rgba, width, height, px, py, color);
    }
  }
}

function strokeRect(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  thickness: number,
  color: RgbaTuple,
): void {
  fillRect(rgba, width, height, x, y, w, thickness, color);
  fillRect(rgba, width, height, x, y + h - thickness, w, thickness, color);
  fillRect(rgba, width, height, x, y, thickness, h, color);
  fillRect(rgba, width, height, x + w - thickness, y, thickness, h, color);
}

function fillCircle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  color: RgbaTuple,
): void {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dx = px - cx;
      const dy = py - cy;
      if (dx * dx + dy * dy <= r2) {
        setPixel(rgba, width, height, px, py, color);
      }
    }
  }
}

function strokeCircle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  thickness: number,
  color: RgbaTuple,
): void {
  const inner = Math.max(0, radius - thickness * 0.5);
  const outer = radius + thickness * 0.5;
  const inner2 = inner * inner;
  const outer2 = outer * outer;
  const x0 = Math.max(0, Math.floor(cx - outer - 1));
  const x1 = Math.min(width - 1, Math.ceil(cx + outer + 1));
  const y0 = Math.max(0, Math.floor(cy - outer - 1));
  const y1 = Math.min(height - 1, Math.ceil(cy + outer + 1));

  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dx = px - cx;
      const dy = py - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= inner2 && d2 <= outer2) {
        setPixel(rgba, width, height, px, py, color);
      }
    }
  }
}

function hasInkNear(
  inkMask: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  radius = 1,
): boolean {
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (let dy = -radius; dy <= radius; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = cx + dx;
      if (nx < 0 || nx >= width) continue;
      if (inkMask[ny * width + nx] !== 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Builds the canonical synthetic scene:
 * - Crisp black ink rectangle outline (top-left)
 * - Crisp black ink circle outline (top-right)
 * - Solid dark navy filled block (bottom)
 * all on a pure white paper background.
 */
function buildSyntheticInkAndNavyCanvas() {
  const width = 220;
  const height = 160;
  const rgba = createRgbaCanvas(width, height, WHITE);

  const rect = { x: 16, y: 16, w: 74, h: 64, thickness: 3 };
  const circle = { cx: 162, cy: 48, radius: 28, thickness: 3 };
  const navyBlock = { x: 20, y: 100, w: 180, h: 44 };

  strokeRect(
    rgba,
    width,
    height,
    rect.x,
    rect.y,
    rect.w,
    rect.h,
    rect.thickness,
    BLACK_INK,
  );
  strokeCircle(
    rgba,
    width,
    height,
    circle.cx,
    circle.cy,
    circle.radius,
    circle.thickness,
    BLACK_INK,
  );
  fillRect(
    rgba,
    width,
    height,
    navyBlock.x,
    navyBlock.y,
    navyBlock.w,
    navyBlock.h,
    DARK_NAVY,
  );

  return { width, height, rgba, rect, circle, navyBlock };
}

describe("playback-xdog: XDoG edge isolation, 2D EDT width map, centerline strokes & coloring filter", () => {
  it("extracts crisp black ink rectangle + circle edges without turning a solid dark navy block into muddy ink blobs", () => {
    const { width, height, rgba, rect, circle, navyBlock } =
      buildSyntheticInkAndNavyCanvas();

    const result = computeXDoG(rgba, width, height);
    expect(result.width).toBe(width);
    expect(result.height).toBe(height);
    expect(result.response.length).toBe(width * height);
    expect(result.inkMask.length).toBe(width * height);

    for (let i = 0; i < result.response.length; i++) {
      expect(Number.isFinite(result.response[i])).toBe(true);
      expect(result.response[i]).toBeGreaterThanOrEqual(0);
      expect(result.response[i]).toBeLessThanOrEqual(1);
      expect(result.inkMask[i] === 0 || result.inkMask[i] === 1).toBe(true);
    }

    // Verify crisp ink hits along all 4 sides of the rectangle
    let rectHits = 0;
    let rectSamples = 0;
    for (let x = rect.x + 6; x <= rect.x + rect.w - 6; x += 4) {
      rectSamples += 2;
      if (hasInkNear(result.inkMask, width, height, x, rect.y + 1)) rectHits++;
      if (hasInkNear(result.inkMask, width, height, x, rect.y + rect.h - 2)) rectHits++;
    }
    for (let y = rect.y + 6; y <= rect.y + rect.h - 6; y += 4) {
      rectSamples += 2;
      if (hasInkNear(result.inkMask, width, height, rect.x + 1, y)) rectHits++;
      if (hasInkNear(result.inkMask, width, height, rect.x + rect.w - 2, y)) rectHits++;
    }
    expect(rectHits / rectSamples).toBeGreaterThanOrEqual(0.95);

    // Verify crisp ink hits around the circle perimeter
    const circleSteps = 36;
    let circleHits = 0;
    for (let i = 0; i < circleSteps; i++) {
      const angle = (i / circleSteps) * Math.PI * 2;
      const sx = circle.cx + Math.cos(angle) * circle.radius;
      const sy = circle.cy + Math.sin(angle) * circle.radius;
      if (hasInkNear(result.inkMask, width, height, sx, sy, 2)) {
        circleHits++;
      }
    }
    expect(circleHits / circleSteps).toBeGreaterThanOrEqual(0.95);

    // Verify interior of the solid dark navy block is NOT turned into muddy ink blobs
    const inset = 9;
    let navyInteriorTotal = 0;
    let navyInteriorInk = 0;
    for (let y = navyBlock.y + inset; y < navyBlock.y + navyBlock.h - inset; y++) {
      for (let x = navyBlock.x + inset; x < navyBlock.x + navyBlock.w - inset; x++) {
        navyInteriorTotal++;
        if (result.inkMask[y * width + x] !== 0) {
          navyInteriorInk++;
        }
      }
    }
    expect(navyInteriorTotal).toBeGreaterThan(2000);
    expect(navyInteriorInk).toBe(0);

    // Verify empty white paper interior of the rectangle remains clean paper
    let whiteInteriorInk = 0;
    for (let y = rect.y + 12; y < rect.y + rect.h - 12; y++) {
      for (let x = rect.x + 12; x < rect.x + rect.w - 12; x++) {
        if (result.inkMask[y * width + x] !== 0) {
          whiteInteriorInk++;
        }
      }
    }
    expect(whiteInteriorInk).toBe(0);
  });

  it("accurately computes 2D Euclidean Distance Transform half-widths for thin vs thick lines", () => {
    // Part A: Exact mathematical verification on a controlled binary ink mask
    const width = 120;
    const height = 80;
    const mask = new Uint8Array(width * height);

    // Thin horizontal line: 3px tall (rows 18..20, center row 19 -> nearest paper is 2px away)
    for (let y = 18; y <= 20; y++) {
      for (let x = 10; x < 110; x++) {
        mask[y * width + x] = 1;
      }
    }
    // Thick horizontal line: 11px tall (rows 50..60, center row 55 -> nearest paper is 6px away)
    for (let y = 50; y <= 60; y++) {
      for (let x = 10; x < 110; x++) {
        mask[y * width + x] = 1;
      }
    }

    const widthMap = computeInkWidthMap(mask, width, height);
    expect(computeDistanceTransform).toBe(computeInkWidthMap);
    expect(widthMap.length).toBe(width * height);

    // Paper pixels must report exactly 0
    expect(widthMap[5 * width + 60]).toBe(0);
    expect(widthMap[35 * width + 60]).toBe(0);

    // Centerline half-widths away from endpoints
    const thinRadius = widthMap[19 * width + 60];
    const thickRadius = widthMap[55 * width + 60];
    expect(thinRadius).toBeCloseTo(2, 4);
    expect(thickRadius).toBeCloseTo(6, 4);
    expect(thickRadius).toBeGreaterThan(thinRadius * 2.5);

    // Edge pixels of the thick stroke (rows 50 and 60) sit 1px from paper
    expect(widthMap[50 * width + 60]).toBeCloseTo(1, 4);
    expect(widthMap[60 * width + 60]).toBeCloseTo(1, 4);

    // Part B: End-to-end RGBA -> XDoG -> 2D EDT on a thin (2px) vs thick (7px) black ink stroke
    const rgba = createRgbaCanvas(160, 100, WHITE);
    fillRect(rgba, 160, 100, 16, 22, 128, 2, BLACK_INK);
    fillRect(rgba, 160, 100, 16, 64, 128, 7, BLACK_INK);

    const { inkMask } = computeXDoG(rgba, 160, 100, { sigma: 1.1 });
    const edt = computeInkWidthMap(inkMask, 160, 100);

    let thinMax = 0;
    for (let y = 18; y <= 28; y++) {
      thinMax = Math.max(thinMax, edt[y * 160 + 80]);
    }
    let thickMax = 0;
    for (let y = 60; y <= 76; y++) {
      thickMax = Math.max(thickMax, edt[y * 160 + 80]);
    }

    expect(thinMax).toBeGreaterThan(0);
    expect(thickMax).toBeGreaterThan(thinMax);
  });

  it("extracts smooth non-empty centerline TracedStroke[] with finite cubic Bézier control points and totalLength > 0", () => {
    const { width, height, rgba } = buildSyntheticInkAndNavyCanvas();
    const bounds = { x: 40, y: 60, width: 330, height: 240 };

    const strokes = extractCenterlineStrokes(rgba, width, height, "panel-1", bounds);

    expect(strokes.length).toBeGreaterThanOrEqual(2);

    let combinedLength = 0;
    for (const stroke of strokes) {
      expect(stroke.panelId).toBe("panel-1");
      expect(stroke.id.startsWith("panel-1:ink:")).toBe(true);
      expect(stroke.segments.length).toBeGreaterThan(0);
      expect(stroke.widths.length).toBe(stroke.segments.length + 1);
      expect(Number.isFinite(stroke.totalLength)).toBe(true);
      expect(stroke.totalLength).toBeGreaterThan(0);
      expect(Number.isFinite(stroke.salience)).toBe(true);
      expect(stroke.color.startsWith("#")).toBe(true);

      let sumSegLen = 0;
      for (const seg of stroke.segments) {
        const pts = [seg.p0, seg.c1, seg.c2, seg.p3];
        for (const pt of pts) {
          expect(Number.isFinite(pt.x)).toBe(true);
          expect(Number.isFinite(pt.y)).toBe(true);
          expect(pt.x).toBeGreaterThanOrEqual(bounds.x - 1e-3);
          expect(pt.x).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-3);
          expect(pt.y).toBeGreaterThanOrEqual(bounds.y - 1e-3);
          expect(pt.y).toBeLessThanOrEqual(bounds.y + bounds.height + 1e-3);
        }
        expect(Number.isFinite(seg.length)).toBe(true);
        expect(seg.length).toBeGreaterThan(0);
        sumSegLen += seg.length;
      }

      expect(stroke.totalLength).toBeCloseTo(sumSegLen, 3);

      for (const w of stroke.widths) {
        expect(Number.isFinite(w)).toBe(true);
        expect(w).toBeGreaterThan(0);
      }

      combinedLength += stroke.totalLength;
    }

    expect(combinedLength).toBeGreaterThan(100);

    // Verify arc-length LUT & tangent sampling on the primary traced segment
    const firstSeg = strokes[0].segments[0];
    const lut = buildCubicArcLengthLUT(firstSeg, 32);
    expect(lut.totalLength).toBeGreaterThan(0);
    const midSample = sampleCubicAtLength(firstSeg, lut.totalLength * 0.5, lut);
    expect(Number.isFinite(midSample.point.x)).toBe(true);
    expect(Number.isFinite(midSample.point.y)).toBe(true);
    expect(Math.hypot(midSample.tangent.x, midSample.tangent.y)).toBeCloseTo(1, 3);
    expect(midSample.t).toBeGreaterThan(0);
    expect(midSample.t).toBeLessThan(1);

    // Pure white canvas yields zero traced strokes
    const blank = createRgbaCanvas(64, 64, WHITE);
    expect(extractCenterlineStrokes(blank, 64, 64, "panel-blank", bounds)).toEqual([]);
  });

  it("converts full-color panel input into clean, high-contrast B&W coloring-page line art", () => {
    const width = 200;
    const height = 140;
    const rgba = createRgbaCanvas(width, height, SKY_BLUE);

    // Colorful scene: blue sky, green meadow, crimson sun with black outline, dark navy block, black box
    fillRect(rgba, width, height, 0, 76, width, 64, MEADOW_GREEN);
    fillCircle(rgba, width, height, 152, 38, 22, CRIMSON_RED);
    strokeCircle(rgba, width, height, 152, 38, 22, 3, BLACK_INK);
    strokeRect(rgba, width, height, 16, 18, 66, 48, 3, BLACK_INK);
    fillRect(rgba, width, height, 22, 92, 156, 34, DARK_NAVY);

    const out = renderColoringLineArt(rgba, width, height);
    expect(out).toBeInstanceOf(Uint8ClampedArray);
    expect(out.length).toBe(width * height * 4);

    // Every pixel should be desaturated (high-contrast Ink #18181b to Paper #ffffff ramp)
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      const r = out[p];
      const g = out[p + 1];
      const b = out[p + 2];
      const a = out[p + 3];
      expect(a).toBe(255);
      expect(Math.abs(r - g)).toBeLessThanOrEqual(4);
      expect(Math.abs(g - b)).toBeLessThanOrEqual(6);
    }

    const sampleLuminance = (x: number, y: number): number => {
      const p = (y * width + x) * 4;
      return 0.299 * out[p] + 0.587 * out[p + 1] + 0.114 * out[p + 2];
    };

    // Flat color regions (sky, meadow, crimson sun interior, dark navy block interior) become clean white paper
    expect(sampleLuminance(104, 30)).toBeGreaterThanOrEqual(248); // sky blue interior
    expect(sampleLuminance(10, 110)).toBeGreaterThanOrEqual(248); // meadow green interior
    expect(sampleLuminance(152, 38)).toBeGreaterThanOrEqual(248); // crimson sun interior
    expect(sampleLuminance(100, 109)).toBeGreaterThanOrEqual(248); // dark navy block interior

    // Crisp black ink outlines remain dark high-contrast line art
    let darkRectPixels = 0;
    for (let x = 24; x <= 74; x += 2) {
      let minLum = 255;
      for (let dy = -1; dy <= 1; dy++) {
        minLum = Math.min(minLum, sampleLuminance(x, 19 + dy));
      }
      if (minLum < 90) darkRectPixels++;
    }
    expect(darkRectPixels).toBeGreaterThanOrEqual(20);

    // Hard 1-bit coloring mode outputs strictly lineColor or paperColor
    const hardLineColor: [number, number, number] = [0, 0, 0];
    const hardPaperColor: [number, number, number] = [255, 255, 255];
    const hardOut = renderColoringLineArt(rgba, width, height, {
      softAntialias: false,
      lineColor: hardLineColor,
      paperColor: hardPaperColor,
    });
    let inkPixelCount = 0;
    let paperPixelCount = 0;
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      const isInk =
        hardOut[p] === 0 && hardOut[p + 1] === 0 && hardOut[p + 2] === 0;
      const isPaper =
        hardOut[p] === 255 && hardOut[p + 1] === 255 && hardOut[p + 2] === 255;
      expect(isInk || isPaper).toBe(true);
      if (isInk) inkPixelCount++;
      if (isPaper) paperPixelCount++;
    }
    expect(inkPixelCount).toBeGreaterThan(200);
    expect(paperPixelCount).toBeGreaterThan(width * height * 0.7);
  });

  it("[P0] builds a zero-network inline Blob Worker that runs off-thread without 404s, falls back gracefully, and cleans up all workers/URLs", async () => {
    const workerSrc = buildInlineTraceWorkerSource();
    expect(workerSrc).not.toContain("importScripts");
    expect(workerSrc).not.toContain("import.meta");
    expect(workerSrc).not.toContain("chunks/");
    expect(workerSrc).not.toContain("static/js/");
    // Must parse cleanly as standalone JS
    expect(() => new Function(workerSrc)).not.toThrow();

    const { width, height, rgba } = buildSyntheticInkAndNavyCanvas();
    const bounds = { x: 10, y: 20, width: 320, height: 220 };
    const makeReq = (id: string) => ({
      requestId: id,
      panelId: "panel-blob",
      readingOrder: 0,
      bounds,
      polygon: [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
        { x: bounds.x, y: bounds.y + bounds.height },
      ],
      width,
      height,
      rgba: rgba.buffer.slice(0) as ArrayBuffer,
      bubbleIds: [],
    });

    // Simulate a browser environment with Blob URLs and an in-memory Worker executing workerSrc
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origWorker = (globalThis as Record<string, unknown>).Worker;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const spawnedWorkerUrls: Array<string | URL> = [];
    let terminatedCount = 0;

    class MockBlobWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      private readonly shouldFail: boolean;
      private readonly selfScope: {
        onmessage: ((ev: { data: unknown }) => void) | null;
        postMessage: (data: unknown) => void;
      };

      constructor(url: string | URL) {
        spawnedWorkerUrls.push(url);
        this.shouldFail = !String(url).startsWith("blob:");
        this.selfScope = {
          onmessage: null,
          postMessage: (data: unknown) => {
            queueMicrotask(() => {
              this.onmessage?.({ data } as MessageEvent);
            });
          },
        };
        if (!this.shouldFail) {
          const runner = new Function("self", workerSrc);
          runner(this.selfScope);
        }
      }

      postMessage(data: unknown): void {
        if (this.shouldFail) {
          queueMicrotask(() => {
            this.onerror?.({} as Event);
          });
          return;
        }
        queueMicrotask(() => {
          this.selfScope.onmessage?.({ data });
        });
      }

      terminate(): void {
        terminatedCount++;
      }
    }

    try {
      (globalThis as Record<string, unknown>).window = globalThis;
      (globalThis as Record<string, unknown>).Worker = MockBlobWorker;
      URL.createObjectURL = () => {
        const u = `blob:fumetto-test-${createdUrls.length + 1}`;
        createdUrls.push(u);
        return u;
      };
      URL.revokeObjectURL = (u: string) => {
        revokedUrls.push(u);
      };

      // 1. Default embed/standalone mode uses a blob: URL (zero HTTP requests / 404s)
      const blobClient = new TraceWorkerClient({ maxWorkers: 2 });
      expect(blobClient.activeMode).toBe("blob");

      const planFromBlob = await blobClient.tracePanel(makeReq("req-blob"));
      const referencePlan = tracePanelRgba(makeReq("req-ref"));

      expect(spawnedWorkerUrls.length).toBe(1);
      expect(String(spawnedWorkerUrls[0]).startsWith("blob:")).toBe(true);
      expect(planFromBlob.inkStrokes.length).toBe(referencePlan.inkStrokes.length);
      expect(planFromBlob.inkStrokes.length).toBeGreaterThanOrEqual(2);
      expect(planFromBlob.colorStrokes.length).toBe(referencePlan.colorStrokes.length);

      blobClient.dispose();
      expect(terminatedCount).toBe(1);
      expect(revokedUrls).toEqual(createdUrls);

      // 2. Failing explicit workerUrl cleanly recovers via Blob Worker without throwing
      const fallbackClient = new TraceWorkerClient({
        workerUrl: "https://example.invalid/404-worker.js",
      });
      expect(fallbackClient.activeMode).toBe("explicit");
      const recoveredPlan = await fallbackClient.tracePanel(makeReq("req-recover"));
      expect(fallbackClient.activeMode).toBe("blob");
      expect(recoveredPlan.inkStrokes.length).toBe(referencePlan.inkStrokes.length);
      fallbackClient.dispose();

      // 3. Shared client can be cleanly disposed via disposeSharedTraceWorkerClient
      const sharedPlan = await tracePanelInWorker(makeReq("req-shared"));
      expect(sharedPlan.inkStrokes.length).toBeGreaterThanOrEqual(2);
      const beforeDisposeTerminated = terminatedCount;
      disposeSharedTraceWorkerClient();
      expect(terminatedCount).toBeGreaterThan(beforeDisposeTerminated);
    } finally {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).Worker = origWorker;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      disposeSharedTraceWorkerClient();
    }
  });

  it("[P1] downscales 1024px+ inputs cleanly in tracePanelRgba & extractCenterlineStrokes while mapping coordinates into bounds", () => {
    const bigSize = 1024;
    const rgba = createRgbaCanvas(bigSize, bigSize, WHITE);
    strokeRect(rgba, bigSize, bigSize, 120, 140, 760, 680, 10, BLACK_INK);
    fillCircle(rgba, bigSize, bigSize, 512, 480, 140, SKY_BLUE);
    strokeCircle(rgba, bigSize, bigSize, 512, 480, 140, 8, BLACK_INK);

    // Direct downscaleRgba verification
    const scaled = downscaleRgba(rgba, bigSize, bigSize, DEFAULT_MAX_TRACE_SIDE);
    expect(scaled.scaled).toBe(true);
    expect(scaled.width).toBe(DEFAULT_MAX_TRACE_SIDE);
    expect(scaled.height).toBe(DEFAULT_MAX_TRACE_SIDE);

    const bounds = { x: 40, y: 50, width: 400, height: 300 };
    const plan = tracePanelRgba({
      requestId: "req-1024",
      panelId: "panel-1024",
      readingOrder: 0,
      bounds,
      polygon: [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
        { x: bounds.x, y: bounds.y + bounds.height },
      ],
      width: bigSize,
      height: bigSize,
      rgba: rgba.buffer.slice(0) as ArrayBuffer,
      bubbleIds: [],
    });

    expect(plan.inkStrokes.length).toBeGreaterThanOrEqual(2);
    for (const stroke of plan.inkStrokes) {
      for (const seg of stroke.segments) {
        for (const pt of [seg.p0, seg.c1, seg.c2, seg.p3]) {
          expect(Number.isFinite(pt.x)).toBe(true);
          expect(Number.isFinite(pt.y)).toBe(true);
          expect(pt.x).toBeGreaterThanOrEqual(bounds.x - 1e-3);
          expect(pt.x).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-3);
          expect(pt.y).toBeGreaterThanOrEqual(bounds.y - 1e-3);
          expect(pt.y).toBeLessThanOrEqual(bounds.y + bounds.height + 1e-3);
        }
      }
    }

    const directStrokes = extractCenterlineStrokes(
      rgba,
      bigSize,
      bigSize,
      "panel-direct-1024",
      bounds,
      { maxAnalysisSide: 384 },
    );
    expect(directStrokes.length).toBeGreaterThanOrEqual(2);
  });

  it("[P1/P2/P3] coloring filter guards against 0x0 cache poisoning, extracts SVG viewBox sizes, checks cross-origin URLs, and outlines white shapes on transparent PNGs", () => {
    // 1. SVG viewBox extraction for viewBox-only & %-sized SVGs
    const plainSvg =
      "data:image/svg+xml," +
      encodeURIComponent('<svg viewBox="0 0 800 600"><circle cx="400" cy="300" r="100"/></svg>');
    expect(extractSvgViewBoxSize(plainSvg)).toEqual({ width: 800, height: 600 });

    const pctSvg =
      "data:image/svg+xml;base64," +
      btoa('<svg width="100%" height="100%" viewBox="0 0 1200 900"><rect width="1200" height="900"/></svg>');
    expect(extractSvgViewBoxSize(pctSvg)).toEqual({ width: 1200, height: 900 });

    expect(extractSvgViewBoxSize("https://example.com/photo.png")).toBeNull();

    // 2. Same-origin vs cross-origin detection
    const origWindow = (globalThis as Record<string, unknown>).window;
    try {
      (globalThis as Record<string, unknown>).window = {
        location: {
          href: "https://sciobot.cz/cs/comics/123",
          origin: "https://sciobot.cz",
        },
      };
      expect(isCrossOriginUrl("data:image/png;base64,AAA")).toBe(false);
      expect(isCrossOriginUrl("blob:https://sciobot.cz/abc")).toBe(false);
      expect(isCrossOriginUrl("/api/media/panel-1.png")).toBe(false);
      expect(isCrossOriginUrl("https://sciobot.cz/api/media/panel-1.png")).toBe(false);
      expect(isCrossOriginUrl("https://cdn.other-domain.example/img.png")).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).window = origWindow;
    }

    // 3. Cache poisoning guard for unloaded 0x0 sources
    clearColoringFilterCache();
    const origDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        createElement: () => {
          const fakeCanvas = {
            width: 0,
            height: 0,
            getContext: () => ({
              imageSmoothingEnabled: true,
              imageSmoothingQuality: "high",
              drawImage: () => {},
              getImageData: (_x: number, _y: number, w: number, h: number) => ({
                data: new Uint8ClampedArray(w * h * 4).fill(255),
              }),
              putImageData: () => {},
            }),
          };
          return fakeCanvas;
        },
      };

      const zeroSizedSource = { width: 0, height: 0 } as unknown as HTMLCanvasElement;
      expect(() =>
        renderColoringCanvas(zeroSizedSource, { cacheKey: "poison-key" }),
      ).toThrow(/zero-sized/i);

      // Subsequent valid source with the same cacheKey must NOT get a poisoned 1x1 canvas
      const validSource = { width: 200, height: 150 } as unknown as HTMLCanvasElement;
      const rendered = renderColoringCanvas(validSource, { cacheKey: "poison-key" });
      expect(rendered.width).toBe(200);
      expect(rendered.height).toBe(150);
    } finally {
      (globalThis as Record<string, unknown>).document = origDoc;
      clearColoringFilterCache();
    }

    // 4. Solid-white opaque shape on transparent background produces crisp outline in Coloring Mode
    const w = 120;
    const h = 120;
    const transparentRgba = createRgbaCanvas(w, h, [0, 0, 0, 0]);
    fillCircle(transparentRgba, w, h, 60, 60, 32, WHITE);

    const xdog = computeXDoG(transparentRgba, w, h);
    let edgeInkHits = 0;
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const ex = 60 + Math.cos(a) * 31;
      const ey = 60 + Math.sin(a) * 31;
      if (hasInkNear(xdog.inkMask, w, h, ex, ey, 2)) {
        edgeInkHits++;
      }
    }
    expect(edgeInkHits).toBeGreaterThanOrEqual(32);

    const colored = renderColoringLineArt(transparentRgba, w, h);
    // Transparent corner stays transparent
    expect(colored[3]).toBe(0);
    // White circle interior stays clean white paper
    const centerP = (60 * w + 60) * 4;
    expect(colored[centerP]).toBeGreaterThanOrEqual(248);
    expect(colored[centerP + 3]).toBe(255);
  });

  it("SOTA inker primitives: bilateralFilter suppresses flat noise while preserving sharp edges, and computeStructureTensor extracts accurate tangent/normal flow", () => {
    // 1. Bilateral pre-filter: flatten ±0.03 flat-region noise while keeping a 0.65 step edge razor sharp
    const bw = 64;
    const bh = 64;
    const noisy = new Float32Array(bw * bh);
    let seed = 1337;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff - 0.5;
    };
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const base = x < 32 ? 0.2 : 0.85;
        noisy[y * bw + x] = Math.max(0, Math.min(1, base + nextRand() * 0.06));
      }
    }

    const denoised = bilateralFilter(noisy, bw, bh, 2, 1.6, 0.08);
    let varBefore = 0;
    let varAfter = 0;
    let samples = 0;
    for (let y = 6; y < bh - 6; y++) {
      for (let x = 6; x < 24; x++) {
        varBefore += (noisy[y * bw + x] - 0.2) ** 2;
        varAfter += (denoised[y * bw + x] - 0.2) ** 2;
        samples++;
      }
    }
    const stdBefore = Math.sqrt(varBefore / samples);
    const stdAfter = Math.sqrt(varAfter / samples);
    expect(stdAfter).toBeLessThan(stdBefore * 0.4);
    // Step edge jump across x=31 -> x=32 remains sharp (no Gaussian blurring across boundary)
    const edgeJump = denoised[32 * bw + 32] - denoised[32 * bw + 31];
    expect(edgeJump).toBeGreaterThan(0.55);

    // 2. Structure tensor along a 45° diagonal ink line
    const tw = 64;
    const th = 64;
    const diag = new Float32Array(tw * th).fill(1);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        if (Math.abs(y - x) <= 1.5) {
          diag[y * tw + x] = 0.05;
        }
      }
    }
    const st = computeStructureTensor(diag, tw, th, 1.6);
    const mid = 32 * tw + 32;
    expect(Math.hypot(st.tx[mid], st.ty[mid])).toBeCloseTo(1, 3);
    expect(Math.hypot(st.nx[mid], st.ny[mid])).toBeCloseTo(1, 3);
    // Tangent and normal must be orthogonal
    expect(Math.abs(st.tx[mid] * st.nx[mid] + st.ty[mid] * st.ny[mid])).toBeLessThan(1e-4);
    // Along y = x, tangent is ±(1/√2, 1/√2) and coherence is near 1
    expect(Math.abs(st.tx[mid])).toBeCloseTo(Math.SQRT1_2, 2);
    expect(Math.abs(st.ty[mid])).toBeCloseTo(Math.SQRT1_2, 2);
    expect(st.coherence[mid]).toBeGreaterThan(0.9);
  });

  it("produces smooth 256-level anti-aliased gray transitions along diagonal ink edges, pure white (>=250) flat interiors, and supports both coloring and comic-halftone styles", () => {
    const width = 260;
    const height = 200;
    const rgba = createRgbaCanvas(width, height, SKY_BLUE);

    // Colorful scene with flat regions, diagonal ink stroke, circular contour, and dark navy shadow
    fillRect(rgba, width, height, 0, 110, width, 90, MEADOW_GREEN);
    fillRect(rgba, width, height, 24, 126, 110, 56, DARK_NAVY);
    fillCircle(rgba, width, height, 195, 62, 34, CRIMSON_RED);
    strokeCircle(rgba, width, height, 195, 62, 34, 3, BLACK_INK);

    // Draw a crisp diagonal black ink line from (24, 20) -> (144, 104)
    for (let y = 16; y <= 108; y++) {
      for (let x = 20; x <= 148; x++) {
        const dist = Math.abs((y - 20) - 0.7 * (x - 24)) / Math.hypot(1, 0.7);
        if (dist <= 1.5) {
          setPixel(rgba, width, height, x, y, BLACK_INK);
        }
      }
    }

    const flow = computeFlowXDoG(rgba, width, height);
    expect(flow.width).toBe(width);
    expect(flow.height).toBe(height);

    // 1. Clean "coloring" style (default Franco-Belgian AA coloring book line art)
    const coloringOut = renderColoringLineArt(rgba, width, height, { style: "coloring" });

    // Verify anti-aliased intermediate gray values along the diagonal ink edge (NOT binary 0/255!)
    let diagonalCorePixels = 0;
    let diagonalAaPixels = 0;
    const uniqueDiagGrays = new Set<number>();
    for (let y = 26; y <= 98; y++) {
      for (let x = 32; x <= 136; x++) {
        const dist = Math.abs((y - 20) - 0.7 * (x - 24)) / Math.hypot(1, 0.7);
        if (dist <= 4.5) {
          const v = coloringOut[(y * width + x) * 4];
          if (v <= 40) {
            diagonalCorePixels++;
          } else if (v >= 45 && v <= 235) {
            diagonalAaPixels++;
            uniqueDiagGrays.add(v);
          }
        }
      }
    }
    expect(diagonalCorePixels).toBeGreaterThan(100);
    expect(diagonalAaPixels).toBeGreaterThan(150);
    expect(uniqueDiagGrays.size).toBeGreaterThanOrEqual(8);

    // Also verify smooth continuous 256-level AA around the curved circle perimeter (all diagonal angles)
    let circleAaPixels = 0;
    const uniqueCircleGrays = new Set<number>();
    for (let y = 22; y <= 102; y++) {
      for (let x = 155; x <= 235; x++) {
        const dc = Math.hypot(x - 195, y - 62);
        if (dc >= 29 && dc <= 39) {
          const v = coloringOut[(y * width + x) * 4];
          if (v >= 45 && v <= 235) {
            circleAaPixels++;
            uniqueCircleGrays.add(v);
          }
        }
      }
    }
    expect(circleAaPixels).toBeGreaterThan(120);
    expect(uniqueCircleGrays.size).toBeGreaterThanOrEqual(25);

    // Verify pure white interiors (>= 250) across ALL flat color regions in "coloring" mode
    const checkFlatPatchPureWhite = (
      buf: Uint8ClampedArray,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
    ) => {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const p = (y * width + x) * 4;
          expect(buf[p]).toBeGreaterThanOrEqual(250);
          expect(buf[p + 1]).toBeGreaterThanOrEqual(250);
          expect(buf[p + 2]).toBeGreaterThanOrEqual(250);
        }
      }
    };
    checkFlatPatchPureWhite(coloringOut, 95, 16, 145, 42); // sky blue flat region
    checkFlatPatchPureWhite(coloringOut, 182, 50, 208, 74); // crimson sun interior
    checkFlatPatchPureWhite(coloringOut, 44, 142, 114, 166); // dark navy interior
    checkFlatPatchPureWhite(coloringOut, 165, 136, 235, 180); // meadow green interior

    // 2. Classic "comic-halftone" style (AA comic ink + 45° Ben-Day dot screen in mid-dark shadows)
    const halftoneOut = renderColoringLineArt(rgba, width, height, { style: "comic-halftone" });

    // Bright sky region stays pure white (>= 250) even in comic-halftone mode
    checkFlatPatchPureWhite(halftoneOut, 95, 16, 145, 42);

    // Mid-dark navy shadow block exhibits a clean Ben-Day halftone dot pattern (mix of dots + white gaps)
    let halftoneDarkDots = 0;
    let halftoneWhiteGaps = 0;
    for (let y = 140; y <= 168; y++) {
      for (let x = 42; x <= 116; x++) {
        const v = halftoneOut[(y * width + x) * 4];
        if (v < 165) halftoneDarkDots++;
        else if (v >= 245) halftoneWhiteGaps++;
      }
    }
    const totalShadowSample = (168 - 140 + 1) * (116 - 42 + 1);
    expect(halftoneDarkDots).toBeGreaterThan(totalShadowSample * 0.15);
    expect(halftoneWhiteGaps).toBeGreaterThan(totalShadowSample * 0.15);

    // Diagonal ink stroke remains crisp dark AA ink in comic-halftone mode as well
    let halftoneDiagCores = 0;
    for (let y = 26; y <= 98; y++) {
      for (let x = 32; x <= 136; x++) {
        const dist = Math.abs((y - 20) - 0.7 * (x - 24)) / Math.hypot(1, 0.7);
        if (dist <= 2.0 && halftoneOut[(y * width + x) * 4] <= 40) {
          halftoneDiagCores++;
        }
      }
    }
    expect(halftoneDiagCores).toBeGreaterThan(100);
  });

  it("runs the full SOTA artistic line-art pipeline in < 400ms on a 640px comic panel", () => {
    const w = 640;
    const h = 480;
    const rgba = createRgbaCanvas(w, h, SKY_BLUE);
    fillRect(rgba, w, h, 0, 260, w, 220, MEADOW_GREEN);
    fillCircle(rgba, w, h, 460, 140, 72, CRIMSON_RED);
    strokeCircle(rgba, w, h, 460, 140, 72, 4, BLACK_INK);
    strokeRect(rgba, w, h, 48, 56, 220, 150, 4, BLACK_INK);
    fillRect(rgba, w, h, 72, 310, 260, 120, DARK_NAVY);

    // Warm up JIT once on a tiny patch so timing reflects real runtime rather than cold compilation
    renderColoringLineArt(createRgbaCanvas(32, 32, WHITE), 32, 32, { style: "coloring" });

    const t0 = performance.now();
    const outColoring = renderColoringLineArt(rgba, w, h, { style: "coloring" });
    const coloringElapsedMs = performance.now() - t0;

    const t1 = performance.now();
    const outHalftone = renderColoringLineArt(rgba, w, h, { style: "comic-halftone" });
    const halftoneElapsedMs = performance.now() - t1;

    expect(outColoring.length).toBe(w * h * 4);
    expect(outHalftone.length).toBe(w * h * 4);
    expect(coloringElapsedMs).toBeLessThan(400);
    expect(halftoneElapsedMs).toBeLessThan(400);
  });

  it("Stage 1 SOTA ETF ridge tracer handles isoluminant chroma boundaries, alpha silhouettes, normal-axis widths [1.0, 4.5]px, and low jump-to-draw routing", () => {
    const w = 240;
    const h = 180;
    const bounds = { x: 0, y: 0, width: 384, height: 288 };

    // 1. Isoluminant red vs green split (same BT.601 luminance ~0.587) + crisp ink circle
    // Red (255, 118, 0) -> lum ~ 0.569; Green (0, 247, 0) -> lum ~ 0.569
    const isoRed: RgbaTuple = [255, 118, 0, 255];
    const isoGreen: RgbaTuple = [0, 247, 0, 255];
    const isoRgba = createRgbaCanvas(w, h, isoRed);
    fillRect(isoRgba, w, h, w / 2, 0, w / 2, h, isoGreen);
    strokeCircle(isoRgba, w, h, 64, 90, 34, 3, BLACK_INK);

    const defaultField = computeStage1EdgeField(isoRgba, w, h);
    const lowSensField = computeStage1EdgeField(isoRgba, w, h, { sensitivity: 0.2 });
    const highSensField = computeStage1EdgeField(isoRgba, w, h, { sensitivity: 0.85 });
    expect(highSensField.tHigh).toBeLessThan(lowSensField.tHigh);
    expect(highSensField.tLow).toBeCloseTo(highSensField.tHigh * 0.42, 4);

    // Opponent-chroma Scharr must register a strong ridge along x = w/2
    let midRidgeMax = 0;
    for (let x = w / 2 - 2; x <= w / 2 + 2; x++) {
      midRidgeMax = Math.max(midRidgeMax, defaultField.edgeStrength[90 * w + x]);
    }
    expect(midRidgeMax).toBeGreaterThan(0.18);

    const strokes = chainInkStrokesFromEdgeField(defaultField, {
      panelId: "iso-panel",
      bounds,
    });
    expect(extractInkStrokes).toBe(extractCenterlineStrokes);
    expect(tracePanelStrokes).toBe(extractInkStrokes);
    expect(strokes.length).toBeGreaterThanOrEqual(2);

    // All normal-axis ink widths must be strictly clamped to [1.0, 4.5]px
    let totalDraw = 0;
    let totalJump = 0;
    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      totalDraw += s.totalLength;
      for (const widthVal of s.widths) {
        expect(widthVal).toBeGreaterThanOrEqual(1.0);
        expect(widthVal).toBeLessThanOrEqual(4.5);
      }
      if (i > 0) {
        const prev = strokes[i - 1];
        const pe = prev.segments[prev.segments.length - 1].p3;
        const cs = s.segments[0].p0;
        totalJump += Math.hypot(cs.x - pe.x, cs.y - pe.y);
      }
    }
    expect(totalJump / Math.max(1, totalDraw)).toBeLessThan(0.8);

    // 2. White shape on transparent PNG yields clean alpha-silhouette strokes
    const transRgba = createRgbaCanvas(160, 160, [0, 0, 0, 0]);
    fillCircle(transRgba, 160, 160, 80, 80, 44, WHITE);
    const alphaStrokes = extractInkStrokes(transRgba, 160, 160, "alpha-panel", {
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    expect(alphaStrokes.length).toBeGreaterThanOrEqual(1);
    expect(alphaStrokes[0].totalLength).toBeGreaterThan(40);
  });

  it("Stage 2 SOTA 3-pass painterly reveal skips pure B&W line art, orders bg-to-fg across 3 passes, handles solid panels, and provides 12-stroke CORS fallback", async () => {
    const bounds = { x: 10, y: 20, width: 320, height: 240 };

    // 1. Pure B&W line drawing (black outlines on white paper) -> returns []
    const bwW = 200;
    const bwH = 160;
    const bwRgba = createRgbaCanvas(bwW, bwH, WHITE);
    strokeRect(bwRgba, bwW, bwH, 20, 20, 70, 60, 2, BLACK_INK);
    strokeCircle(bwRgba, bwW, bwH, 140, 80, 32, 2, BLACK_INK);
    const bwPlan = tracePanelRgba({
      requestId: "req-bw",
      panelId: "panel-bw",
      readingOrder: 0,
      bounds,
      polygon: [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
        { x: bounds.x, y: bounds.y + bounds.height },
      ],
      width: bwW,
      height: bwH,
      rgba: bwRgba.buffer.slice(0) as ArrayBuffer,
      bubbleIds: [],
    });
    expect(bwPlan.inkStrokes.length).toBeGreaterThanOrEqual(2);
    expect(bwPlan.colorStrokes).toEqual([]);
    expect(bwPlan.colorDurationMs).toBe(0);

    // 2. Multi-color illustrated scene -> 3 passes (0, 1, 2), bg-to-fg ordering, valid opacities
    const colW = 240;
    const colH = 180;
    const colRgba = createRgbaCanvas(colW, colH, SKY_BLUE);
    fillRect(colRgba, colW, colH, 0, 108, colW, 72, MEADOW_GREEN);
    fillCircle(colRgba, colW, colH, 120, 76, 30, CRIMSON_RED);
    strokeCircle(colRgba, colW, colH, 120, 76, 30, 3, BLACK_INK);
    fillRect(colRgba, colW, colH, 24, 124, 96, 36, DARK_NAVY);

    const colField = computeStage1EdgeField(colRgba, colW, colH);
    const washes = extractColorWashStrokes(colRgba, new Uint8Array(0), colW, colH, {
      panelId: "panel-color",
      bounds,
      stage1Field: {
        width: colField.width,
        height: colField.height,
        tx: colField.tx,
        ty: colField.ty,
        coherence: colField.coherence,
        gradientMag: colField.gradientMag,
        edgeStrength: colField.edgeStrength,
      },
    });
    expect(washes.length).toBeGreaterThanOrEqual(30);
    expect(washes.length).toBeLessThanOrEqual(125);

    // Passes must be non-decreasing (Pass 0 broad -> Pass 1 medium -> Pass 2 fine)
    let prevPass = 0;
    const seenPasses = new Set<number>();
    for (const stroke of washes) {
      const p = stroke.pass ?? 0;
      expect(p).toBeGreaterThanOrEqual(prevPass);
      prevPass = p;
      seenPasses.add(p);
      expect(stroke.points.length).toBeGreaterThanOrEqual(2);
      expect(stroke.opacity).toBeGreaterThan(0);
      expect(stroke.opacity).toBeLessThanOrEqual(1);
    }
    expect(seenPasses.has(0)).toBe(true);
    expect(seenPasses.has(1)).toBe(true);
    // Broad Pass 1 strokes must be wider than Pass 2 strokes
    const pass0Stroke = washes.find((s) => s.pass === 0)!;
    const pass1Stroke = washes.find((s) => s.pass === 1)!;
    expect(pass0Stroke.brushWidth).toBeGreaterThan(pass1Stroke.brushWidth);

    // 3. Solid uniform color panel -> 4-6 clean broad diagonal Pass 1 washes
    const solidRgba = createRgbaCanvas(120, 90, SKY_BLUE);
    const solidWashes = extractColorWashStrokes(solidRgba, new Uint8Array(0), 120, 90, {
      panelId: "panel-solid",
      bounds,
    });
    expect(solidWashes.length).toBeGreaterThanOrEqual(4);
    expect(solidWashes.length).toBeLessThanOrEqual(6);
    expect(solidWashes.every((s) => s.pass === 0)).toBe(true);

    // 4. CORS-tainted / empty RGBA fallback emits 12 procedural diagonal painterly sweeps
    const corsStrokes = createProceduralPainterlyRevealStrokes("panel-cors", bounds, 12);
    expect(corsStrokes.length).toBe(12);
    const corsPlanDirect = createCorsFallbackPlaybackPlan({
      panelId: "panel-cors",
      readingOrder: 0,
      bounds,
      polygon: [],
      bubbleIds: [],
    });
    expect(corsPlanDirect.inkStrokes).toEqual([]);
    expect(corsPlanDirect.colorStrokes.length).toBe(12);

    const inlineClient = new TraceWorkerClient({ forceInline: true });
    const corsPlanClient = await inlineClient.tracePanel({
      requestId: "req-cors",
      panelId: "panel-cors",
      readingOrder: 0,
      bounds,
      polygon: [],
      width: 0,
      height: 0,
      rgba: new ArrayBuffer(0),
      bubbleIds: [],
    });
    expect(corsPlanClient.colorStrokes.length).toBe(12);
    expect(corsPlanClient.colorDurationMs).toBeGreaterThan(0);
    inlineClient.dispose();
  });
});
