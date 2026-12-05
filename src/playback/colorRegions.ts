import type { Point2D, Rect2D } from "@/types/comic";
import type { ColorWashStroke } from "@/types/playback";

export interface ColorRegionOptions {
  panelId: string;
  bounds: Rect2D;
  /** Maximum quantized palette clusters (k-means++). Default: 8. */
  maxColors?: number;
  /** Minimum connected region area as a ratio of panel area. Default: 0.008. */
  minRegionRatio?: number;
  /** Maximum number of output color wash strokes. Default: 90. */
  maxStrokes?: number;
  /** Luminance threshold in [0..1] above which low-chroma pixels are treated as white paper. Default: 0.94. */
  skipPaperLuminance?: number;
}

interface ResolvedColorRegionOptions {
  panelId: string;
  bounds: Rect2D;
  maxColors: number;
  minRegionRatio: number;
  maxStrokes: number;
  skipPaperLuminance: number;
}

interface ConnectedRegion {
  pixelIndices: number[];
  pixelCount: number;
  sumX: number;
  sumY: number;
  sumXX: number;
  sumXY: number;
  sumYY: number;
  minX: number;
  minY: number;
  sumR: number;
  sumG: number;
  sumB: number;
}

const ANALYSIS_MAX_SIDE = 160;
const PAPER_MAX_CHROMA = 0.08;
const MIN_SEED_DIST_SQ = 450; // ~21 RGB units
const KMEANS_MAX_ITERATIONS = 10;
const KMEANS_CONVERGENCE_SQ = 0.25;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function rgbToHex(r: number, g: number, b: number): string {
  const cr = clamp(Math.round(r), 0, 255);
  const cg = clamp(Math.round(g), 0, 255);
  const cb = clamp(Math.round(b), 0, 255);
  return `#${cr.toString(16).padStart(2, "0")}${cg.toString(16).padStart(2, "0")}${cb.toString(16).padStart(2, "0")}`;
}

function weightedColorDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return 0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db;
}

function resolveOptions(opts: ColorRegionOptions): ResolvedColorRegionOptions {
  return {
    panelId: opts.panelId,
    bounds: opts.bounds,
    maxColors: clamp(Math.round(opts.maxColors ?? 8), 2, 16),
    minRegionRatio: clamp(opts.minRegionRatio ?? 0.008, 0.0005, 0.5),
    maxStrokes: clamp(Math.round(opts.maxStrokes ?? 90), 1, 500),
    skipPaperLuminance: clamp(opts.skipPaperLuminance ?? 0.94, 0.5, 1.0),
  };
}

/**
 * Downscales source RGBA into a compact analysis grid (~160px max side),
 * excluding ink pixels, transparent pixels, and near-white paper pixels.
 */
function buildAnalysisGrid(
  rgba: Uint8ClampedArray | Uint8Array,
  inkMask: Uint8Array,
  width: number,
  height: number,
  skipPaperLuminance: number,
): {
  aw: number;
  ah: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  valid: Uint8Array;
  validCount: number;
} {
  const maxDim = Math.max(width, height);
  const scale = maxDim > ANALYSIS_MAX_SIDE ? ANALYSIS_MAX_SIDE / maxDim : 1;
  const aw = Math.max(1, Math.round(width * scale));
  const ah = Math.max(1, Math.round(height * scale));
  const count = aw * ah;

  const outR = new Float32Array(count);
  const outG = new Float32Array(count);
  const outB = new Float32Array(count);
  const valid = new Uint8Array(count);

  const hasMask = inkMask.length >= width * height;
  let validCount = 0;

  for (let ay = 0; ay < ah; ay++) {
    const sy0 = Math.floor((ay * height) / ah);
    const sy1 = Math.max(sy0 + 1, Math.floor(((ay + 1) * height) / ah));
    for (let ax = 0; ax < aw; ax++) {
      const sx0 = Math.floor((ax * width) / aw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((ax + 1) * width) / aw));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let nonInkCount = 0;
      let inkCount = 0;
      let totalCount = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const rowOffset = sy * width;
        for (let sx = sx0; sx < sx1; sx++) {
          const srcIdx = rowOffset + sx;
          totalCount++;
          if (hasMask && inkMask[srcIdx] !== 0) {
            inkCount++;
            continue;
          }
          const p = srcIdx * 4;
          const alpha = rgba[p + 3];
          if (alpha < 128) {
            continue;
          }
          sumR += rgba[p];
          sumG += rgba[p + 1];
          sumB += rgba[p + 2];
          nonInkCount++;
        }
      }

      if (nonInkCount === 0 || inkCount >= totalCount * 0.65) {
        continue;
      }

      const mr = sumR / nonInkCount;
      const mg = sumG / nonInkCount;
      const mb = sumB / nonInkCount;

      const lum = (0.2126 * mr + 0.7152 * mg + 0.0722 * mb) / 255;
      const maxC = Math.max(mr, mg, mb);
      const minC = Math.min(mr, mg, mb);
      const chroma = (maxC - minC) / 255;

      if (lum >= skipPaperLuminance && chroma < PAPER_MAX_CHROMA) {
        continue;
      }

      const dstIdx = ay * aw + ax;
      outR[dstIdx] = mr;
      outG[dstIdx] = mg;
      outB[dstIdx] = mb;
      valid[dstIdx] = 1;
      validCount++;
    }
  }

  return { aw, ah, r: outR, g: outG, b: outB, valid, validCount };
}

/**
 * Deterministic k-means++ initialization using a 6x6x6 RGB histogram,
 * followed by Lloyd's iterations. Zero randomness; identical inputs yield identical labels.
 */
function quantizeValidPixels(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  valid: Uint8Array,
  validCount: number,
  maxColors: number,
): Int16Array {
  const total = valid.length;
  const labels = new Int16Array(total);
  labels.fill(-1);

  if (validCount === 0) {
    return labels;
  }

  // 6x6x6 = 216 RGB histogram bins for fast deterministic seeding
  const BINS = 6;
  const BIN_TOTAL = BINS * BINS * BINS;
  const binCount = new Int32Array(BIN_TOTAL);
  const binSumR = new Float64Array(BIN_TOTAL);
  const binSumG = new Float64Array(BIN_TOTAL);
  const binSumB = new Float64Array(BIN_TOTAL);

  for (let i = 0; i < total; i++) {
    if (valid[i] === 0) continue;
    const br = Math.min(BINS - 1, (r[i] * BINS) >> 8);
    const bg = Math.min(BINS - 1, (g[i] * BINS) >> 8);
    const bb = Math.min(BINS - 1, (b[i] * BINS) >> 8);
    const bIdx = (br * BINS + bg) * BINS + bb;
    binCount[bIdx]++;
    binSumR[bIdx] += r[i];
    binSumG[bIdx] += g[i];
    binSumB[bIdx] += b[i];
  }

  const minBinSupport = Math.max(1, Math.floor(validCount * 0.002));
  const candidateBins: Array<{ r: number; g: number; b: number; count: number }> = [];
  for (let i = 0; i < BIN_TOTAL; i++) {
    if (binCount[i] >= minBinSupport) {
      const c = binCount[i];
      candidateBins.push({
        r: binSumR[i] / c,
        g: binSumG[i] / c,
        b: binSumB[i] / c,
        count: c,
      });
    }
  }

  // Fallback if all bins are tiny
  if (candidateBins.length === 0) {
    for (let i = 0; i < BIN_TOTAL; i++) {
      if (binCount[i] > 0) {
        const c = binCount[i];
        candidateBins.push({
          r: binSumR[i] / c,
          g: binSumG[i] / c,
          b: binSumB[i] / c,
          count: c,
        });
      }
    }
  }

  // Pick seed 0: most populated bin
  let firstIdx = 0;
  for (let i = 1; i < candidateBins.length; i++) {
    if (candidateBins[i].count > candidateBins[firstIdx].count) {
      firstIdx = i;
    }
  }

  const kLimit = Math.min(maxColors, candidateBins.length);
  const centR = new Float64Array(kLimit);
  const centG = new Float64Array(kLimit);
  const centB = new Float64Array(kLimit);
  centR[0] = candidateBins[firstIdx].r;
  centG[0] = candidateBins[firstIdx].g;
  centB[0] = candidateBins[firstIdx].b;
  let k = 1;

  // Deterministic k-means++ / weighted farthest-point seeding
  while (k < kLimit) {
    let bestBin = -1;
    let bestScore = -1;
    let bestRawDistSq = 0;

    for (let i = 0; i < candidateBins.length; i++) {
      const cand = candidateBins[i];
      let minDistSq = Number.POSITIVE_INFINITY;
      for (let c = 0; c < k; c++) {
        const d = weightedColorDistSq(cand.r, cand.g, cand.b, centR[c], centG[c], centB[c]);
        if (d < minDistSq) {
          minDistSq = d;
        }
      }
      const score = minDistSq * Math.sqrt(cand.count);
      if (score > bestScore) {
        bestScore = score;
        bestBin = i;
        bestRawDistSq = minDistSq;
      }
    }

    if (bestBin < 0 || bestRawDistSq < MIN_SEED_DIST_SQ) {
      break;
    }

    centR[k] = candidateBins[bestBin].r;
    centG[k] = candidateBins[bestBin].g;
    centB[k] = candidateBins[bestBin].b;
    k++;
  }

  // Lloyd's k-means iterations
  const clusterCount = new Int32Array(k);
  const clusterSumR = new Float64Array(k);
  const clusterSumG = new Float64Array(k);
  const clusterSumB = new Float64Array(k);

  for (let iter = 0; iter < KMEANS_MAX_ITERATIONS; iter++) {
    clusterCount.fill(0);
    clusterSumR.fill(0);
    clusterSumG.fill(0);
    clusterSumB.fill(0);

    for (let i = 0; i < total; i++) {
      if (valid[i] === 0) continue;
      const pr = r[i];
      const pg = g[i];
      const pb = b[i];

      let bestC = 0;
      let bestDist = weightedColorDistSq(pr, pg, pb, centR[0], centG[0], centB[0]);
      for (let c = 1; c < k; c++) {
        const d = weightedColorDistSq(pr, pg, pb, centR[c], centG[c], centB[c]);
        if (d < bestDist) {
          bestDist = d;
          bestC = c;
        }
      }

      labels[i] = bestC;
      clusterCount[bestC]++;
      clusterSumR[bestC] += pr;
      clusterSumG[bestC] += pg;
      clusterSumB[bestC] += pb;
    }

    let maxShiftSq = 0;
    for (let c = 0; c < k; c++) {
      if (clusterCount[c] === 0) continue;
      const nr = clusterSumR[c] / clusterCount[c];
      const ng = clusterSumG[c] / clusterCount[c];
      const nb = clusterSumB[c] / clusterCount[c];
      const dr = nr - centR[c];
      const dg = ng - centG[c];
      const db = nb - centB[c];
      const shiftSq = dr * dr + dg * dg + db * db;
      if (shiftSq > maxShiftSq) {
        maxShiftSq = shiftSq;
      }
      centR[c] = nr;
      centG[c] = ng;
      centB[c] = nb;
    }

    if (maxShiftSq < KMEANS_CONVERGENCE_SQ) {
      break;
    }
  }

  return labels;
}

/**
 * Single-pass 3x3 majority smoothing on isolated label speckles so anti-aliased
 * ink edges coalesce cleanly with their surrounding color zone.
 */
function smoothLabelSpeckles(labels: Int16Array, aw: number, ah: number): Int16Array {
  if (aw < 3 || ah < 3) {
    return labels;
  }
  const out = new Int16Array(labels);
  const neighborLabels = new Int16Array(8);

  for (let y = 1; y < ah - 1; y++) {
    const row = y * aw;
    for (let x = 1; x < aw - 1; x++) {
      const idx = row + x;
      const selfLabel = labels[idx];
      if (selfLabel < 0) continue;

      let count = 0;
      let sameCount = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const nRow = (y + dy) * aw;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nl = labels[nRow + x + dx];
          if (nl < 0) continue;
          if (nl === selfLabel) {
            sameCount++;
          } else {
            neighborLabels[count++] = nl;
          }
        }
      }

      if (sameCount <= 1 && count >= 5) {
        // Find dominant alternative neighbor label
        let bestLabel = -1;
        let bestFreq = 0;
        for (let i = 0; i < count; i++) {
          const cand = neighborLabels[i];
          let freq = 1;
          for (let j = i + 1; j < count; j++) {
            if (neighborLabels[j] === cand) freq++;
          }
          if (freq > bestFreq) {
            bestFreq = freq;
            bestLabel = cand;
          }
        }
        if (bestLabel >= 0 && bestFreq >= 5) {
          out[idx] = bestLabel;
        }
      }
    }
  }

  return out;
}

/**
 * 4-connected BFS component extraction over quantized color labels.
 */
function extractConnectedRegions(
  labels: Int16Array,
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  aw: number,
  ah: number,
  minRegionRatio: number,
): ConnectedRegion[] {
  const total = aw * ah;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const minPixels = Math.max(4, Math.floor(total * minRegionRatio));
  const regions: ConnectedRegion[] = [];
  let largestFallback: ConnectedRegion | null = null;

  for (let start = 0; start < total; start++) {
    const targetLabel = labels[start];
    if (targetLabel < 0 || visited[start] !== 0) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    const pixelIndices: number[] = [];
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    let sumYY = 0;
    let minX = aw;
    let minY = ah;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    while (head < tail) {
      const idx = queue[head++];
      pixelIndices.push(idx);

      const x = idx % aw;
      const y = (idx - x) / aw;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
      sumYY += y * y;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      sumR += r[idx];
      sumG += g[idx];
      sumB += b[idx];

      // 4-connected neighbors
      if (x > 0) {
        const left = idx - 1;
        if (visited[left] === 0 && labels[left] === targetLabel) {
          visited[left] = 1;
          queue[tail++] = left;
        }
      }
      if (x + 1 < aw) {
        const right = idx + 1;
        if (visited[right] === 0 && labels[right] === targetLabel) {
          visited[right] = 1;
          queue[tail++] = right;
        }
      }
      if (y > 0) {
        const up = idx - aw;
        if (visited[up] === 0 && labels[up] === targetLabel) {
          visited[up] = 1;
          queue[tail++] = up;
        }
      }
      if (y + 1 < ah) {
        const down = idx + aw;
        if (visited[down] === 0 && labels[down] === targetLabel) {
          visited[down] = 1;
          queue[tail++] = down;
        }
      }
    }

    const region: ConnectedRegion = {
      pixelIndices,
      pixelCount: pixelIndices.length,
      sumX,
      sumY,
      sumXX,
      sumXY,
      sumYY,
      minX,
      minY,
      sumR,
      sumG,
      sumB,
    };

    if (!largestFallback || region.pixelCount > largestFallback.pixelCount) {
      largestFallback = region;
    }

    if (region.pixelCount >= minPixels) {
      regions.push(region);
    }
  }

  if (regions.length === 0 && largestFallback && largestFallback.pixelCount >= 4) {
    regions.push(largestFallback);
  }

  // Largest-area background washes first -> smaller foreground accents last.
  regions.sort((a, bRegion) => {
    if (bRegion.pixelCount !== a.pixelCount) {
      return bRegion.pixelCount - a.pixelCount;
    }
    if (a.minY !== bRegion.minY) {
      return a.minY - bRegion.minY;
    }
    return a.minX - bRegion.minX;
  });

  return regions;
}

/**
 * Generates PCA-oriented sweeping curved brush paths for a connected color region,
 * mapped cleanly into page-space `bounds`.
 */
function buildRegionWashStrokes(
  region: ConnectedRegion,
  aw: number,
  ah: number,
  panelId: string,
  bounds: Rect2D,
  passes: number,
  startStrokeIndex: number,
): ColorWashStroke[] {
  const n = region.pixelCount;
  const mx = region.sumX / n;
  const my = region.sumY / n;

  // 2x2 covariance matrix
  const cxx = Math.max(0, region.sumXX / n - mx * mx);
  const cyy = Math.max(0, region.sumYY / n - my * my);
  const cxy = region.sumXY / n - mx * my;

  // Closed-form principal eigenvector angle
  let theta: number;
  if (Math.abs(cxx - cyy) < 1e-6 && Math.abs(cxy) < 1e-6) {
    // Isotropic region (circle/square): use natural painterly diagonal sweep
    theta = -Math.PI / 6;
  } else {
    theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  }

  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  const vx = -uy;
  const vy = ux;

  // Project region pixels into PCA local coordinates (s along major axis, t along minor axis)
  const projS = new Float32Array(n);
  const projT = new Float32Array(n);
  let sMin = Number.POSITIVE_INFINITY;
  let sMax = Number.NEGATIVE_INFINITY;
  let tMin = Number.POSITIVE_INFINITY;
  let tMax = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < n; i++) {
    const idx = region.pixelIndices[i];
    const px = idx % aw;
    const py = (idx - px) / aw;
    const dx = px - mx;
    const dy = py - my;
    const s = dx * ux + dy * uy;
    const t = dx * vx + dy * vy;
    projS[i] = s;
    projT[i] = t;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
  }

  const sSpan = Math.max(1, sMax - sMin);
  const tSpan = Math.max(1, tMax - tMin);

  const scaleX = bounds.width / aw;
  const scaleY = bounds.height / ah;
  const avgScale = 0.5 * (scaleX + scaleY);
  const minBoundDim = Math.min(bounds.width, bounds.height);

  const areaRatio = n / (aw * ah);
  const regionArea = areaRatio * bounds.width * bounds.height;
  const color = rgbToHex(region.sumR / n, region.sumG / n, region.sumB / n);

  // Larger background washes are slightly softer/translucent; small accents are richer
  const opacity = clamp(0.84 - Math.sqrt(areaRatio) * 0.24, 0.6, 0.86);

  const bandThickness = tSpan / passes;
  const brushWidth = clamp(
    Math.max(bandThickness * 1.35, 2.5) * avgScale,
    Math.max(4, minBoundDim * 0.025),
    minBoundDim * 0.36,
  );

  const toPagePoint = (s: number, t: number): Point2D => {
    const ax = mx + s * ux + t * vx;
    const ay = my + s * uy + t * vy;
    const x = clamp(bounds.x + ((ax + 0.5) / aw) * bounds.width, bounds.x, bounds.x + bounds.width);
    const y = clamp(bounds.y + ((ay + 0.5) / ah) * bounds.height, bounds.y, bounds.y + bounds.height);
    return { x, y };
  };

  const numSlices = clamp(Math.round(sSpan / 7) + 2, 4, 12);
  const sliceSumS = new Float64Array(numSlices);
  const sliceSumT = new Float64Array(numSlices);
  const sliceCount = new Int32Array(numSlices);

  const strokes: ColorWashStroke[] = [];
  const curveAmp = Math.min(bandThickness * 0.16, sSpan * 0.04);

  for (let pass = 0; pass < passes; pass++) {
    const bandLow = tMin + (pass * tSpan) / passes;
    const bandHigh = tMin + ((pass + 1) * tSpan) / passes;
    const bandMid = 0.5 * (bandLow + bandHigh);
    const bandPad = Math.max(0.75, bandThickness * 0.2);

    sliceSumS.fill(0);
    sliceSumT.fill(0);
    sliceCount.fill(0);

    let bandSMin = Number.POSITIVE_INFINITY;
    let bandSMax = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < n; i++) {
      const t = projT[i];
      if (t < bandLow - bandPad || t > bandHigh + bandPad) continue;
      const s = projS[i];
      if (s < bandSMin) bandSMin = s;
      if (s > bandSMax) bandSMax = s;

      const normS = clamp((s - sMin) / sSpan, 0, 0.999999);
      const bin = Math.floor(normS * numSlices);
      sliceSumS[bin] += s;
      sliceSumT[bin] += t;
      sliceCount[bin]++;
    }

    const points: Point2D[] = [];
    const directionSign = pass % 2 === 0 ? 1 : -1;

    for (let b = 0; b < numSlices; b++) {
      if (sliceCount[b] === 0) continue;
      const avgS = sliceSumS[b] / sliceCount[b];
      const avgT = sliceSumT[b] / sliceCount[b];
      const frac = numSlices > 1 ? b / (numSlices - 1) : 0.5;
      // Subtle sinusoidal painterly sweep curve along the principal axis
      const arcOffset = Math.sin(frac * Math.PI) * curveAmp * directionSign;
      points.push(toPagePoint(avgS, avgT + arcOffset));
    }

    // Ensure every stroke has at least 2 distinct endpoints for Canvas2D stroke rendering
    if (points.length < 2) {
      const startS = Number.isFinite(bandSMin) ? bandSMin : sMin;
      const endS = Number.isFinite(bandSMax) && bandSMax > startS + 0.5 ? bandSMax : startS + Math.max(1.5, sSpan * 0.5);
      const midS = 0.5 * (startS + endS);
      points.length = 0;
      points.push(toPagePoint(startS, bandMid));
      points.push(toPagePoint(midS, bandMid + curveAmp * directionSign));
      points.push(toPagePoint(endS, bandMid));
    }

    // Alternate stroke direction on odd passes for natural back-and-forth painting flow
    if (pass % 2 === 1) {
      points.reverse();
    }

    strokes.push({
      id: `${panelId}-wash-${startStrokeIndex + strokes.length}`,
      panelId,
      color,
      points,
      brushWidth,
      opacity,
      regionArea,
    });
  }

  return strokes;
}

function runExtractColorWashStrokes(
  rgba: Uint8ClampedArray | Uint8Array,
  inkMask: Uint8Array,
  width: number,
  height: number,
  opts: ColorRegionOptions,
): ColorWashStroke[] {
  if (
    width <= 0 ||
    height <= 0 ||
    opts.bounds.width <= 0 ||
    opts.bounds.height <= 0 ||
    rgba.length < width * height * 4
  ) {
    return [];
  }

  const resolved = resolveOptions(opts);
  const grid = buildAnalysisGrid(rgba, inkMask, width, height, resolved.skipPaperLuminance);
  if (grid.validCount === 0) {
    return [];
  }

  const rawLabels = quantizeValidPixels(
    grid.r,
    grid.g,
    grid.b,
    grid.valid,
    grid.validCount,
    resolved.maxColors,
  );
  const labels = smoothLabelSpeckles(rawLabels, grid.aw, grid.ah);
  const regions = extractConnectedRegions(
    labels,
    grid.r,
    grid.g,
    grid.b,
    grid.aw,
    grid.ah,
    resolved.minRegionRatio,
  );

  if (regions.length === 0) {
    return [];
  }

  // Keep up to maxStrokes regions; allocate 1 base pass each, then distribute extra passes to largest zones
  const keptCount = Math.min(regions.length, resolved.maxStrokes);
  const passCounts = new Int32Array(keptCount);
  passCounts.fill(1);
  let remainingBudget = resolved.maxStrokes - keptCount;

  const gridArea = grid.aw * grid.ah;
  for (let i = 0; i < keptCount && remainingBudget > 0; i++) {
    const areaRatio = regions[i].pixelCount / gridArea;
    const desiredExtra =
      areaRatio >= 0.25 ? 4 : areaRatio >= 0.12 ? 3 : areaRatio >= 0.05 ? 2 : areaRatio >= 0.02 ? 1 : 0;
    const grant = Math.min(desiredExtra, remainingBudget);
    passCounts[i] += grant;
    remainingBudget -= grant;
  }

  const result: ColorWashStroke[] = [];
  for (let i = 0; i < keptCount; i++) {
    const regionStrokes = buildRegionWashStrokes(
      regions[i],
      grid.aw,
      grid.ah,
      resolved.panelId,
      resolved.bounds,
      passCounts[i],
      result.length,
    );
    for (let j = 0; j < regionStrokes.length; j++) {
      result.push(regionStrokes[j]);
    }
  }

  return result;
}

/**
 * Quantizes non-ink pixels, extracts connected/clustered regions, computes 2D PCA principal axis
 * per region, and emits feathered ColorWashStroke[] mapped to page-space `bounds`,
 * ordered largest-area background washes first -> smaller foreground accents last.
 */
export function extractColorWashStrokes(
  rgba: Uint8ClampedArray | Uint8Array,
  inkMask: Uint8Array,
  width: number,
  height: number,
  opts: ColorRegionOptions,
): ColorWashStroke[];
export function extractColorWashStrokes(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  inkMask: Uint8Array,
  panelId: string,
  bounds: Rect2D,
  opts?: Partial<Omit<ColorRegionOptions, "panelId" | "bounds">>,
): ColorWashStroke[];
export function extractColorWashStrokes(
  rgba: Uint8ClampedArray | Uint8Array,
  arg2: Uint8Array | number,
  arg3: number,
  arg4: number | Uint8Array,
  arg5: ColorRegionOptions | string,
  arg6?: Rect2D,
  arg7?: Partial<Omit<ColorRegionOptions, "panelId" | "bounds">>,
): ColorWashStroke[] {
  if (typeof arg2 === "number") {
    const width = arg2;
    const height = arg3;
    const inkMask = arg4 as Uint8Array;
    const panelId = arg5 as string;
    const bounds = arg6 as Rect2D;
    return runExtractColorWashStrokes(rgba, inkMask, width, height, {
      ...arg7,
      panelId,
      bounds,
    });
  }

  return runExtractColorWashStrokes(
    rgba,
    arg2,
    arg3,
    arg4 as number,
    arg5 as ColorRegionOptions,
  );
}
