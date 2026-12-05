import type { Point2D, Rect2D } from "../types/comic";

export interface Line2D {
  a: Point2D;
  b: Point2D;
}

export interface SplitPolygonResult {
  positive: Point2D[];
  negative: Point2D[];
}

const EPS = 1e-7;
const VERTEX_DEDUP_EPS = 1e-6;
const MIN_POLYGON_AREA = 1e-4;

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function clonePoints(poly: readonly Point2D[]): Point2D[] {
  return poly.map((p) => ({ x: p.x, y: p.y }));
}

function cleanPolygonVertices(poly: readonly Point2D[]): Point2D[] {
  if (poly.length === 0) return [];
  const cleaned: Point2D[] = [];
  for (let i = 0; i < poly.length; i++) {
    const pt = poly[i];
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > VERTEX_DEDUP_EPS) {
      cleaned.push({ x: pt.x, y: pt.y });
    }
  }
  while (
    cleaned.length > 1 &&
    Math.hypot(
      cleaned[cleaned.length - 1].x - cleaned[0].x,
      cleaned[cleaned.length - 1].y - cleaned[0].y,
    ) <= VERTEX_DEDUP_EPS
  ) {
    cleaned.pop();
  }
  return cleaned;
}

function formatCoord(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Number(value.toFixed(3));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function getFinitePoints(poly: readonly Point2D[]): readonly Point2D[] {
  for (let i = 0; i < poly.length; i++) {
    if (!Number.isFinite(poly[i].x) || !Number.isFinite(poly[i].y)) {
      return poly.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    }
  }
  return poly;
}

/**
 * Shoelace signed area of a 2D polygon.
 * Positive for standard mathematical CCW orientation (and screen-space clockwise rectangles
 * where interior lies on the positive cross-product side `cross(b - a, p - a) >= 0`).
 */
export function polygonSignedArea(poly: readonly Point2D[]): number {
  const pts = getFinitePoints(poly);
  const n = pts.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    sum += curr.x * next.y - next.x * curr.y;
  }
  return Number.isFinite(sum) ? sum * 0.5 : 0;
}

export function polygonArea(poly: readonly Point2D[]): number {
  return Math.abs(polygonSignedArea(poly));
}

export function ensureCounterClockwise(poly: readonly Point2D[]): Point2D[] {
  const copy = clonePoints(getFinitePoints(poly));
  if (copy.length >= 3 && polygonSignedArea(copy) < 0) {
    copy.reverse();
  }
  return copy;
}

export function rectToPolygon(rect: Rect2D): Point2D[] {
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.width;
  const y1 = rect.y + rect.height;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

export function polygonBounds(poly: readonly Point2D[]): Rect2D {
  if (poly.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasFinite = false;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    hasFinite = true;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!hasFinite) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function polygonCentroid(poly: readonly Point2D[]): Point2D {
  const pts = getFinitePoints(poly);
  const n = pts.length;
  if (n === 0) return { x: 0, y: 0 };
  if (n === 1) return { x: pts[0].x, y: pts[0].y };

  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const cross = curr.x * next.y - next.x * curr.y;
    area2 += cross;
    cx += (curr.x + next.x) * cross;
    cy += (curr.y + next.y) * cross;
  }

  if (!Number.isFinite(area2) || Math.abs(area2) < 1e-9) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += pts[i].x;
      sy += pts[i].y;
    }
    return { x: sx / n, y: sy / n };
  }

  const factor = 1 / (3 * area2);
  const rx = cx * factor;
  const ry = cy * factor;
  if (!Number.isFinite(rx) || !Number.isFinite(ry)) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += pts[i].x;
      sy += pts[i].y;
    }
    return { x: sx / n, y: sy / n };
  }
  return { x: rx, y: ry };
}

export function distancePointToSegment(
  point: Point2D,
  a: Point2D,
  b: Point2D,
): number {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(a.x) ||
    !Number.isFinite(a.y) ||
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y)
  ) {
    return Infinity;
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(point.x - a.x, point.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(point.x - projX, point.y - projY);
}

export function pointInPolygon(point: Point2D, poly: readonly Point2D[]): boolean {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  const pts = getFinitePoints(poly);
  const n = pts.length;
  if (n < 3) return false;

  // Boundary-inclusive check so edge clicks register cleanly.
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (distancePointToSegment(point, a, b) <= EPS) {
      return true;
    }
  }

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function clampPointToRect(point: Point2D, rect: Rect2D): Point2D {
  return {
    x: Math.min(Math.max(point.x, rect.x), rect.x + rect.width),
    y: Math.min(Math.max(point.y, rect.y), rect.y + rect.height),
  };
}

/**
 * Sutherland-Hodgman half-plane clip; keepSide: 'positive' keeps cross(b-a, p-a) >= 0.
 */
export function clipPolygonByLine(
  poly: readonly Point2D[],
  line: Line2D,
  keepSide?: "positive" | "negative",
): Point2D[];
export function clipPolygonByLine(
  poly: readonly Point2D[],
  a: Point2D,
  b: Point2D,
  keepSide?: "positive" | "negative",
): Point2D[];
export function clipPolygonByLine(
  poly: readonly Point2D[],
  lineOrA: Line2D | Point2D,
  keepSideOrB?: "positive" | "negative" | Point2D,
  maybeKeepSide?: "positive" | "negative",
): Point2D[] {
  const pts = getFinitePoints(poly);
  if (pts.length < 3) return [];

  let a: Point2D;
  let b: Point2D;
  let keepSide: "positive" | "negative";

  if ("a" in lineOrA && "b" in lineOrA) {
    a = lineOrA.a;
    b = lineOrA.b;
    keepSide = (keepSideOrB as "positive" | "negative" | undefined) ?? "positive";
  } else {
    a = lineOrA;
    b = keepSideOrB as Point2D;
    keepSide = maybeKeepSide ?? "positive";
  }

  if (
    !Number.isFinite(a.x) ||
    !Number.isFinite(a.y) ||
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y)
  ) {
    return cleanPolygonVertices(pts);
  }

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lineLen = Math.hypot(dx, dy);
  if (!Number.isFinite(lineLen) || lineLen <= 1e-9) {
    return cleanPolygonVertices(pts);
  }

  const sign = keepSide === "positive" ? 1 : -1;
  const signedDist = (p: Point2D): number =>
    (cross2D(dx, dy, p.x - a.x, p.y - a.y) / lineLen) * sign;

  const output: Point2D[] = [];
  const n = pts.length;

  let prev = pts[n - 1];
  let prevDist = signedDist(prev);
  let prevInside = prevDist >= -EPS;

  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const currDist = signedDist(curr);
    const currInside = currDist >= -EPS;

    if (currInside) {
      if (!prevInside) {
        const denom = prevDist - currDist;
        if (Math.abs(denom) > 1e-12) {
          const t = Math.max(0, Math.min(1, prevDist / denom));
          output.push({
            x: prev.x + t * (curr.x - prev.x),
            y: prev.y + t * (curr.y - prev.y),
          });
        }
      }
      output.push({ x: curr.x, y: curr.y });
    } else if (prevInside) {
      const denom = prevDist - currDist;
      if (Math.abs(denom) > 1e-12) {
        const t = Math.max(0, Math.min(1, prevDist / denom));
        output.push({
          x: prev.x + t * (curr.x - prev.x),
          y: prev.y + t * (curr.y - prev.y),
        });
      }
    }

    prev = curr;
    prevDist = currDist;
    prevInside = currInside;
  }

  const cleaned = cleanPolygonVertices(output);
  if (cleaned.length < 3 || polygonArea(cleaned) < MIN_POLYGON_AREA) {
    return [];
  }
  return cleaned;
}

export function splitPolygonByLine(
  poly: readonly Point2D[],
  line: Line2D,
): SplitPolygonResult {
  return {
    positive: clipPolygonByLine(poly, line, "positive"),
    negative: clipPolygonByLine(poly, line, "negative"),
  };
}

function isConvexCcw(poly: readonly Point2D[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const p0 = poly[i];
    const p1 = poly[(i + 1) % n];
    const p2 = poly[(i + 2) % n];
    const cross = cross2D(p1.x - p0.x, p1.y - p0.y, p2.x - p1.x, p2.y - p1.y);
    if (cross < -1e-5) {
      return false;
    }
  }
  return true;
}

function halfPlaneInsetConvex(ccwPoly: readonly Point2D[], amount: number): Point2D[] {
  let current = clonePoints(ccwPoly);
  const n = ccwPoly.length;
  for (let i = 0; i < n; i++) {
    const p0 = ccwPoly[i];
    const p1 = ccwPoly[(i + 1) % n];
    const ex = p1.x - p0.x;
    const ey = p1.y - p0.y;
    const len = Math.hypot(ex, ey);
    if (len <= 1e-9) continue;

    // Inward unit normal for positive-signed-area polygon
    const nx = -ey / len;
    const ny = ex / len;
    const shiftedLine: Line2D = {
      a: { x: p0.x + nx * amount, y: p0.y + ny * amount },
      b: { x: p1.x + nx * amount, y: p1.y + ny * amount },
    };
    current = clipPolygonByLine(current, shiftedLine, "positive");
    if (current.length < 3) {
      return [];
    }
  }
  return current;
}

function miterOffsetPolygon(ccwPoly: readonly Point2D[], amount: number): Point2D[] {
  const n = ccwPoly.length;
  if (n < 3) return clonePoints(ccwPoly);

  interface ShiftedEdge {
    a: Point2D;
    b: Point2D;
    dx: number;
    dy: number;
    nx: number;
    ny: number;
  }

  const edges: ShiftedEdge[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ccwPoly[i];
    const p1 = ccwPoly[(i + 1) % n];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-9) continue;
    const nx = -dy / len;
    const ny = dx / len;
    edges.push({
      a: { x: p0.x + nx * amount, y: p0.y + ny * amount },
      b: { x: p1.x + nx * amount, y: p1.y + ny * amount },
      dx,
      dy,
      nx,
      ny,
    });
  }

  const m = edges.length;
  if (m < 3) return clonePoints(ccwPoly);

  const miterLimit = Math.abs(amount) * 4;
  const result: Point2D[] = [];

  for (let i = 0; i < m; i++) {
    const prev = edges[(i - 1 + m) % m];
    const curr = edges[i];
    const origVertex = ccwPoly[i % n];
    const denom = cross2D(prev.dx, prev.dy, curr.dx, curr.dy);

    if (Math.abs(denom) <= 1e-7) {
      result.push({
        x: (prev.b.x + curr.a.x) * 0.5,
        y: (prev.b.y + curr.a.y) * 0.5,
      });
      continue;
    }

    const t =
      cross2D(curr.a.x - prev.a.x, curr.a.y - prev.a.y, curr.dx, curr.dy) / denom;
    let ix = prev.a.x + t * prev.dx;
    let iy = prev.a.y + t * prev.dy;

    const distFromOrig = Math.hypot(ix - origVertex.x, iy - origVertex.y);
    if (distFromOrig > miterLimit && distFromOrig > 1e-9) {
      const scale = miterLimit / distFromOrig;
      ix = origVertex.x + (ix - origVertex.x) * scale;
      iy = origVertex.y + (iy - origVertex.y) * scale;
    }

    result.push({ x: ix, y: iy });
  }

  return cleanPolygonVertices(result);
}

function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) - EPS ||
    Math.max(c.x, d.x) < Math.min(a.x, b.x) - EPS ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) - EPS ||
    Math.max(c.y, d.y) < Math.min(a.y, b.y) - EPS
  ) {
    return false;
  }

  const d1 = cross2D(b.x - a.x, b.y - a.y, c.x - a.x, c.y - a.y);
  const d2 = cross2D(b.x - a.x, b.y - a.y, d.x - a.x, d.y - a.y);
  const d3 = cross2D(d.x - c.x, d.y - c.y, a.x - c.x, a.y - c.y);
  const d4 = cross2D(d.x - c.x, d.y - c.y, b.x - c.x, b.y - c.y);

  if (
    ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
    ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
  ) {
    return true;
  }

  const onSegment = (p: Point2D, q: Point2D, r: Point2D): boolean =>
    q.x >= Math.min(p.x, r.x) - EPS &&
    q.x <= Math.max(p.x, r.x) + EPS &&
    q.y >= Math.min(p.y, r.y) - EPS &&
    q.y <= Math.max(p.y, r.y) + EPS;

  if (Math.abs(d1) <= EPS && onSegment(a, c, b)) return true;
  if (Math.abs(d2) <= EPS && onSegment(a, d, b)) return true;
  if (Math.abs(d3) <= EPS && onSegment(c, a, d)) return true;
  if (Math.abs(d4) <= EPS && onSegment(c, b, d)) return true;

  return false;
}

export function isSelfIntersectingPolygon(poly: readonly Point2D[]): boolean {
  const n = poly.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (segmentsIntersect(a, b, c, d)) {
        return true;
      }
    }
  }
  return false;
}

function scaleTowardCentroid(ccwPoly: readonly Point2D[], scale: number): Point2D[] {
  const c = polygonCentroid(ccwPoly);
  return ccwPoly.map((p) => ({
    x: c.x + (p.x - c.x) * scale,
    y: c.y + (p.y - c.y) * scale,
  }));
}

/**
 * Inset (positive amount) or outset (negative amount) a simple polygon;
 * falls back safely on tiny polygons so it never throws or returns an empty polygon.
 */
export function insetPolygon(poly: readonly Point2D[], amount: number): Point2D[] {
  if (poly.length < 3 || !Number.isFinite(amount) || Math.abs(amount) <= 1e-9) {
    return clonePoints(getFinitePoints(poly));
  }

  const ccw = ensureCounterClockwise(cleanPolygonVertices(poly));
  if (ccw.length < 3) {
    return clonePoints(getFinitePoints(poly));
  }

  const origArea = polygonArea(ccw);
  if (origArea <= MIN_POLYGON_AREA) {
    return ccw;
  }

  const convex = isConvexCcw(ccw);

  if (amount > 0) {
    if (convex) {
      const clipped = halfPlaneInsetConvex(ccw, amount);
      if (clipped.length >= 3 && polygonArea(clipped) >= MIN_POLYGON_AREA) {
        return clipped;
      }

      // Binary search for the largest safe inset that keeps a valid non-degenerate polygon
      let lo = 0;
      let hi = amount;
      let best: Point2D[] | null = null;
      const minTargetArea = Math.max(MIN_POLYGON_AREA, origArea * 0.02);

      for (let iter = 0; iter < 14; iter++) {
        const mid = (lo + hi) * 0.5;
        const candidate = halfPlaneInsetConvex(ccw, mid);
        if (candidate.length >= 3 && polygonArea(candidate) >= minTargetArea) {
          best = candidate;
          lo = mid;
        } else {
          hi = mid;
        }
      }

      if (best && best.length >= 3) {
        return best;
      }

      return scaleTowardCentroid(ccw, 0.5);
    }

    // Non-convex inset via miter offset with self-intersection check & safe centroid-scale fallback
    const mitered = miterOffsetPolygon(ccw, amount);
    const miteredSignedArea = polygonSignedArea(mitered);
    if (
      mitered.length >= 3 &&
      miteredSignedArea >= MIN_POLYGON_AREA &&
      miteredSignedArea < origArea &&
      !isSelfIntersectingPolygon(mitered)
    ) {
      return mitered;
    }

    const bounds = polygonBounds(ccw);
    const minDim = Math.max(1, Math.min(bounds.width, bounds.height));
    const safeScale = Math.max(0.15, Math.min(0.95, 1 - (2 * amount) / minDim));
    return scaleTowardCentroid(ccw, safeScale);
  }

  // Outset (amount < 0)
  const outset = miterOffsetPolygon(ccw, amount);
  const outsetSignedArea = polygonSignedArea(outset);
  if (
    outset.length >= 3 &&
    outsetSignedArea > origArea &&
    !isSelfIntersectingPolygon(outset)
  ) {
    return outset;
  }

  const bounds = polygonBounds(ccw);
  const minDim = Math.max(1, Math.min(bounds.width, bounds.height));
  const safeScale = 1 + (2 * Math.abs(amount)) / minDim;
  return scaleTowardCentroid(ccw, safeScale);
}

export function polygonToSvgPath(poly: readonly Point2D[]): string {
  const pts = getFinitePoints(poly);
  if (pts.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const cmd = i === 0 ? "M" : "L";
    parts.push(`${cmd} ${formatCoord(p.x)} ${formatCoord(p.y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

export function polygonToPointsAttr(poly: readonly Point2D[]): string {
  const pts = getFinitePoints(poly);
  if (pts.length === 0) return "";
  return pts.map((p) => `${formatCoord(p.x)},${formatCoord(p.y)}`).join(" ");
}
