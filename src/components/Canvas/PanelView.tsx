import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Upload } from "lucide-react";
import { nanoid } from "nanoid";
import rough from "roughjs";
import { InkSkeleton } from "@/components/ui/InkSkeleton";
import { PanelMediaSlot } from "./PanelMediaSlot";
import { resolveComicFontStack } from "@/configs/fonts";
import { getComicTheme } from "@/configs/themes";
import { polygonToPointsAttr } from "@/geometry/polygon";
import { getLL } from "@/i18n/getLL";
import {
  getCachedColoringDataUrl,
  imageUrlToColoringDataUrl,
} from "@/playback/coloringFilter";
import { getCachedDecodedImage, loadDecodedImage } from "@/utils/imageCache";
import { isFumettoOwnedEvent } from "@/utils/portal";
import {
  buildGradientDotsColumnSpec,
  buildMotionHorizontalGeometry,
  buildSparkleGeometry,
  buildSpeedLinesGeometry,
  resolvePanelEffect,
  resolvePanelEffectOpacity,
  resolvePanelTone,
  resolvePanelToneOpacity,
} from "@/utils/panelEffects";
import type {
  FumettoLocale,
  ComicPanel,
  ComicStyleOptions,
  ComicThemeId,
  EditorTool,
  ImageTransform,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import styles from "./ComicStage.module.scss";

const roughApi =
  (rough as unknown as { default?: typeof rough }).default ?? rough;

const DEFAULT_IMAGE_TRANSFORM: Readonly<ImageTransform> = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
};

let panelClipIdCounter = 0;

function hasImageDragPayload(dataTransfer: DataTransfer): boolean {
  if (!dataTransfer.types.includes("Files")) return false;
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    return Array.from(items).some(
      (item) =>
        item.kind === "file" &&
        (!item.type || item.type.startsWith("image/")),
    );
  }
  return true;
}

function hashSeed(baseSeed: number, key: string): number {
  let h = (baseSeed ^ 2166136261) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 2147483647) || 1;
}

function polygonToLocalCssClipPath(
  polygon: readonly Point2D[],
  originX: number,
  originY: number,
): string | undefined {
  if (polygon.length < 3) return undefined;
  const coords = polygon
    .map(
      (p) =>
        `${(p.x - originX).toFixed(2)}px ${(p.y - originY).toFixed(2)}px`,
    )
    .join(", ");
  return `polygon(${coords})`;
}

function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image file as data URL"));
      }
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name);
}

export interface PanelViewProps {
  geometry: ResolvedPanelGeometry;
  panel: ComicPanel;
  styleOptions: ComicStyleOptions;
  themeId: ComicThemeId;
  locale?: FumettoLocale;
  zoom?: number;
  activeTool?: EditorTool;
  isSelected?: boolean;
  isHovered?: boolean;
  isUploadHovered?: boolean;
  readOnly?: boolean;
  imagePanMode?: boolean;
  showReadingOrderBadge?: boolean;
  onSelectPanel?: (panelId: string, event: React.PointerEvent | React.MouseEvent) => void;
  onHoverPanel?: (panelId: string | null) => void;
  onSetImage?: (panelId: string, imageUrl: string, file?: File) => void;
  onDropImageFile?: (panelId: string, file: File) => void | Promise<void>;
  onUpdateImageTransform?: (
    panelId: string,
    transform: ImageTransform,
    commit: boolean,
  ) => void;
}

export const PanelView: React.FC<PanelViewProps> = React.memo(function PanelView({
  geometry,
  panel,
  styleOptions,
  themeId,
  locale = "en",
  zoom = 1,
  activeTool = "select",
  isSelected = false,
  isHovered = false,
  isUploadHovered = false,
  readOnly = false,
  imagePanMode = false,
  showReadingOrderBadge = false,
  onSelectPanel,
  onHoverPanel,
  onSetImage,
  onDropImageFile,
  onUpdateImageTransform,
}) {
  const [clipId] = useState(
    () => `fumetto-panel-clip-${++panelClipIdCounter}-${nanoid(6)}`,
  );
  const panelFrameRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const [isDragOver, setIsDragOver] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [panState, setPanState] = useState<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startTransform: ImageTransform;
    currentTransform: ImageTransform;
  } | null>(null);
  const panStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startTransform: ImageTransform;
    currentTransform: ImageTransform;
  } | null>(null);

  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(() =>
    panel.imageUrl && getCachedDecodedImage(panel.imageUrl)
      ? panel.imageUrl
      : null,
  );
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);

  const [coloringResult, setColoringResult] = useState<{
    src: string;
    style: "coloring" | "comic-halftone";
    dataUrl: string;
  } | null>(null);
  const [coloringFailed, setColoringFailed] = useState<{
    src: string;
    style: "coloring" | "comic-halftone";
  } | null>(null);

  const LL = useMemo(() => getLL(locale), [locale]);
  const theme = useMemo(() => getComicTheme(themeId), [themeId]);

  const { bounds, polygon, panelId, readingOrder } = geometry;
  const isColoringActive = Boolean(
    styleOptions.coloringMode || panel.filter === "coloring",
  );
  const coloringStyle: "coloring" | "comic-halftone" =
    styleOptions.coloringStyle === "comic-halftone"
      ? "comic-halftone"
      : "coloring";
  const imageUrl = panel.imageUrl;

  // Track Shift key while panel is selected with an image so cursor hints pan affordance
  useEffect(() => {
    if (!isSelected || !imageUrl || readOnly) {
      setShiftHeld(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isFumettoOwnedEvent(e, panelFrameRef.current)) return;
      if (e.key === "Shift") setShiftHeld(true);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
    };
    const handleBlur = () => setShiftHeld(false);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
      setShiftHeld(false);
    };
  }, [isSelected, imageUrl, readOnly]);

  // Clear active drag-over highlight if readOnly flips true mid-drag
  useEffect(() => {
    if (readOnly) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    }
  }, [readOnly]);

  // Abort any in-progress image pan if panel becomes non-pannable
  useEffect(() => {
    if (readOnly || activeTool !== "select" || !imageUrl) {
      panStateRef.current = null;
      setPanState(null);
    }
  }, [readOnly, activeTool, imageUrl]);

  // Decode panel artwork off the paint path with synchronous cache hit fast-path
  const isImageCachedNow = Boolean(imageUrl && getCachedDecodedImage(imageUrl));
  const isImageLoaded = Boolean(
    !imageUrl || isImageCachedNow || loadedImageUrl === imageUrl,
  );
  const isImageLoading = Boolean(
    imageUrl && !isImageLoaded && failedImageUrl !== imageUrl,
  );

  useEffect(() => {
    if (!imageUrl) {
      return;
    }
    if (getCachedDecodedImage(imageUrl)) {
      setLoadedImageUrl(imageUrl);
      setFailedImageUrl((prev) => (prev === imageUrl ? null : prev));
      return;
    }

    let cancelled = false;
    loadDecodedImage(imageUrl)
      .then(() => {
        if (!cancelled) {
          setLoadedImageUrl(imageUrl);
          setFailedImageUrl((prev) => (prev === imageUrl ? null : prev));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailedImageUrl(imageUrl);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  // Live client-side XDoG coloring-page filter with synchronous cache lookup and calm Ink shimmer while computing
  const cachedColoringUrl =
    isColoringActive && imageUrl
      ? getCachedColoringDataUrl(imageUrl, 1600, { style: coloringStyle })
      : undefined;

  useEffect(() => {
    if (!isColoringActive || !imageUrl) {
      return;
    }
    if (cachedColoringUrl) {
      setColoringResult((prev) =>
        prev?.src === imageUrl &&
        prev.style === coloringStyle &&
        prev.dataUrl === cachedColoringUrl
          ? prev
          : { src: imageUrl, style: coloringStyle, dataUrl: cachedColoringUrl },
      );
      setColoringFailed((prev) =>
        prev?.src === imageUrl && prev.style === coloringStyle ? null : prev,
      );
      return;
    }
    if (
      coloringResult?.src === imageUrl &&
      coloringResult.style === coloringStyle
    ) {
      return;
    }

    let cancelled = false;
    imageUrlToColoringDataUrl(imageUrl, 1600, { style: coloringStyle })
      .then((dataUrl) => {
        if (!cancelled) {
          setColoringResult({ src: imageUrl, style: coloringStyle, dataUrl });
          setColoringFailed((prev) =>
            prev?.src === imageUrl && prev.style === coloringStyle ? null : prev,
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          // Fall back to CSS grayscale/contrast only when canvas extraction fails (e.g. non-CORS image)
          setColoringFailed({ src: imageUrl, style: coloringStyle });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isColoringActive,
    imageUrl,
    coloringStyle,
    cachedColoringUrl,
    coloringResult?.src,
    coloringResult?.style,
  ]);

  const activeColoringUrl =
    isColoringActive && imageUrl
      ? cachedColoringUrl ??
        (coloringResult?.src === imageUrl &&
        coloringResult.style === coloringStyle
          ? coloringResult.dataUrl
          : null)
      : null;
  const isColoringFailed = Boolean(
    isColoringActive &&
      imageUrl &&
      coloringFailed?.src === imageUrl &&
      coloringFailed.style === coloringStyle,
  );
  const isColoringComputing = Boolean(
    isColoringActive && imageUrl && !activeColoringUrl && !isColoringFailed,
  );
  const useColoringCssFallback = Boolean(
    isColoringActive && imageUrl && !activeColoringUrl && isColoringFailed,
  );
  const displayedImageUrl = activeColoringUrl ?? imageUrl;
  const isDisplayedImageVisible = Boolean(
    displayedImageUrl && !isImageLoading && !isColoringComputing,
  );

  const effectiveTransform: ImageTransform = panState
    ? panState.currentTransform
    : (panel.imageTransform ?? DEFAULT_IMAGE_TRANSFORM);

  const polygonPointsAttr = useMemo(
    () => polygonToPointsAttr(polygon),
    [polygon],
  );

  const cssClipPath = useMemo(
    () => polygonToLocalCssClipPath(polygon, bounds.x, bounds.y),
    [polygon, bounds.x, bounds.y],
  );

  const borderColor = styleOptions.borderColor || theme.borderColor;
  const borderWidth =
    Number.isFinite(styleOptions.borderWidth) && styleOptions.borderWidth >= 0
      ? styleOptions.borderWidth
      : theme.borderWidth;
  const borderStyle = styleOptions.borderStyle ?? theme.borderStyle;

  const roughBorderPaths = useMemo(() => {
    if (borderStyle !== "rough" || borderWidth <= 0 || polygon.length < 3) {
      return [];
    }
    const seed = hashSeed(styleOptions.roughSeed || 1, panelId);
    const generator = roughApi.generator();
    const drawable = generator.polygon(
      polygon.map((p) => [p.x, p.y] as [number, number]),
      {
        seed,
        roughness: 1.35,
        bowing: 1.05,
        stroke: borderColor,
        strokeWidth: borderWidth,
      },
    );
    return generator
      .toPaths(drawable)
      .map((info) => info.d)
      .filter((d): d is string => Boolean(d));
  }, [borderStyle, borderWidth, borderColor, polygon, styleOptions.roughSeed, panelId]);

  const handleImageFile = useCallback(
    async (file: File) => {
      if (readOnly || !isImageFile(file)) return;
      if (onDropImageFile) {
        try {
          await onDropImageFile(panelId, file);
        } catch {
          // Ignore rejecting host upload callbacks gracefully
        }
        return;
      }
      if (onSetImage) {
        try {
          const dataUrl = await readImageFileAsDataUrl(file);
          onSetImage(panelId, dataUrl, file);
        } catch {
          // Ignore unreadable files gracefully
        }
      }
    },
    [readOnly, onDropImageFile, onSetImage, panelId],
  );

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) {
        void handleImageFile(file);
      }
    },
    [handleImageFile],
  );

  const handleUploadClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (readOnly) return;
      fileInputRef.current?.click();
    },
    [readOnly],
  );

  const handleDragEnter = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (readOnly || !hasImageDragPayload(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current += 1;
      setIsDragOver(true);
    },
    [readOnly],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      if (readOnly || !hasImageDragPayload(e.dataTransfer)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "none";
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
    },
    [readOnly],
  );

  const handleDragLeave = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (readOnly || !hasImageDragPayload(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragOver(false);
      }
    },
    [readOnly],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragOver(false);
      if (readOnly) return;

      const files = Array.from(e.dataTransfer.files);
      const imageFile = files.find(isImageFile);
      if (imageFile) {
        void handleImageFile(imageFile);
      }
    },
    [readOnly, handleImageFile],
  );

  const canPanImageNow =
    !readOnly &&
    activeTool === "select" &&
    Boolean(imageUrl) &&
    ((isSelected && shiftHeld) || imagePanMode);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (activeTool === "pan" || activeTool === "knife" || activeTool === "ink") {
        return;
      }

      if (activeTool === "select") {
        e.stopPropagation();
        onSelectPanel?.(panelId, e);

        const shouldStartImagePan =
          !readOnly &&
          Boolean(imageUrl) &&
          ((isSelected && e.shiftKey) || imagePanMode);

        if (shouldStartImagePan) {
          const baseTransform: ImageTransform = {
            ...(panel.imageTransform ?? DEFAULT_IMAGE_TRANSFORM),
          };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore synthetic/detached pointer capture errors
          }
          const nextState = {
            pointerId: e.pointerId,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startTransform: baseTransform,
            currentTransform: baseTransform,
          };
          panStateRef.current = nextState;
          setPanState(nextState);
        }
      }
    },
    [
      activeTool,
      imageUrl,
      imagePanMode,
      isSelected,
      onSelectPanel,
      panel.imageTransform,
      panelId,
      readOnly,
    ],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const currentPan = panStateRef.current;
      if (!currentPan || currentPan.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const safeZoom = Math.max(0.1, Number.isFinite(zoom) ? zoom : 1);
      const dx = (e.clientX - currentPan.startClientX) / safeZoom;
      const dy = (e.clientY - currentPan.startClientY) / safeZoom;
      const nextTransform: ImageTransform = {
        ...currentPan.startTransform,
        x: Math.round((currentPan.startTransform.x + dx) * 10) / 10,
        y: Math.round((currentPan.startTransform.y + dy) * 10) / 10,
      };
      const updated = { ...currentPan, currentTransform: nextTransform };
      panStateRef.current = updated;
      setPanState(updated);
    },
    [zoom],
  );

  const finishImagePan = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const currentPan = panStateRef.current;
      if (!currentPan || currentPan.pointerId !== e.pointerId) return;
      e.stopPropagation();
      panStateRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors on detached pointers
      }
      const committed = currentPan.currentTransform;
      const changed =
        committed.x !== currentPan.startTransform.x ||
        committed.y !== currentPan.startTransform.y;
      setPanState(null);
      if (changed) {
        onUpdateImageTransform?.(panelId, committed, true);
      }
    },
    [onUpdateImageTransform, panelId],
  );

  const cancelImagePan = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const currentPan = panStateRef.current;
      if (!currentPan || currentPan.pointerId !== e.pointerId) return;
      e.stopPropagation();
      panStateRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors on detached pointers
      }
      setPanState(null);
    },
    [],
  );

  const imageFilterClass = useMemo(() => {
    if (useColoringCssFallback) return styles.panelColoringFallback;
    if (!isColoringActive && panel.filter === "sepia") {
      return styles.panelSepiaFilter;
    }
    if (!isColoringActive && panel.filter === "grayscale") {
      return styles.panelGrayscaleFilter;
    }
    return undefined;
  }, [useColoringCssFallback, isColoringActive, panel.filter]);

  const panelBg =
    styleOptions.coloringMode
      ? "#ffffff"
      : (panel.backgroundColor ?? theme.panelBg);

  const panelTone = resolvePanelTone(panel);
  const panelToneOpacity = resolvePanelToneOpacity(panel);
  const panelEffect = resolvePanelEffect(panel);
  const panelEffectOpacity = resolvePanelEffectOpacity(panel);
  const overlayInk = styleOptions.coloringMode ? "#000000" : "#18181b";

  const gradientDotsSpec = useMemo(
    () =>
      panelTone === "gradient-dots"
        ? buildGradientDotsColumnSpec(bounds.height)
        : null,
    [panelTone, bounds.height],
  );

  const speedLineWedges = useMemo(
    () =>
      panelEffect === "speed-lines"
        ? buildSpeedLinesGeometry(bounds, panelId)
        : null,
    [panelEffect, bounds, panelId],
  );

  const motionStreaks = useMemo(
    () =>
      panelEffect === "motion-h"
        ? buildMotionHorizontalGeometry(bounds, panelId)
        : null,
    [panelEffect, bounds, panelId],
  );

  const sparkleGeom = useMemo(
    () =>
      panelEffect === "sparkle" ? buildSparkleGeometry(bounds, panelId) : null,
    [panelEffect, bounds, panelId],
  );

  const tonePatternId = `${clipId}-tone-${panelTone}`;
  const vignetteGradId = `${clipId}-effect-vignette`;

  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const imageTransformAttr = `translate(${cx + effectiveTransform.x} ${cy + effectiveTransform.y}) rotate(${effectiveTransform.rotation}) scale(${effectiveTransform.scale}) translate(${-cx} ${-cy})`;

  const captionPosition = panel.captionPosition ?? "top";
  const mediaState = !imageUrl ? panel.mediaState : undefined;
  const defaultMediaLabel = mediaState
    ? mediaState.status === "error"
      ? LL.stage.imageError()
      : mediaState.status === "loading"
        ? LL.stage.imageLoading()
        : LL.stage.imagePending()
    : "";
  const showUploadAffordance = !readOnly && !imageUrl && !mediaState;
  const isCompactPanel = bounds.width < 150 || bounds.height < 120;

  return (
    <div
      ref={panelFrameRef}
      className={styles.panelFrame}
      data-panel-id={panelId}
      data-reading-order={readingOrder + 1}
      data-selected={isSelected ? "true" : undefined}
      data-hovered={isHovered ? "true" : undefined}
      data-drag-over={isDragOver ? "true" : undefined}
      style={{
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: bounds.height,
      }}
    >
      {/* Clipped interior layer: exact polygon hit-testing, image rendering, drop target, caption & empty state */}
      <div
        className={styles.panelClippedContent}
        style={{ clipPath: cssClipPath }}
        data-interactive={activeTool === "select" ? "true" : undefined}
        data-image-pan-ready={canPanImageNow && !panState ? "true" : undefined}
        data-image-panning={panState ? "true" : undefined}
        onPointerEnter={() => onHoverPanel?.(panelId)}
        onPointerLeave={() => onHoverPanel?.(null)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishImagePan}
        onPointerCancel={cancelImagePan}
        onLostPointerCapture={cancelImagePan}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* SVG Layer with exact polygon <clipPath> and transformed panel illustration */}
        <svg
          className={styles.panelSvg}
          viewBox={`${bounds.x} ${bounds.y} ${Math.max(1, bounds.width)} ${Math.max(1, bounds.height)}`}
          width={bounds.width}
          height={bounds.height}
          aria-hidden="true"
        >
          <defs>
            <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
              <polygon points={polygonPointsAttr} />
            </clipPath>

            {panelTone === "dots-light" ? (
              <pattern
                id={tonePatternId}
                patternUnits="userSpaceOnUse"
                x={bounds.x}
                y={bounds.y}
                width={12}
                height={12}
              >
                <circle cx={3} cy={3} r={1.35} fill={overlayInk} />
                <circle cx={9} cy={9} r={1.35} fill={overlayInk} />
              </pattern>
            ) : panelTone === "dots-dense" ? (
              <pattern
                id={tonePatternId}
                patternUnits="userSpaceOnUse"
                x={bounds.x}
                y={bounds.y}
                width={8}
                height={8}
              >
                <circle cx={2} cy={2} r={1.85} fill={overlayInk} />
                <circle cx={6} cy={6} r={1.85} fill={overlayInk} />
              </pattern>
            ) : panelTone === "hatch-diag" ? (
              <pattern
                id={tonePatternId}
                patternUnits="userSpaceOnUse"
                x={bounds.x}
                y={bounds.y}
                width={8}
                height={8}
              >
                <path
                  d="M-2,10 L10,-2 M-2,2 L2,-2 M6,10 L10,6"
                  stroke={overlayInk}
                  strokeWidth={1.2}
                  fill="none"
                />
              </pattern>
            ) : panelTone === "hatch-cross" ? (
              <pattern
                id={tonePatternId}
                patternUnits="userSpaceOnUse"
                x={bounds.x}
                y={bounds.y}
                width={9}
                height={9}
              >
                <path
                  d="M-2,11 L11,-2 M-2,2 L2,-2 M7,11 L11,7 M-2,-2 L11,11 M7,-2 L11,2 M-2,7 L2,11"
                  stroke={overlayInk}
                  strokeWidth={1.05}
                  fill="none"
                />
              </pattern>
            ) : panelTone === "gradient-dots" && gradientDotsSpec ? (
              <pattern
                id={tonePatternId}
                patternUnits="userSpaceOnUse"
                x={bounds.x}
                y={bounds.y}
                width={gradientDotsSpec.width}
                height={gradientDotsSpec.height}
              >
                {gradientDotsSpec.dots.map((dot, idx) => (
                  <circle
                    key={idx}
                    cx={dot.cx}
                    cy={dot.cy}
                    r={dot.r}
                    fill={overlayInk}
                  />
                ))}
              </pattern>
            ) : null}

            {panelEffect === "vignette" ? (
              <radialGradient
                id={vignetteGradId}
                cx="50%"
                cy="50%"
                r="65%"
                fx="50%"
                fy="50%"
              >
                <stop offset="38%" stopColor={overlayInk} stopOpacity={0} />
                <stop
                  offset="72%"
                  stopColor={overlayInk}
                  stopOpacity={panelEffectOpacity * 0.24}
                />
                <stop
                  offset="100%"
                  stopColor={overlayInk}
                  stopOpacity={panelEffectOpacity}
                />
              </radialGradient>
            ) : null}
          </defs>

          <g clipPath={`url(#${clipId})`}>
            <rect
              x={bounds.x}
              y={bounds.y}
              width={bounds.width}
              height={bounds.height}
              fill={panelBg}
            />

            {displayedImageUrl ? (
              <g transform={imageTransformAttr}>
                <image
                  className={
                    imageFilterClass
                      ? `${styles.panelImage} ${imageFilterClass}`
                      : styles.panelImage
                  }
                  data-loaded={isDisplayedImageVisible ? "true" : "false"}
                  href={displayedImageUrl}
                  x={bounds.x}
                  y={bounds.y}
                  width={bounds.width}
                  height={bounds.height}
                  preserveAspectRatio="xMidYMid slice"
                />
              </g>
            ) : null}

            {/* Comic Screentone Overlay */}
            {panelTone !== "none" ? (
              <rect
                data-panel-tone={panelTone}
                x={bounds.x}
                y={bounds.y}
                width={bounds.width}
                height={bounds.height}
                fill={`url(#${tonePatternId})`}
                opacity={panelToneOpacity}
              />
            ) : null}

            {/* Comic Action Effects Overlay */}
            {panelEffect === "speed-lines" && speedLineWedges ? (
              <g data-panel-effect="speed-lines">
                {speedLineWedges.map((wedge, idx) => (
                  <polygon
                    key={idx}
                    points={`${wedge.points[0]},${wedge.points[1]} ${wedge.points[2]},${wedge.points[3]} ${wedge.points[4]},${wedge.points[5]}`}
                    fill={overlayInk}
                    fillOpacity={panelEffectOpacity * wedge.opacityScale}
                  />
                ))}
              </g>
            ) : null}

            {panelEffect === "motion-h" && motionStreaks ? (
              <g data-panel-effect="motion-h">
                {motionStreaks.map((streak, idx) => (
                  <polygon
                    key={idx}
                    points={`${streak.points[0]},${streak.points[1]} ${streak.points[2]},${streak.points[3]} ${streak.points[4]},${streak.points[5]}`}
                    fill={
                      streak.isHighlight && !styleOptions.coloringMode
                        ? "#ffffff"
                        : overlayInk
                    }
                    fillOpacity={panelEffectOpacity * streak.opacityScale}
                  />
                ))}
              </g>
            ) : null}

            {panelEffect === "sparkle" && sparkleGeom ? (
              <g data-panel-effect="sparkle">
                {sparkleGeom.stars.map((star, idx) => (
                  <path
                    key={`star-${idx}`}
                    d={star.pathD}
                    fill={styleOptions.coloringMode ? "#ffffff" : "#fef9c3"}
                    stroke={overlayInk}
                    strokeWidth={1.4}
                    strokeLinejoin="round"
                    opacity={Math.min(0.96, Math.max(0.15, panelEffectOpacity * 1.15))}
                  />
                ))}
                {sparkleGeom.dots.map((dot, idx) =>
                  dot.hollow ? (
                    <circle
                      key={`dot-${idx}`}
                      cx={dot.cx}
                      cy={dot.cy}
                      r={dot.r}
                      fill="none"
                      stroke={overlayInk}
                      strokeWidth={1.25}
                      opacity={Math.min(0.9, Math.max(0.12, panelEffectOpacity * 0.95))}
                    />
                  ) : (
                    <circle
                      key={`dot-${idx}`}
                      cx={dot.cx}
                      cy={dot.cy}
                      r={dot.r}
                      fill={styleOptions.coloringMode ? overlayInk : "#ffffff"}
                      stroke={overlayInk}
                      strokeWidth={1}
                      opacity={Math.min(0.9, Math.max(0.12, panelEffectOpacity * 0.95))}
                    />
                  ),
                )}
              </g>
            ) : null}

            {panelEffect === "vignette" ? (
              <rect
                data-panel-effect="vignette"
                x={bounds.x}
                y={bounds.y}
                width={bounds.width}
                height={bounds.height}
                fill={`url(#${vignetteGradId})`}
              />
            ) : null}
          </g>
        </svg>

        {/* Fika-parity PanelMediaSlot while panel image generates/loads/errors, or InkSkeleton while FDoG coloring computes */}
        {mediaState ? (
          <PanelMediaSlot
            status={mediaState.status}
            label={mediaState.label || defaultMediaLabel}
            hint={mediaState.hint}
            className={styles.panelImageSkeleton}
          />
        ) : imageUrl && isImageLoading ? (
          <PanelMediaSlot
            status="loading"
            label={LL.stage.imageLoading()}
            className={styles.panelImageSkeleton}
          />
        ) : isColoringComputing ? (
          <InkSkeleton
            variant="panel"
            className={styles.panelColoringSkeleton}
            data-fumetto-ui-chrome="true"
          />
        ) : null}

        {/* Empty / Worksheet state */}
        {!imageUrl && !mediaState ? (
          <div
            className={styles.panelEmptyState}
            data-fumetto-ui-chrome="true"
          >
            {!isCompactPanel ? (
              <div className={styles.panelEmptyIcon} aria-hidden="true">
                <ImagePlus size={16} strokeWidth={1.8} />
              </div>
            ) : null}

            {panel.placeholderPrompt ? (
              <p className={styles.panelPlaceholderPrompt}>
                {panel.placeholderPrompt}
              </p>
            ) : !isCompactPanel ? (
              <p className={styles.panelEmptyHint}>
                {LL.stage.emptyPanelHint()}
              </p>
            ) : null}

            {showUploadAffordance ? (
              <>
                <button
                  type="button"
                  className={styles.panelUploadButton}
                  data-fumetto-panel-upload={panelId}
                  data-upload-hovered={isUploadHovered ? "true" : undefined}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={handleUploadClick}
                >
                  <Upload size={13} strokeWidth={2} aria-hidden="true" />
                  <span>{LL.common.upload()}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className={styles.panelHiddenFileInput}
                  onChange={handleFileInputChange}
                  tabIndex={-1}
                  aria-label={LL.inspector.imageUpload()}
                />
              </>
            ) : null}
          </div>
        ) : null}

        {/* Optional top / bottom narrator caption strip */}
        {panel.caption ? (
          <div
            className={styles.panelCaptionStrip}
            data-position={captionPosition}
            style={{
              backgroundColor: styleOptions.coloringMode
                ? "#ffffff"
                : theme.captionFill,
              color: styleOptions.coloringMode
                ? "#18181b"
                : theme.captionTextColor,
              fontFamily: resolveComicFontStack("Nunito Variable"),
            }}
          >
            {panel.caption}
          </div>
        ) : null}

        {/* LTR Reading Order Badge (#1, #2, ...) */}
        {showReadingOrderBadge ? (
          <span
            className={styles.readingOrderBadge}
            data-fumetto-ui-chrome="true"
            aria-label={LL.stage.panelOrder({ index: readingOrder + 1 })}
          >
            {LL.stage.panelOrder({ index: readingOrder + 1 })}
          </span>
        ) : null}

        {/* Subtle indicator while XDoG coloring line-art is rendering */}
        {isColoringComputing ? (
          <span
            className={styles.coloringBusyPill}
            data-fumetto-ui-chrome="true"
            aria-live="polite"
          >
            {LL.inspector.filterColoring()}
          </span>
        ) : null}

        {/* File drag-over highlight banner */}
        {isDragOver ? (
          <div className={styles.panelDropBanner} data-fumetto-ui-chrome="true">
            <span className={styles.panelDropPill}>
              <Upload size={13} strokeWidth={2} aria-hidden="true" />
              <span>{LL.stage.dropImageHint()}</span>
            </span>
          </div>
        ) : null}
      </div>

      {/* Unclipped SVG Border & Selection / Hover / Drop Overlay */}
      <svg
        className={styles.panelBorderSvg}
        viewBox={`${bounds.x} ${bounds.y} ${Math.max(1, bounds.width)} ${Math.max(1, bounds.height)}`}
        width={bounds.width}
        height={bounds.height}
        aria-hidden="true"
      >
        {borderStyle === "clean" && borderWidth > 0 ? (
          <polygon
            points={polygonPointsAttr}
            fill="none"
            stroke={borderColor}
            strokeWidth={borderWidth}
            strokeLinejoin="miter"
          />
        ) : null}

        {borderStyle === "rough" && roughBorderPaths.length > 0 ? (
          <g>
            {roughBorderPaths.map((d, index) => (
              <path
                key={index}
                d={d}
                fill="none"
                stroke={borderColor}
                strokeWidth={borderWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </g>
        ) : null}

        {isDragOver ? (
          <polygon
            points={polygonPointsAttr}
            className={styles.panelDropPolygon}
            data-fumetto-ui-chrome="true"
          />
        ) : isSelected ? (
          <g data-fumetto-ui-chrome="true">
            <polygon
              points={polygonPointsAttr}
              className={styles.panelSelectedHalo}
            />
            <polygon
              points={polygonPointsAttr}
              className={styles.panelSelectedOutline}
            />
          </g>
        ) : isHovered && activeTool === "select" ? (
          <polygon
            points={polygonPointsAttr}
            className={styles.panelHoverOutline}
            data-fumetto-ui-chrome="true"
          />
        ) : null}
      </svg>
    </div>
  );
});
