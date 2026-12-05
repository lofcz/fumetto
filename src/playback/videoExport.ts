import type { PlaybackRenderer } from "@/playback/renderer";
import type { PlaybackOptions, PlaybackTimeline } from "@/types/playback";

export const WEBM_MIME_CANDIDATES: readonly string[] = Object.freeze([
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp9.0",
  "video/webm;codecs=vp8",
  "video/webm;codecs=vp8.0",
  "video/webm",
]);

const DEFAULT_FPS = 30;
const MIN_FPS = 1;
const MAX_FPS = 60;
const DEFAULT_VIDEO_BITRATE = 5_000_000;
const DEFAULT_END_HOLD_MS = 800;

export const DEFAULT_EXPORT_PLAYBACK_OPTIONS: Readonly<PlaybackOptions> = Object.freeze({
  teacherDiscussionMode: false,
  spotlightZoom: false,
  speed: 1,
  reducedMotion: false,
  showPenCursor: true,
});

export type ContextPlaybackRenderFn = (
  ctx: CanvasRenderingContext2D,
  timeMs: number,
  options: PlaybackOptions,
  viewport?: { width: number; height: number },
) => unknown;

export type CanvasBoundPlaybackRenderFn = (
  timeMs: number,
  options: PlaybackOptions,
) => unknown;

/**
 * Structural contract accepted by `exportPlaybackWebm`.
 * Accepts `PlaybackRenderer` directly as well as any deterministic renderer
 * exposing `renderAt`, `renderFrame`, `render`, or `drawFrame` (either context-targeted
 * or bound to its own `HTMLCanvasElement`), or a plain render callback.
 */
export type PlaybackRendererLike =
  | PlaybackRenderer
  | { renderAt: ContextPlaybackRenderFn }
  | { renderFrame: ContextPlaybackRenderFn }
  | { render: ContextPlaybackRenderFn }
  | { drawFrame: ContextPlaybackRenderFn }
  | {
      canvas: HTMLCanvasElement;
      renderAt: CanvasBoundPlaybackRenderFn;
    }
  | {
      canvas: HTMLCanvasElement;
      renderFrame: CanvasBoundPlaybackRenderFn;
    }
  | {
      canvas: HTMLCanvasElement;
      render: CanvasBoundPlaybackRenderFn;
    }
  | ContextPlaybackRenderFn;

export interface VideoExportOptions {
  /** Target frame rate (default: 30, clamped to 1..60). */
  fps?: number;
  /** Progress callback receiving a normalized value in [0, 1]. */
  onProgress?: (progress: number) => void;
  /** Optional AbortSignal to cancel rendering and encoding cleanly. */
  signal?: AbortSignal;
  /** Target video bitrate in bits per second (default: 5 Mbps). */
  videoBitsPerSecond?: number;
  /** Optional output width in pixels (defaults to timeline.width). */
  width?: number;
  /** Optional output height in pixels (defaults to timeline.height). */
  height?: number;
  /** Optional pixel resolution scale factor (default: 1, clamped to 0.25..4). */
  scale?: number;
  /** Duration in milliseconds to hold the completed final frame (default: 800). */
  endHoldMs?: number;
  /** Optional PlaybackOptions overrides passed to the renderer. */
  playbackOptions?: Partial<PlaybackOptions>;
  /** Optional explicit WebM mimeType override. */
  mimeType?: string;
  /**
   * Pace frame capture at real-time intervals so MediaRecorder writes accurate
   * wall-clock frame timestamps (default: true). Set false only in synthetic tests.
   */
  realtimePacing?: boolean;
}

interface CanvasCaptureVideoTrack extends MediaStreamTrack {
  requestFrame?: () => void;
}

interface CanvasWithCaptureStream extends HTMLCanvasElement {
  captureStream(frameRequestRate?: number): MediaStream;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function toEvenDimension(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

function createAbortError(message = "WebM video export aborted"): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

/**
 * Selects the best supported WebM MIME type (preferring VP9 over VP8, then generic WebM).
 * Returns `null` when `MediaRecorder` is unavailable in the current environment.
 */
export function selectBestWebmMimeType(preferred?: string): string | null {
  if (typeof MediaRecorder === "undefined") {
    return null;
  }

  const canCheck = typeof MediaRecorder.isTypeSupported === "function";

  if (preferred) {
    if (!canCheck || MediaRecorder.isTypeSupported(preferred)) {
      return preferred;
    }
  }

  if (!canCheck) {
    return "video/webm";
  }

  for (const candidate of WEBM_MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }

  return null;
}

function waitCancellable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  const delay = Math.max(0, ms);
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delay);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks.
    }
  }
}

async function invokeRendererFrame(
  renderer: PlaybackRendererLike,
  ctx: CanvasRenderingContext2D,
  targetCanvas: HTMLCanvasElement,
  timeMs: number,
  playbackOptions: PlaybackOptions,
  viewport: { width: number; height: number },
): Promise<void> {
  if (typeof renderer === "function") {
    await renderer(ctx, timeMs, playbackOptions, viewport);
    return;
  }

  const record = renderer as unknown as Record<string, unknown>;
  const methodName = (["renderAt", "renderFrame", "render", "drawFrame"] as const).find(
    (name) => typeof record[name] === "function",
  );

  if (!methodName) {
    throw new TypeError(
      "PlaybackRenderer must implement renderAt, renderFrame, render, or drawFrame",
    );
  }

  const fn = record[methodName] as (...args: unknown[]) => unknown;
  const boundCanvas =
    typeof HTMLCanvasElement !== "undefined" &&
    record.canvas instanceof HTMLCanvasElement
      ? record.canvas
      : null;

  if (boundCanvas && fn.length <= 1) {
    await fn.call(renderer, timeMs, playbackOptions);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    ctx.drawImage(boundCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
    ctx.restore();
    return;
  }

  await fn.call(renderer, ctx, timeMs, playbackOptions, viewport);
}

/**
 * Steps a deterministic `PlaybackRenderer` frame-by-frame onto an HTML canvas
 * and encodes a WebM video via `canvas.captureStream()` + `MediaRecorder`.
 */
export async function exportPlaybackWebm(
  timeline: PlaybackTimeline,
  renderer: PlaybackRendererLike,
  opts?: VideoExportOptions,
): Promise<Blob> {
  const signal = opts?.signal;
  assertNotAborted(signal);

  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    throw new Error("exportPlaybackWebm requires a browser DOM environment with HTMLCanvasElement");
  }
  if (typeof MediaRecorder === "undefined") {
    throw new Error("exportPlaybackWebm requires MediaRecorder support in this browser");
  }

  const mimeType = selectBestWebmMimeType(opts?.mimeType);
  if (!mimeType) {
    throw new Error("No supported WebM video codec (VP9/VP8) found in MediaRecorder");
  }

  const fps = clamp(Math.round(opts?.fps ?? DEFAULT_FPS), MIN_FPS, MAX_FPS);
  const scale = clamp(opts?.scale ?? 1, 0.25, 4);
  const timelineWidth = Math.max(1, Number.isFinite(timeline.width) ? timeline.width : 1280);
  const timelineHeight = Math.max(1, Number.isFinite(timeline.height) ? timeline.height : 720);
  const baseWidth = Math.max(1, Number.isFinite(opts?.width) ? opts!.width! : timelineWidth);
  const baseHeight = Math.max(1, Number.isFinite(opts?.height) ? opts!.height! : timelineHeight);
  const canvasWidth = toEvenDimension(baseWidth * scale);
  const canvasHeight = toEvenDimension(baseHeight * scale);

  const playbackOptions: PlaybackOptions = {
    ...DEFAULT_EXPORT_PLAYBACK_OPTIONS,
    ...opts?.playbackOptions,
    teacherDiscussionMode: opts?.playbackOptions?.teacherDiscussionMode ?? false,
  };
  const speed = clamp(playbackOptions.speed, 0.1, 8);
  const endHoldMs = Math.max(0, Number.isFinite(opts?.endHoldMs) ? opts!.endHoldMs! : DEFAULT_END_HOLD_MS);
  const totalTimelineMs = Math.max(0, Number.isFinite(timeline.totalDurationMs) ? timeline.totalDurationMs : 0);

  const frameIntervalMs = 1000 / fps;
  const playbackDurationMs = totalTimelineMs / speed;
  const totalVideoMs = Math.max(frameIntervalMs, playbackDurationMs + endHoldMs);
  const totalFrames = Math.max(1, Math.ceil((totalVideoMs / 1000) * fps));
  const realtimePacing = opts?.realtimePacing ?? true;

  const canvas = document.createElement("canvas") as CanvasWithCaptureStream;
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  if (typeof canvas.captureStream !== "function") {
    throw new Error("HTMLCanvasElement.captureStream is not supported in this browser");
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context for WebM export");
  }

  const scaleX = canvasWidth / timelineWidth;
  const scaleY = canvasHeight / timelineHeight;

  // Prefer manual frame pushing via captureStream(0) + track.requestFrame() when available.
  let stream: MediaStream = canvas.captureStream(0);
  let videoTrack = stream.getVideoTracks()[0] as CanvasCaptureVideoTrack | undefined;
  let useManualRequestFrame = typeof videoTrack?.requestFrame === "function";

  if (!useManualRequestFrame) {
    stopMediaStream(stream);
    stream = canvas.captureStream(fps);
    videoTrack = stream.getVideoTracks()[0] as CanvasCaptureVideoTrack | undefined;
    useManualRequestFrame = typeof videoTrack?.requestFrame === "function";
  }

  const recorderOptions: MediaRecorderOptions = { mimeType };
  const bitrate = opts?.videoBitsPerSecond ?? DEFAULT_VIDEO_BITRATE;
  if (Number.isFinite(bitrate) && bitrate > 0) {
    recorderOptions.videoBitsPerSecond = Math.round(bitrate);
  }

  const recorder = new MediaRecorder(stream, recorderOptions);
  const chunks: BlobPart[] = [];

  let recorderError: Error | null = null;
  let resolveStop: (() => void) | null = null;
  let rejectStop: ((err: Error) => void) | null = null;

  const stopPromise = new Promise<void>((resolve, reject) => {
    resolveStop = resolve;
    rejectStop = reject;
  });
  // Prevent unhandled rejection when abort fires before `await stopPromise` is reached.
  stopPromise.catch(() => {});

  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.onerror = (event: Event) => {
    const rawErr = (event as Event & { error?: unknown }).error;
    recorderError =
      rawErr instanceof Error
        ? rawErr
        : new Error(`MediaRecorder error while exporting WebM video`);
    rejectStop?.(recorderError);
  };

  recorder.onstop = () => {
    if (recorderError) {
      rejectStop?.(recorderError);
    } else {
      resolveStop?.();
    }
  };

  const abortHandler = (): void => {
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors during abort.
      }
    }
    stopMediaStream(stream);
    rejectStop?.(createAbortError());
  };

  signal?.addEventListener("abort", abortHandler, { once: true });

  const viewport = { width: timelineWidth, height: timelineHeight };

  const renderCanvasFrame = async (timeMs: number): Promise<void> => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    try {
      await invokeRendererFrame(
        renderer,
        ctx,
        canvas,
        timeMs,
        playbackOptions,
        viewport,
      );
    } finally {
      ctx.restore();
    }
  };

  try {
    // Prime frame 0 before starting MediaRecorder so the initial keyframe is never blank.
    await renderCanvasFrame(0);
    assertNotAborted(signal);

    recorder.start(Math.max(100, Math.round(frameIntervalMs * 4)));
    opts?.onProgress?.(0);

    const startWallMs = typeof performance !== "undefined" ? performance.now() : Date.now();

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      assertNotAborted(signal);
      if (recorderError) {
        throw recorderError;
      }

      const videoTimeMs = frameIdx * frameIntervalMs;
      const timelineTimeMs =
        frameIdx === totalFrames - 1
          ? totalTimelineMs
          : Math.min(totalTimelineMs, videoTimeMs * speed);

      if (frameIdx > 0) {
        await renderCanvasFrame(timelineTimeMs);
        assertNotAborted(signal);
      }

      if (useManualRequestFrame) {
        videoTrack?.requestFrame?.();
      }

      const progress = Math.min(0.99, (frameIdx + 1) / totalFrames);
      opts?.onProgress?.(progress);

      if (realtimePacing) {
        const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
        const targetWallMs = startWallMs + (frameIdx + 1) * frameIntervalMs;
        const remainingMs = targetWallMs - nowMs;
        await waitCancellable(remainingMs > 1 ? remainingMs : 0, signal);
      } else {
        // Still yield a macrotask/microtask boundary so MediaRecorder can flush chunks.
        await Promise.resolve();
      }
    }

    assertNotAborted(signal);
    if (recorderError) {
      throw recorderError;
    }

    if (recorder.state !== "inactive") {
      try {
        recorder.requestData();
      } catch {
        // Some browsers reject requestData right before stop; stop() flushes final chunk.
      }
      recorder.stop();
      await stopPromise;
    }

    assertNotAborted(signal);
    opts?.onProgress?.(1);

    const outputType = recorder.mimeType || mimeType || "video/webm";
    return new Blob(chunks, { type: outputType });
  } catch (err) {
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Ignore cleanup stop errors.
      }
    }
    throw err;
  } finally {
    signal?.removeEventListener("abort", abortHandler);
    stopMediaStream(stream);
  }
}
