import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Accessibility,
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { getComicTheme } from "@/configs/themes";
import { useEmbedPortalContainer } from "@/embed/EmbedRoot";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import { resolveFrameTree } from "@/geometry/frameTree";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPageFormat, getPageRect } from "@/model/pageFormats";
import { isCrossOriginUrl } from "@/playback/coloringFilter";
import {
  PlaybackRenderer,
  type PanelImageSource,
} from "@/playback/renderer";
import { exportProgressiveRevealPdf } from "@/playback/slidesRevealExport";
import {
  buildPlaybackTimeline,
  computeReducedMotionInitialMs,
  computeStepNextBeatTarget,
  DEFAULT_PLAYBACK_OPTIONS,
  evaluateTimelineAt,
  getPanelStartTimes,
  nextPanelTime,
  prevBeatTime,
  prevPanelTime,
  rearmDiscussionPausesForSeek,
} from "@/playback/timeline";
import {
  exportPlaybackWebm,
  selectBestWebmMimeType,
} from "@/playback/videoExport";
import { TraceWorkerClient } from "@/playback/workerClient";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type {
  FumettoDocument,
  FumettoLocale,
  ComicPage,
  ComicPanel,
  ResolvedPanelGeometry,
} from "@/types/comic";
import type {
  PanelPlaybackPlan,
  PlaybackBeat,
  PlaybackOptions,
  PlaybackTimeline,
  TraceWorkerRequest,
} from "@/types/playback";
import {
  SpotlightCamera,
  toCssSpotlightTransform,
} from "./SpotlightCamera";
import {
  TransportBar,
  type PlaybackSpeed,
  type PlaybackSurfaceTheme,
} from "./TransportBar";
import styles from "./PlaybackModal.module.scss";

export interface PlaybackModalProps {
  /** Explicit open state; defaults to `uiStore.playbackOpen` when omitted. */
  open?: boolean;
  /** Callback when the user closes the presentation overlay. */
  onClose?: () => void;
  /** Explicit comic document; defaults to `comicStore.document`. */
  document?: FumettoDocument;
  /** Explicit comic page; defaults to active page resolved from `uiStore`. */
  page?: ComicPage;
  /** Optional isolated comic store instance (defaults to shared `useComicStore`). */
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  /** Optional isolated UI store instance (defaults to shared `useUiStore`). */
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  /** Initial playback options (Teacher Discussion Mode, Spotlight Zoom, speed, etc.). */
  initialOptions?: Partial<PlaybackOptions>;
  /** Start playing automatically once Panel 1 is analyzed (ignored when reducedMotion is true). Default: true. */
  autoPlay?: boolean;
  /** Initial presentation backdrop surface. Default: "dark". */
  surfaceTheme?: PlaybackSurfaceTheme;
  /** Optional custom handler invoked with the generated WebM Blob instead of triggering a browser download. */
  onExportWebm?: (blob: Blob, filename: string) => void;
  /** Optional custom handler invoked with the generated Progressive Reveal PDF bytes instead of triggering a browser download. */
  onExportSlidesPdf?: (pdfBytes: Uint8Array, filename: string) => void;
}

interface ModalMicroCopy {
  discussionPill: string;
  panelCounter: (current: number, total: number) => string;
  analyzing: (done: number, total: number) => string;
  preparingFirstPanel: string;
  reducedMotionBadge: string;
  completeBadge: string;
  lightSurface: string;
  darkSurface: string;
  dialogLabel: string;
  webmUnsupported: string;
  slidesCorsWarning: (count: number) => string;
}

const MODAL_MICRO_COPY: Readonly<Record<FumettoLocale, ModalMicroCopy>> = {
  en: {
    discussionPill: "Discuss with class · Press Space or → to reveal dialogue",
    panelCounter: (current, total) => `Panel ${current} / ${total}`,
    analyzing: (done, total) => `Tracing panels ${done}/${total}…`,
    preparingFirstPanel: "Preparing drawing strokes…",
    reducedMotionBadge: "Step-by-Panel (Reduced Motion)",
    completeBadge: "Page complete · Press R to replay",
    lightSurface: "Light presentation backdrop",
    darkSurface: "Dark theater backdrop",
    dialogLabel: "Classroom drawing playback",
    webmUnsupported: "WebM video recording is not supported in this browser.",
    slidesCorsWarning: (count) =>
      `${count} external image${count === 1 ? "" : "s"} blocked by CORS and omitted from Slides PDF.`,
  },
  cs: {
    discussionPill:
      "Diskutujte se třídou · Stiskněte Mezerník nebo → pro odkrytí bublin",
    panelCounter: (current, total) => `Panel ${current} / ${total}`,
    analyzing: (done, total) => `Připravuji panely ${done}/${total}…`,
    preparingFirstPanel: "Připravuji tahy kresby…",
    reducedMotionBadge: "Krok po panelu (omezený pohyb)",
    completeBadge: "Stránka hotová · Stiskněte R pro přehrání znovu",
    lightSurface: "Světlé pozadí prezentace",
    darkSurface: "Tmavé projekční pozadí",
    dialogLabel: "Přehrávání kresby ve třídě",
    webmUnsupported: "Tento prohlížeč nepodporuje záznam videa WebM.",
    slidesCorsWarning: (count) =>
      `Externí obrázky (${count}) blokuje CORS, v PDF slidech byly vynechány.`,
  },
  sk: {
    discussionPill:
      "Diskutujte s triedou · Stlačte Medzerník alebo → pre odkrytie bublín",
    panelCounter: (current, total) => `Panel ${current} / ${total}`,
    analyzing: (done, total) => `Pripravujem panely ${done}/${total}…`,
    preparingFirstPanel: "Pripravujem ťahy kresby…",
    reducedMotionBadge: "Krok po paneli (obmedzený pohyb)",
    completeBadge: "Stránka hotová · Stlačte R pre prehranie znova",
    lightSurface: "Svetlé pozadie prezentácie",
    darkSurface: "Tmavé projekčné pozadie",
    dialogLabel: "Prehrávanie kresby v triede",
    webmUnsupported: "Tento prehliadač nepodporuje záznam videa WebM.",
    slidesCorsWarning: (count) =>
      `Externé obrázky (${count}) blokuje CORS, v PDF slidoch boli vynechané.`,
  },
  pl: {
    discussionPill:
      "Porozmawiaj z klasą · Naciśnij Spację lub →, aby odsłonić dymki",
    panelCounter: (current, total) => `Kadr ${current} / ${total}`,
    analyzing: (done, total) => `Przygotowywanie kadrów ${done}/${total}…`,
    preparingFirstPanel: "Przygotowywanie linii rysunku…",
    reducedMotionBadge: "Krok po kadrze (ograniczony ruch)",
    completeBadge: "Strona gotowa · Naciśnij R, aby odtworzyć ponownie",
    lightSurface: "Jasne tło prezentacji",
    darkSurface: "Ciemne tło projekcji",
    dialogLabel: "Odtwarzanie rysowania w klasie",
    webmUnsupported: "Ta przeglądarka nie obsługuje nagrywania wideo WebM.",
    slidesCorsWarning: (count) =>
      `Zewnętrzne obrazy (${count}) zablokowane przez CORS zostały pominięte w slajdach PDF.`,
  },
};

const TRACE_MAX_SIDE_PX = 384;
const TRACE_MIN_SIDE_PX = 48;
const MAX_FRAME_DELTA_MS = 50;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function detectPrefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function sanitizeFilename(title: string, suffix: string): string {
  const base = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "comic"}-${suffix}`;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 4000);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function loadImageWithCorsFallback(
  url: string,
  signal?: AbortSignal,
): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined" || !url) {
    return Promise.resolve(null);
  }

  const attempt = (withCors: boolean): Promise<HTMLImageElement | null> =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve(null);
        return;
      }
      const img = new Image();
      if (withCors) {
        img.crossOrigin = "anonymous";
      }
      const cleanup = () => {
        img.onload = null;
        img.onerror = null;
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        resolve(null);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      img.onload = () => {
        cleanup();
        resolve(img);
      };
      img.onerror = () => {
        cleanup();
        resolve(null);
      };
      img.src = url;
    });

  if (!isCrossOriginUrl(url)) {
    return attempt(false);
  }

  return attempt(true).then((img) => {
    if (img || signal?.aborted) return img;
    return attempt(false);
  });
}

function createPlaceholderPlan(
  resolved: ResolvedPanelGeometry,
  page: ComicPage,
  doc: FumettoDocument,
): PanelPlaybackPlan {
  const panel = page.panels[resolved.panelId];
  const hasImage = Boolean(panel?.imageUrl);
  const isColoring = Boolean(
    doc.styleOptions.coloringMode || panel?.filter === "coloring",
  );
  const explicitBubbleIds = page.bubbles
    .filter((b) => b.panelId === resolved.panelId)
    .map((b) => b.id);

  return {
    panelId: resolved.panelId,
    readingOrder: resolved.readingOrder,
    bounds: { ...resolved.bounds },
    polygon: resolved.polygon.map((p) => ({ x: p.x, y: p.y })),
    inkStrokes: [],
    colorStrokes: [],
    bubbleIds: explicitBubbleIds,
    inkDurationMs: hasImage ? 1400 : 450,
    colorDurationMs: hasImage && !isColoring ? 850 : 0,
    dialogueDurationMs: explicitBubbleIds.length * 1200,
  };
}

function rasterizePanelImageToRgba(
  image: HTMLImageElement,
  panel: ComicPanel | undefined,
  resolved: ResolvedPanelGeometry,
  doc: FumettoDocument,
): { width: number; height: number; rgba: ArrayBuffer } | null {
  if (typeof document === "undefined") {
    return null;
  }

  const boundsW = Math.max(1, resolved.bounds.width);
  const boundsH = Math.max(1, resolved.bounds.height);
  const scale = Math.min(
    1,
    TRACE_MAX_SIDE_PX / Math.max(boundsW, boundsH),
  );
  const width = Math.max(
    TRACE_MIN_SIDE_PX,
    Math.min(TRACE_MAX_SIDE_PX, Math.round(boundsW * scale)),
  );
  const height = Math.max(
    TRACE_MIN_SIDE_PX,
    Math.min(TRACE_MAX_SIDE_PX, Math.round(boundsH * scale)),
  );

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const theme = getComicTheme(doc.themeId);
  ctx.fillStyle = panel?.backgroundColor || theme.panelBg || "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const scaleX = width / boundsW;
  const scaleY = height / boundsH;

  ctx.save();
  if (resolved.polygon.length >= 3) {
    ctx.beginPath();
    ctx.moveTo(
      (resolved.polygon[0].x - resolved.bounds.x) * scaleX,
      (resolved.polygon[0].y - resolved.bounds.y) * scaleY,
    );
    for (let i = 1; i < resolved.polygon.length; i++) {
      ctx.lineTo(
        (resolved.polygon[i].x - resolved.bounds.x) * scaleX,
        (resolved.polygon[i].y - resolved.bounds.y) * scaleY,
      );
    }
    ctx.closePath();
    ctx.clip();
  }

  const imgW = image.naturalWidth || image.width;
  const imgH = image.naturalHeight || image.height;
  if (imgW > 0 && imgH > 0) {
    const transform = panel?.imageTransform ?? {
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
    };
    const coverScale = Math.max(boundsW / imgW, boundsH / imgH);
    const drawW = imgW * coverScale * (transform.scale || 1) * scaleX;
    const drawH = imgH * coverScale * (transform.scale || 1) * scaleY;
    const cx = width * 0.5 + (transform.x || 0) * scaleX;
    const cy = height * 0.5 + (transform.y || 0) * scaleY;

    const isColoring = Boolean(
      doc.styleOptions.coloringMode || panel?.filter === "coloring",
    );
    if (!isColoring && "filter" in ctx) {
      if (panel?.filter === "sepia") {
        ctx.filter = "sepia(0.85)";
      } else if (panel?.filter === "grayscale") {
        ctx.filter = "grayscale(1)";
      }
    }

    ctx.translate(cx, cy);
    if (transform.rotation) {
      ctx.rotate((transform.rotation * Math.PI) / 180);
    }
    ctx.drawImage(image, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  }
  ctx.restore();

  try {
    const imageData = ctx.getImageData(0, 0, width, height);
    return {
      width,
      height,
      rgba: imageData.data.buffer.slice(0),
    };
  } catch {
    // Canvas was tainted by cross-origin image without CORS headers
    return null;
  }
}

function mapTimeAcrossTimelines(
  prevTimeline: PlaybackTimeline | null,
  nextTimeline: PlaybackTimeline,
  prevTimeMs: number,
): number {
  if (!prevTimeline || prevTimeline.totalDurationMs <= 0) {
    return clamp(prevTimeMs, 0, nextTimeline.totalDurationMs);
  }
  if (nextTimeline.totalDurationMs <= 0) {
    return 0;
  }

  const prevSpans = getPanelStartTimes(prevTimeline);
  const nextSpans = getPanelStartTimes(nextTimeline);
  if (prevSpans.length === 0 || nextSpans.length === 0) {
    return clamp(prevTimeMs, 0, nextTimeline.totalDurationMs);
  }

  // Locate which panel prevTimeMs belonged to, and preserve exact offset if upstream is unchanged
  let activeSpan = prevSpans[prevSpans.length - 1];
  for (let i = 0; i < prevSpans.length; i++) {
    if (prevTimeMs < prevSpans[i].endMs) {
      activeSpan = prevSpans[i];
      break;
    }
  }

  const matchingNext = nextSpans.find((s) => s.panelId === activeSpan.panelId);
  if (!matchingNext) {
    return clamp(prevTimeMs, 0, nextTimeline.totalDurationMs);
  }

  // If the active panel's exact span didn't change (e.g. a downstream panel finished tracing!), keep exact timestamp!
  if (
    Math.abs(matchingNext.startMs - activeSpan.startMs) < 1 &&
    Math.abs(matchingNext.endMs - activeSpan.endMs) < 1
  ) {
    return clamp(prevTimeMs, 0, nextTimeline.totalDurationMs);
  }

  const prevDur = Math.max(1, activeSpan.endMs - activeSpan.startMs);
  const localRatio = clamp((prevTimeMs - activeSpan.startMs) / prevDur, 0, 1);
  const nextDur = Math.max(0, matchingNext.endMs - matchingNext.startMs);
  return clamp(
    matchingNext.startMs + localRatio * nextDur,
    0,
    nextTimeline.totalDurationMs,
  );
}

function useSafeI18n(fallbackLocale: FumettoLocale) {
  const ctx = useI18nContext();
  if (ctx?.LL?.playback) {
    return {
      LL: ctx.LL,
      locale: (ctx.locale as FumettoLocale) ?? fallbackLocale,
    };
  }
  return {
    LL: getLL(fallbackLocale),
    locale: fallbackLocale,
  };
}

export const PlaybackModal: React.FC<PlaybackModalProps> = ({
  open: openProp,
  onClose,
  document: documentProp,
  page: pageProp,
  comicStore = useComicStore,
  uiStore = useUiStore,
  initialOptions,
  autoPlay = true,
  surfaceTheme: initialSurfaceTheme = "dark",
  onExportWebm,
  onExportSlidesPdf,
}) => {
  const storeDoc = useStore(comicStore, (s) => s.document);
  const storePlaybackOpen = useStore(uiStore, (s) => s.playbackOpen);
  const storeActivePageId = useStore(uiStore, (s) => s.activePageId);
  const storeActivePageIndex = useStore(uiStore, (s) => s.activePageIndex);
  const setStorePlaybackOpen = useStore(uiStore, (s) => s.setPlaybackOpen);
  const storeLocale = useStore(uiStore, (s) => s.locale);

  const embedPortal = useEmbedPortalContainer();
  const isOpen = openProp ?? storePlaybackOpen;
  const doc = documentProp ?? storeDoc;

  const page = useMemo<ComicPage | null>(() => {
    if (pageProp) return pageProp;
    if (!doc || doc.pages.length === 0) return null;
    if (storeActivePageId) {
      const byId = doc.pages.find((p) => p.id === storeActivePageId);
      if (byId) return byId;
    }
    const idx = clamp(storeActivePageIndex, 0, doc.pages.length - 1);
    return doc.pages[idx] ?? doc.pages[0] ?? null;
  }, [pageProp, doc, storeActivePageId, storeActivePageIndex]);

  const fallbackLocale: FumettoLocale = doc?.locale ?? storeLocale ?? "en";
  const { LL, locale } = useSafeI18n(fallbackLocale);
  const micro = MODAL_MICRO_COPY[locale] ?? MODAL_MICRO_COPY.en;

  const [surfaceTheme, setSurfaceTheme] =
    useState<PlaybackSurfaceTheme>(initialSurfaceTheme);

  const [options, setOptions] = useState<PlaybackOptions>(() => {
    const initialReduced =
      initialOptions?.reducedMotion ?? detectPrefersReducedMotion();
    return {
      ...DEFAULT_PLAYBACK_OPTIONS,
      ...initialOptions,
      reducedMotion: initialReduced,
      spotlightZoom: initialReduced
        ? false
        : (initialOptions?.spotlightZoom ?? DEFAULT_PLAYBACK_OPTIONS.spotlightZoom),
    };
  });

  // Subscribe to OS prefers-reduced-motion changes unless explicitly forced via props
  useEffect(() => {
    if (
      initialOptions?.reducedMotion !== undefined ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (event: MediaQueryListEvent) => {
      const nextReduced = event.matches;
      setOptions((prev) => {
        if (prev.reducedMotion === nextReduced) return prev;
        return {
          ...prev,
          reducedMotion: nextReduced,
          spotlightZoom: nextReduced ? false : prev.spotlightZoom,
        };
      });
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [initialOptions?.reducedMotion]);

  const [timeline, setTimeline] = useState<PlaybackTimeline | null>(null);
  const [timeMs, setTimeMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isComplete, setIsComplete] = useState<boolean>(false);
  const [activePanelIndex, setActivePanelIndex] = useState<number>(0);
  const [discussionBeat, setDiscussionBeat] = useState<PlaybackBeat | null>(
    null,
  );
  const [isFirstPanelReady, setIsFirstPanelReady] = useState<boolean>(false);
  const [analyzedCount, setAnalyzedCount] = useState<number>(0);
  const [totalPanelCount, setTotalPanelCount] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const [isExportingWebm, setIsExportingWebm] = useState<boolean>(false);
  const [webmExportProgress, setWebmExportProgress] = useState<number>(0);
  const [isExportingSlidesPdf, setIsExportingSlidesPdf] =
    useState<boolean>(false);
  const [slidesPdfExportProgress, setSlidesPdfExportProgress] =
    useState<number>(0);
  const [exportError, setExportError] = useState<string | null>(null);

  const webmSupported = useMemo(
    () => selectBestWebmMimeType() !== null,
    [],
  );

  // Refs for 60fps render loop without React re-render overhead per frame
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cameraSurfaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const rendererRef = useRef<PlaybackRenderer | null>(null);
  const cameraRef = useRef<SpotlightCamera | null>(null);
  const timelineRef = useRef<PlaybackTimeline | null>(null);
  const plansByPanelIdRef = useRef<Map<string, PanelPlaybackPlan>>(new Map());
  const resolvedPanelsRef = useRef<ResolvedPanelGeometry[]>([]);
  const panelImagesRef = useRef<Map<string, PanelImageSource>>(new Map());
  const allAnalyzedPromiseRef = useRef<Promise<void>>(Promise.resolve());

  const timeMsRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const isScrubbingRef = useRef<boolean>(false);
  const wasPlayingBeforeScrubRef = useRef<boolean>(false);
  const optionsRef = useRef<PlaybackOptions>(options);
  const dismissedPauseIdsRef = useRef<Set<string>>(new Set());
  const rafIdRef = useRef<number | null>(null);
  const lastFrameNowRef = useRef<number | null>(null);
  const lastUiSyncNowRef = useRef<number>(0);
  const dirtyFrameRef = useRef<boolean>(true);
  const exportAbortRef = useRef<AbortController | null>(null);
  const prevStructuralKeyRef = useRef<string>("");

  const viewportSizeRef = useRef<{ width: number; height: number }>({
    width: 960,
    height: 600,
  });

  useEffect(() => {
    optionsRef.current = options;
    dirtyFrameRef.current = true;
  }, [options]);

  const pageFormat = useMemo(
    () => getPageFormat(doc?.format ?? "a4-portrait"),
    [doc?.format],
  );

  const handleClose = useCallback(() => {
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      overlayRef.current &&
      document.fullscreenElement === overlayRef.current
    ) {
      void document.exitFullscreen().catch(() => {});
    }
    if (openProp === undefined) {
      setStorePlaybackOpen(false);
    }
    onClose?.();
  }, [openProp, setStorePlaybackOpen, onClose]);

  const renderSingleFrame = useCallback((dtSeconds: number) => {
    const renderer = rendererRef.current;
    const activeTimeline = timelineRef.current;
    const canvas = canvasRef.current;
    if (!renderer || !activeTimeline || !canvas) {
      return;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr =
      typeof window !== "undefined"
        ? clamp(window.devicePixelRatio || 1, 1, 2)
        : 1;
    const targetPixelW = Math.max(1, Math.round(activeTimeline.width * dpr));
    const targetPixelH = Math.max(1, Math.round(activeTimeline.height * dpr));
    if (canvas.width !== targetPixelW || canvas.height !== targetPixelH) {
      canvas.width = targetPixelW;
      canvas.height = targetPixelH;
    }

    const opts = optionsRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const evaluation = renderer.renderAt(
      ctx,
      timeMsRef.current,
      { ...opts, spotlightZoom: false },
      { width: activeTimeline.width, height: activeTimeline.height },
    );

    // Update Spotlight Camera damped spring and apply GPU CSS transform
    let camera = cameraRef.current;
    if (!camera) {
      camera = new SpotlightCamera({
        pageWidth: activeTimeline.width,
        pageHeight: activeTimeline.height,
        viewportWidth: viewportSizeRef.current.width,
        viewportHeight: viewportSizeRef.current.height,
      });
      cameraRef.current = camera;
    }

    camera.setViewportSize(
      viewportSizeRef.current.width,
      viewportSizeRef.current.height,
    );
    camera.setTargetFromEvaluation(
      activeTimeline,
      evaluation,
      opts.spotlightZoom,
      { snap: opts.reducedMotion },
    );
    const camTransform = camera.step(dtSeconds, opts.reducedMotion);

    const surfaceEl = cameraSurfaceRef.current;
    if (surfaceEl) {
      surfaceEl.style.width = `${activeTimeline.width}px`;
      surfaceEl.style.height = `${activeTimeline.height}px`;
      surfaceEl.style.transform = toCssSpotlightTransform(camTransform);
    }
  }, []);

  const startLoopRef = useRef<() => void>(() => {});

  const kickLoop = useCallback(() => {
    dirtyFrameRef.current = true;
    startLoopRef.current();
  }, []);

  const syncUiFromEvaluation = useCallback((ms: number) => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;
    const evaluation = evaluateTimelineAt(activeTimeline, ms);
    setTimeMs(evaluation.timeMs);
    setIsComplete(evaluation.isComplete);
    if (evaluation.activePanelIndex >= 0) {
      setActivePanelIndex(evaluation.activePanelIndex);
    }
    if (
      evaluation.isDiscussionPause &&
      evaluation.activeBeat &&
      evaluation.activeBeat.kind === "pre_dialogue_pause" &&
      !dismissedPauseIdsRef.current.has(evaluation.activeBeat.id)
    ) {
      setDiscussionBeat(evaluation.activeBeat);
    } else {
      setDiscussionBeat(null);
    }
  }, []);

  // Main 60fps playback & camera RAF driver (stops cleanly when idle)
  useEffect(() => {
    if (!isOpen) return;

    const tick = (now: number) => {
      rafIdRef.current = null;
      const prevNow = lastFrameNowRef.current ?? now;
      lastFrameNowRef.current = now;

      const rawDtMs = Math.max(0, Math.min(MAX_FRAME_DELTA_MS, now - prevNow));
      const dtSeconds = rawDtMs / 1000;
      const activeTimeline = timelineRef.current;
      const opts = optionsRef.current;

      let shouldRedraw = dirtyFrameRef.current;
      dirtyFrameRef.current = false;

      if (
        isPlayingRef.current &&
        !isScrubbingRef.current &&
        activeTimeline &&
        activeTimeline.totalDurationMs > 0
      ) {
        const prevMs = timeMsRef.current;
        const speed = Number.isFinite(opts.speed) && opts.speed > 0 ? opts.speed : 1;
        const nextMs = prevMs + rawDtMs * speed;

        // Check Teacher Discussion Mode pre_dialogue_pause checkpoint crossing
        let triggeredPause: PlaybackBeat | null = null;
        if (opts.teacherDiscussionMode) {
          for (let i = 0; i < activeTimeline.beats.length; i++) {
            const beat = activeTimeline.beats[i];
            if (
              beat.kind === "pre_dialogue_pause" &&
              !dismissedPauseIdsRef.current.has(beat.id) &&
              prevMs <= beat.endMs &&
              nextMs >= beat.startMs
            ) {
              triggeredPause = beat;
              break;
            }
          }
        }

        if (triggeredPause) {
          // Park cleanly inside pre_dialogue_pause so completed panel art renders before bubbles
          const parkMs = Math.min(
            triggeredPause.endMs - 1,
            triggeredPause.startMs + 1,
          );
          timeMsRef.current = Math.max(0, parkMs);
          isPlayingRef.current = false;
          setIsPlaying(false);
          setDiscussionBeat(triggeredPause);
          setTimeMs(timeMsRef.current);
          setActivePanelIndex(triggeredPause.panelIndex);
          shouldRedraw = true;
        } else if (nextMs >= activeTimeline.totalDurationMs) {
          // Hold cleanly on finished page without auto-closing; Spotlight Camera zooms out to full page!
          timeMsRef.current = activeTimeline.totalDurationMs;
          isPlayingRef.current = false;
          setIsPlaying(false);
          setIsComplete(true);
          setDiscussionBeat(null);
          setTimeMs(activeTimeline.totalDurationMs);
          shouldRedraw = true;
        } else {
          timeMsRef.current = nextMs;
          shouldRedraw = true;

          // Throttle React scrubber UI updates to ~30fps while Canvas draws at full 60fps
          if (now - lastUiSyncNowRef.current >= 32) {
            lastUiSyncNowRef.current = now;
            syncUiFromEvaluation(nextMs);
          }
        }
      }

      const cameraSettledBefore = cameraRef.current?.isSettled ?? true;
      if (shouldRedraw || !cameraSettledBefore) {
        renderSingleFrame(dtSeconds);
      }

      const needsMoreFrames =
        isPlayingRef.current || !(cameraRef.current?.isSettled ?? true) || dirtyFrameRef.current;

      if (needsMoreFrames) {
        rafIdRef.current = requestAnimationFrame(tick);
      } else {
        lastFrameNowRef.current = null;
      }
    };

    startLoopRef.current = () => {
      if (rafIdRef.current !== null) return;
      lastFrameNowRef.current = null;
      rafIdRef.current = requestAnimationFrame(tick);
    };

    kickLoop();

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      startLoopRef.current = () => {};
    };
  }, [isOpen, kickLoop, renderSingleFrame, syncUiFromEvaluation]);

  // Observe stage viewport size for crisp full-page fit and Spotlight Camera math
  useEffect(() => {
    if (!isOpen) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const updateSize = () => {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        viewportSizeRef.current = { width: rect.width, height: rect.height };
        cameraRef.current?.setViewportSize(rect.width, rect.height);
        kickLoop();
      }
    };

    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateSize);
      ro.observe(stageEl);
      return () => ro.disconnect();
    }

    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, [isOpen, kickLoop]);

  // Helper to rebuild PlaybackTimeline & swap PlaybackRenderer cleanly
  const rebuildTimelineAndRenderer = useCallback(
    (
      activeDoc: FumettoDocument,
      activePage: ComicPage,
      overrideOpts?: PlaybackOptions,
      preservePosition = true,
    ) => {
      const orderedPlans: PanelPlaybackPlan[] = [];
      const resolved = resolvedPanelsRef.current;
      for (let i = 0; i < resolved.length; i++) {
        const plan =
          plansByPanelIdRef.current.get(resolved[i].panelId) ??
          createPlaceholderPlan(resolved[i], activePage, activeDoc);
        orderedPlans.push(plan);
      }

      const opts = overrideOpts ?? optionsRef.current;
      const nextTimeline = buildPlaybackTimeline(
        activePage,
        activeDoc,
        orderedPlans,
        opts,
      );

      const prevTimeline = timelineRef.current;
      if (preservePosition && prevTimeline) {
        timeMsRef.current = mapTimeAcrossTimelines(
          prevTimeline,
          nextTimeline,
          timeMsRef.current,
        );
      } else {
        timeMsRef.current = clamp(timeMsRef.current, 0, nextTimeline.totalDurationMs);
      }

      timelineRef.current = nextTimeline;
      setTimeline(nextTimeline);

      const prevRenderer = rendererRef.current;
      const dpr =
        typeof window !== "undefined"
          ? clamp(window.devicePixelRatio || 1, 1, 2)
          : 1;
      const nextRenderer = new PlaybackRenderer({
        doc: activeDoc,
        page: activePage,
        timeline: nextTimeline,
        panelImages: panelImagesRef.current,
        pixelRatio: dpr,
      });
      rendererRef.current = nextRenderer;
      prevRenderer?.dispose();

      syncUiFromEvaluation(timeMsRef.current);
      kickLoop();

      return { nextTimeline, nextRenderer };
    },
    [kickLoop, syncUiFromEvaluation],
  );

  // Progressive per-panel Web Worker analysis pipeline (Panel 1 starts drawing immediately!)
  useEffect(() => {
    if (!isOpen || !doc || !page) {
      return;
    }

    const abortController = new AbortController();
    const { signal } = abortController;
    const workerClient = new TraceWorkerClient();

    // Reset imperative session refs immediately
    plansByPanelIdRef.current = new Map();
    panelImagesRef.current = new Map();
    dismissedPauseIdsRef.current = new Set();
    timeMsRef.current = 0;
    isPlayingRef.current = false;

    const resolvedPanels = resolveFrameTree(page.frameTree, {
      pageRect: getPageRect(doc.format),
      margin: page.margin,
      gutter: page.gutter,
      sortReadingOrder: true,
    });
    resolvedPanelsRef.current = resolvedPanels;

    cameraRef.current = new SpotlightCamera({
      pageWidth: pageFormat.width,
      pageHeight: pageFormat.height,
      viewportWidth: viewportSizeRef.current.width,
      viewportHeight: viewportSizeRef.current.height,
    });

    // Seed immediate placeholder plans so the stage shell renders cleanly on frame 0
    for (let i = 0; i < resolvedPanels.length; i++) {
      const rp = resolvedPanels[i];
      plansByPanelIdRef.current.set(
        rp.panelId,
        createPlaceholderPlan(rp, page, doc),
      );
    }

    const analyzeOnePanel = async (
      rp: ResolvedPanelGeometry,
      index: number,
    ): Promise<PanelPlaybackPlan> => {
      const panel = page.panels[rp.panelId];
      const explicitBubbleIds = page.bubbles
        .filter((b) => b.panelId === rp.panelId)
        .map((b) => b.id);

      if (!panel?.imageUrl) {
        return createPlaceholderPlan(rp, page, doc);
      }

      const image = await loadImageWithCorsFallback(panel.imageUrl, signal);
      if (signal.aborted) {
        return createPlaceholderPlan(rp, page, doc);
      }

      if (!image) {
        return createPlaceholderPlan(rp, page, doc);
      }

      panelImagesRef.current.set(rp.panelId, image);

      const raster = rasterizePanelImageToRgba(image, panel, rp, doc);
      if (!raster || signal.aborted) {
        return createPlaceholderPlan(rp, page, doc);
      }

      const request: TraceWorkerRequest = {
        requestId: `${page.id}:${rp.panelId}:${index}`,
        panelId: rp.panelId,
        readingOrder: rp.readingOrder,
        bounds: { ...rp.bounds },
        polygon: rp.polygon.map((p) => ({ x: p.x, y: p.y })),
        width: raster.width,
        height: raster.height,
        rgba: raster.rgba,
        bubbleIds: explicitBubbleIds,
      };

      try {
        return await workerClient.tracePanel(request, signal);
      } catch {
        return createPlaceholderPlan(rp, page, doc);
      }
    };

    const runProgressivePipeline = async () => {
      await Promise.resolve();
      if (signal.aborted) return;

      setIsPlaying(false);
      setIsComplete(false);
      setDiscussionBeat(null);
      setIsFirstPanelReady(false);
      setAnalyzedCount(0);
      setTotalPanelCount(resolvedPanels.length);
      setExportError(null);
      setTimeMs(0);
      setActivePanelIndex(0);

      if (resolvedPanels.length === 0) {
        rebuildTimelineAndRenderer(doc, page, optionsRef.current, false);
        setIsFirstPanelReady(true);
        return;
      }

      // 1. Analyze Panel 1 FIRST so drawing begins immediately!
      const firstPanel = resolvedPanels[0];
      const firstPlan = await analyzeOnePanel(firstPanel, 0);
      if (signal.aborted) return;

      plansByPanelIdRef.current.set(firstPanel.panelId, firstPlan);
      setAnalyzedCount(1);

      const { nextTimeline } = rebuildTimelineAndRenderer(
        doc,
        page,
        optionsRef.current,
        false,
      );
      setIsFirstPanelReady(true);

      if (optionsRef.current.reducedMotion) {
        // Accessible Step-by-Panel mode: reveal Panel 1 cleanly without unrequested motion
        const initialMs = computeReducedMotionInitialMs(
          nextTimeline,
          optionsRef.current.teacherDiscussionMode,
        );
        timeMsRef.current = initialMs;
        isPlayingRef.current = false;
        setIsPlaying(false);
        syncUiFromEvaluation(initialMs);
        kickLoop();
      } else if (autoPlay && nextTimeline.totalDurationMs > 0) {
        isPlayingRef.current = true;
        setIsPlaying(true);
        kickLoop();
      }

      // 2. Progressively trace Panels 2..N in strict LTR reading order while Panel 1 is drawing!
      for (let i = 1; i < resolvedPanels.length; i++) {
        if (signal.aborted) return;
        const rp = resolvedPanels[i];
        const plan = await analyzeOnePanel(rp, i);
        if (signal.aborted) return;

        plansByPanelIdRef.current.set(rp.panelId, plan);
        setAnalyzedCount(i + 1);

        rebuildTimelineAndRenderer(doc, page, optionsRef.current, true);
      }

      // 3. All panels analyzed -> warm GPU ImageBitmap keyframes in background for <1ms scrubbing
      if (!signal.aborted && rendererRef.current) {
        void rendererRef.current.warmKeyframes(
          { reducedMotion: optionsRef.current.reducedMotion },
          signal,
        );
      }
    };

    allAnalyzedPromiseRef.current = runProgressivePipeline().catch(() => {
      // Aborted or failed gracefully
    });

    return () => {
      abortController.abort();
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
      workerClient.dispose();
      rendererRef.current?.dispose();
      rendererRef.current = null;
      timelineRef.current = null;
      panelImagesRef.current.clear();
      plansByPanelIdRef.current.clear();
      resolvedPanelsRef.current = [];
      cameraRef.current = null;
      prevStructuralKeyRef.current = "";
    };
  }, [
    isOpen,
    doc,
    page,
    autoPlay,
    pageFormat.width,
    pageFormat.height,
    rebuildTimelineAndRenderer,
    syncUiFromEvaluation,
    kickLoop,
  ]);

  // Abort any in-flight export if PlaybackModal unmounts cleanly
  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, []);

  // Rebuild timeline when teacherDiscussionMode or reducedMotion changes mid-session
  useEffect(() => {
    if (!isOpen || !doc || !page || !isFirstPanelReady) return;
    const key = `${options.teacherDiscussionMode}:${options.reducedMotion}`;
    if (prevStructuralKeyRef.current === "") {
      prevStructuralKeyRef.current = key;
      return;
    }
    if (prevStructuralKeyRef.current === key) return;
    prevStructuralKeyRef.current = key;

    dismissedPauseIdsRef.current.clear();
    const { nextRenderer } = rebuildTimelineAndRenderer(doc, page, options, true);
    const warmController = new AbortController();
    void nextRenderer.warmKeyframes(
      { reducedMotion: options.reducedMotion },
      warmController.signal,
    );
    return () => {
      warmController.abort();
    };
  }, [
    isOpen,
    doc,
    page,
    isFirstPanelReady,
    options,
    rebuildTimelineAndRenderer,
  ]);

  // Sync fullscreen DOM events
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFsChange = () => {
      const activeEl = document.fullscreenElement;
      setIsFullscreen(Boolean(activeEl && activeEl === overlayRef.current));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Re-arm discussion pause checkpoints whenever seeking before or into them
  const rearmDiscussionPausesAfter = useCallback((ms: number) => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;
    rearmDiscussionPausesForSeek(
      activeTimeline,
      dismissedPauseIdsRef.current,
      ms,
    );
  }, []);

  const seekTo = useCallback(
    (nextMs: number) => {
      const activeTimeline = timelineRef.current;
      if (!activeTimeline) return;
      const clamped = clamp(nextMs, 0, activeTimeline.totalDurationMs);
      rearmDiscussionPausesAfter(clamped);
      timeMsRef.current = clamped;
      syncUiFromEvaluation(clamped);
      kickLoop();
    },
    [rearmDiscussionPausesAfter, syncUiFromEvaluation, kickLoop],
  );

  const revealDiscussionDialogue = useCallback(
    (resumePlayback: boolean) => {
      const activeTimeline = timelineRef.current;
      const beat = discussionBeat;
      if (!activeTimeline || !beat) return;

      dismissedPauseIdsRef.current.add(beat.id);
      setDiscussionBeat(null);

      if (optionsRef.current.reducedMotion && !resumePlayback) {
        // In reduced-motion step mode, reveal the first dialogue beat while keeping Spotlight focused on this panel
        const revealedMs = computeStepNextBeatTarget(activeTimeline, beat.endMs);
        timeMsRef.current = revealedMs;
        isPlayingRef.current = false;
        setIsPlaying(false);
        syncUiFromEvaluation(revealedMs);
        kickLoop();
        return;
      }

      timeMsRef.current = beat.endMs;
      isPlayingRef.current = true;
      setIsPlaying(true);
      syncUiFromEvaluation(beat.endMs);
      kickLoop();
    },
    [discussionBeat, syncUiFromEvaluation, kickLoop],
  );

  const handleReplay = useCallback(() => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;
    dismissedPauseIdsRef.current.clear();
    setDiscussionBeat(null);
    setIsComplete(false);
    timeMsRef.current = 0;
    setTimeMs(0);
    setActivePanelIndex(0);

    if (optionsRef.current.reducedMotion) {
      const firstMs = computeReducedMotionInitialMs(
        activeTimeline,
        optionsRef.current.teacherDiscussionMode,
      );
      timeMsRef.current = firstMs;
      isPlayingRef.current = false;
      setIsPlaying(false);
      syncUiFromEvaluation(firstMs);
    } else {
      isPlayingRef.current = true;
      setIsPlaying(true);
    }
    kickLoop();
  }, [syncUiFromEvaluation, kickLoop]);

  const handleTogglePlay = useCallback(() => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline || activeTimeline.totalDurationMs <= 0) return;

    if (discussionBeat) {
      revealDiscussionDialogue(true);
      return;
    }

    if (timeMsRef.current >= activeTimeline.totalDurationMs - 1) {
      handleReplay();
      return;
    }

    const nextPlaying = !isPlayingRef.current;
    isPlayingRef.current = nextPlaying;
    setIsPlaying(nextPlaying);
    kickLoop();
  }, [discussionBeat, revealDiscussionDialogue, handleReplay, kickLoop]);

  const handleStepNextBeat = useCallback(() => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;

    if (discussionBeat) {
      revealDiscussionDialogue(!optionsRef.current.reducedMotion);
      return;
    }

    isPlayingRef.current = false;
    setIsPlaying(false);
    const finalMs = computeStepNextBeatTarget(activeTimeline, timeMsRef.current);
    seekTo(finalMs);
  }, [discussionBeat, revealDiscussionDialogue, seekTo]);

  const handleStepPrevBeat = useCallback(() => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;
    isPlayingRef.current = false;
    setIsPlaying(false);
    const prevMs = prevBeatTime(activeTimeline, timeMsRef.current);
    seekTo(prevMs);
  }, [seekTo]);

  const handleStepNextPanel = useCallback(() => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;
    isPlayingRef.current = false;
    setIsPlaying(false);
    const nextMs = nextPanelTime(activeTimeline, timeMsRef.current);
    seekTo(nextMs);
  }, [seekTo]);

  const handleStepPrevPanel = useCallback(() => {
    const activeTimeline = timelineRef.current;
    if (!activeTimeline) return;
    isPlayingRef.current = false;
    setIsPlaying(false);
    const prevMs = prevPanelTime(activeTimeline, timeMsRef.current);
    seekTo(prevMs);
  }, [seekTo]);

  const handleChangeSpeed = useCallback((speed: PlaybackSpeed) => {
    setOptions((prev) => ({ ...prev, speed }));
  }, []);

  const handleToggleTeacherMode = useCallback(() => {
    setOptions((prev) => ({
      ...prev,
      teacherDiscussionMode: !prev.teacherDiscussionMode,
    }));
  }, []);

  const handleToggleSpotlightZoom = useCallback(() => {
    setOptions((prev) => ({
      ...prev,
      spotlightZoom: !prev.spotlightZoom,
    }));
    kickLoop();
  }, [kickLoop]);

  const handleTogglePenCursor = useCallback(() => {
    setOptions((prev) => ({
      ...prev,
      showPenCursor: !prev.showPenCursor,
    }));
    kickLoop();
  }, [kickLoop]);

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === "undefined") return;
    const el = overlayRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => {});
    } else if (typeof el.requestFullscreen === "function") {
      void el.requestFullscreen().catch(() => {});
    }
  }, []);

  const handleScrubStart = useCallback(() => {
    isScrubbingRef.current = true;
    wasPlayingBeforeScrubRef.current = isPlayingRef.current;
    if (isPlayingRef.current) {
      isPlayingRef.current = false;
      setIsPlaying(false);
    }
  }, []);

  const handleScrubEnd = useCallback(() => {
    isScrubbingRef.current = false;
    const activeTimeline = timelineRef.current;
    if (
      wasPlayingBeforeScrubRef.current &&
      activeTimeline &&
      timeMsRef.current < activeTimeline.totalDurationMs
    ) {
      const evalNow = evaluateTimelineAt(activeTimeline, timeMsRef.current);
      const inUndismissedPause =
        evalNow.isDiscussionPause &&
        evalNow.activeBeat &&
        !dismissedPauseIdsRef.current.has(evalNow.activeBeat.id);
      if (!inUndismissedPause) {
        isPlayingRef.current = true;
        setIsPlaying(true);
        kickLoop();
      }
    }
  }, [kickLoop]);

  const handleExportWebm = useCallback(async () => {
    if (!doc || !page || isExportingWebm || isExportingSlidesPdf) return;
    if (!webmSupported) {
      setExportError(micro.webmUnsupported);
      return;
    }

    setExportError(null);
    setIsExportingWebm(true);
    setWebmExportProgress(0);

    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    let exportRenderer: PlaybackRenderer | null = null;
    try {
      // Ensure every panel has completed Web Worker stroke analysis before recording
      await allAnalyzedPromiseRef.current;
      if (abortController.signal.aborted) return;

      const resolved = resolvedPanelsRef.current;
      const plans: PanelPlaybackPlan[] = resolved.map(
        (rp) =>
          plansByPanelIdRef.current.get(rp.panelId) ??
          createPlaceholderPlan(rp, page, doc),
      );
      const exportOpts: PlaybackOptions = {
        ...optionsRef.current,
        teacherDiscussionMode: false,
      };
      const exportTimeline = buildPlaybackTimeline(page, doc, plans, exportOpts);
      exportRenderer = new PlaybackRenderer({
        doc,
        page,
        timeline: exportTimeline,
        panelImages: panelImagesRef.current,
        pixelRatio: 1,
      });

      const blob = await exportPlaybackWebm(exportTimeline, exportRenderer, {
        fps: 30,
        playbackOptions: exportOpts,
        signal: abortController.signal,
        onProgress: (p) => setWebmExportProgress(p),
      });

      if (abortController.signal.aborted) return;

      const filename = sanitizeFilename(doc.title, "playback.webm");
      if (onExportWebm) {
        onExportWebm(blob, filename);
      } else {
        triggerBrowserDownload(blob, filename);
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        setExportError(
          err instanceof Error ? err.message : LL.export.exportError(),
        );
      }
    } finally {
      exportRenderer?.dispose();
      if (exportAbortRef.current === abortController) {
        exportAbortRef.current = null;
      }
      setIsExportingWebm(false);
    }
  }, [
    doc,
    page,
    isExportingWebm,
    isExportingSlidesPdf,
    webmSupported,
    micro.webmUnsupported,
    onExportWebm,
    LL,
  ]);

  const handleExportSlidesPdf = useCallback(async () => {
    if (!doc || !page || isExportingWebm || isExportingSlidesPdf) return;

    setExportError(null);
    setIsExportingSlidesPdf(true);
    setSlidesPdfExportProgress(0);

    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    let corsSkippedCount = 0;
    try {
      const pdfBytes = await exportProgressiveRevealPdf(page, doc, {
        slideAspect: "classroom-16x9",
        unrevealedPanelStyle: "outline",
        showStepIndicator: true,
        highlightActivePanel: true,
        signal: abortController.signal,
        onProgress: (p) => setSlidesPdfExportProgress(p),
        onImageWarning: () => {
          corsSkippedCount++;
        },
      });

      if (abortController.signal.aborted) return;

      if (corsSkippedCount > 0) {
        setExportError(micro.slidesCorsWarning(corsSkippedCount));
      }

      const filename = sanitizeFilename(doc.title, "reveal-slides.pdf");
      if (onExportSlidesPdf) {
        onExportSlidesPdf(pdfBytes, filename);
      } else {
        const buffer = pdfBytes.buffer.slice(
          pdfBytes.byteOffset,
          pdfBytes.byteOffset + pdfBytes.byteLength,
        ) as ArrayBuffer;
        triggerBrowserDownload(
          new Blob([buffer], { type: "application/pdf" }),
          filename,
        );
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        setExportError(
          err instanceof Error ? err.message : LL.export.exportError(),
        );
      }
    } finally {
      if (exportAbortRef.current === abortController) {
        exportAbortRef.current = null;
      }
      setIsExportingSlidesPdf(false);
    }
  }, [
    doc,
    page,
    isExportingWebm,
    isExportingSlidesPdf,
    micro,
    onExportSlidesPdf,
    LL,
  ]);

  // Global classroom presentation keyboard shortcuts while modal is open
  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === "Escape") {
        if (
          typeof document !== "undefined" &&
          document.fullscreenElement === overlayRef.current
        ) {
          return;
        }
        event.preventDefault();
        handleClose();
        return;
      }

      if (isEditableElement(event.target)) return;

      switch (event.code) {
        case "Space":
          event.preventDefault();
          handleTogglePlay();
          break;
        case "ArrowRight":
          event.preventDefault();
          if (event.shiftKey) {
            handleStepNextPanel();
          } else {
            handleStepNextBeat();
          }
          break;
        case "ArrowLeft":
          event.preventDefault();
          if (event.shiftKey) {
            handleStepPrevPanel();
          } else {
            handleStepPrevBeat();
          }
          break;
        case "KeyR":
          event.preventDefault();
          handleReplay();
          break;
        case "KeyF":
          event.preventDefault();
          handleToggleFullscreen();
          break;
        case "KeyD":
          event.preventDefault();
          handleToggleTeacherMode();
          break;
        case "KeyZ":
          event.preventDefault();
          handleToggleSpotlightZoom();
          break;
        case "Home":
          event.preventDefault();
          isPlayingRef.current = false;
          setIsPlaying(false);
          seekTo(0);
          break;
        case "End":
          event.preventDefault();
          if (timelineRef.current) {
            isPlayingRef.current = false;
            setIsPlaying(false);
            seekTo(timelineRef.current.totalDurationMs);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isOpen,
    handleClose,
    handleTogglePlay,
    handleStepNextPanel,
    handleStepNextBeat,
    handleStepPrevPanel,
    handleStepPrevBeat,
    handleReplay,
    handleToggleFullscreen,
    handleToggleTeacherMode,
    handleToggleSpotlightZoom,
    seekTo,
  ]);

  if (!isOpen || !doc || !page) {
    return null;
  }

  const analyzedRatio =
    totalPanelCount > 0 ? clamp(analyzedCount / totalPanelCount, 0, 1) : 1;
  const displayPanelNum =
    totalPanelCount > 0
      ? clamp(activePanelIndex + 1, 1, totalPanelCount)
      : 0;

  const modalContent = (
    <div
      ref={overlayRef}
      className={styles.overlay}
      data-surface={surfaceTheme}
      role="dialog"
      aria-modal="true"
      aria-label={micro.dialogLabel}
      tabIndex={-1}
    >
      {/* Top Floating Presentation Header */}
      <header className={styles.header}>
        <div className={styles.headerGroup}>
          <div className={styles.titlePill}>
            <span className={styles.titleText}>
              {page.title?.trim() || doc.title || LL.untitledComic()}
            </span>
            {totalPanelCount > 0 && (
              <span className={styles.panelBadge}>
                {micro.panelCounter(displayPanelNum, totalPanelCount)}
              </span>
            )}
          </div>

          {options.reducedMotion && (
            <span className={styles.statusPill}>
              <Accessibility size={13} />
              <span>{micro.reducedMotionBadge}</span>
            </span>
          )}

          {isFirstPanelReady &&
            totalPanelCount > 0 &&
            analyzedCount < totalPanelCount && (
              <span className={styles.statusPill} aria-live="polite">
                <Loader2 size={13} className={styles.spinner} />
                <span>{micro.analyzing(analyzedCount, totalPanelCount)}</span>
              </span>
            )}

          {isComplete && !isPlaying && isFirstPanelReady && (
            <span className={styles.statusPill} data-tone="complete">
              <CheckCircle2 size={13} />
              <span>{micro.completeBadge}</span>
            </span>
          )}

          {exportError && (
            <span
              className={styles.statusPill}
              data-tone="error"
              role="alert"
            >
              <AlertCircle size={13} />
              <span>{exportError}</span>
              <button
                type="button"
                className={styles.statusDismissBtn}
                onClick={() => setExportError(null)}
                data-tooltip={LL.common.close()}
                data-tooltip-placement="bottom"
                aria-label={LL.common.close()}
              >
                <X size={12} />
              </button>
            </span>
          )}
        </div>

        <div className={styles.headerGroup}>
          <button
            type="button"
            className={styles.headerIconButton}
            onClick={() =>
              setSurfaceTheme((prev) => (prev === "dark" ? "light" : "dark"))
            }
            data-tooltip={
              surfaceTheme === "dark" ? micro.lightSurface : micro.darkSurface
            }
            data-tooltip-placement="bottom"
            aria-label={
              surfaceTheme === "dark" ? micro.lightSurface : micro.darkSurface
            }
          >
            {surfaceTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <button
            type="button"
            className={styles.headerIconButton}
            onClick={handleClose}
            data-tooltip={`${LL.common.close()} (Esc)`}
            data-tooltip-placement="bottom"
            aria-label={LL.common.close()}
          >
            <X size={17} />
          </button>
        </div>
      </header>

      {/* Main Spotlight Stage + 60fps Canvas */}
      <div
        ref={stageRef}
        className={styles.stage}
        onClick={handleTogglePlay}
      >
        <div
          ref={cameraSurfaceRef}
          className={styles.cameraSurface}
          style={{
            width: `${pageFormat.width}px`,
            height: `${pageFormat.height}px`,
          }}
        >
          <canvas ref={canvasRef} className={styles.canvas} />
        </div>

        {!isFirstPanelReady && (
          <div className={styles.loadingOverlay} aria-live="polite">
            <div className={styles.loadingCard}>
              <Loader2 size={16} className={styles.spinner} />
              <span>{micro.preparingFirstPanel}</span>
            </div>
          </div>
        )}

        {/* Teacher Discussion Mode Pause Pill */}
        {discussionBeat && (
          <div
            className={styles.discussionPill}
            role="status"
            aria-live="polite"
            onClick={(e) => e.stopPropagation()}
          >
            <span className={styles.discussionDot} aria-hidden="true" />
            <div className={styles.discussionCopy}>
              <span className={styles.discussionHeadline}>
                {micro.discussionPill}
              </span>
              <span className={styles.discussionHint}>
                {LL.playback.teacherPausePrompt()}
              </span>
            </div>
            <button
              type="button"
              className={styles.revealButton}
              onClick={() => revealDiscussionDialogue(true)}
            >
              <MessageSquare size={13} />
              <span>{LL.playback.revealDialogue()}</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Floating Frosted Transport Bar */}
      <div className={styles.transportDock}>
        <TransportBar
          timeline={timeline}
          timeMs={timeMs}
          isPlaying={isPlaying}
          isComplete={isComplete}
          options={options}
          isFullscreen={isFullscreen}
          analyzedRatio={analyzedRatio}
          surfaceTheme={surfaceTheme}
          locale={locale}
          isExportingWebm={isExportingWebm}
          webmExportProgress={webmExportProgress}
          webmSupported={webmSupported}
          isExportingSlidesPdf={isExportingSlidesPdf}
          slidesPdfExportProgress={slidesPdfExportProgress}
          onTogglePlay={handleTogglePlay}
          onSeek={seekTo}
          onScrubStart={handleScrubStart}
          onScrubEnd={handleScrubEnd}
          onStepPrevBeat={handleStepPrevBeat}
          onStepNextBeat={handleStepNextBeat}
          onStepPrevPanel={handleStepPrevPanel}
          onStepNextPanel={handleStepNextPanel}
          onReplay={handleReplay}
          onChangeSpeed={handleChangeSpeed}
          onToggleTeacherMode={handleToggleTeacherMode}
          onToggleSpotlightZoom={handleToggleSpotlightZoom}
          onTogglePenCursor={handleTogglePenCursor}
          onToggleFullscreen={handleToggleFullscreen}
          onExportWebm={() => {
            void handleExportWebm();
          }}
          onExportSlidesPdf={() => {
            void handleExportSlidesPdf();
          }}
        />
      </div>
    </div>
  );

  if (typeof document === "undefined") {
    return modalContent;
  }

  const portalTarget = embedPortal?.isConnected
    ? embedPortal
    : resolveFumettoPortalTarget();
  return createPortal(modalContent, portalTarget);
};
