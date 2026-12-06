import type {
  ColorWashStroke,
  PanelPlaybackPlan,
  TraceWorkerRequest,
  TraceWorkerResponse,
  TracedStroke,
} from "@/types/playback";
import {
  createProceduralPainterlyRevealStrokes,
  extractColorWashStrokes,
} from "./colorRegions";
import {
  chainInkStrokesFromEdgeField,
  computeStage1EdgeField,
  DEFAULT_ETF_ANALYSIS_SIDE,
} from "./skeleton";

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Shared deterministic builder that computes durations and packages traced ink &
 * painterly reveal strokes into a `PanelPlaybackPlan`.
 */
export function assemblePanelPlaybackPlan(
  req: Pick<
    TraceWorkerRequest,
    "panelId" | "readingOrder" | "bounds" | "polygon" | "bubbleIds"
  >,
  inkStrokes: TracedStroke[],
  colorStrokes: ColorWashStroke[],
): PanelPlaybackPlan {
  const { panelId, readingOrder, bounds, polygon, bubbleIds } = req;

  let totalInkLength = 0;
  for (let i = 0; i < inkStrokes.length; i++) {
    totalInkLength += inkStrokes[i].totalLength;
  }

  const inkDurationMs =
    inkStrokes.length === 0
      ? 0
      : clamp(
          Math.round(650 + totalInkLength * 0.85 + inkStrokes.length * 10),
          900,
          3400,
        );

  const colorDurationMs =
    colorStrokes.length === 0
      ? 0
      : clamp(Math.round(520 + colorStrokes.length * 14), 650, 2100);

  const dialogueDurationMs =
    bubbleIds.length === 0 ? 0 : bubbleIds.length * 1400;

  return {
    panelId,
    readingOrder,
    bounds: { ...bounds },
    polygon: polygon.map((p) => ({ x: p.x, y: p.y })),
    inkStrokes,
    colorStrokes,
    bubbleIds: [...bubbleIds],
    inkDurationMs,
    colorDurationMs,
    dialogueDurationMs,
  };
}

/**
 * Pure deterministic panel-tracing pipeline shared by the Web Worker `onmessage`
 * handler, main-thread fallback, and automated unit tests. Zero DOM or network deps.
 *
 * Stage 1: Downscale to 384px -> Direct ETF -> Half-Res Structure-vs-Texture Gate W_struct
 *          -> Closed-Form 2-Direction PolyVector Frame Field -> 2-Direction Normal-NMS
 *          -> 2-Slot Directional Chaining + Elastica Gap Bridging + Hero Micro-Detail Rescue
 *          -> Fu/Van Sommers Semantic Object-First Ordering.
 * Stage 2: Reuse Stage 1 ETF at 160px -> Ink-Barrier BFS Semantic Painterly Choreography
 *          (Pass 0 hake washes -> Pass 1 ETF contours -> Pass 2 sable focal climax -> Pass 3 crevice seal).
 * CORS-tainted / empty RGBA fallback: emits 12 procedural broad diagonal painterly sweeps.
 */
export function tracePanelRgba(
  req: TraceWorkerRequest,
  opts?: { maxAnalysisSide?: number },
): PanelPlaybackPlan {
  const { width, height, panelId, bounds } = req;
  const rawRgba = new Uint8Array(req.rgba);

  if (
    width <= 0 ||
    height <= 0 ||
    rawRgba.byteLength < width * height * 4
  ) {
    const fallbackWashes = createProceduralPainterlyRevealStrokes(
      panelId,
      bounds,
      12,
    );
    return assemblePanelPlaybackPlan(req, [], fallbackWashes);
  }

  const maxSide = opts?.maxAnalysisSide ?? DEFAULT_ETF_ANALYSIS_SIDE;
  const field = computeStage1EdgeField(rawRgba, width, height, {
    maxAnalysisSide: maxSide,
    sensitivity: req.xdogSensitivity,
  });

  const inkStrokes = chainInkStrokesFromEdgeField(field, {
    panelId,
    bounds,
  });

  const colorStrokes = extractColorWashStrokes(
    field.rgba,
    new Uint8Array(0),
    field.width,
    field.height,
    {
      panelId,
      bounds,
      stage1Field: {
        width: field.width,
        height: field.height,
        tx: field.tx,
        ty: field.ty,
        coherence: field.coherence,
        gradientMag: field.gradientMag,
        edgeStrength: field.edgeStrength,
      },
    },
  );

  return assemblePanelPlaybackPlan(req, inkStrokes, colorStrokes);
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<TraceWorkerRequest>) => void) | null;
  postMessage(message: TraceWorkerResponse): void;
}

function isDedicatedWorkerContext(): boolean {
  if (typeof self === "undefined") return false;
  if (typeof window !== "undefined") return false;
  const scope = self as unknown as {
    postMessage?: unknown;
    WorkerGlobalScope?: unknown;
  };
  if (typeof scope.postMessage !== "function") return false;
  if (
    typeof WorkerGlobalScope !== "undefined" &&
    self instanceof WorkerGlobalScope
  ) {
    return true;
  }
  return (
    typeof (globalThis as { process?: unknown }).process === "undefined" &&
    typeof document === "undefined"
  );
}

if (isDedicatedWorkerContext()) {
  const workerScope = self as unknown as WorkerScopeLike;
  workerScope.onmessage = (event: MessageEvent<TraceWorkerRequest>) => {
    const req = event.data;
    if (!req || typeof req.requestId !== "string") {
      return;
    }
    try {
      const plan = tracePanelRgba(req);
      const response: TraceWorkerResponse = {
        requestId: req.requestId,
        panelId: req.panelId,
        plan,
      };
      workerScope.postMessage(response);
    } catch (err) {
      const response: TraceWorkerResponse = {
        requestId: req.requestId,
        panelId: req.panelId,
        error: err instanceof Error ? err.message : String(err),
      };
      workerScope.postMessage(response);
    }
  };
}
