import { nanoid } from "nanoid";
import type {
  FrameLeafNode,
  FrameNode,
  FrameSplitNode,
  PanelBleed,
  Point2D,
  Rect2D,
  ResolvedPanelGeometry,
} from "../types/comic";
import { splitPolygonWithGutter } from "./gutters";
import {
  pointInPolygon,
  polygonBounds,
  polygonCentroid,
  rectToPolygon,
} from "./polygon";

export interface ResolveFrameTreeOptions {
  pageRect: Rect2D;
  margin: number;
  gutter: number;
  /** Default true: sorts readingOrder top-to-bottom, left-to-right. */
  sortReadingOrder?: boolean;
  /** Default true: extends leaf edges tagged with bleed to pageRect. */
  applyBleed?: boolean;
}

export interface SplitLeafParams {
  direction: "horizontal" | "vertical";
  ratio?: number;
  slant?: number;
  gutter?: number;
  newPanelId: string;
  newSplitId?: string;
  newLeafId?: string;
}

const MIN_SPLIT_RATIO = 0.1;
const MAX_SPLIT_RATIO = 0.9;
const MIN_SPLIT_SLANT = -0.25;
const MAX_SPLIT_SLANT = 0.25;
const BLEED_EDGE_TOLERANCE = 1.5;
const ROW_BAND_OVERLAP_THRESHOLD = 0.45;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function clampSplitSlant(slant: number): number {
  if (!Number.isFinite(slant)) return 0;
  return Math.min(MAX_SPLIT_SLANT, Math.max(MIN_SPLIT_SLANT, slant));
}

function sanitizePageRect(pageRect: Rect2D): Rect2D {
  return {
    x: Number.isFinite(pageRect.x) ? pageRect.x : 0,
    y: Number.isFinite(pageRect.y) ? pageRect.y : 0,
    width: Number.isFinite(pageRect.width) ? Math.max(1, pageRect.width) : 1,
    height: Number.isFinite(pageRect.height) ? Math.max(1, pageRect.height) : 1,
  };
}

function getSafeContentRect(pageRect: Rect2D, margin: number): Rect2D {
  const safe = sanitizePageRect(pageRect);
  const maxMargin = Math.max(0, Math.min(safe.width, safe.height) * 0.5 - 1);
  const safeMargin = Math.max(0, Math.min(Number.isFinite(margin) ? margin : 0, maxMargin));
  return {
    x: safe.x + safeMargin,
    y: safe.y + safeMargin,
    width: Math.max(1, safe.width - safeMargin * 2),
    height: Math.max(1, safe.height - safeMargin * 2),
  };
}

function applyPanelBleed(
  poly: readonly Point2D[],
  bleed: PanelBleed | undefined,
  contentRect: Rect2D,
  pageRect: Rect2D,
): Point2D[] {
  if (!bleed || (!bleed.top && !bleed.right && !bleed.bottom && !bleed.left)) {
    return poly.map((p) => ({ x: p.x, y: p.y }));
  }

  const contentLeft = contentRect.x;
  const contentTop = contentRect.y;
  const contentRight = contentRect.x + contentRect.width;
  const contentBottom = contentRect.y + contentRect.height;

  const pageLeft = pageRect.x;
  const pageTop = pageRect.y;
  const pageRight = pageRect.x + pageRect.width;
  const pageBottom = pageRect.y + pageRect.height;

  return poly.map((p) => {
    let x = p.x;
    let y = p.y;

    if (bleed.left && Math.abs(x - contentLeft) <= BLEED_EDGE_TOLERANCE) {
      x = pageLeft;
    }
    if (bleed.right && Math.abs(x - contentRight) <= BLEED_EDGE_TOLERANCE) {
      x = pageRight;
    }
    if (bleed.top && Math.abs(y - contentTop) <= BLEED_EDGE_TOLERANCE) {
      y = pageTop;
    }
    if (bleed.bottom && Math.abs(y - contentBottom) <= BLEED_EDGE_TOLERANCE) {
      y = pageBottom;
    }

    return { x, y };
  });
}

interface AxisSpan {
  min: number;
  max: number;
}

interface UnorderedResolvedPanel {
  panelId: string;
  leafId: string;
  polygon: Point2D[];
  bounds: Rect2D;
  centroid: Point2D;
  /** Vertical span sampled at centroid.x (avoids slanted AABB extreme inflation). */
  ySpan: AxisSpan;
  /** Horizontal span sampled at centroid.y (avoids slanted AABB extreme inflation). */
  xSpan: AxisSpan;
}

function polygonVerticalSpanAtX(
  poly: readonly Point2D[],
  x: number,
): AxisSpan | null {
  const n = poly.length;
  if (n < 3 || !Number.isFinite(x)) return null;
  let minY = Infinity;
  let maxY = -Infinity;
  let found = false;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    if (x < minX - 1e-6 || x > maxX + 1e-6) continue;
    const dx = b.x - a.x;
    if (Math.abs(dx) <= 1e-9) {
      if (a.y < minY) minY = a.y;
      if (a.y > maxY) maxY = a.y;
      if (b.y < minY) minY = b.y;
      if (b.y > maxY) maxY = b.y;
      found = true;
    } else {
      const t = Math.max(0, Math.min(1, (x - a.x) / dx));
      const y = a.y + t * (b.y - a.y);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      found = true;
    }
  }

  return found ? { min: minY, max: maxY } : null;
}

function polygonHorizontalSpanAtY(
  poly: readonly Point2D[],
  y: number,
): AxisSpan | null {
  const n = poly.length;
  if (n < 3 || !Number.isFinite(y)) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let found = false;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (y < minY - 1e-6 || y > maxY + 1e-6) continue;
    const dy = b.y - a.y;
    if (Math.abs(dy) <= 1e-9) {
      if (a.x < minX) minX = a.x;
      if (a.x > maxX) maxX = a.x;
      if (b.x < minX) minX = b.x;
      if (b.x > maxX) maxX = b.x;
      found = true;
    } else {
      const t = Math.max(0, Math.min(1, (y - a.y) / dy));
      const x = a.x + t * (b.x - a.x);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      found = true;
    }
  }

  return found ? { min: minX, max: maxX } : null;
}

/**
 * Deterministic Western/European LTR reading order:
 * Clusters panels into horizontal row bands top-to-bottom, then sorts each band left-to-right.
 */
function sortPanelsLtr(items: readonly UnorderedResolvedPanel[]): ResolvedPanelGeometry[] {
  if (items.length === 0) return [];

  const remaining = items.slice().sort((a, b) => {
    const dy = a.centroid.y - b.centroid.y;
    if (Math.abs(dy) > 1e-3) return dy;
    const dx = a.centroid.x - b.centroid.x;
    if (Math.abs(dx) > 1e-3) return dx;
    return a.panelId.localeCompare(b.panelId);
  });

  const ordered: UnorderedResolvedPanel[] = [];

  while (remaining.length > 0) {
    const seed = remaining.shift()!;
    const band: UnorderedResolvedPanel[] = [seed];
    const seedTop = seed.ySpan.min;
    const seedBottom = seed.ySpan.max;
    const seedHeight = Math.max(1e-3, seedBottom - seedTop);

    for (let i = 0; i < remaining.length; ) {
      const candidate = remaining[i];
      const candTop = candidate.ySpan.min;
      const candBottom = candidate.ySpan.max;
      const candHeight = Math.max(1e-3, candBottom - candTop);

      const overlapY = Math.min(seedBottom, candBottom) - Math.max(seedTop, candTop);
      const minHeight = Math.min(seedHeight, candHeight);

      // Panels share a horizontal row band if their centroid-sampled vertical spans overlap substantially.
      // Guard against pulling a panel that sits vertically below another band member in the same column,
      // accounting for slanted cuts via centroid-Y horizontal spans & shared-X midpoint sampling.
      let stackedBelowBandMember = false;
      for (let b = 0; b < band.length; b++) {
        const member = band[b];
        const overlapLeft = Math.max(member.xSpan.min, candidate.xSpan.min);
        const overlapRight = Math.min(member.xSpan.max, candidate.xSpan.max);
        const overlapX = overlapRight - overlapLeft;
        const memberWidth = Math.max(1e-3, member.xSpan.max - member.xSpan.min);
        const candWidth = Math.max(1e-3, candidate.xSpan.max - candidate.xSpan.min);
        const minWidth = Math.min(memberWidth, candWidth);

        if (overlapX / minWidth > 0.35) {
          const midX = (overlapLeft + overlapRight) * 0.5;
          const memberAtMid = polygonVerticalSpanAtX(member.polygon, midX);
          const candAtMid = polygonVerticalSpanAtX(candidate.polygon, midX);
          if (memberAtMid && candAtMid) {
            if (candAtMid.min >= memberAtMid.max - 2) {
              stackedBelowBandMember = true;
              break;
            }
          } else if (candTop >= member.ySpan.max - 2 || candidate.centroid.y > member.centroid.y) {
            stackedBelowBandMember = true;
            break;
          }
        }
      }

      if (!stackedBelowBandMember && overlapY / minHeight >= ROW_BAND_OVERLAP_THRESHOLD) {
        band.push(candidate);
        remaining.splice(i, 1);
      } else {
        i++;
      }
    }

    band.sort((a, b) => {
      const dx = a.centroid.x - b.centroid.x;
      if (Math.abs(dx) > 1e-3) return dx;
      const dy = a.centroid.y - b.centroid.y;
      if (Math.abs(dy) > 1e-3) return dy;
      return a.panelId.localeCompare(b.panelId);
    });

    ordered.push(...band);
  }

  return ordered.map((item, idx) => ({
    panelId: item.panelId,
    leafId: item.leafId,
    polygon: item.polygon,
    bounds: item.bounds,
    readingOrder: idx,
  }));
}

export function resolveFrameTree(
  root: FrameNode,
  options: ResolveFrameTreeOptions,
): ResolvedPanelGeometry[];
export function resolveFrameTree(
  root: FrameNode,
  pageWidth: number,
  pageHeight: number,
  margin: number,
  gutter: number,
): ResolvedPanelGeometry[];
export function resolveFrameTree(
  root: FrameNode,
  optionsOrWidth: ResolveFrameTreeOptions | number,
  pageHeight?: number,
  margin?: number,
  gutter?: number,
): ResolvedPanelGeometry[] {
  const options: ResolveFrameTreeOptions =
    typeof optionsOrWidth === "number"
      ? {
          pageRect: {
            x: 0,
            y: 0,
            width: optionsOrWidth,
            height: pageHeight ?? 0,
          },
          margin: margin ?? 0,
          gutter: gutter ?? 0,
          sortReadingOrder: true,
        }
      : optionsOrWidth;

  const safePageRect = sanitizePageRect(options.pageRect);
  const contentRect = getSafeContentRect(safePageRect, options.margin);
  const rootPoly = rectToPolygon(contentRect);
  const rawPanels: UnorderedResolvedPanel[] = [];
  const shouldApplyBleed = options.applyBleed !== false;

  const walk = (node: FrameNode, poly: Point2D[]): void => {
    if (node.kind === "leaf") {
      const finalPoly = shouldApplyBleed
        ? applyPanelBleed(poly, node.bleed, contentRect, safePageRect)
        : poly.map((p) => ({ x: p.x, y: p.y }));
      const bounds = polygonBounds(finalPoly);
      const centroid = polygonCentroid(finalPoly);
      const ySpan = polygonVerticalSpanAtX(finalPoly, centroid.x) ?? {
        min: bounds.y,
        max: bounds.y + bounds.height,
      };
      const xSpan = polygonHorizontalSpanAtY(finalPoly, centroid.y) ?? {
        min: bounds.x,
        max: bounds.x + bounds.width,
      };
      rawPanels.push({
        panelId: node.panelId,
        leafId: node.id,
        polygon: finalPoly,
        bounds,
        centroid,
        ySpan,
        xSpan,
      });
      return;
    }

    const splitGutter = node.gutter ?? options.gutter;
    const split = splitPolygonWithGutter(
      poly,
      node.direction,
      node.ratio,
      node.slant ?? 0,
      splitGutter,
    );

    walk(node.first, split.first);
    walk(node.second, split.second);
  };

  walk(root, rootPoly);

  if (options.sortReadingOrder === false) {
    return rawPanels.map((item, idx) => ({
      panelId: item.panelId,
      leafId: item.leafId,
      polygon: item.polygon,
      bounds: item.bounds,
      readingOrder: idx,
    }));
  }

  return sortPanelsLtr(rawPanels);
}

export function findFrameNode(root: FrameNode, nodeId: string): FrameNode | null {
  if (root.id === nodeId) return root;
  if (root.kind === "split") {
    return findFrameNode(root.first, nodeId) ?? findFrameNode(root.second, nodeId);
  }
  return null;
}

export function findLeafByPanelId(root: FrameNode, panelId: string): FrameLeafNode | null {
  if (root.kind === "leaf") {
    return root.panelId === panelId ? root : null;
  }
  return (
    findLeafByPanelId(root.first, panelId) ?? findLeafByPanelId(root.second, panelId)
  );
}

export function collectLeafPanelIds(root: FrameNode): string[] {
  const ids: string[] = [];
  const walk = (node: FrameNode): void => {
    if (node.kind === "leaf") {
      ids.push(node.panelId);
      return;
    }
    walk(node.first);
    walk(node.second);
  };
  walk(root);
  return ids;
}

export function hitTestPanel(
  point: Point2D,
  geometries: readonly ResolvedPanelGeometry[],
): ResolvedPanelGeometry | null {
  for (let i = 0; i < geometries.length; i++) {
    const geom = geometries[i];
    const b = geom.bounds;
    if (
      point.x < b.x - 1e-6 ||
      point.x > b.x + b.width + 1e-6 ||
      point.y < b.y - 1e-6 ||
      point.y > b.y + b.height + 1e-6
    ) {
      continue;
    }
    if (pointInPolygon(point, geom.polygon)) {
      return geom;
    }
  }
  return null;
}

function normalizeBleed(bleed: PanelBleed | undefined): PanelBleed | undefined {
  if (!bleed) return undefined;
  const cleaned: PanelBleed = {};
  if (bleed.top) cleaned.top = true;
  if (bleed.right) cleaned.right = true;
  if (bleed.bottom) cleaned.bottom = true;
  if (bleed.left) cleaned.left = true;
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function partitionBleed(
  bleed: PanelBleed | undefined,
  direction: "horizontal" | "vertical",
): { first?: PanelBleed; second?: PanelBleed } {
  if (!bleed) return {};
  if (direction === "horizontal") {
    return {
      first: normalizeBleed({ top: bleed.top, left: bleed.left, right: bleed.right }),
      second: normalizeBleed({ bottom: bleed.bottom, left: bleed.left, right: bleed.right }),
    };
  }
  return {
    first: normalizeBleed({ top: bleed.top, bottom: bleed.bottom, left: bleed.left }),
    second: normalizeBleed({ top: bleed.top, bottom: bleed.bottom, right: bleed.right }),
  };
}

function isTargetLeaf(
  leaf: FrameLeafNode,
  targetId: string,
  matchByLeafId: boolean,
): boolean {
  return matchByLeafId ? leaf.id === targetId : leaf.panelId === targetId;
}

/**
 * Immutable BSP leaf split. Returns a new FrameNode; original tree is untouched.
 */
export function splitLeafNode(
  root: FrameNode,
  targetPanelId: string,
  params: SplitLeafParams,
): FrameNode;
export function splitLeafNode(
  root: FrameNode,
  leafId: string,
  direction: "horizontal" | "vertical",
  ratio: number,
  slant: number | undefined,
  newPanelId: string,
): FrameNode;
export function splitLeafNode(
  root: FrameNode,
  targetId: string,
  paramsOrDirection: SplitLeafParams | "horizontal" | "vertical",
  maybeRatio?: number,
  maybeSlant?: number,
  maybeNewPanelId?: string,
): FrameNode {
  const params: SplitLeafParams =
    typeof paramsOrDirection === "string"
      ? {
          direction: paramsOrDirection,
          ratio: maybeRatio,
          slant: maybeSlant,
          newPanelId: maybeNewPanelId ?? `panel-${nanoid(8)}`,
        }
      : paramsOrDirection;

  // Prefer matching by panelId (canonical contract); fall back to leafId if no panelId matches.
  const matchByLeafId = findLeafByPanelId(root, targetId) === null;

  const walk = (node: FrameNode): FrameNode => {
    if (node.kind === "leaf") {
      if (!isTargetLeaf(node, targetId, matchByLeafId)) {
        return node;
      }

      const bleeds = partitionBleed(node.bleed, params.direction);
      const firstLeaf: FrameLeafNode = {
        kind: "leaf",
        id: node.id,
        panelId: node.panelId,
        ...(bleeds.first ? { bleed: bleeds.first } : {}),
      };
      const secondLeaf: FrameLeafNode = {
        kind: "leaf",
        id: params.newLeafId ?? `leaf-${nanoid(8)}`,
        panelId: params.newPanelId,
        ...(bleeds.second ? { bleed: bleeds.second } : {}),
      };

      const splitNode: FrameSplitNode = {
        kind: "split",
        id: params.newSplitId ?? `split-${nanoid(8)}`,
        direction: params.direction,
        ratio: clampSplitRatio(params.ratio ?? 0.5),
        ...(params.slant !== undefined ? { slant: clampSplitSlant(params.slant) } : {}),
        ...(params.gutter !== undefined
          ? { gutter: Math.max(0, Number.isFinite(params.gutter) ? params.gutter : 0) }
          : {}),
        first: firstLeaf,
        second: secondLeaf,
      };
      return splitNode;
    }

    const nextFirst = walk(node.first);
    const nextSecond = walk(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return {
      ...node,
      first: nextFirst,
      second: nextSecond,
    };
  };

  return walk(root);
}

/**
 * Removes a leaf from the BSP tree and promotes its sibling cleanly.
 * Returns `null` if the removed leaf was the sole root leaf.
 */
export function removeLeafNode(root: FrameNode, targetPanelId: string): FrameNode | null {
  const matchByLeafId = findLeafByPanelId(root, targetPanelId) === null;

  const walk = (node: FrameNode): FrameNode | null => {
    if (node.kind === "leaf") {
      return isTargetLeaf(node, targetPanelId, matchByLeafId) ? null : node;
    }

    const nextFirst = walk(node.first);
    if (nextFirst === null) {
      return node.second;
    }

    const nextSecond = walk(node.second);
    if (nextSecond === null) {
      return node.first;
    }

    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }

    return {
      ...node,
      first: nextFirst,
      second: nextSecond,
    };
  };

  return walk(root);
}

export const deleteLeafNode = removeLeafNode;

export function updateSplitNode(
  root: FrameNode,
  splitId: string,
  patch: Partial<Pick<FrameSplitNode, "ratio" | "slant" | "gutter" | "direction">>,
): FrameNode {
  const walk = (node: FrameNode): FrameNode => {
    if (node.kind === "leaf") return node;

    if (node.id === splitId) {
      const next: FrameSplitNode = {
        ...node,
        direction: patch.direction ?? node.direction,
        ratio:
          patch.ratio !== undefined ? clampSplitRatio(patch.ratio) : node.ratio,
      };

      if ("slant" in patch) {
        if (patch.slant === undefined) {
          delete next.slant;
        } else {
          next.slant = clampSplitSlant(patch.slant);
        }
      }

      if ("gutter" in patch) {
        if (patch.gutter === undefined) {
          delete next.gutter;
        } else {
          next.gutter = Math.max(0, Number.isFinite(patch.gutter) ? patch.gutter : 0);
        }
      }

      return next;
    }

    const nextFirst = walk(node.first);
    const nextSecond = walk(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return {
      ...node,
      first: nextFirst,
      second: nextSecond,
    };
  };

  return walk(root);
}

export function updateLeafBleed(
  root: FrameNode,
  panelId: string,
  bleed: PanelBleed | undefined,
): FrameNode {
  const matchByLeafId = findLeafByPanelId(root, panelId) === null;
  const normalized = normalizeBleed(bleed);

  const walk = (node: FrameNode): FrameNode => {
    if (node.kind === "leaf") {
      if (!isTargetLeaf(node, panelId, matchByLeafId)) return node;
      const next: FrameLeafNode = {
        kind: "leaf",
        id: node.id,
        panelId: node.panelId,
      };
      if (normalized) {
        next.bleed = normalized;
      }
      return next;
    }

    const nextFirst = walk(node.first);
    const nextSecond = walk(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return {
      ...node,
      first: nextFirst,
      second: nextSecond,
    };
  };

  return walk(root);
}

export function swapLeafPanels(
  root: FrameNode,
  panelIdA: string,
  panelIdB: string,
): FrameNode {
  if (panelIdA === panelIdB) return root;
  if (!findLeafByPanelId(root, panelIdA) || !findLeafByPanelId(root, panelIdB)) {
    return root;
  }

  const walk = (node: FrameNode): FrameNode => {
    if (node.kind === "leaf") {
      if (node.panelId === panelIdA) {
        return { ...node, panelId: panelIdB };
      }
      if (node.panelId === panelIdB) {
        return { ...node, panelId: panelIdA };
      }
      return node;
    }

    const nextFirst = walk(node.first);
    const nextSecond = walk(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return {
      ...node,
      first: nextFirst,
      second: nextSecond,
    };
  };

  return walk(root);
}
