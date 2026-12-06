import type { Point2D, Rect2D } from "@/types/comic";
import type { ColorWashStroke } from "@/types/playback";
import { computeStructureTensor, gaussianBlur } from "./xdog";

export interface Stage1EtfInput {
  width: number;
  height: number;
  tx: Float32Array;
  ty: Float32Array;
  coherence: Float32Array;
  gradientMag: Float32Array;
  edgeStrength?: Float32Array;
}

export interface ColorRegionOptions {
  panelId: string;
  bounds: Rect2D;
  /** Maximum quantized palette clusters (CIE Lab k-means++). Default: 8. */
  maxColors?: number;
  /** Minimum connected region area ratio (kept for backwards compatibility). */
  minRegionRatio?: number;
  /** Maximum number of output painterly reveal strokes. Default: 125. */
  maxStrokes?: number;
  /** Legacy paper luminance threshold (kept for backwards compatibility). */
  skipPaperLuminance?: number;
  /** Optional Stage 1 ETF field to reuse directly without recomputing structure tensors. */
  stage1Field?: Stage1EtfInput;
}

interface LabGrid {
  aw: number;
  ah: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  L: Float32Array;
  a: Float32Array;
  bLab: Float32Array;
  opaque: Uint8Array;
  opaqueCount: number;
  tx: Float32Array;
  ty: Float32Array;
  coherence: Float32Array;
  grad: Float32Array;
  inkBarrier: Float32Array;
}

interface LabCluster {
  id: number;
  cL: number;
  ca: number;
  cb: number;
  area: number;
  normalizedArea: number;
  borderTouchRatio: number;
  bgScore: number;
  color: string;
}

interface PassConfig {
  pass: 0 | 1 | 2;
  radiusRatio: number;
  spacingMul: number;
  maxSteps: number;
  maxDeltaE: number;
  opacity: number;
  maxPassStrokes: number;
  useInkBarrier: boolean;
  detailPass: boolean;
}

const ANALYSIS_MAX_SIDE = 160;
const KMEANS_MAX_ITERATIONS = 10;
const KMEANS_CONVERGENCE_SQ = 0.5;
const MIN_SEED_DELTA_E_SQ = 100; // ΔE >= 10
const FALLBACK_ANGLE = (-28 * Math.PI) / 180;
const FALLBACK_TX = Math.cos(FALLBACK_ANGLE);
const FALLBACK_TY = Math.sin(FALLBACK_ANGLE);
const TWO_OPT_WINDOW = 10;
const TWO_OPT_PASSES = 2;

// Precomputed sRGB [0..255] -> linear RGB [0..1] LUT for fast CIE Lab conversion
const SRGB_TO_LINEAR_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    lut[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  return lut;
})();

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function rgbToHex(r: number, g: number, b: number): string {
  const cr = clamp(Math.round(r), 0, 255);
  const cg = clamp(Math.round(g), 0, 255);
  const cb = clamp(Math.round(b), 0, 255);
  return `#${cr.toString(16).padStart(2, "0")}${cg.toString(16).padStart(2, "0")}${cb.toString(16).padStart(2, "0")}`;
}

function rgbToLab(
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const rl = SRGB_TO_LINEAR_LUT[clamp(Math.round(r), 0, 255)];
  const gl = SRGB_TO_LINEAR_LUT[clamp(Math.round(g), 0, 255)];
  const bl = SRGB_TO_LINEAR_LUT[clamp(Math.round(b), 0, 255)];

  // D65 sRGB -> XYZ normalized by reference white (0.95047, 1.00000, 1.08883)
  const xn = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const yn = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const zn = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;

  const fx = xn > 0.008856 ? Math.cbrt(xn) : 7.787 * xn + 16 / 116;
  const fy = yn > 0.008856 ? Math.cbrt(yn) : 7.787 * yn + 16 / 116;
  const fz = zn > 0.008856 ? Math.cbrt(zn) : 7.787 * zn + 16 / 116;

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * Downsamples RGBA + Stage 1 ETF (or computes ETF directly at 160px) and converts
 * opaque pixels (alpha >= 32) to CIE Lab.
 */
function buildLabAndEtfGrid(
  rgba: Uint8ClampedArray | Uint8Array,
  inkMask: Uint8Array,
  width: number,
  height: number,
  stage1Field?: Stage1EtfInput,
): LabGrid {
  const maxDim = Math.max(width, height);
  const scale = maxDim > ANALYSIS_MAX_SIDE ? ANALYSIS_MAX_SIDE / maxDim : 1;
  const aw = Math.max(1, Math.round(width * scale));
  const ah = Math.max(1, Math.round(height * scale));
  const count = aw * ah;

  const outR = new Float32Array(count);
  const outG = new Float32Array(count);
  const outB = new Float32Array(count);
  const outL = new Float32Array(count);
  const outA = new Float32Array(count);
  const outBLab = new Float32Array(count);
  const opaque = new Uint8Array(count);
  const inkBarrier = new Float32Array(count);
  const gray160 = new Float32Array(count);

  const hasMask = inkMask.length >= width * height;
  let opaqueCount = 0;

  for (let ay = 0; ay < ah; ay++) {
    const sy0 = Math.floor((ay * height) / ah);
    const sy1 = Math.max(sy0 + 1, Math.floor(((ay + 1) * height) / ah));
    for (let ax = 0; ax < aw; ax++) {
      const sx0 = Math.floor((ax * width) / aw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((ax + 1) * width) / aw));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let opN = 0;
      let inkN = 0;
      let totalN = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const row = sy * width;
        for (let sx = sx0; sx < sx1; sx++) {
          const srcIdx = row + sx;
          totalN++;
          if (hasMask && inkMask[srcIdx] !== 0) {
            inkN++;
          }
          const p = srcIdx * 4;
          const alpha = rgba[p + 3];
          if (alpha < 32) continue;
          sumR += rgba[p];
          sumG += rgba[p + 1];
          sumB += rgba[p + 2];
          opN++;
        }
      }

      const dstIdx = ay * aw + ax;
      if (hasMask && totalN > 0) {
        inkBarrier[dstIdx] = inkN / totalN;
      }

      if (opN === 0 || opN < totalN * 0.25) {
        gray160[dstIdx] = 1;
        continue;
      }

      const mr = sumR / opN;
      const mg = sumG / opN;
      const mb = sumB / opN;
      outR[dstIdx] = mr;
      outG[dstIdx] = mg;
      outB[dstIdx] = mb;
      gray160[dstIdx] = (0.299 * mr + 0.587 * mg + 0.114 * mb) / 255;

      const [L, a, bLab] = rgbToLab(mr, mg, mb);
      outL[dstIdx] = L;
      outA[dstIdx] = a;
      outBLab[dstIdx] = bLab;
      opaque[dstIdx] = 1;
      opaqueCount++;
    }
  }

  let tx: Float32Array;
  let ty: Float32Array;
  let coherence: Float32Array;
  let grad: Float32Array;

  if (
    stage1Field &&
    stage1Field.width > 0 &&
    stage1Field.height > 0 &&
    stage1Field.tx.length >= stage1Field.width * stage1Field.height
  ) {
    // Nematic doubled-angle downsampling of Stage 1 ETF to 160px grid
    const sw = stage1Field.width;
    const sh = stage1Field.height;
    tx = new Float32Array(count);
    ty = new Float32Array(count);
    coherence = new Float32Array(count);
    grad = new Float32Array(count);
    const sEdge = stage1Field.edgeStrength;

    for (let ay = 0; ay < ah; ay++) {
      const sy0 = Math.floor((ay * sh) / ah);
      const sy1 = Math.max(sy0 + 1, Math.floor(((ay + 1) * sh) / ah));
      for (let ax = 0; ax < aw; ax++) {
        const sx0 = Math.floor((ax * sw) / aw);
        const sx1 = Math.max(sx0 + 1, Math.floor(((ax + 1) * sw) / aw));

        let sumCos2 = 0;
        let sumSin2 = 0;
        let sumCoh = 0;
        let maxGrad = 0;
        let maxEdge = 0;
        let n = 0;

        for (let sy = sy0; sy < sy1; sy++) {
          const row = sy * sw;
          for (let sx = sx0; sx < sx1; sx++) {
            const idx = row + sx;
            const c = stage1Field.coherence[idx];
            const wgt = c + 0.05;
            const txi = stage1Field.tx[idx];
            const tyi = stage1Field.ty[idx];
            sumCos2 += wgt * (txi * txi - tyi * tyi);
            sumSin2 += wgt * (2 * txi * tyi);
            sumCoh += c;
            const g = stage1Field.gradientMag[idx];
            if (g > maxGrad) maxGrad = g;
            if (sEdge) {
              const e = sEdge[idx];
              if (e > maxEdge) maxEdge = e;
            }
            n++;
          }
        }

        const dstIdx = ay * aw + ax;
        const mag2 = Math.hypot(sumCos2, sumSin2);
        if (mag2 > 1e-6) {
          const halfAng = 0.5 * Math.atan2(sumSin2, sumCos2);
          tx[dstIdx] = Math.cos(halfAng);
          ty[dstIdx] = Math.sin(halfAng);
        } else {
          tx[dstIdx] = FALLBACK_TX;
          ty[dstIdx] = FALLBACK_TY;
        }
        coherence[dstIdx] = n > 0 ? sumCoh / n : 0;
        grad[dstIdx] = maxGrad;
        if (maxEdge > inkBarrier[dstIdx]) {
          inkBarrier[dstIdx] = maxEdge;
        }
      }
    }
  } else {
    const smooth160 = gaussianBlur(gray160, aw, ah, 0.75);
    const st = computeStructureTensor(smooth160, aw, ah, 1.5);
    tx = st.tx;
    ty = st.ty;
    coherence = st.coherence;
    grad = st.gradientMag;
    for (let i = 0; i < count; i++) {
      if (st.gradientMag[i] > inkBarrier[i]) {
        inkBarrier[i] = st.gradientMag[i];
      }
    }
  }

  return {
    aw,
    ah,
    r: outR,
    g: outG,
    b: outB,
    L: outL,
    a: outA,
    bLab: outBLab,
    opaque,
    opaqueCount,
    tx,
    ty,
    coherence,
    grad,
    inkBarrier,
  };
}

/**
 * Detects pure B&W / line-art panels (`meanChroma < 4 && pctNonPaper < 0.08`) so
 * coloring/line-art panels stay crisp pure B&W ink with zero artificial wash.
 */
function isBwLineDrawing(grid: LabGrid): boolean {
  if (grid.opaqueCount === 0) return true;
  const count = grid.aw * grid.ah;
  let chromaSum = 0;
  let nonPaperCount = 0;

  for (let i = 0; i < count; i++) {
    if (grid.opaque[i] === 0) continue;
    const chroma = Math.hypot(grid.a[i], grid.bLab[i]);
    chromaSum += chroma;
    const L = grid.L[i];
    // Near-white paper OR crisp neutral dark ink lines do not count as colored/shaded fills
    const isPaper = L >= 90 && chroma < 6;
    const isNeutralInkLine = grid.inkBarrier[i] >= 0.25 && chroma < 5 && L < 45;
    if (!isPaper && !isNeutralInkLine) {
      nonPaperCount++;
    }
  }

  const meanChroma = chromaSum / grid.opaqueCount;
  const pctNonPaper = nonPaperCount / grid.opaqueCount;
  return meanChroma < 4 && pctNonPaper < 0.08;
}

/**
 * Deterministic area-weighted CIE Lab k-means++ (K = 8, max 10 iters), returning
 * cluster labels per pixel and background-to-foreground sorted cluster metadata.
 */
function clusterLabAndScoreBackground(
  grid: LabGrid,
  maxColors: number,
): { labels: Int16Array; clusters: LabCluster[]; meanDeltaEFromCluster: number } {
  const { aw, ah, L, a, bLab, r, g, b, opaque, opaqueCount } = grid;
  const total = aw * ah;
  const labels = new Int16Array(total);
  labels.fill(-1);

  if (opaqueCount === 0) {
    return { labels, clusters: [], meanDeltaEFromCluster: 0 };
  }

  // Deterministic 6x6x6 CIE Lab histogram for area-weighted k-means++ seeding
  const BINS = 6;
  const BIN_TOTAL = BINS * BINS * BINS;
  const binCount = new Int32Array(BIN_TOTAL);
  const binSumL = new Float64Array(BIN_TOTAL);
  const binSumA = new Float64Array(BIN_TOTAL);
  const binSumB = new Float64Array(BIN_TOTAL);

  for (let i = 0; i < total; i++) {
    if (opaque[i] === 0) continue;
    const bL = clamp(Math.floor((L[i] / 100.01) * BINS), 0, BINS - 1);
    const bA = clamp(Math.floor(((a[i] + 96) / 192.01) * BINS), 0, BINS - 1);
    const bB = clamp(Math.floor(((bLab[i] + 96) / 192.01) * BINS), 0, BINS - 1);
    const bIdx = (bL * BINS + bA) * BINS + bB;
    binCount[bIdx]++;
    binSumL[bIdx] += L[i];
    binSumA[bIdx] += a[i];
    binSumB[bIdx] += bLab[i];
  }

  const minBinSupport = Math.max(1, Math.floor(opaqueCount * 0.002));
  const candidateBins: Array<{ L: number; a: number; b: number; count: number }> = [];
  for (let i = 0; i < BIN_TOTAL; i++) {
    if (binCount[i] >= minBinSupport) {
      const c = binCount[i];
      candidateBins.push({
        L: binSumL[i] / c,
        a: binSumA[i] / c,
        b: binSumB[i] / c,
        count: c,
      });
    }
  }
  if (candidateBins.length === 0) {
    for (let i = 0; i < BIN_TOTAL; i++) {
      if (binCount[i] > 0) {
        const c = binCount[i];
        candidateBins.push({
          L: binSumL[i] / c,
          a: binSumA[i] / c,
          b: binSumB[i] / c,
          count: c,
        });
      }
    }
  }

  let firstIdx = 0;
  for (let i = 1; i < candidateBins.length; i++) {
    if (candidateBins[i].count > candidateBins[firstIdx].count) {
      firstIdx = i;
    }
  }

  const kLimit = Math.min(maxColors, candidateBins.length);
  const centL = new Float64Array(kLimit);
  const centA = new Float64Array(kLimit);
  const centB = new Float64Array(kLimit);
  centL[0] = candidateBins[firstIdx].L;
  centA[0] = candidateBins[firstIdx].a;
  centB[0] = candidateBins[firstIdx].b;
  let k = 1;

  // Deterministic area-weighted k-means++ seeding (maximize D^2 * count)
  while (k < kLimit) {
    let bestBin = -1;
    let bestScore = -1;
    let bestRawDistSq = 0;

    for (let i = 0; i < candidateBins.length; i++) {
      const cand = candidateBins[i];
      let minDistSq = Infinity;
      for (let c = 0; c < k; c++) {
        const dL = cand.L - centL[c];
        const da = cand.a - centA[c];
        const db = cand.b - centB[c];
        const d2 = dL * dL + da * da + db * db;
        if (d2 < minDistSq) minDistSq = d2;
      }
      const score = minDistSq * cand.count;
      if (score > bestScore) {
        bestScore = score;
        bestBin = i;
        bestRawDistSq = minDistSq;
      }
    }

    if (bestBin < 0 || bestRawDistSq < MIN_SEED_DELTA_E_SQ) {
      break;
    }

    centL[k] = candidateBins[bestBin].L;
    centA[k] = candidateBins[bestBin].a;
    centB[k] = candidateBins[bestBin].b;
    k++;
  }

  const clusterCount = new Int32Array(k);
  const sumL = new Float64Array(k);
  const sumA = new Float64Array(k);
  const sumB = new Float64Array(k);

  for (let iter = 0; iter < KMEANS_MAX_ITERATIONS; iter++) {
    clusterCount.fill(0);
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);

    for (let i = 0; i < total; i++) {
      if (opaque[i] === 0) continue;
      const pL = L[i];
      const pa = a[i];
      const pb = bLab[i];

      let bestC = 0;
      const dL0 = pL - centL[0];
      const da0 = pa - centA[0];
      const db0 = pb - centB[0];
      let bestD2 = dL0 * dL0 + da0 * da0 + db0 * db0;

      for (let c = 1; c < k; c++) {
        const dL = pL - centL[c];
        const da = pa - centA[c];
        const db = pb - centB[c];
        const d2 = dL * dL + da * da + db * db;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestC = c;
        }
      }

      labels[i] = bestC;
      clusterCount[bestC]++;
      sumL[bestC] += pL;
      sumA[bestC] += pa;
      sumB[bestC] += pb;
    }

    let maxShiftSq = 0;
    for (let c = 0; c < k; c++) {
      if (clusterCount[c] === 0) continue;
      const nL = sumL[c] / clusterCount[c];
      const nA = sumA[c] / clusterCount[c];
      const nB = sumB[c] / clusterCount[c];
      const shiftSq =
        (nL - centL[c]) ** 2 + (nA - centA[c]) ** 2 + (nB - centB[c]) ** 2;
      if (shiftSq > maxShiftSq) maxShiftSq = shiftSq;
      centL[c] = nL;
      centA[c] = nA;
      centB[c] = nB;
    }

    if (maxShiftSq < KMEANS_CONVERGENCE_SQ) {
      break;
    }
  }

  // Score clusters for background-to-foreground ordering:
  // bgScore = 0.55 * borderTouchRatio + 0.45 * normalizedArea
  const borderCount = new Int32Array(k);
  const sumR = new Float64Array(k);
  const sumG = new Float64Array(k);
  const sumBlue = new Float64Array(k);
  let totalBorderOpaque = 0;
  let deltaESum = 0;

  const borderMargin = Math.max(1, Math.min(2, Math.floor(Math.min(aw, ah) * 0.02)));

  for (let y = 0; y < ah; y++) {
    const isBorderY = y < borderMargin || y >= ah - borderMargin;
    const row = y * aw;
    for (let x = 0; x < aw; x++) {
      const idx = row + x;
      const c = labels[idx];
      if (c < 0) continue;

      sumR[c] += r[idx];
      sumG[c] += g[idx];
      sumBlue[c] += b[idx];
      deltaESum += Math.hypot(
        L[idx] - centL[c],
        a[idx] - centA[c],
        bLab[idx] - centB[c],
      );

      if (isBorderY || x < borderMargin || x >= aw - borderMargin) {
        borderCount[c]++;
        totalBorderOpaque++;
      }
    }
  }

  const clusters: LabCluster[] = [];
  for (let c = 0; c < k; c++) {
    const area = clusterCount[c];
    if (area <= 0) continue;
    const normalizedArea = area / opaqueCount;
    const borderTouchRatio =
      totalBorderOpaque > 0 ? borderCount[c] / totalBorderOpaque : 0;
    const bgScore = 0.55 * borderTouchRatio + 0.45 * normalizedArea;
    clusters.push({
      id: c,
      cL: centL[c],
      ca: centA[c],
      cb: centB[c],
      area,
      normalizedArea,
      borderTouchRatio,
      bgScore,
      color: rgbToHex(sumR[c] / area, sumG[c] / area, sumBlue[c] / area),
    });
  }

  // Descending bgScore -> sky/walls/floors first, characters/faces/accents last!
  clusters.sort((aCluster, bCluster) => {
    const diff = bCluster.bgScore - aCluster.bgScore;
    return diff !== 0 ? diff : bCluster.area - aCluster.area;
  });

  return {
    labels,
    clusters,
    meanDeltaEFromCluster: deltaESum / opaqueCount,
  };
}

function stampCoverageCircle(
  mask: Float32Array,
  aw: number,
  ah: number,
  cx: number,
  cy: number,
  radius: number,
  opacity: number,
): void {
  const rCeil = Math.ceil(radius);
  const x0 = Math.max(0, Math.floor(cx - rCeil));
  const x1 = Math.min(aw - 1, Math.ceil(cx + rCeil));
  const y0 = Math.max(0, Math.floor(cy - rCeil));
  const y1 = Math.min(ah - 1, Math.ceil(cy + rCeil));
  const r2 = radius * radius;
  const invR = 1 / Math.max(0.5, radius);

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const row = y * aw;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 >= r2) continue;
      const u = Math.sqrt(d2) * invR;
      const falloff = u <= 0.55 ? 1 : (1 - u) / 0.45;
      const alpha = opacity * falloff;
      const idx = row + x;
      mask[idx] = 1 - (1 - mask[idx]) * (1 - alpha);
    }
  }
}

function stampPolylineCoverage(
  mask: Float32Array,
  aw: number,
  ah: number,
  pts: Point2D[],
  radius: number,
  opacity: number,
): void {
  if (pts.length === 0) return;
  const step = Math.max(1, radius * 0.48);
  stampCoverageCircle(mask, aw, ah, pts[0].x, pts[0].y, radius, opacity);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const nSteps = Math.max(1, Math.ceil(dist / step));
    for (let s = 1; s <= nSteps; s++) {
      const frac = s / nSteps;
      stampCoverageCircle(
        mask,
        aw,
        ah,
        a.x + (b.x - a.x) * frac,
        a.y + (b.y - a.y) * frac,
        radius,
        opacity,
      );
    }
  }
}

/**
 * Samples Hertzmann-smoothed ETF flow direction at `(x, y)` with `-28°` fallback
 * in low-coherence smooth skies/gradients.
 */
function sampleHertzmannFlow(
  grid: LabGrid,
  x: number,
  y: number,
  prevVx: number,
  prevVy: number,
  isInit: boolean,
): { vx: number; vy: number } {
  const ix = clamp(Math.round(x), 0, grid.aw - 1);
  const iy = clamp(Math.round(y), 0, grid.ah - 1);
  const idx = iy * grid.aw + ix;

  let etx = grid.tx[idx];
  let ety = grid.ty[idx];
  const coh = grid.coherence[idx];

  // Blend low-coherence smooth areas toward natural -28° painterly diagonal
  let ftx = FALLBACK_TX;
  let fty = FALLBACK_TY;
  if (!isInit && ftx * prevVx + fty * prevVy < 0) {
    ftx = -ftx;
    fty = -fty;
  }

  const cohWeight = clamp(coh / 0.2, 0, 1);
  if (etx * ftx + ety * fty < 0) {
    etx = -etx;
    ety = -ety;
  }
  let alignedX = cohWeight * etx + (1 - cohWeight) * ftx;
  let alignedY = cohWeight * ety + (1 - cohWeight) * fty;
  const aLen = Math.hypot(alignedX, alignedY);
  if (aLen > 1e-6) {
    alignedX /= aLen;
    alignedY /= aLen;
  } else {
    alignedX = ftx;
    alignedY = fty;
  }

  if (isInit) {
    return { vx: alignedX, vy: alignedY };
  }

  if (alignedX * prevVx + alignedY * prevVy < 0) {
    alignedX = -alignedX;
    alignedY = -alignedY;
  }

  // Hertzmann curvature filter: normalize(0.70 * alignedEtf + 0.30 * prevV)
  const vx = 0.7 * alignedX + 0.3 * prevVx;
  const vy = 0.7 * alignedY + 0.3 * prevVy;
  const vLen = Math.hypot(vx, vy);
  if (vLen > 1e-6) {
    return { vx: vx / vLen, vy: vy / vLen };
  }
  return { vx: prevVx, vy: prevVy };
}

/**
 * Traces a single curved ETF-aligned painterly streamline bidirectionally from `(seedX, seedY)`.
 */
function tracePainterlyStreamline(
  grid: LabGrid,
  labels: Int16Array,
  passMask: Float32Array,
  seedX: number,
  seedY: number,
  seedCluster: number,
  radius: number,
  cfg: PassConfig,
): Point2D[] {
  const { aw, ah, L, a, bLab, opaque, inkBarrier } = grid;
  const seedIdx = seedY * aw + seedX;
  const sL = L[seedIdx];
  const sA = a[seedIdx];
  const sB = bLab[seedIdx];
  const maxDeltaESq = cfg.maxDeltaE * cfg.maxDeltaE;
  const stepLen = Math.max(1.5, 0.65 * radius);

  const initFlow = sampleHertzmannFlow(grid, seedX, seedY, FALLBACK_TX, FALLBACK_TY, true);

  const walkHalf = (dirSign: 1 | -1, maxHalfSteps: number): Point2D[] => {
    const pts: Point2D[] = [];
    let cx = seedX;
    let cy = seedY;
    let vx = initFlow.vx * dirSign;
    let vy = initFlow.vy * dirSign;

    for (let step = 0; step < maxHalfSteps; step++) {
      const nx = cx + stepLen * vx;
      const ny = cy + stepLen * vy;
      if (nx < 0 || nx >= aw || ny < 0 || ny >= ah) break;

      const ix = clamp(Math.round(nx), 0, aw - 1);
      const iy = clamp(Math.round(ny), 0, ah - 1);
      const nIdx = iy * aw + ix;
      if (opaque[nIdx] === 0) break;

      const dL = L[nIdx] - sL;
      const da = a[nIdx] - sA;
      const db = bLab[nIdx] - sB;
      const deltaESq = dL * dL + da * da + db * db;
      if (deltaESq > maxDeltaESq) break;

      // Stop cleanly at strong Stage 1 ink contours separating distinct color regions
      if (
        cfg.useInkBarrier &&
        inkBarrier[nIdx] >= 0.22 &&
        labels[nIdx] !== seedCluster &&
        deltaESq > 196 // ΔE > 14
      ) {
        break;
      }

      // Avoid piling long strokes over regions already thoroughly painted in this same pass
      if (step >= 2 && passMask[nIdx] >= 0.88) {
        break;
      }

      const nextFlow = sampleHertzmannFlow(grid, nx, ny, vx, vy, false);
      if (nextFlow.vx * vx + nextFlow.vy * vy < 0.2) {
        break;
      }

      pts.push({ x: nx, y: ny });
      cx = nx;
      cy = ny;
      vx = nextFlow.vx;
      vy = nextFlow.vy;
    }

    return pts;
  };

  const fwdMax = Math.ceil(cfg.maxSteps * 0.6);
  const bwdMax = Math.floor(cfg.maxSteps * 0.4);
  const fwd = walkHalf(1, fwdMax);
  const bwd = walkHalf(-1, bwdMax);

  const combined: Point2D[] = [];
  for (let i = bwd.length - 1; i >= 0; i--) {
    combined.push(bwd[i]);
  }
  combined.push({ x: seedX, y: seedY });
  for (let i = 0; i < fwd.length; i++) {
    combined.push(fwd[i]);
  }

  // Guarantee at least 2 distinct endpoints (short painterly dab for tiny isolated accents)
  if (combined.length < 2) {
    const halfDab = Math.max(1.2, radius * 0.45);
    return [
      {
        x: clamp(seedX - initFlow.vx * halfDab, 0, aw - 1),
        y: clamp(seedY - initFlow.vy * halfDab, 0, ah - 1),
      },
      {
        x: clamp(seedX + initFlow.vx * halfDab, 0, aw - 1),
        y: clamp(seedY + initFlow.vy * halfDab, 0, ah - 1),
      },
    ];
  }

  return combined;
}

/**
 * Orders brush strokes within a `(pass, cluster)` group using greedy nearest-neighbor
 * + windowed 2-opt (reversing `points` when endpoint is closer) for fluid brush motion.
 */
function orderColorStrokesSpatial(
  strokes: ColorWashStroke[],
  startAnchor: Point2D,
): { ordered: ColorWashStroke[]; endAnchor: Point2D } {
  const n = strokes.length;
  if (n === 0) return { ordered: [], endAnchor: startAnchor };

  const startPt = (s: ColorWashStroke) => s.points[0];
  const endPt = (s: ColorWashStroke) => s.points[s.points.length - 1];
  const revStroke = (s: ColorWashStroke): ColorWashStroke => ({
    ...s,
    points: s.points.slice().reverse(),
  });

  if (n === 1) {
    const only = strokes[0];
    const ds = Math.hypot(startPt(only).x - startAnchor.x, startPt(only).y - startAnchor.y);
    const de = Math.hypot(endPt(only).x - startAnchor.x, endPt(only).y - startAnchor.y);
    const chosen = de < ds ? revStroke(only) : only;
    return { ordered: [chosen], endAnchor: endPt(chosen) };
  }

  const remaining = strokes.slice();
  const ordered: ColorWashStroke[] = [];
  let cursor = startAnchor;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    let bestRev = false;

    for (let i = 0; i < remaining.length; i++) {
      const s = remaining[i];
      const sp = startPt(s);
      const ep = endPt(s);
      const ds = Math.hypot(sp.x - cursor.x, sp.y - cursor.y);
      const de = Math.hypot(ep.x - cursor.x, ep.y - cursor.y);
      const useRev = de < ds;
      const dist = useRev ? de : ds;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        bestRev = useRev;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    const oriented = bestRev ? revStroke(picked) : picked;
    ordered.push(oriented);
    cursor = endPt(oriented);
  }

  // Windowed 2-opt refinement
  for (let pass = 0; pass < TWO_OPT_PASSES; pass++) {
    let improved = false;
    for (let i = 0; i < n - 1; i++) {
      const prevPt = i === 0 ? startAnchor : endPt(ordered[i - 1]);
      const maxJ = Math.min(n - 1, i + TWO_OPT_WINDOW);
      for (let j = i + 1; j <= maxJ; j++) {
        const sI = startPt(ordered[i]);
        const eJ = endPt(ordered[j]);
        const nextPt = j + 1 < n ? startPt(ordered[j + 1]) : null;
        const oldCost =
          Math.hypot(sI.x - prevPt.x, sI.y - prevPt.y) +
          (nextPt ? Math.hypot(nextPt.x - eJ.x, nextPt.y - eJ.y) : 0);
        const newCost =
          Math.hypot(eJ.x - prevPt.x, eJ.y - prevPt.y) +
          (nextPt ? Math.hypot(nextPt.x - sI.x, nextPt.y - sI.y) : 0);
        if (newCost + 1e-3 < oldCost) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const tmp = ordered[lo];
            ordered[lo] = revStroke(ordered[hi]);
            ordered[hi] = revStroke(tmp);
            lo++;
            hi--;
          }
          if (lo === hi) {
            ordered[lo] = revStroke(ordered[lo]);
          }
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  return { ordered, endAnchor: endPt(ordered[n - 1]) };
}

/**
 * Generates clean broad diagonal painterly sweep strokes over `bounds`.
 * Used for both uniform/solid panels (4–6 strokes) and CORS-tainted panels (12 strokes)
 * so every panel reveals with an organic painterly brush mask.
 */
export function createProceduralPainterlyRevealStrokes(
  panelId: string,
  bounds: Rect2D,
  strokeCount = 12,
  color = "#94a3b8",
  opacity = 0.88,
): ColorWashStroke[] {
  const n = clamp(Math.round(strokeCount), 2, 24);
  if (bounds.width <= 0 || bounds.height <= 0) {
    return [];
  }

  const minDim = Math.min(bounds.width, bounds.height);
  const cx = bounds.x + bounds.width * 0.5;
  const cy = bounds.y + bounds.height * 0.5;
  const ux = FALLBACK_TX;
  const uy = FALLBACK_TY;
  const vx = -uy;
  const vy = ux;

  // Project bounds corners onto diagonal axes (u along sweep, v across sweep)
  const corners: Point2D[] = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ];

  let sMin = Infinity;
  let sMax = -Infinity;
  let tMin = Infinity;
  let tMax = -Infinity;
  for (let i = 0; i < corners.length; i++) {
    const dx = corners[i].x - cx;
    const dy = corners[i].y - cy;
    const s = dx * ux + dy * uy;
    const t = dx * vx + dy * vy;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
  }

  const tSpan = Math.max(1, tMax - tMin);
  const sSpan = Math.max(1, sMax - sMin);
  const bandStep = tSpan / n;
  const brushWidth = clamp(
    Math.max(bandStep * 1.65, minDim * 0.18),
    12,
    minDim * 0.42,
  );
  const curveBow = Math.min(bandStep * 0.22, sSpan * 0.035);
  const regionArea = bounds.width * bounds.height;

  const toClampedPoint = (s: number, t: number): Point2D => ({
    x: clamp(cx + s * ux + t * vx, bounds.x, bounds.x + bounds.width),
    y: clamp(cy + s * uy + t * vy, bounds.y, bounds.y + bounds.height),
  });

  const strokes: ColorWashStroke[] = [];
  for (let i = 0; i < n; i++) {
    const tCenter = tMin + ((i + 0.5) * tSpan) / n;
    const bowSign = i % 2 === 0 ? 1 : -1;
    const pts: Point2D[] = [];
    const numSamples = 6;
    for (let k = 0; k <= numSamples; k++) {
      const frac = k / numSamples;
      const s = sMin + frac * sSpan;
      const bow = Math.sin(frac * Math.PI) * curveBow * bowSign;
      pts.push(toClampedPoint(s, tCenter + bow));
    }
    if (i % 2 === 1) {
      pts.reverse();
    }
    strokes.push({
      id: `${panelId}-wash-${i}`,
      panelId,
      color,
      points: pts,
      brushWidth,
      opacity,
      regionArea,
      pass: 0,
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

  const maxColors = clamp(Math.round(opts.maxColors ?? 8), 2, 16);
  const maxStrokes = clamp(Math.round(opts.maxStrokes ?? 125), 6, 500);
  const { panelId, bounds } = opts;

  const grid = buildLabAndEtfGrid(rgba, inkMask, width, height, opts.stage1Field);
  if (grid.opaqueCount === 0) {
    return [];
  }

  // Skip pure B&W / line-art panels so coloring/line drawings stay crisp B&W ink
  if (isBwLineDrawing(grid)) {
    return [];
  }

  const { labels, clusters, meanDeltaEFromCluster } = clusterLabAndScoreBackground(
    grid,
    maxColors,
  );
  if (clusters.length === 0) {
    return [];
  }

  // Uniform / solid-color panel fast path: 4–6 clean broad diagonal Pass 1 washes
  if (clusters.length === 1 && meanDeltaEFromCluster < 6) {
    return createProceduralPainterlyRevealStrokes(
      panelId,
      bounds,
      Math.min(5, maxStrokes),
      clusters[0].color,
      0.85,
    );
  }

  const { aw, ah, r, g, b, opaque, grad } = grid;
  const minGridDim = Math.min(aw, ah);
  const avgScale = 0.5 * (bounds.width / aw + bounds.height / ah);
  const minBoundDim = Math.min(bounds.width, bounds.height);
  const boundsArea = bounds.width * bounds.height;

  const mapGridPoint = (pt: Point2D): Point2D => ({
    x: clamp(bounds.x + ((pt.x + 0.5) / aw) * bounds.width, bounds.x, bounds.x + bounds.width),
    y: clamp(bounds.y + ((pt.y + 0.5) / ah) * bounds.height, bounds.y, bounds.y + bounds.height),
  });

  const sampleStrokeHex = (pts: Point2D[], fallbackHex: string): string => {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let n = 0;
    for (let i = 0; i < pts.length; i++) {
      const ix = clamp(Math.round(pts[i].x), 0, aw - 1);
      const iy = clamp(Math.round(pts[i].y), 0, ah - 1);
      const idx = iy * aw + ix;
      if (opaque[idx] === 0) continue;
      sr += r[idx];
      sg += g[idx];
      sb += b[idx];
      n++;
    }
    return n > 0 ? rgbToHex(sr / n, sg / n, sb / n) : fallbackHex;
  };

  // Scale per-pass budgets proportionally if caller passed a custom maxStrokes
  const budgetScale = maxStrokes / 125;
  const passConfigs: PassConfig[] = [
    {
      pass: 0,
      radiusRatio: 0.14,
      spacingMul: 1.15,
      maxSteps: 10,
      maxDeltaE: 36,
      opacity: 0.55,
      maxPassStrokes: Math.max(4, Math.round(28 * budgetScale)),
      useInkBarrier: false,
      detailPass: false,
    },
    {
      pass: 1,
      radiusRatio: 0.08,
      spacingMul: 1.05,
      maxSteps: 12,
      maxDeltaE: 22,
      opacity: 0.85,
      maxPassStrokes: Math.max(8, Math.round(55 * budgetScale)),
      useInkBarrier: true,
      detailPass: false,
    },
    {
      pass: 2,
      radiusRatio: 0.045,
      spacingMul: 0.95,
      maxSteps: 10,
      maxDeltaE: 16,
      opacity: 1.0,
      maxPassStrokes: Math.max(6, Math.round(45 * budgetScale)),
      useInkBarrier: true,
      detailPass: true,
    },
  ];

  const coveredMask = new Float32Array(aw * ah);
  const passMask = new Float32Array(aw * ah);
  const allStrokes: ColorWashStroke[] = [];
  let brushAnchor: Point2D = { x: bounds.x, y: bounds.y };

  for (let pIdx = 0; pIdx < passConfigs.length; pIdx++) {
    const cfg = passConfigs[pIdx];
    const remainingTotal = maxStrokes - allStrokes.length;
    if (remainingTotal <= 0) break;

    const passBudget = Math.min(cfg.maxPassStrokes, remainingTotal);
    const radius = Math.max(cfg.pass === 0 ? 3.2 : cfg.pass === 1 ? 2.2 : 1.6, cfg.radiusRatio * minGridDim);
    const spacing = Math.max(2, cfg.spacingMul * radius);
    const brushWidth = clamp(
      2.15 * radius * avgScale,
      Math.max(4, minBoundDim * 0.03),
      minBoundDim * 0.42,
    );

    passMask.fill(0);

    // Collect staggered grid candidate seeds grouped by cluster (background-to-foreground order)
    const seedsByCluster = new Map<number, Array<{ x: number; y: number; priority: number }>>();
    for (let c = 0; c < clusters.length; c++) {
      seedsByCluster.set(clusters[c].id, []);
    }

    let rowIdx = 0;
    for (let y = spacing * 0.45; y < ah; y += spacing) {
      const iy = clamp(Math.floor(y), 0, ah - 1);
      const xOffset = (rowIdx & 1) === 1 ? spacing * 0.5 : 0;
      rowIdx++;
      for (let x = spacing * 0.45 + xOffset; x < aw; x += spacing) {
        const ix = clamp(Math.floor(x), 0, aw - 1);
        const idx = iy * aw + ix;
        if (opaque[idx] === 0) continue;
        const cid = labels[idx];
        if (cid < 0) continue;

        if (cfg.detailPass) {
          const cov = coveredMask[idx];
          const gVal = grad[idx];
          if (cov >= 0.92 && gVal < 0.06) continue;
          // Prioritize uncovered gaps first, then crisp high-gradient facial/detail contours
          const priority = (cov < 0.92 ? 2.0 - cov : 0) + gVal * 1.4;
          seedsByCluster.get(cid)?.push({ x: ix, y: iy, priority });
        } else {
          const cov = coveredMask[idx];
          const priority = 1.0 - cov + grad[idx] * 0.25;
          seedsByCluster.get(cid)?.push({ x: ix, y: iy, priority });
        }
      }
    }

    // For Pass 3 (gap seal), also scan fine stride for any remaining uncovered pockets (< 0.92)
    if (cfg.detailPass) {
      const fineStep = Math.max(2, Math.floor(spacing * 0.85));
      for (let iy = fineStep >> 1; iy < ah; iy += fineStep) {
        const row = iy * aw;
        for (let ix = fineStep >> 1; ix < aw; ix += fineStep) {
          const idx = row + ix;
          if (opaque[idx] === 0 || coveredMask[idx] >= 0.92) continue;
          const cid = labels[idx];
          if (cid < 0) continue;
          seedsByCluster.get(cid)?.push({
            x: ix,
            y: iy,
            priority: 2.5 - coveredMask[idx],
          });
        }
      }
    }

    let emittedInPass = 0;

    // Proportional per-cluster quota so background clusters don't starve foreground accents
    const totalEligible = clusters.reduce(
      (acc, cl) => acc + (seedsByCluster.get(cl.id)?.length ?? 0),
      0,
    );

    for (let cIdx = 0; cIdx < clusters.length && emittedInPass < passBudget; cIdx++) {
      const cluster = clusters[cIdx];
      const clusterSeeds = seedsByCluster.get(cluster.id);
      if (!clusterSeeds || clusterSeeds.length === 0) continue;

      clusterSeeds.sort((aSeed, bSeed) => bSeed.priority - aSeed.priority);

      const remainingPass = passBudget - emittedInPass;
      const clustersLeft = clusters.length - cIdx;
      const fairShare =
        clustersLeft === 1
          ? remainingPass
          : Math.max(
              1,
              Math.min(
                remainingPass,
                Math.ceil(
                  (clusterSeeds.length / Math.max(1, totalEligible)) * passBudget * 1.35,
                ),
              ),
            );

      const clusterStrokes: ColorWashStroke[] = [];

      for (
        let sIdx = 0;
        sIdx < clusterSeeds.length && clusterStrokes.length < fairShare;
        sIdx++
      ) {
        const seed = clusterSeeds[sIdx];
        const idx = seed.y * aw + seed.x;
        // Skip seed if this pass already stamped right over it
        if (passMask[idx] >= 0.55) continue;
        // On detail pass, re-check live coveredMask after previous detail strokes
        if (cfg.detailPass && coveredMask[idx] >= 0.92 && grad[idx] < 0.06) continue;

        const gridPts = tracePainterlyStreamline(
          grid,
          labels,
          passMask,
          seed.x,
          seed.y,
          cluster.id,
          radius,
          cfg,
        );

        stampPolylineCoverage(passMask, aw, ah, gridPts, radius * 0.9, 0.85);
        stampPolylineCoverage(coveredMask, aw, ah, gridPts, radius, cfg.opacity);

        const pagePts = gridPts.map(mapGridPoint);
        const color = sampleStrokeHex(gridPts, cluster.color);

        clusterStrokes.push({
          id: `${panelId}-wash-tmp`,
          panelId,
          color,
          points: pagePts,
          brushWidth,
          opacity: cfg.opacity,
          regionArea: cluster.normalizedArea * boundsArea,
          pass: cfg.pass,
        });
        emittedInPass++;
      }

      if (clusterStrokes.length > 0) {
        const walked = orderColorStrokesSpatial(clusterStrokes, brushAnchor);
        brushAnchor = walked.endAnchor;
        for (let i = 0; i < walked.ordered.length; i++) {
          allStrokes.push(walked.ordered[i]);
        }
      }
    }
  }

  return allStrokes.map((stroke, idx) => ({
    ...stroke,
    id: `${panelId}-wash-${idx}`,
  }));
}

/**
 * SOTA 3-Pass Hertzmann ETF-Aligned Feathered Brush-Stroke Reveal generator:
 * - Reuses Stage 1 ETF downsampled to 160px + 160px CIE Lab RGBA
 * - Skips pure B&W / line-art panels (`meanChroma < 4 && pctNonPaper < 0.08`)
 * - Deterministic area-weighted k-means++ (K = 8) with background-to-foreground ordering
 * - Emits 3-pass multi-scale curved ETF-aligned brush strokes ordered via NN + 2-opt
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
