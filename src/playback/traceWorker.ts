import type {
  ColorWashStroke,
  PanelPlaybackPlan,
  TraceWorkerRequest,
  TraceWorkerResponse,
  TracedStroke,
} from "@/types/playback";
import { extractColorWashStrokes } from "./colorRegions";
import { traceInkStrokes } from "./skeleton";
import {
  computeInkWidthMap,
  computeXDoG,
  DEFAULT_MAX_TRACE_SIDE,
  downscaleRgba,
} from "./xdog";

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Shared deterministic builder that computes durations and packages traced ink &
 * color-wash strokes into a `PanelPlaybackPlan`.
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
      : clamp(Math.round(420 + colorStrokes.length * 42), 600, 1800);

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
 * Automatically downscales oversized (> 512px) RGBA inputs before XDoG/EDT/skeleton
 * analysis while mapping all output stroke coordinates cleanly into `req.bounds`.
 */
export function tracePanelRgba(
  req: TraceWorkerRequest,
  opts?: { maxAnalysisSide?: number },
): PanelPlaybackPlan {
  const rawRgba = new Uint8Array(req.rgba);
  const { width, height, panelId, bounds } = req;
  const maxSide = opts?.maxAnalysisSide ?? DEFAULT_MAX_TRACE_SIDE;
  const scaled = downscaleRgba(rawRgba, width, height, maxSide);

  const { inkMask } = computeXDoG(scaled.rgba, scaled.width, scaled.height, {
    sensitivity: req.xdogSensitivity,
  });
  const widthMap = computeInkWidthMap(inkMask, scaled.width, scaled.height);

  const inkStrokes = traceInkStrokes(
    inkMask,
    widthMap,
    scaled.width,
    scaled.height,
    {
      panelId,
      bounds,
    },
    scaled.rgba,
  );

  const colorStrokes = extractColorWashStrokes(
    scaled.rgba,
    inkMask,
    scaled.width,
    scaled.height,
    {
      panelId,
      bounds,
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
  // Fallback check for worker environments without global WorkerGlobalScope symbol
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
