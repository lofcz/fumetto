import { describe, expect, it } from "@rstest/core";
import { areAlignmentLinePropsEqual } from "@/components/Canvas/AlignmentLine";
import { getScrollbarAxisMetrics } from "@/components/Canvas/CanvasScrollbars";
import {
  type AlignmentGuide,
  SNAP_THRESHOLD,
  type SnapBox,
  buildSnapIndex,
  clientDeltaToCanvas,
  clientToCanvasPoint,
  collectCtrlMeasures,
  getViewportRenderedScale,
  rectToSnapBox,
  resolveSnapThreshold,
  sameSnapGuides,
  segmentSnapBoxes,
  snapMovingBox,
  snapResizePoint,
} from "@/utils/fikaSnap";

const CANVAS = { width: 800, height: 1120 };

const box = (x: number, y: number, width: number, height: number): SnapBox =>
  rectToSnapBox({ x, y, width, height });

describe("fikaSnap — zoom-aware canvas pointer & scale helpers", () => {
  it("converts screen deltas into canvas deltas via clientDeltaToCanvas", () => {
    expect(clientDeltaToCanvas(20, -10, 1)).toEqual({ x: 20, y: -10 });
    expect(clientDeltaToCanvas(20, -10, 0.5)).toEqual({ x: 40, y: -20 });
    expect(clientDeltaToCanvas(25, -15, 2.5)).toEqual({ x: 10, y: -6 });
    expect(clientDeltaToCanvas(12, 6, 0)).toEqual({ x: 12, y: 6 });
  });

  it("converts client points relative to sheet origin", () => {
    expect(clientToCanvasPoint(250, 175, 150, 75, 2.5)).toEqual({
      x: 40,
      y: 40,
    });
  });

  it("derives rendered scale from sheetEl bounding rect and falls back cleanly", () => {
    expect(getViewportRenderedScale(null, 800, 1.5)).toBe(1.5);

    const mockSheet = (renderedWidth: number, offsetWidth = 800) =>
      ({
        offsetWidth,
        getBoundingClientRect: () => ({ width: renderedWidth }),
      }) as unknown as HTMLElement;

    expect(getViewportRenderedScale(mockSheet(400), 800, 1)).toBeCloseTo(0.5);
    expect(getViewportRenderedScale(mockSheet(800), 800, 0.5)).toBeCloseTo(1);
    expect(getViewportRenderedScale(mockSheet(2000), 800, 1)).toBeCloseTo(2.5);
    expect(getViewportRenderedScale(mockSheet(0), 800, 2.5)).toBe(2.5);
  });

  it("computes zoom-aware snap thresholds in canvas pixels", () => {
    expect(resolveSnapThreshold(0.5)).toBeCloseTo(SNAP_THRESHOLD / 0.5); // 16
    expect(resolveSnapThreshold(1.0)).toBeCloseTo(SNAP_THRESHOLD); // 8
    expect(resolveSnapThreshold(2.5)).toBeCloseTo(SNAP_THRESHOLD / 2.5); // 3.2
  });
});

describe("fikaSnap — zoom-aware edge snap thresholds", () => {
  // Anchor spans [200..360] (center 280); moving box is width 80 so only its
  // left edge (~200) is near any anchor line, isolating the edge threshold.
  const anchor = box(200, 260, 160, 60);
  const index = buildSnapIndex([anchor]);

  it("uses an expanded canvas threshold at zoom = 0.5 (16px canvas = 8px screen)", () => {
    // 12px away in canvas units is only 6px on screen at zoom 0.5 -> must snap.
    const within = snapMovingBox(box(212, 120, 80, 50), [anchor], {
      canvas: CANVAS,
      zoom: 0.5,
      index,
    });
    expect(within.offsetX).toBe(-12);
    expect(
      within.guides.some(
        (g) => g.type === "vertical" && g.kind === "edge" && g.axis.x === 200,
      ),
    ).toBe(true);

    // 17px away in canvas units is 8.5px on screen at zoom 0.5 -> must not snap.
    const outside = snapMovingBox(box(217, 120, 80, 50), [anchor], {
      canvas: CANVAS,
      zoom: 0.5,
      index,
    });
    expect(outside.offsetX).toBe(0);
    expect(outside.guides).toHaveLength(0);
  });

  it("uses the 8px default threshold at zoom = 1.0", () => {
    const within = snapMovingBox(box(206, 120, 80, 50), [anchor], {
      canvas: CANVAS,
      zoom: 1.0,
      index,
    });
    expect(within.offsetX).toBe(-6);

    const outside = snapMovingBox(box(209, 120, 80, 50), [anchor], {
      canvas: CANVAS,
      zoom: 1.0,
      index,
    });
    expect(outside.offsetX).toBe(0);
  });

  it("tightens the canvas threshold at zoom = 2.5 (3.2px canvas = 8px screen)", () => {
    // 3px away in canvas units is 7.5px on screen at zoom 2.5 -> must snap.
    const within = snapMovingBox(box(203, 120, 80, 50), [anchor], {
      canvas: CANVAS,
      zoom: 2.5,
      index,
    });
    expect(within.offsetX).toBe(-3);
    expect(
      within.guides.some(
        (g) => g.type === "vertical" && g.kind === "edge" && g.axis.x === 200,
      ),
    ).toBe(true);

    // 5px away in canvas units is 12.5px on screen at zoom 2.5 -> must NOT snap.
    const outside = snapMovingBox(box(205, 120, 80, 50), [anchor], {
      canvas: CANVAS,
      zoom: 2.5,
      index,
    });
    expect(outside.offsetX).toBe(0);
    expect(outside.guides).toHaveLength(0);
  });
});

describe("fikaSnap — edge, center, page-center, and equal-spacing snapping", () => {
  it("snaps to the closest target edge and emits edge guides with marks", () => {
    const otherA = box(100, 200, 80, 40);
    const otherB = box(103, 280, 80, 40);
    const result = snapMovingBox(box(102, 120, 80, 40), [otherA, otherB], {
      canvas: CANVAS,
      zoom: 1,
    });

    expect(result.offsetX).toBe(1);
    const edgeGuide = result.guides.find(
      (g) => g.type === "vertical" && g.kind === "edge",
    );
    expect(edgeGuide).toBeDefined();
    expect(edgeGuide?.axis.x).toBe(103);
    expect(edgeGuide?.marks?.length).toBeGreaterThanOrEqual(2);
  });

  it("snaps centers between bubbles/panels and emits center guides", () => {
    // Target center X = 100 + 50 = 150. Moving box width 80 -> minX 107 has center 147 (delta +3).
    const target = box(100, 260, 100, 40);
    const result = snapMovingBox(box(107, 120, 80, 40), [target], {
      canvas: CANVAS,
      zoom: 1,
    });

    expect(result.offsetX).toBe(3);
    const centerGuide = result.guides.find(
      (g) => g.type === "vertical" && g.kind === "center",
    );
    expect(centerGuide).toBeDefined();
    expect(centerGuide?.axis.x).toBe(150);
  });

  it("snaps to page center horizontally and vertically", () => {
    // Page center is (400, 560). Box 100x60 at (353, 526) has center (403, 556).
    const result = snapMovingBox(box(353, 526, 100, 60), [], {
      canvas: CANVAS,
      zoom: 1,
    });

    expect(result.offsetX).toBe(-3);
    expect(result.offsetY).toBe(4);
    expect(
      result.guides.some(
        (g) => g.type === "vertical" && g.kind === "center" && g.axis.x === 400,
      ),
    ).toBe(true);
    expect(
      result.guides.some(
        (g) => g.type === "horizontal" && g.kind === "center" && g.axis.y === 560,
      ),
    ).toBe(true);
  });

  it("snaps to equal trailing spacing and emits spacing guide with rounded pixel label", () => {
    // Two boxes in the same row with a 20px gap: [100..180] and [200..280].
    // Moving box placed at x = 303 (gap 23px -> within threshold of 20px gap at x = 300).
    const first = box(100, 200, 80, 40);
    const second = box(200, 200, 80, 40);
    const moving = box(303, 200, 80, 40);

    const result = snapMovingBox(moving, [first, second], {
      canvas: CANVAS,
      zoom: 1,
    });

    expect(result.offsetX).toBe(-3);
    const spacingGuide = result.guides.find((g) => g.kind === "spacing");
    expect(spacingGuide).toBeDefined();
    expect(spacingGuide?.type).toBe("horizontal");
    expect(spacingGuide?.label).toBe("20");
    expect(spacingGuide?.length).toBe(20);
  });

  it("snaps to centered equal spacing between two neighbors and emits dual spacing guides", () => {
    // Left [80..160], Right [320..400] -> inner width 160.
    // Moving box width 80 -> equal gaps of (160 - 80) / 2 = 40 -> target minX = 200.
    const left = box(80, 200, 80, 40);
    const right = box(320, 200, 80, 40);
    const moving = box(204, 200, 80, 40);

    const result = snapMovingBox(moving, [left, right], {
      canvas: CANVAS,
      zoom: 1,
    });

    expect(result.offsetX).toBe(-4);
    const spacingGuides = result.guides.filter((g) => g.kind === "spacing");
    expect(spacingGuides).toHaveLength(2);
    expect(spacingGuides.every((g) => g.label === "40")).toBe(true);
  });

  it("supports resize point snapping and ctrl distance measures", () => {
    const other = box(100, 200, 120, 60);
    const moving = box(100, 100, 117, 50);
    const resize = snapResizePoint(217, null, [other], {
      canvas: CANVAS,
      zoom: 1,
      moving,
      resizeWidth: true,
    });
    expect(resize.offsetX).toBe(-3);

    const measures = collectCtrlMeasures(box(100, 100, 80, 40), [other], CANVAS);
    expect(measures.some((g) => g.kind === "measure" && g.label === "60px")).toBe(
      true,
    );
  });

  it("clusters dense fields of tiny boxes while leaving large boxes intact", () => {
    const tinyBoxes: SnapBox[] = Array.from({ length: 20 }, (_, i) =>
      box(100 + i * 10, 100, 8, 8),
    );
    const largeBox = box(500, 500, 200, 120);
    const segmented = segmentSnapBoxes([...tinyBoxes, largeBox]);
    expect(segmented.length).toBe(2);
    expect(segmented).toContainEqual(largeBox);
  });
});

describe("fikaSnap — guide diffing & component pure helpers", () => {
  it("diffs alignment guides accurately via sameSnapGuides", () => {
    const base: AlignmentGuide[] = [
      {
        type: "vertical",
        kind: "edge",
        axis: { x: 200, y: 86 },
        length: 228,
        marks: [100, 140, 260, 300],
      },
      {
        type: "horizontal",
        kind: "spacing",
        axis: { x: 180, y: 220 },
        length: 20,
        label: "20",
      },
    ];
    const clone: AlignmentGuide[] = base.map((g) => ({
      ...g,
      axis: { ...g.axis },
      marks: g.marks ? [...g.marks] : undefined,
    }));

    expect(sameSnapGuides(base, clone)).toBe(true);
    expect(sameSnapGuides(base, [base[0]])).toBe(false);
    expect(
      sameSnapGuides(base, [
        { ...clone[0], axis: { x: 201, y: 86 } },
        clone[1],
      ]),
    ).toBe(false);
    expect(
      sameSnapGuides(base, [
        { ...clone[0], marks: [100, 140, 260, 301] },
        clone[1],
      ]),
    ).toBe(false);
    expect(
      sameSnapGuides(base, [clone[0], { ...clone[1], label: "24" }]),
    ).toBe(false);
  });

  it("compares AlignmentLine props cleanly via areAlignmentLinePropsEqual", () => {
    const prev = {
      type: "vertical" as const,
      kind: "edge" as const,
      axis: { x: 200, y: 86 },
      length: 200,
      canvasScale: 1.5,
      marks: [100, 200],
    };
    expect(
      areAlignmentLinePropsEqual(prev, {
        ...prev,
        axis: { x: 200, y: 86 },
        marks: [100, 200],
      }),
    ).toBe(true);
    expect(
      areAlignmentLinePropsEqual(prev, { ...prev, canvasScale: 2.0 }),
    ).toBe(false);
    expect(
      areAlignmentLinePropsEqual(prev, { ...prev, marks: [100, 205] }),
    ).toBe(false);
  });

  it("computes floating scrollbar metrics only when zoomed content overflows", () => {
    const hidden = getScrollbarAxisMetrics(1000, 100, 800);
    expect(hidden.visible).toBe(false);

    const overflow = getScrollbarAxisMetrics(600, -200, 1200);
    expect(overflow.visible).toBe(true);
    expect(overflow.scrollMax).toBe(600);
    expect(overflow.scrollOffset).toBe(200);
    expect(overflow.thumbLength).toBeGreaterThanOrEqual(24);
    expect(overflow.thumbStart).toBeGreaterThan(4);
  });
});
