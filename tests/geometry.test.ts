import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, rs } from "@rstest/core";

rs.mock("@/components/Canvas/ComicStage.module.scss", () => ({
  default: new Proxy({}, { get: (_target, prop) => String(prop) }),
}));
rs.mock("@/components/Canvas/BubbleLayer.module.scss", () => ({
  default: new Proxy({}, { get: (_target, prop) => String(prop) }),
}));
rs.mock("@/components/Editor/EditorShell.module.scss", () => ({
  default: new Proxy({}, { get: (_target, prop) => String(prop) }),
}));

import {
  clampPan,
  isEditableEventTarget,
  MIN_VISIBLE_SHEET_PX,
} from "@/components/Canvas/ComicStage";
import { TOOL_SPECS, TopBar } from "@/components/Editor/TopBar";
import { buildInkStrokeSvgPath } from "@/components/Canvas/InkLayer";
import { computeKnifeCutPreview } from "@/components/Canvas/KnifeOverlay";
import { PanelView } from "@/components/Canvas/PanelView";
import {
  clampPointToRect,
  clampSplitRatio,
  clampSplitSlant,
  clipPolygonByLine,
  collectLeafPanelIds,
  computeRatioFromPointer,
  computeSlantFromPointer,
  deleteLeafNode,
  distancePointToSegment,
  ensureCounterClockwise,
  extractGutterHandles,
  findFrameNode,
  findLeafByPanelId,
  hitTestGutterHandle,
  hitTestPanel,
  insetPolygon,
  isSelfIntersectingPolygon,
  pointInPolygon,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  polygonSignedArea,
  polygonToPointsAttr,
  polygonToSvgPath,
  rectToPolygon,
  removeLeafNode,
  resolveFrameTree,
  splitLeafNode,
  splitPolygonByLine,
  splitPolygonWithGutter,
  swapLeafPanels,
  updateLeafBleed,
  updateSplitNode,
} from "@/geometry";
import { resolveFrameTreeBounds } from "@/embed/agentic/qa";
import { getLayoutRecipe } from "@/embed/agentic/recipes";
import { getPageFormat } from "@/model/pageFormats";
import {
  buildLayoutFrameTree,
  buildLayoutTree,
  LAYOUT_PRESET_IDS,
  LAYOUT_PRESETS,
  type LayoutPresetId,
} from "@/model/presets";
import { createComicStore } from "@/store/comicStore";
import { createUiStore } from "@/store/uiStore";
import type {
  ComicPanel,
  ComicStyleOptions,
  FrameLeafNode,
  FrameNode,
  Point2D,
  Rect2D,
} from "@/types/comic";

const PAGE_RECT: Rect2D = { x: 0, y: 0, width: 800, height: 1000 };

function makeRootLeaf(id = "leaf-1", panelId = "panel-1"): FrameLeafNode {
  return { kind: "leaf", id, panelId };
}

describe("geometry: polygon clipping, insetting & primitives", () => {
  it("computes rectangle polygon, area, orientation, bounds, centroid, and SVG output", () => {
    const rect: Rect2D = { x: 20, y: 40, width: 200, height: 100 };
    const poly = rectToPolygon(rect);

    expect(poly).toHaveLength(4);
    expect(polygonArea(poly)).toBeCloseTo(20_000, 6);
    expect(polygonSignedArea(poly)).toBeCloseTo(20_000, 6);

    const reversed = [...poly].reverse();
    expect(polygonSignedArea(reversed)).toBeCloseTo(-20_000, 6);
    const ccw = ensureCounterClockwise(reversed);
    expect(polygonSignedArea(ccw)).toBeGreaterThan(0);

    expect(polygonBounds(poly)).toEqual(rect);
    expect(polygonCentroid(poly)).toEqual({ x: 120, y: 90 });

    const svgPath = polygonToSvgPath(poly);
    expect(svgPath).toBe("M 20 40 L 220 40 L 220 140 L 20 140 Z");
    expect(polygonToPointsAttr(poly)).toBe("20,40 220,40 220,140 20,140");
  });

  it("handles point-in-polygon (interior, boundary, exterior), segment distance, and clamping", () => {
    const poly = rectToPolygon({ x: 10, y: 10, width: 100, height: 80 });

    expect(pointInPolygon({ x: 60, y: 50 }, poly)).toBe(true);
    expect(pointInPolygon({ x: 10, y: 50 }, poly)).toBe(true);
    expect(pointInPolygon({ x: 110, y: 90 }, poly)).toBe(true);
    expect(pointInPolygon({ x: 5, y: 50 }, poly)).toBe(false);
    expect(pointInPolygon({ x: 120, y: 50 }, poly)).toBe(false);

    expect(
      distancePointToSegment({ x: 50, y: 20 }, { x: 0, y: 0 }, { x: 100, y: 0 }),
    ).toBeCloseTo(20, 6);
    expect(
      distancePointToSegment({ x: 130, y: 40 }, { x: 0, y: 0 }, { x: 100, y: 0 }),
    ).toBeCloseTo(50, 6);

    expect(clampPointToRect({ x: -10, y: 250 }, { x: 0, y: 0, width: 100, height: 200 })).toEqual({
      x: 0,
      y: 200,
    });
  });

  it("clips and splits polygons cleanly across orthogonal and diagonal lines", () => {
    const square = rectToPolygon({ x: 0, y: 0, width: 100, height: 100 });
    const horizontalLine = { a: { x: 0, y: 40 }, b: { x: 100, y: 40 } };

    const split = splitPolygonByLine(square, horizontalLine);
    expect(polygonArea(split.negative)).toBeCloseTo(4000, 4);
    expect(polygonArea(split.positive)).toBeCloseTo(6000, 4);
    expect(polygonArea(split.negative) + polygonArea(split.positive)).toBeCloseTo(
      polygonArea(square),
      4,
    );

    const diagonalTopLeftToBottomRight = { a: { x: 0, y: 0 }, b: { x: 100, y: 100 } };
    const diagSplit = splitPolygonByLine(square, diagonalTopLeftToBottomRight);
    expect(diagSplit.positive).toHaveLength(3);
    expect(diagSplit.negative).toHaveLength(3);
    expect(polygonArea(diagSplit.positive)).toBeCloseTo(5000, 4);
    expect(polygonArea(diagSplit.negative)).toBeCloseTo(5000, 4);

    // Two-point overload matches Line2D overload
    const clipped = clipPolygonByLine(
      square,
      { x: 30, y: 0 },
      { x: 30, y: 100 },
      "positive",
    );
    expect(polygonArea(clipped)).toBeCloseTo(3000, 4);
  });

  it("insets and outsets convex polygons accurately and degrades safely on extreme/non-convex shapes", () => {
    const rect = rectToPolygon({ x: 0, y: 0, width: 200, height: 100 });

    const inset10 = insetPolygon(rect, 10);
    const insetBounds = polygonBounds(inset10);
    expect(insetBounds.x).toBeCloseTo(10, 4);
    expect(insetBounds.y).toBeCloseTo(10, 4);
    expect(insetBounds.width).toBeCloseTo(180, 4);
    expect(insetBounds.height).toBeCloseTo(80, 4);
    expect(polygonArea(inset10)).toBeCloseTo(14_400, 3);

    const outset10 = insetPolygon(rect, -10);
    const outsetBounds = polygonBounds(outset10);
    expect(outsetBounds.x).toBeCloseTo(-10, 4);
    expect(outsetBounds.y).toBeCloseTo(-10, 4);
    expect(outsetBounds.width).toBeCloseTo(220, 4);
    expect(outsetBounds.height).toBeCloseTo(120, 4);
    expect(polygonArea(outset10)).toBeGreaterThan(polygonArea(rect));

    // Extreme inset that exceeds half-height must still return a valid non-empty positive-area polygon
    const extremeInset = insetPolygon(rect, 500);
    expect(extremeInset.length).toBeGreaterThanOrEqual(3);
    expect(polygonArea(extremeInset)).toBeGreaterThan(0);

    // Non-convex L-shaped polygon inset stays valid and smaller
    const lShape: Point2D[] = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 80 },
      { x: 80, y: 80 },
      { x: 80, y: 200 },
      { x: 0, y: 200 },
    ];
    const insetL = insetPolygon(lShape, 10);
    expect(insetL.length).toBeGreaterThanOrEqual(3);
    expect(polygonArea(insetL)).toBeGreaterThan(0);
    expect(polygonArea(insetL)).toBeLessThan(polygonArea(lShape));
  });
});

describe("geometry: BSP split trees, gutters & slanted splits", () => {
  it("resolves single leaf and nested splits with exact margins and gutter widths", () => {
    const single = makeRootLeaf("leaf-a", "p1");
    const singleResolved = resolveFrameTree(single, {
      pageRect: PAGE_RECT,
      margin: 40,
      gutter: 20,
    });
    expect(singleResolved).toHaveLength(1);
    expect(singleResolved[0].panelId).toBe("p1");
    expect(singleResolved[0].bounds).toEqual({
      x: 40,
      y: 40,
      width: 720,
      height: 920,
    });

    // Split vertically 50/50 with gutter 20 -> content width 720 -> two panels of width 350 separated by 20px
    const splitV = splitLeafNode(single, "p1", {
      direction: "vertical",
      ratio: 0.5,
      newPanelId: "p2",
      newSplitId: "split-v",
    });
    // Original tree remains untouched (immutable)
    expect(single.kind).toBe("leaf");
    expect(splitV.kind).toBe("split");

    const resolvedV = resolveFrameTree(splitV, {
      pageRect: PAGE_RECT,
      margin: 40,
      gutter: 20,
    });
    expect(resolvedV).toHaveLength(2);
    const [left, right] = resolvedV;
    expect(left.panelId).toBe("p1");
    expect(right.panelId).toBe("p2");
    expect(left.bounds.width).toBeCloseTo(350, 4);
    expect(right.bounds.width).toBeCloseTo(350, 4);
    expect(right.bounds.x - (left.bounds.x + left.bounds.width)).toBeCloseTo(20, 4);

    // Per-split gutter override takes precedence over page default gutter
    const customGutterTree = updateSplitNode(splitV, "split-v", { gutter: 40 });
    const resolvedCustom = resolveFrameTree(customGutterTree, {
      pageRect: PAGE_RECT,
      margin: 40,
      gutter: 20,
    });
    expect(
      resolvedCustom[1].bounds.x -
        (resolvedCustom[0].bounds.x + resolvedCustom[0].bounds.width),
    ).toBeCloseTo(40, 4);
  });

  it("supports slanted horizontal and vertical splits with exact perpendicular gutters", () => {
    const contentPoly = rectToPolygon({ x: 0, y: 0, width: 600, height: 800 });

    const slantedH = splitPolygonWithGutter(contentPoly, "horizontal", 0.5, 0.16, 20);
    expect(slantedH.first).toHaveLength(4);
    expect(slantedH.second).toHaveLength(4);
    expect(slantedH.effectiveSlant).toBeCloseTo(0.16, 6);
    expect(slantedH.effectiveGutter).toBeCloseTo(20, 6);
    // Slanted cut produces trapezoidal panels whose top-bottom edges are not horizontal
    const firstYValues = slantedH.first.map((p) => p.y);
    const uniqueBottomY = new Set(firstYValues.filter((y) => y > 100).map((y) => Math.round(y)));
    expect(uniqueBottomY.size).toBe(2);

    // Perpendicular distance from the infinite centerline to every cut-side vertex is strictly half-gutter (10px)
    const { start, end } = slantedH.centerline;
    const lineLen = Math.hypot(end.x - start.x, end.y - start.y);
    const perpDistToCenterline = (p: Point2D): number =>
      Math.abs((end.x - start.x) * (p.y - start.y) - (end.y - start.y) * (p.x - start.x)) /
      lineLen;
    const cutVerticesFirst = slantedH.first.filter((p) => p.y > 10);
    const cutVerticesSecond = slantedH.second.filter((p) => p.y < 790);
    expect(cutVerticesFirst).toHaveLength(2);
    expect(cutVerticesSecond).toHaveLength(2);
    for (const v of [...cutVerticesFirst, ...cutVerticesSecond]) {
      expect(perpDistToCenterline(v)).toBeCloseTo(10, 4);
    }

    // Slanted vertical split preserves positive areas and clamps extreme ratio/slant safely
    expect(clampSplitRatio(-5)).toBe(0.1);
    expect(clampSplitRatio(5)).toBe(0.9);
    expect(clampSplitSlant(-2)).toBe(-0.25);
    expect(clampSplitSlant(2)).toBe(0.25);

    const slantedV = splitPolygonWithGutter(contentPoly, "vertical", 0.45, -0.2, 16);
    expect(polygonArea(slantedV.first)).toBeGreaterThan(1000);
    expect(polygonArea(slantedV.second)).toBeGreaterThan(1000);

    // Huge gutter on a small polygon shrinks gracefully instead of degenerating children
    const tinyRect = rectToPolygon({ x: 0, y: 0, width: 40, height: 40 });
    const shrunkStraight = splitPolygonWithGutter(tinyRect, "vertical", 0.5, 0, 100);
    expect(shrunkStraight.effectiveGutter).toBeLessThan(40);
    expect(polygonArea(shrunkStraight.first)).toBeGreaterThan(0);
    expect(polygonArea(shrunkStraight.second)).toBeGreaterThan(0);

    const shrunkSlanted = splitPolygonWithGutter(tinyRect, "vertical", 0.5, 0.1, 100);
    expect(shrunkSlanted.effectiveGutter).toBeLessThan(100);
    expect(polygonArea(shrunkSlanted.first)).toBeGreaterThan(0);
    expect(polygonArea(shrunkSlanted.second)).toBeGreaterThan(0);
  });

  it("extracts gutter handles, hit-tests them, and converts pointer drags to ratio and slant", () => {
    const root = splitLeafNode(
      splitLeafNode(makeRootLeaf("l1", "p1"), "p1", {
        direction: "horizontal",
        ratio: 0.5,
        newPanelId: "p2",
        newSplitId: "split-row",
      }),
      "p1",
      {
        direction: "vertical",
        ratio: 0.5,
        newPanelId: "p3",
        newSplitId: "split-top-col",
      },
    );

    const handles = extractGutterHandles(root, {
      pageRect: PAGE_RECT,
      margin: 50,
      gutter: 20,
    });
    expect(handles).toHaveLength(2);

    const rowHandle = handles.find((h) => h.splitId === "split-row")!;
    expect(rowHandle).toBeDefined();
    expect(rowHandle.direction).toBe("horizontal");
    expect(rowHandle.midpoint.y).toBeCloseTo(500, 2);

    // Hit test right on the horizontal gutter centerline
    const hit = hitTestGutterHandle({ x: 400, y: 502 }, handles);
    expect(hit?.splitId).toBe("split-row");
    expect(hitTestGutterHandle({ x: 100, y: 100 }, handles, 6)).toBeNull();

    // Pointer drag updates ratio and slant within clamped bounds
    const newRatio = computeRatioFromPointer(rowHandle, { x: 400, y: 680 });
    expect(newRatio).toBeCloseTo((680 - 50) / 900, 4);

    const newSlant = computeSlantFromPointer(rowHandle, "end", { x: 750, y: 590 });
    expect(newSlant).toBeCloseTo(0.2, 4);
  });

  it("enforces deterministic Western/European LTR reading order across layouts", () => {
    // 2x2 grid constructed deliberately in mixed tree order still sorts top-left -> top-right -> bottom-left -> bottom-right
    const grid2x2: FrameNode = {
      kind: "split",
      id: "root",
      direction: "horizontal",
      ratio: 0.5,
      first: {
        kind: "split",
        id: "top",
        direction: "vertical",
        ratio: 0.5,
        first: { kind: "leaf", id: "l-tl", panelId: "top-left" },
        second: { kind: "leaf", id: "l-tr", panelId: "top-right" },
      },
      second: {
        kind: "split",
        id: "bottom",
        direction: "vertical",
        ratio: 0.5,
        first: { kind: "leaf", id: "l-bl", panelId: "bottom-left" },
        second: { kind: "leaf", id: "l-br", panelId: "bottom-right" },
      },
    };

    const resolved = resolveFrameTree(grid2x2, 800, 1000, 30, 16);
    expect(resolved.map((p) => p.panelId)).toEqual([
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
    ]);
    expect(resolved.map((p) => p.readingOrder)).toEqual([0, 1, 2, 3]);

    // Column-first split (left column has 2 stacked panels, right column has 2 stacked panels)
    // LTR reading order MUST still go row-by-row left-to-right (TL, TR, BL, BR)!
    const columnFirstTree: FrameNode = {
      kind: "split",
      id: "root-v",
      direction: "vertical",
      ratio: 0.5,
      first: {
        kind: "split",
        id: "left-col",
        direction: "horizontal",
        ratio: 0.5,
        first: { kind: "leaf", id: "c-tl", panelId: "TL" },
        second: { kind: "leaf", id: "c-bl", panelId: "BL" },
      },
      second: {
        kind: "split",
        id: "right-col",
        direction: "horizontal",
        ratio: 0.5,
        first: { kind: "leaf", id: "c-tr", panelId: "TR" },
        second: { kind: "leaf", id: "c-br", panelId: "BR" },
      },
    };

    const ltrResolved = resolveFrameTree(columnFirstTree, {
      pageRect: PAGE_RECT,
      margin: 28,
      gutter: 14,
      sortReadingOrder: true,
    });
    expect(ltrResolved.map((p) => p.panelId)).toEqual(["TL", "TR", "BL", "BR"]);

    const rawTreeOrder = resolveFrameTree(columnFirstTree, {
      pageRect: PAGE_RECT,
      margin: 28,
      gutter: 14,
      sortReadingOrder: false,
    });
    expect(rawTreeOrder.map((p) => p.panelId)).toEqual(["TL", "BL", "TR", "BR"]);

    // Verify all 10 built-in layout presets resolve cleanly in strictly non-overlapping positive-area LTR order
    for (const presetId of LAYOUT_PRESET_IDS) {
      const { frameTree, panels } = buildLayoutTree(presetId);
      const geoms = resolveFrameTree(frameTree, 794, 1123, 28, 14);
      expect(geoms.length).toBe(Object.keys(panels).length);
      expect(geoms.map((g) => g.readingOrder)).toEqual(geoms.map((_, idx) => idx));
      for (const geom of geoms) {
        expect(polygonArea(geom.polygon)).toBeGreaterThan(100);
        // Centroid hit-tests back to its own panel
        const c = polygonCentroid(geom.polygon);
        expect(hitTestPanel(c, geoms)?.panelId).toBe(geom.panelId);
      }
    }
  });

  it("supports bleed extension, panel swapping, tree lookups, and leaf deletion with sibling promotion", () => {
    const t1 = splitLeafNode(makeRootLeaf("leaf-1", "p1"), "p1", {
      direction: "horizontal",
      ratio: 0.4,
      newPanelId: "p2",
      newSplitId: "split-root",
      newLeafId: "leaf-2",
    });
    const t2 = splitLeafNode(t1, "p2", {
      direction: "vertical",
      ratio: 0.5,
      newPanelId: "p3",
      newSplitId: "split-bottom",
      newLeafId: "leaf-3",
    });

    expect(collectLeafPanelIds(t2)).toEqual(["p1", "p2", "p3"]);
    expect(findFrameNode(t2, "split-bottom")?.kind).toBe("split");
    expect(findLeafByPanelId(t2, "p3")?.id).toBe("leaf-3");

    // Apply full-bleed on top panel's top/left/right edges
    const withBleed = updateLeafBleed(t2, "p1", { top: true, left: true, right: true });
    const bleedResolved = resolveFrameTree(withBleed, 800, 1000, 40, 16);
    const topPanel = bleedResolved.find((g) => g.panelId === "p1")!;
    expect(topPanel.bounds.x).toBe(0);
    expect(topPanel.bounds.y).toBe(0);
    expect(topPanel.bounds.width).toBe(800);

    // Swap panels p1 and p3
    const swapped = swapLeafPanels(t2, "p1", "p3");
    expect(collectLeafPanelIds(swapped)).toEqual(["p3", "p2", "p1"]);

    // Delete leaf p2 -> sibling p3 is promoted directly into split-root.second
    const afterDeleteP2 = removeLeafNode(t2, "p2");
    expect(afterDeleteP2).not.toBeNull();
    expect(collectLeafPanelIds(afterDeleteP2!)).toEqual(["p1", "p3"]);
    expect(afterDeleteP2!.kind).toBe("split");
    if (afterDeleteP2!.kind === "split") {
      expect(afterDeleteP2!.second.kind).toBe("leaf");
      if (afterDeleteP2!.second.kind === "leaf") {
        expect(afterDeleteP2!.second.panelId).toBe("p3");
      }
    }

    // deleteLeafNode alias works by leafId as well
    const afterDeleteP3 = deleteLeafNode(afterDeleteP2!, "leaf-3");
    expect(afterDeleteP3).not.toBeNull();
    expect(afterDeleteP3!.kind).toBe("leaf");
    expect(collectLeafPanelIds(afterDeleteP3!)).toEqual(["p1"]);

    // Deleting the sole remaining root leaf returns null
    expect(removeLeafNode(afterDeleteP3!, "p1")).toBeNull();

    // Original tree t2 was never mutated
    expect(collectLeafPanelIds(t2)).toEqual(["p1", "p2", "p3"]);
  });
});

describe("geometry & canvas regressions (P1/P2/P3 bug-hunt fixes)", () => {
  it("never emits 0-vertex or 0-area panels on deep slanted splits with large gutters (P1 #1)", () => {
    // Deterministic 3-level repro (trial=662): 794x1123, margin=28, gutter=60
    const root3: FrameNode = {
      kind: "split",
      id: "s1",
      direction: "vertical",
      ratio: 0.1,
      slant: 0.25,
      first: {
        kind: "split",
        id: "s2",
        direction: "vertical",
        ratio: 0.1,
        slant: -0.0566346,
        first: {
          kind: "split",
          id: "s3",
          direction: "vertical",
          ratio: 0.9,
          slant: -0.25,
          first: { kind: "leaf", id: "l1", panelId: "p1" },
          second: { kind: "leaf", id: "l2", panelId: "p2" },
        },
        second: { kind: "leaf", id: "l3", panelId: "p3" },
      },
      second: { kind: "leaf", id: "l4", panelId: "p4" },
    };

    const resolved3 = resolveFrameTree(root3, {
      pageRect: { x: 0, y: 0, width: 794, height: 1123 },
      margin: 28,
      gutter: 60,
    });
    expect(resolved3).toHaveLength(4);
    for (const g of resolved3) {
      expect(g.polygon.length).toBeGreaterThanOrEqual(3);
      expect(polygonSignedArea(g.polygon)).toBeGreaterThan(0);
      expect(g.bounds.width).toBeGreaterThan(0);
      expect(g.bounds.height).toBeGreaterThan(0);
      for (const pt of g.polygon) {
        expect(Number.isFinite(pt.x)).toBe(true);
        expect(Number.isFinite(pt.y)).toBe(true);
      }
    }

    // Seeded 5-level fuzz (500 extreme slanted trees with gutter=60)
    let seed = 0x51a7c0de;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (let trial = 0; trial < 500; trial++) {
      let tree: FrameNode = makeRootLeaf("leaf-0", "p-0");
      for (let step = 1; step <= 5; step++) {
        const leaves = collectLeafPanelIds(tree);
        const target = leaves[Math.floor(rand() * leaves.length)];
        tree = splitLeafNode(tree, target, {
          direction: rand() < 0.5 ? "horizontal" : "vertical",
          ratio: rand() < 0.5 ? 0.1 : 0.9,
          slant: rand() < 0.5 ? -0.25 : 0.25,
          newPanelId: `p-${step}`,
          newSplitId: `s-${step}`,
          newLeafId: `leaf-${step}`,
        });
      }

      const geoms = resolveFrameTree(tree, {
        pageRect: { x: 0, y: 0, width: 794, height: 1123 },
        margin: 28,
        gutter: 60,
      });
      expect(geoms).toHaveLength(6);
      for (const g of geoms) {
        expect(g.polygon.length).toBeGreaterThanOrEqual(3);
        expect(polygonSignedArea(g.polygon)).toBeGreaterThan(0);
        for (const pt of g.polygon) {
          expect(Number.isFinite(pt.x)).toBe(true);
          expect(Number.isFinite(pt.y)).toBe(true);
        }
      }

      const handles = extractGutterHandles(tree, {
        pageRect: { x: 0, y: 0, width: 794, height: 1123 },
        margin: 28,
        gutter: 60,
      });
      expect(handles).toHaveLength(5);
      for (const h of handles) {
        expect(Number.isFinite(h.start.x)).toBe(true);
        expect(Number.isFinite(h.start.y)).toBe(true);
        expect(Number.isFinite(h.end.x)).toBe(true);
        expect(Number.isFinite(h.end.y)).toBe(true);
      }
    }
  });

  it("preserves Western LTR reading order on slanted horizontal and vertical panel layouts (P1 #2)", () => {
    const opts = { pageRect: PAGE_RECT, margin: 28, gutter: 14, sortReadingOrder: true };

    // Case 1: Vertical split -> Left H(0.25, +0.25) / Right H(0.75, -0.25)
    const case1: FrameNode = {
      kind: "split",
      id: "root",
      direction: "vertical",
      ratio: 0.5,
      first: {
        kind: "split",
        id: "left",
        direction: "horizontal",
        ratio: 0.25,
        slant: 0.25,
        first: { kind: "leaf", id: "l1", panelId: "L1_top" },
        second: { kind: "leaf", id: "l2", panelId: "L2_bot" },
      },
      second: {
        kind: "split",
        id: "right",
        direction: "horizontal",
        ratio: 0.75,
        slant: -0.25,
        first: { kind: "leaf", id: "r1", panelId: "R1_top" },
        second: { kind: "leaf", id: "r2", panelId: "R2_bot" },
      },
    };
    const order1 = resolveFrameTree(case1, opts).map((g) => g.panelId);
    expect(order1.indexOf("L1_top")).toBeLessThan(order1.indexOf("L2_bot"));
    expect(order1.indexOf("R1_top")).toBeLessThan(order1.indexOf("R2_bot"));
    expect(order1).toEqual(["L1_top", "R1_top", "L2_bot", "R2_bot"]);

    // Case 2: 2x2 slanted H(0.45, +0.25) with bottom-left split H(0.35)
    const case2: FrameNode = {
      kind: "split",
      id: "root",
      direction: "horizontal",
      ratio: 0.45,
      slant: 0.25,
      first: {
        kind: "split",
        id: "top",
        direction: "vertical",
        ratio: 0.5,
        first: { kind: "leaf", id: "tl", panelId: "TL" },
        second: { kind: "leaf", id: "tr", panelId: "TR" },
      },
      second: {
        kind: "split",
        id: "bot",
        direction: "vertical",
        ratio: 0.5,
        first: {
          kind: "split",
          id: "bl",
          direction: "horizontal",
          ratio: 0.35,
          first: { kind: "leaf", id: "bl-t", panelId: "BL_top" },
          second: { kind: "leaf", id: "bl-b", panelId: "BL_bot" },
        },
        second: { kind: "leaf", id: "br", panelId: "BR" },
      },
    };
    const order2 = resolveFrameTree(case2, opts).map((g) => g.panelId);
    expect(order2.slice(0, 2)).toEqual(["TL", "TR"]);
    expect(order2.indexOf("BL_top")).toBeLessThan(order2.indexOf("BL_bot"));

    // Case 3: 2x3 slanted H(0.15, +0.25)
    const makeThreeCols = (prefix: string): FrameNode => ({
      kind: "split",
      id: `${prefix}-s1`,
      direction: "vertical",
      ratio: 1 / 3,
      first: { kind: "leaf", id: `${prefix}-l1`, panelId: `${prefix}1` },
      second: {
        kind: "split",
        id: `${prefix}-s2`,
        direction: "vertical",
        ratio: 0.5,
        first: { kind: "leaf", id: `${prefix}-l2`, panelId: `${prefix}2` },
        second: { kind: "leaf", id: `${prefix}-l3`, panelId: `${prefix}3` },
      },
    });
    const case3: FrameNode = {
      kind: "split",
      id: "root",
      direction: "horizontal",
      ratio: 0.15,
      slant: 0.25,
      first: makeThreeCols("T"),
      second: makeThreeCols("B"),
    };
    const order3 = resolveFrameTree(case3, opts).map((g) => g.panelId);
    expect(order3).toEqual(["T1", "T2", "T3", "B1", "B2", "B3"]);

    // Slanted vertical split still keeps left before right
    const slantedV: FrameNode = {
      kind: "split",
      id: "root-sv",
      direction: "vertical",
      ratio: 0.2,
      slant: 0.25,
      first: { kind: "leaf", id: "lv", panelId: "L" },
      second: { kind: "leaf", id: "rv", panelId: "R" },
    };
    expect(resolveFrameTree(slantedV, opts).map((g) => g.panelId)).toEqual(["L", "R"]);
  });

  it("records undoable history when committing panel image transform pan (P1 #3)", () => {
    const store = createComicStore();
    const page = store.getState().document.pages[0];
    const panelId = Object.keys(page.panels)[0];

    const res = store.getState().execute({
      type: "panels.setImageTransform",
      payload: {
        pageId: page.id,
        panelId,
        transform: { x: 120, y: -35, scale: 1, rotation: 0 },
      },
      meta: { source: "ui", label: "Pan panel image", commit: true },
    });

    expect(res.ok).toBe(true);
    expect(store.getState().canUndo).toBe(true);
    expect(store.getState().document.pages[0].panels[panelId].imageTransform.x).toBe(120);

    store.getState().undo();
    expect(store.getState().document.pages[0].panels[panelId].imageTransform.x).toBe(0);
    expect(store.getState().document.pages[0].panels[panelId].imageTransform.y).toBe(0);
  });

  it("generates unique SVG clipPath IDs across independent React roots in PanelView (P1 #6)", () => {
    const panel: ComicPanel = {
      id: "panel-1",
      imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
    };
    const styleOptions: ComicStyleOptions = {
      borderWidth: 2,
      borderColor: "#18181b",
      borderStyle: "clean",
      roughSeed: 1,
      coloringMode: false,
      wordlessMode: false,
      worksheetBlankBubbles: false,
      defaultFontFamily: "Nunito Variable",
      defaultFontSize: 16,
    };
    const geometry = resolveFrameTree(makeRootLeaf("l1", "panel-1"), 800, 1000, 28, 14)[0];

    const root1Html = renderToStaticMarkup(
      React.createElement(PanelView, {
        geometry,
        panel,
        styleOptions,
        themeId: "classroom-clean",
      }),
    );
    const root2Html = renderToStaticMarkup(
      React.createElement(PanelView, {
        geometry,
        panel,
        styleOptions,
        themeId: "classroom-clean",
      }),
    );

    const id1 = root1Html.match(/clipPath id="([^"]+)"/)?.[1];
    const id2 = root2Html.match(/clipPath id="([^"]+)"/)?.[1];
    expect(id1).toBeDefined();
    expect(id2).toBeDefined();
    expect(id1).not.toBe(id2);
  });

  it("detects editable targets across Text nodes, contenteditable variants, and Shadow DOM (P1 #5)", () => {
    expect(isEditableEventTarget(null, "bubble-1")).toBe(true);
    expect(isEditableEventTarget(null, null)).toBe(false);

    // Simulate composedPath() from an event originating inside a Shadow DOM input
    const fakeInput = {
      tagName: "INPUT",
      isContentEditable: false,
      getAttribute: () => null,
      closest: () => null,
    };
    const fakeEvent = {
      composedPath: () => [fakeInput],
      target: { tagName: "DIV" },
    };
    const origElement = globalThis.Element;
    const origEvent = globalThis.Event;
    class MockElement {
      tagName: string;
      isContentEditable: boolean;
      attrs: Record<string, string>;
      shadowRoot?: { activeElement?: MockElement | null };
      constructor(
        tagName: string,
        opts?: {
          isContentEditable?: boolean;
          attrs?: Record<string, string>;
          shadowActive?: MockElement | null;
        },
      ) {
        this.tagName = tagName;
        this.isContentEditable = opts?.isContentEditable ?? false;
        this.attrs = opts?.attrs ?? {};
        if (opts?.shadowActive !== undefined) {
          this.shadowRoot = { activeElement: opts.shadowActive };
        }
      }
      getAttribute(name: string) {
        return this.attrs[name] ?? null;
      }
      closest(selector: string) {
        if (
          selector.includes('contenteditable=""') &&
          this.attrs.contenteditable === ""
        ) {
          return this;
        }
        if (
          selector.includes('contenteditable="plaintext-only"') &&
          this.attrs.contenteditable === "plaintext-only"
        ) {
          return this;
        }
        if (selector.includes('role="textbox"') && this.attrs.role === "textbox") {
          return this;
        }
        return null;
      }
    }
    class MockEvent {
      target: unknown;
      private path: unknown[];
      constructor(target: unknown, path: unknown[]) {
        this.target = target;
        this.path = path;
      }
      composedPath() {
        return this.path;
      }
    }
    const origNode = globalThis.Node;
    class MockNode {
      parentElement: MockElement | null;
      constructor(parent: MockElement | null) {
        this.parentElement = parent;
      }
    }

    try {
      (globalThis as Record<string, unknown>).Element = MockElement;
      (globalThis as Record<string, unknown>).Event = MockEvent;
      (globalThis as Record<string, unknown>).Node = MockNode;

      const inputEl = new MockElement("INPUT");
      const shadowHost = new MockElement("DIV", { shadowActive: inputEl });
      const cePlain = new MockElement("DIV", {
        attrs: { contenteditable: "plaintext-only" },
      });
      const ceEmpty = new MockElement("DIV", {
        attrs: { contenteditable: "" },
      });
      const textInsideInput = new MockNode(inputEl);
      const plainDiv = new MockElement("DIV");

      expect(isEditableEventTarget(shadowHost as unknown as EventTarget, null)).toBe(true);
      expect(
        isEditableEventTarget(
          new MockEvent(plainDiv, [inputEl, shadowHost]) as unknown as EventTarget,
          null,
        ),
      ).toBe(true);
      expect(isEditableEventTarget(cePlain as unknown as EventTarget, null)).toBe(true);
      expect(isEditableEventTarget(ceEmpty as unknown as EventTarget, null)).toBe(true);
      expect(isEditableEventTarget(textInsideInput as unknown as EventTarget, null)).toBe(true);
      expect(isEditableEventTarget(plainDiv as unknown as EventTarget, null)).toBe(false);
      // Avoid unused warning on fakeEvent/fakeInput
      expect(fakeEvent.composedPath()[0]).toBe(fakeInput);
    } finally {
      (globalThis as Record<string, unknown>).Element = origElement;
      (globalThis as Record<string, unknown>).Event = origEvent;
      (globalThis as Record<string, unknown>).Node = origNode;
    }
  });

  it("avoids slanted gutter drag jump in computeRatioFromPointer (P2 #8)", () => {
    const slantedRoot: FrameNode = {
      kind: "split",
      id: "s-slant",
      direction: "horizontal",
      ratio: 0.5,
      slant: 0.25,
      first: { kind: "leaf", id: "l1", panelId: "p1" },
      second: { kind: "leaf", id: "l2", panelId: "p2" },
    };
    const [handle] = extractGutterHandles(slantedRoot, {
      pageRect: PAGE_RECT,
      margin: 0,
      gutter: 14,
    });
    // Left endpoint is at (0, 375). Moving 1px down to (0, 376) must yield 0.501, NOT 0.376!
    expect(computeRatioFromPointer(handle, { x: 0, y: 376 })).toBeCloseTo(0.501, 4);
    expect(computeRatioFromPointer(handle, { x: 800, y: 626 })).toBeCloseTo(0.501, 4);

    // Same for vertical slanted split
    const slantedVRoot: FrameNode = {
      kind: "split",
      id: "s-slant-v",
      direction: "vertical",
      ratio: 0.5,
      slant: 0.25,
      first: { kind: "leaf", id: "lv1", panelId: "p1" },
      second: { kind: "leaf", id: "lv2", panelId: "p2" },
    };
    const [vHandle] = extractGutterHandles(slantedVRoot, {
      pageRect: PAGE_RECT,
      margin: 0,
      gutter: 14,
    });
    // Top endpoint at (300, 0). Moving 1px right to (301, 0) yields 0.50125.
    expect(computeRatioFromPointer(vHandle, { x: 301, y: 0 })).toBeCloseTo(0.50125, 4);
  });

  it("updates effectiveRatio when 0.5 fallback triggers in splitPolygonWithGutter (P2 #9)", () => {
    const tinyTri: Point2D[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 0.05 },
    ];
    const split = splitPolygonWithGutter(tinyTri, "vertical", 0.1, 0, 0);
    expect(split.effectiveRatio).toBeCloseTo(0.5, 4);
    expect(split.centerline.midpoint.x).toBeCloseTo(5, 3);
  });

  it("matches bled panel KnifeOverlay preview to actual split position and rejects slivers (P2 #10)", () => {
    const bledLeaf: FrameLeafNode = {
      kind: "leaf",
      id: "leaf-1",
      panelId: "p1",
      bleed: { left: true },
    };
    const bledPanels = resolveFrameTree(bledLeaf, {
      pageRect: PAGE_RECT,
      margin: 60,
      gutter: 14,
      applyBleed: true,
    });
    const unbledPanels = resolveFrameTree(bledLeaf, {
      pageRect: PAGE_RECT,
      margin: 60,
      gutter: 14,
      applyBleed: false,
    });

    // Hover at x=370 with Shift (forces vertical cut on tall panel)
    const preview = computeKnifeCutPreview(
      { x: 370, y: 500 },
      bledPanels,
      14,
      { shift: true, alt: false },
      unbledPanels,
    );
    expect(preview).not.toBeNull();
    expect(preview!.direction).toBe("vertical");
    expect(preview!.midpoint.x).toBeCloseTo(370, 0);

    // Execute actual split with preview.ratio and verify cut lands at x=370 (not x=400!)
    const splitTree = splitLeafNode(bledLeaf, "p1", {
      direction: preview!.direction,
      ratio: preview!.ratio,
      newPanelId: "p2",
    });
    const [handle] = extractGutterHandles(splitTree, {
      pageRect: PAGE_RECT,
      margin: 60,
      gutter: 14,
    });
    expect(Math.abs(handle.midpoint.x - preview!.midpoint.x)).toBeLessThan(1);

    // Degenerate diagonal sliver must be rejected (return null)
    const sliverGeom = {
      panelId: "sliver",
      leafId: "l-sliver",
      polygon: [
        { x: 100, y: 100 },
        { x: 130, y: 130 },
        { x: 130, y: 130.00001 },
      ],
      bounds: { x: 100, y: 100, width: 30, height: 30.00001 },
      readingOrder: 0,
    };
    const sliverPreview = computeKnifeCutPreview(
      { x: 115, y: 115 },
      [sliverGeom],
      14,
      { shift: false, alt: false },
    );
    expect(sliverPreview).toBeNull();
  });

  it("never returns self-intersecting polygons from insetPolygon on non-convex U-shapes (P2 #13)", () => {
    const uShape: Point2D[] = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 160 },
      { x: 180, y: 160 },
      { x: 180, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ];
    const inset = insetPolygon(uShape, 12);
    expect(inset.length).toBeGreaterThanOrEqual(3);
    expect(polygonSignedArea(inset)).toBeGreaterThan(0);
    expect(polygonArea(inset)).toBeLessThan(polygonArea(uShape));
    expect(isSelfIntersectingPolygon(inset)).toBe(false);
  });

  it("guards winding, NaN, and Infinity across geometry primitives and InkLayer (P3 #16)", () => {
    // CW input square normalized to CCW positive signed area by splitPolygonWithGutter
    const cwSquare = rectToPolygon({ x: 0, y: 0, width: 100, height: 100 }).reverse();
    expect(polygonSignedArea(cwSquare)).toBeLessThan(0);
    const cwSplit = splitPolygonWithGutter(cwSquare, "vertical", 0.5, 0, 10);
    expect(polygonSignedArea(cwSplit.first)).toBeGreaterThan(0);
    expect(polygonSignedArea(cwSplit.second)).toBeGreaterThan(0);

    // splitLeafNode sanitizes NaN gutter
    const nanGutterTree = splitLeafNode(makeRootLeaf("l1", "p1"), "p1", {
      direction: "horizontal",
      ratio: 0.5,
      gutter: Number.NaN,
      newPanelId: "p2",
    });
    expect(nanGutterTree.kind).toBe("split");
    if (nanGutterTree.kind === "split") {
      expect(nanGutterTree.gutter).toBe(0);
    }

    // resolveFrameTree sanitizes NaN pageRect dimensions
    const nanResolved = resolveFrameTree(makeRootLeaf("l1", "p1"), {
      pageRect: { x: 0, y: 0, width: Number.NaN, height: 1000 },
      margin: 20,
      gutter: 10,
    });
    expect(nanResolved).toHaveLength(1);
    expect(Number.isFinite(nanResolved[0].bounds.x)).toBe(true);
    expect(Number.isFinite(nanResolved[0].bounds.width)).toBe(true);
    for (const p of nanResolved[0].polygon) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }

    // Non-finite polygon primitive guards
    const nanPoly: Point2D[] = [
      { x: Number.NaN, y: Number.NaN },
      { x: Number.POSITIVE_INFINITY, y: 10 },
    ];
    expect(polygonBounds(nanPoly)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(polygonSignedArea(nanPoly)).toBe(0);
    expect(polygonCentroid(nanPoly)).toEqual({ x: 0, y: 0 });
    expect(polygonToSvgPath(nanPoly)).toBe("");
    expect(polygonToPointsAttr(nanPoly)).toBe("");
    expect(
      distancePointToSegment(
        { x: Number.NaN, y: 0 },
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ),
    ).toBe(Infinity);

    // Zero-length clip line strips non-finite vertices cleanly
    const dirtySquare: Point2D[] = [
      ...rectToPolygon({ x: 0, y: 0, width: 50, height: 50 }),
      { x: Number.NaN, y: 25 },
    ];
    const clippedZero = clipPolygonByLine(dirtySquare, {
      a: { x: 10, y: 10 },
      b: { x: 10, y: 10 },
    });
    expect(clippedZero.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);

    // InkLayer buildInkStrokeSvgPath guards NaN size & NaN points
    const nanSizePath = buildInkStrokeSvgPath([[100, 100, 0.5]], Number.NaN);
    expect(nanSizePath.length).toBeGreaterThan(0);
    expect(nanSizePath).not.toContain("NaN");

    const nanPtPath = buildInkStrokeSvgPath(
      [
        [Number.NaN, 100, 0.5],
        [120, 120, 0.5],
      ],
      5,
    );
    expect(nanPtPath.length).toBeGreaterThan(0);
    expect(nanPtPath).not.toContain("NaN");

    expect(buildInkStrokeSvgPath([[Number.NaN, Number.NaN]], 5)).toBe("");
  });
});

describe("canvas navigation, gutter resize & toolbar regressions", () => {
  it("clamps pan bounds to keep the sheet reachable at high zoom (2.5x) and centered/bounded at low zoom", () => {
    const viewport = { width: 956, height: 784 };
    const pageW = 794;
    const pageH = 1123;

    // At high zoom (2.5x), extreme pan offsets are clamped so every corner is reachable
    // while keeping at least MIN_VISIBLE_SHEET_PX of the sheet inside the viewport.
    const highZoom = 2.5;
    const scaledW = pageW * highZoom;
    const scaledH = pageH * highZoom;
    const posExtreme = clampPan(50_000, 50_000, highZoom, viewport, pageW, pageH);
    const negExtreme = clampPan(-50_000, -50_000, highZoom, viewport, pageW, pageH);

    expect(posExtreme.panX).toBeGreaterThan((scaledW - viewport.width) / 2);
    expect(posExtreme.panY).toBeGreaterThan((scaledH - viewport.height) / 2);
    expect(negExtreme.panX).toBe(-posExtreme.panX);
    expect(negExtreme.panY).toBe(-posExtreme.panY);

    // Sheet left/top edges stay within [0, viewport - MIN_VISIBLE_SHEET_PX] so >= 120px stays visible
    const leftEdgeAtMax = viewport.width / 2 - scaledW / 2 + posExtreme.panX;
    const topEdgeAtMax = viewport.height / 2 - scaledH / 2 + posExtreme.panY;
    expect(viewport.width - leftEdgeAtMax).toBeGreaterThanOrEqual(
      MIN_VISIBLE_SHEET_PX - 0.1,
    );
    expect(viewport.height - topEdgeAtMax).toBeGreaterThanOrEqual(
      MIN_VISIBLE_SHEET_PX - 0.1,
    );

    // Even on a narrow viewport (200x200) at 2.5x zoom, at least 120px of sheet stays visible
    const narrowViewport = { width: 200, height: 200 };
    const narrowClamped = clampPan(
      50_000,
      50_000,
      highZoom,
      narrowViewport,
      pageW,
      pageH,
    );
    const narrowLeftEdge =
      narrowViewport.width / 2 - scaledW / 2 + narrowClamped.panX;
    expect(narrowViewport.width - narrowLeftEdge).toBeGreaterThanOrEqual(
      MIN_VISIBLE_SHEET_PX - 0.1,
    );

    // At low zoom where the sheet fits inside the viewport, pan stays tightly bounded / centered
    const lowZoom = 0.4;
    expect(clampPan(500, -500, lowZoom, viewport, pageW, pageH)).toEqual({
      panX: 0,
      panY: 0,
    });

    const halfZoom = clampPan(500, -500, 0.5, viewport, pageW, pageH);
    expect(halfZoom.panX).toBe(0);
    expect(Math.abs(halfZoom.panY)).toBeLessThanOrEqual(15);
  });

  it("removes the redundant pan hand tool button from TopBar while preserving select and drawing tools", () => {
    const toolIds = TOOL_SPECS.map((spec) => spec.id);
    expect(toolIds).not.toContain("pan");
    expect(toolIds).toContain("select");
    expect(toolIds).toContain("bubble");
    expect(toolIds).toContain("knife");

    const comicStore = createComicStore();
    const uiStore = createUiStore({ locale: "en" });
    const html = renderToStaticMarkup(
      React.createElement(TopBar, {
        comicStore,
        uiStore,
        activePage: comicStore.getState().document.pages[0],
      }),
    );

    expect(html).toContain('aria-label="Select"');
    expect(html).not.toContain('aria-label="Pan Canvas"');
  });

  it("updates a BSP split node ratio cleanly via panels.updateSplit and supports coalesced undo", () => {
    const store = createComicStore();
    const initialPage = store.getState().document.pages[0];
    const handles = extractGutterHandles(initialPage.frameTree, {
      pageRect: { x: 0, y: 0, width: 794, height: 1123 },
      margin: initialPage.margin,
      gutter: initialPage.gutter,
    });
    expect(handles.length).toBeGreaterThan(0);

    const targetHandle = handles[0];
    const startRatio = targetHandle.ratio;
    const midRatio = clampSplitRatio(startRatio + 0.1);
    const finalRatio = clampSplitRatio(startRatio + 0.18);
    const coalesceKey = `gutter-drag:${initialPage.id}:${targetHandle.splitId}`;

    // Simulate live drag updates coalescing into a single undoable step
    const r1 = store.getState().execute({
      type: "panels.updateSplit",
      payload: {
        pageId: initialPage.id,
        splitId: targetHandle.splitId,
        ratio: midRatio,
      },
      meta: {
        source: "ui",
        label: "Resize panel gutter",
        commit: true,
        coalesceKey,
      },
    });
    expect(r1.ok).toBe(true);

    const r2 = store.getState().execute({
      type: "panels.updateSplit",
      payload: {
        pageId: initialPage.id,
        splitId: targetHandle.splitId,
        ratio: finalRatio,
      },
      meta: {
        source: "ui",
        label: "Resize panel gutter",
        commit: true,
        coalesceKey,
      },
    });
    expect(r2.ok).toBe(true);

    const updatedPage = store.getState().document.pages[0];
    const updatedNode = findFrameNode(updatedPage.frameTree, targetHandle.splitId);
    expect(updatedNode?.kind).toBe("split");
    if (updatedNode?.kind === "split") {
      expect(updatedNode.ratio).toBeCloseTo(finalRatio, 6);
    }

    // Single undo restores the original split ratio
    expect(store.getState().undoCount).toBe(1);
    store.getState().undo();
    const undoneNode = findFrameNode(
      store.getState().document.pages[0].frameTree,
      targetHandle.splitId,
    );
    expect(undoneNode?.kind).toBe("split");
    if (undoneNode?.kind === "split") {
      expect(undoneNode.ratio).toBeCloseTo(startRatio, 6);
    }
  });
});

describe("12 graphic-novel BSP layouts & polygon-aware QA bounds", () => {
  const GRAPHIC_NOVEL_LAYOUTS: ReadonlyArray<{
    id: LayoutPresetId;
    panelCount: number;
    margin: number;
    gutter: number;
    slanted?: boolean;
  }> = [
    { id: "four-hero-top", panelCount: 4, margin: 28, gutter: 14 },
    { id: "four-l-hero", panelCount: 4, margin: 28, gutter: 14 },
    { id: "four-dynamic-slant", panelCount: 4, margin: 28, gutter: 14, slanted: true },
    { id: "four-editorial-stagger", panelCount: 4, margin: 28, gutter: 14 },
    { id: "four-hero-bottom", panelCount: 4, margin: 28, gutter: 14 },
    { id: "three-tier-cinematic", panelCount: 3, margin: 28, gutter: 14 },
    { id: "five-intro-beats", panelCount: 5, margin: 28, gutter: 14 },
    { id: "five-stagger-showcase", panelCount: 5, margin: 28, gutter: 14 },
    { id: "five-diagonal-clash", panelCount: 5, margin: 28, gutter: 14, slanted: true },
    { id: "five-finale-splash", panelCount: 5, margin: 28, gutter: 14 },
    { id: "six-asymmetric-rhythm", panelCount: 6, margin: 24, gutter: 12 },
    { id: "six-hero-showcase", panelCount: 6, margin: 24, gutter: 12 },
  ];

  const TEST_FORMATS = [
    "a4-portrait",
    "a4-landscape",
    "classroom-16x9",
    "square-strip",
  ] as const;

  function hasNonAxisAlignedEdge(poly: readonly Point2D[]): boolean {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (Math.abs(a.x - b.x) > 1 && Math.abs(a.y - b.y) > 1) {
        return true;
      }
    }
    return false;
  }

  it("resolves exact panel counts and LTR reading order 0..N-1 across all 12 layouts and 4 formats symmetrically in presets and recipes", () => {
    for (const spec of GRAPHIC_NOVEL_LAYOUTS) {
      const preset = LAYOUT_PRESETS[spec.id];
      const recipe = getLayoutRecipe(spec.id);

      expect(preset).toBeDefined();
      expect(recipe).toBeDefined();
      expect(recipe!.id).toBe(spec.id);
      expect(preset.panelCount).toBe(spec.panelCount);
      expect(recipe!.panelCount).toBe(spec.panelCount);
      expect(preset.defaultMargin).toBe(spec.margin);
      expect(recipe!.defaultMargin).toBe(spec.margin);
      expect(preset.defaultGutter).toBe(spec.gutter);
      expect(recipe!.defaultGutter).toBe(spec.gutter);

      const expectedPresetIds = Array.from({ length: spec.panelCount }, (_, i) => `panel_${i + 1}`);
      const presetBuilt = buildLayoutFrameTree(spec.id, (i) => `panel_${i + 1}`);
      const recipeBuilt = recipe!.buildFrameTree("rec");
      const expectedRecipeIds = Array.from({ length: spec.panelCount }, (_, i) => `rec-p${i + 1}`);

      for (const formatId of TEST_FORMATS) {
        const format = getPageFormat(formatId);
        const presetGeoms = resolveFrameTree(presetBuilt.frameTree, {
          pageRect: { x: 0, y: 0, width: format.width, height: format.height },
          margin: preset.defaultMargin,
          gutter: preset.defaultGutter,
          sortReadingOrder: true,
        });
        const recipeGeoms = resolveFrameTree(recipeBuilt.frameTree, {
          pageRect: { x: 0, y: 0, width: format.width, height: format.height },
          margin: recipe!.defaultMargin,
          gutter: recipe!.defaultGutter,
          sortReadingOrder: true,
        });
        const qaGeoms = resolveFrameTreeBounds(
          recipeBuilt.frameTree,
          format,
          recipe!.defaultMargin,
          recipe!.defaultGutter,
        );

        expect(presetGeoms).toHaveLength(spec.panelCount);
        expect(recipeGeoms).toHaveLength(spec.panelCount);
        expect(qaGeoms).toHaveLength(spec.panelCount);

        expect(presetGeoms.map((g) => g.readingOrder)).toEqual(
          Array.from({ length: spec.panelCount }, (_, i) => i),
        );
        expect(presetGeoms.map((g) => g.panelId)).toEqual(expectedPresetIds);
        expect(recipeGeoms.map((g) => g.panelId)).toEqual(expectedRecipeIds);
        expect(qaGeoms.map((g) => g.panelId)).toEqual(expectedRecipeIds);

        for (let i = 0; i < spec.panelCount; i++) {
          const pGeo = presetGeoms[i];
          const rGeo = recipeGeoms[i];
          const qGeo = qaGeoms[i];

          expect(polygonArea(pGeo.polygon)).toBeGreaterThan(500);
          expect(isSelfIntersectingPolygon(pGeo.polygon)).toBe(false);
          const c = polygonCentroid(pGeo.polygon);
          expect(hitTestPanel(c, presetGeoms)?.panelId).toBe(pGeo.panelId);

          // Symmetry between preset and recipe geometry
          expect(rGeo.bounds.x).toBeCloseTo(pGeo.bounds.x, 4);
          expect(rGeo.bounds.y).toBeCloseTo(pGeo.bounds.y, 4);
          expect(rGeo.bounds.width).toBeCloseTo(pGeo.bounds.width, 4);
          expect(rGeo.bounds.height).toBeCloseTo(pGeo.bounds.height, 4);

          // Polygon-aware QA bounds match resolveFrameTree identically
          expect(qGeo.polygon).toEqual(rGeo.polygon);
          expect(qGeo.bounds).toEqual(rGeo.bounds);
        }

        if (spec.slanted) {
          expect(presetGeoms.some((g) => hasNonAxisAlignedEdge(g.polygon))).toBe(true);
          expect(recipeGeoms.some((g) => hasNonAxisAlignedEdge(g.polygon))).toBe(true);
          expect(qaGeoms.some((g) => hasNonAxisAlignedEdge(g.polygon))).toBe(true);
        }
      }
    }
  });
});
