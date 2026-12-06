import { nanoid } from "nanoid";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeResizedBoxRect } from "@/geometry/bubbles";
import { pointInPolygon } from "@/geometry/polygon";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { useUiStore } from "@/store/uiStore";
import {
  computeImageTextLayout,
  getDefaultImageTextLabel,
  IMAGE_TEXT_PRESET_SPECS,
  isBoundsAwareShapeKind,
  isImageTextKind,
  isImageTextStickerKind,
  type ImageTextLayoutSpec,
  type ImageTextStickerKind,
} from "@/utils/stickerArtwork";
import {
  buildSnapIndex,
  clientDeltaToCanvas,
  getViewportRenderedScale,
  rectToSnapBox,
  sameSnapGuides,
  snapMovingBox,
  snapResizePoint,
  type AlignmentGuide,
  type SnapBox,
  type SnapIndex,
} from "@/utils/fikaSnap";
import type {
  ComicPage,
  ComicSticker,
  EditorTool,
  FumettoLocale,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import type { ResizeCorner } from "./BubbleItem";
import styles from "./BubbleLayer.module.scss";

export type EducationalStickerKind =
  | "arrow-right"
  | "arrow-left"
  | "arrow-up"
  | "arrow-down"
  | "arrow-curved"
  | "lightbulb"
  | "checkmark"
  | "question"
  | "star"
  | "exclamation"
  | "microscope"
  | "burst"
  | "shape-rect"
  | "shape-circle"
  | "shape-arrow"
  | "shape-curved-arrow"
  | "shape-highlight"
  | "shape-ring"
  | "shape-line"
  | ImageTextStickerKind;

export interface StickerCatalogItem {
  kind: EducationalStickerKind;
  aliases: readonly string[];
  defaultColor: string;
  defaultWidth: number;
  defaultHeight: number;
  category:
    | "direction"
    | "feedback"
    | "science"
    | "callout"
    | "shape"
    | "image-text";
  defaultLabel?: string;
}

export const EDUCATIONAL_STICKERS: readonly StickerCatalogItem[] = [
  {
    kind: "arrow-right",
    aliases: ["arrow", "arrow-east"],
    defaultColor: "#2563eb",
    defaultWidth: 72,
    defaultHeight: 56,
    category: "direction",
  },
  {
    kind: "arrow-left",
    aliases: ["arrow-west"],
    defaultColor: "#2563eb",
    defaultWidth: 72,
    defaultHeight: 56,
    category: "direction",
  },
  {
    kind: "arrow-up",
    aliases: ["arrow-north"],
    defaultColor: "#2563eb",
    defaultWidth: 56,
    defaultHeight: 72,
    category: "direction",
  },
  {
    kind: "arrow-down",
    aliases: ["arrow-south"],
    defaultColor: "#2563eb",
    defaultWidth: 56,
    defaultHeight: 72,
    category: "direction",
  },
  {
    kind: "arrow-curved",
    aliases: ["curved-arrow", "turn-arrow"],
    defaultColor: "#0284c7",
    defaultWidth: 72,
    defaultHeight: 72,
    category: "direction",
  },
  {
    kind: "lightbulb",
    aliases: ["bulb", "idea"],
    defaultColor: "#facc15",
    defaultWidth: 68,
    defaultHeight: 76,
    category: "callout",
  },
  {
    kind: "checkmark",
    aliases: ["check", "correct", "ok"],
    defaultColor: "#16a34a",
    defaultWidth: 64,
    defaultHeight: 64,
    category: "feedback",
  },
  {
    kind: "question",
    aliases: ["question-mark", "why"],
    defaultColor: "#7c3aed",
    defaultWidth: 62,
    defaultHeight: 72,
    category: "feedback",
  },
  {
    kind: "star",
    aliases: ["reward", "spark"],
    defaultColor: "#f59e0b",
    defaultWidth: 68,
    defaultHeight: 68,
    category: "feedback",
  },
  {
    kind: "exclamation",
    aliases: ["bang", "alert", "warning"],
    defaultColor: "#dc2626",
    defaultWidth: 56,
    defaultHeight: 72,
    category: "callout",
  },
  {
    kind: "microscope",
    aliases: ["science", "lab"],
    defaultColor: "#0d9488",
    defaultWidth: 72,
    defaultHeight: 76,
    category: "science",
  },
  {
    kind: "burst",
    aliases: ["action-burst", "speech-burst", "badge"],
    defaultColor: "#ef4444",
    defaultWidth: 92,
    defaultHeight: 76,
    category: "callout",
  },
  // Geometric Shapes & Arrows
  {
    kind: "shape-rect",
    aliases: ["rect", "rectangle", "box", "frame"],
    defaultColor: "#2563eb",
    defaultWidth: 132,
    defaultHeight: 88,
    category: "shape",
  },
  {
    kind: "shape-circle",
    aliases: ["circle", "oval", "ellipse"],
    defaultColor: "#0284c7",
    defaultWidth: 96,
    defaultHeight: 96,
    category: "shape",
  },
  {
    kind: "shape-arrow",
    aliases: ["pointer-arrow", "vector-arrow"],
    defaultColor: "#dc2626",
    defaultWidth: 112,
    defaultHeight: 48,
    category: "shape",
  },
  {
    kind: "shape-curved-arrow",
    aliases: ["curved-pointer", "sweep-arrow"],
    defaultColor: "#7c3aed",
    defaultWidth: 96,
    defaultHeight: 84,
    category: "shape",
  },
  {
    kind: "shape-highlight",
    aliases: ["highlight", "highlighter-band", "marker-band"],
    defaultColor: "#fde047",
    defaultWidth: 168,
    defaultHeight: 36,
    category: "shape",
  },
  {
    kind: "shape-ring",
    aliases: ["ring", "spotlight", "focus-ring", "circle-outline"],
    defaultColor: "#dc2626",
    defaultWidth: 108,
    defaultHeight: 108,
    category: "shape",
  },
  {
    kind: "shape-line",
    aliases: ["line", "divider", "rule"],
    defaultColor: "#18181b",
    defaultWidth: 148,
    defaultHeight: 28,
    category: "shape",
  },
  // Stylized Image Text / Comic Lettering (14 procedural presets)
  ...IMAGE_TEXT_PRESET_SPECS.map(
    (spec): StickerCatalogItem => ({
      kind: spec.kind,
      aliases: spec.aliases,
      defaultColor: spec.defaultColor,
      defaultWidth: spec.defaultWidth,
      defaultHeight: spec.defaultHeight,
      category: "image-text",
      defaultLabel: spec.samples.en,
    }),
  ),
] as const;

export function normalizeStickerKind(kind: string): EducationalStickerKind {
  const normalized = kind.trim().toLowerCase();
  const direct = EDUCATIONAL_STICKERS.find(
    (item) =>
      item.kind === normalized || item.aliases.includes(normalized),
  );
  return direct?.kind ?? "star";
}

export function getStickerSpec(kind: string): StickerCatalogItem {
  const resolved = normalizeStickerKind(kind);
  return (
    EDUCATIONAL_STICKERS.find((item) => item.kind === resolved) ??
    EDUCATIONAL_STICKERS[0]
  );
}

export function createStickerDefaults(
  kind: string,
  overrides?: Partial<ComicSticker>,
  locale?: FumettoLocale,
): ComicSticker {
  const spec = getStickerSpec(kind);
  const localizedLabel =
    locale && isImageTextKind(spec.kind)
      ? getDefaultImageTextLabel(spec.kind, locale)
      : spec.defaultLabel;
  return {
    id: overrides?.id ?? nanoid(),
    panelId: overrides?.panelId,
    kind: spec.kind,
    x: overrides?.x ?? 48,
    y: overrides?.y ?? 48,
    width: overrides?.width ?? spec.defaultWidth,
    height: overrides?.height ?? spec.defaultHeight,
    rotation: overrides?.rotation ?? 0,
    color: overrides?.color ?? spec.defaultColor,
    label: overrides?.label ?? localizedLabel,
    zIndex: overrides?.zIndex ?? 1,
  };
}

function formatSvgPoints(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y]) => `${x},${y}`).join(" ");
}

export interface RenderImageTextArtworkOptions {
  uniqueId?: string;
  hideText?: boolean;
  textClassName?: string;
}

/**
 * Renders any of the 14 `image-text-*` lettering presets in local `(0..width, 0..height)`
 * coordinates with 1:1 visual parity across live canvas, miniature popover cards, and SVG export.
 */
export function renderImageTextArtwork(
  layout: ImageTextLayoutSpec,
  width: number,
  height: number,
  options?: RenderImageTextArtworkOptions,
): React.JSX.Element {
  const localCx = width / 2;
  const localCy = height / 2;
  const tiltTransform =
    Math.abs(layout.tiltDeg) > 1e-3
      ? `rotate(${layout.tiltDeg} ${localCx} ${localCy})`
      : undefined;
  const hideText = options?.hideText ?? false;
  const textClassName = options?.textClassName;

  const textCx = localCx + (layout.textOffsetX ?? 0);
  const totalH = layout.lines.length * layout.lineHeight;
  const startY =
    (height - totalH) / 2 + layout.lineHeight / 2 + (layout.textOffsetY ?? 0);

  const renderTspans = (dx = 0, dy = 0) =>
    layout.lines.map((line, idx) => (
      <tspan
        key={idx}
        x={textCx + dx}
        y={startY + idx * layout.lineHeight + dy}
      >
        {line}
      </tspan>
    ));

  const skewTransform =
    layout.skewXDeg && Math.abs(layout.skewXDeg) > 1e-3
      ? `translate(${textCx} ${localCy}) skewX(${layout.skewXDeg}) translate(${-textCx} ${-localCy})`
      : undefined;

  const safeArcId = `fumetto-arc-${(options?.uniqueId ?? layout.kind).replace(
    /[^a-zA-Z0-9_-]/g,
    "_",
  )}`;

  const renderTextLayers = () => {
    if (hideText) return null;

    if (layout.arched) {
      const textContent = layout.lines[0] ?? "";
      return (
        <>
          <defs>
            <path id={safeArcId} d={layout.arched.pathD} />
          </defs>
          {layout.outerHaloColor && layout.outerHaloWidth > 0 ? (
            <text
              fontFamily={layout.fontStack}
              fontSize={layout.fontSize}
              fontWeight={layout.fontWeight}
              letterSpacing={layout.letterSpacing || undefined}
              textAnchor="middle"
              dominantBaseline="central"
              fill="none"
              stroke={layout.outerHaloColor}
              strokeWidth={layout.outerHaloWidth}
              strokeLinejoin="round"
              strokeLinecap="round"
              className={textClassName}
            >
              <textPath href={`#${safeArcId}`} startOffset="50%">
                {textContent}
              </textPath>
            </text>
          ) : null}
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill={layout.fillColor}
            stroke={layout.innerStrokeColor ?? "#18181b"}
            strokeWidth={layout.innerStrokeWidth}
            paintOrder="stroke fill"
            strokeLinejoin="round"
            strokeLinecap="round"
            className={textClassName}
          >
            <textPath href={`#${safeArcId}`} startOffset="50%">
              {textContent}
            </textPath>
          </text>
        </>
      );
    }

    const innerContent = (
      <>
        {layout.dropShadow && layout.dropShadow.opacity > 0 ? (
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            fontStyle={layout.fontStyle}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill={layout.dropShadow.color}
            fillOpacity={layout.dropShadow.opacity}
            stroke={layout.dropShadow.color}
            strokeOpacity={layout.dropShadow.opacity}
            strokeWidth={Math.max(layout.innerStrokeWidth, 2)}
            paintOrder="stroke fill"
            strokeLinejoin="round"
            strokeLinecap="round"
            className={textClassName}
          >
            {renderTspans(layout.dropShadow.dx, layout.dropShadow.dy)}
          </text>
        ) : null}

        {layout.halftone ? (
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            fontStyle={layout.fontStyle}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill={layout.halftone.offsetColor}
            stroke="#18181b"
            strokeWidth={Math.max(1.5, layout.innerStrokeWidth * 0.7)}
            paintOrder="stroke fill"
            strokeLinejoin="round"
            strokeLinecap="round"
            className={textClassName}
          >
            {renderTspans(layout.halftone.offsetDx, layout.halftone.offsetDy)}
          </text>
        ) : null}

        {layout.outerHaloColor &&
        layout.outerHaloWidth > 0 &&
        ((layout.innerStrokeColor && layout.innerStrokeWidth > 0) ||
          layout.extrusion) ? (
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            fontStyle={layout.fontStyle}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill="none"
            stroke={layout.outerHaloColor}
            strokeWidth={layout.outerHaloWidth}
            strokeLinejoin="round"
            strokeLinecap="round"
            className={textClassName}
          >
            {renderTspans()}
          </text>
        ) : null}

        {layout.extrusion
          ? Array.from(
              { length: layout.extrusion.steps },
              (_, i) => layout.extrusion!.steps - i,
            ).map((step) => (
              <text
                key={`ext-${step}`}
                fontFamily={layout.fontStack}
                fontSize={layout.fontSize}
                fontWeight={layout.fontWeight}
                fontStyle={layout.fontStyle}
                letterSpacing={layout.letterSpacing || undefined}
                textAnchor="middle"
                dominantBaseline="central"
                fill={layout.extrusion!.color}
                stroke={layout.extrusion!.color}
                strokeWidth={layout.extrusion!.strokeWidth}
                paintOrder="stroke fill"
                strokeLinejoin="round"
                strokeLinecap="round"
                className={textClassName}
              >
                {renderTspans(
                  step * layout.extrusion!.dxPerStep,
                  step * layout.extrusion!.dyPerStep,
                )}
              </text>
            ))
          : null}

        {layout.innerStrokeColor && layout.innerStrokeWidth > 0 ? (
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            fontStyle={layout.fontStyle}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill={layout.fillColor}
            stroke={layout.innerStrokeColor}
            strokeWidth={layout.innerStrokeWidth}
            paintOrder="stroke fill"
            strokeLinejoin="round"
            strokeLinecap="round"
            className={textClassName}
          >
            {renderTspans()}
          </text>
        ) : layout.outerHaloColor && layout.outerHaloWidth > 0 ? (
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            fontStyle={layout.fontStyle}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill={layout.fillColor}
            stroke={layout.outerHaloColor}
            strokeWidth={layout.outerHaloWidth}
            paintOrder="stroke fill"
            strokeLinejoin="round"
            strokeLinecap="round"
            className={textClassName}
          >
            {renderTspans()}
          </text>
        ) : (
          <text
            fontFamily={layout.fontStack}
            fontSize={layout.fontSize}
            fontWeight={layout.fontWeight}
            fontStyle={layout.fontStyle}
            letterSpacing={layout.letterSpacing || undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fill={layout.fillColor}
            className={textClassName}
          >
            {renderTspans()}
          </text>
        )}
      </>
    );

    if (skewTransform) {
      return <g transform={skewTransform}>{innerContent}</g>;
    }
    return innerContent;
  };

  return (
    <g transform={tiltTransform}>
      {layout.speedStreaks ? (
        <g>
          {layout.speedStreaks.map((s, idx) => (
            <line
              key={idx}
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke={s.color}
              strokeOpacity={s.opacity}
              strokeWidth={s.width}
              strokeLinecap="round"
            />
          ))}
        </g>
      ) : null}

      {layout.halftone ? (
        <g
          fill={layout.halftone.dotColor}
          fillOpacity={layout.halftone.dotOpacity}
        >
          {layout.halftone.dots.map((dot, idx) => (
            <circle key={idx} cx={dot.cx} cy={dot.cy} r={dot.r} />
          ))}
        </g>
      ) : null}

      {layout.burst ? (
        <g>
          <polygon
            points={formatSvgPoints(layout.burst.outerPoints)}
            fill={layout.burst.outerFill}
            stroke={layout.burst.strokeColor}
            strokeWidth={layout.burst.strokeWidth}
            strokeLinejoin="round"
          />
          <polygon
            points={formatSvgPoints(layout.burst.innerPoints)}
            fill={layout.burst.innerFill}
            stroke="none"
          />
        </g>
      ) : null}

      {layout.chapterFrame ? (
        <g>
          <rect
            x={layout.chapterFrame.x}
            y={layout.chapterFrame.y}
            width={layout.chapterFrame.width}
            height={layout.chapterFrame.height}
            rx={layout.chapterFrame.rx}
            fill={layout.chapterFrame.bgFill}
            stroke={layout.chapterFrame.borderColor}
            strokeWidth={layout.chapterFrame.outerStrokeWidth}
          />
          <rect
            x={layout.chapterFrame.x + layout.chapterFrame.innerInset}
            y={layout.chapterFrame.y + layout.chapterFrame.innerInset}
            width={Math.max(
              4,
              layout.chapterFrame.width - layout.chapterFrame.innerInset * 2,
            )}
            height={Math.max(
              4,
              layout.chapterFrame.height - layout.chapterFrame.innerInset * 2,
            )}
            rx={Math.max(1, layout.chapterFrame.rx - 1)}
            fill="none"
            stroke={layout.chapterFrame.borderColor}
            strokeWidth={layout.chapterFrame.innerStrokeWidth}
          />
          {layout.chapterFrame.cornerDots.map((dot, idx) => (
            <circle
              key={idx}
              cx={dot.cx}
              cy={dot.cy}
              r={dot.r}
              fill={layout.chapterFrame!.borderColor}
            />
          ))}
        </g>
      ) : null}

      {layout.typewriterCard ? (
        <g>
          <rect
            x={layout.typewriterCard.x}
            y={layout.typewriterCard.y}
            width={layout.typewriterCard.width}
            height={layout.typewriterCard.height}
            rx={2}
            fill={layout.typewriterCard.bgFill}
            stroke={layout.typewriterCard.borderColor}
            strokeWidth={1.4}
          />
          <line
            x1={layout.typewriterCard.ruleX1}
            y1={layout.typewriterCard.ruleY}
            x2={layout.typewriterCard.ruleX2}
            y2={layout.typewriterCard.ruleY}
            stroke={layout.typewriterCard.ruleColor}
            strokeOpacity={0.55}
            strokeWidth={1.1}
          />
          <line
            x1={layout.typewriterCard.tickXLeft}
            y1={layout.typewriterCard.y + 6}
            x2={layout.typewriterCard.tickXLeft}
            y2={layout.typewriterCard.y + layout.typewriterCard.height - 6}
            stroke={layout.typewriterCard.ruleColor}
            strokeOpacity={0.45}
            strokeWidth={1.1}
          />
          <line
            x1={layout.typewriterCard.tickXRight}
            y1={layout.typewriterCard.y + 6}
            x2={layout.typewriterCard.tickXRight}
            y2={layout.typewriterCard.y + layout.typewriterCard.height - 6}
            stroke={layout.typewriterCard.ruleColor}
            strokeOpacity={0.45}
            strokeWidth={1.1}
          />
        </g>
      ) : null}

      {layout.chalkCard ? (
        <g>
          <rect
            x={layout.chalkCard.x}
            y={layout.chalkCard.y}
            width={layout.chalkCard.width}
            height={layout.chalkCard.height}
            rx={layout.chalkCard.rx}
            fill={layout.chalkCard.bgFill}
            stroke={layout.chalkCard.outerBorderColor}
            strokeWidth={2.2}
          />
          <rect
            x={layout.chalkCard.x + layout.chalkCard.innerInset}
            y={layout.chalkCard.y + layout.chalkCard.innerInset}
            width={Math.max(
              4,
              layout.chalkCard.width - layout.chalkCard.innerInset * 2,
            )}
            height={Math.max(
              4,
              layout.chalkCard.height - layout.chalkCard.innerInset * 2,
            )}
            rx={Math.max(2, layout.chalkCard.rx - 2)}
            fill="none"
            stroke={layout.chalkCard.innerBorderColor}
            strokeOpacity={layout.chalkCard.innerOpacity}
            strokeWidth={1.15}
            strokeDasharray="5 3"
          />
          <line
            x1={layout.chalkCard.underlineX1}
            y1={layout.chalkCard.underlineY}
            x2={layout.chalkCard.underlineX2}
            y2={layout.chalkCard.underlineY}
            stroke={layout.chalkCard.underlineColor}
            strokeOpacity={0.65}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </g>
      ) : null}

      {layout.stampFrame ? (
        <g>
          <rect
            x={layout.stampFrame.x}
            y={layout.stampFrame.y}
            width={layout.stampFrame.width}
            height={layout.stampFrame.height}
            rx={layout.stampFrame.rx}
            fill={layout.stampFrame.bgFill}
            stroke={layout.stampFrame.borderColor}
            strokeWidth={layout.stampFrame.outerStrokeWidth}
          />
          <rect
            x={layout.stampFrame.x + layout.stampFrame.innerInset}
            y={layout.stampFrame.y + layout.stampFrame.innerInset}
            width={Math.max(
              4,
              layout.stampFrame.width - layout.stampFrame.innerInset * 2,
            )}
            height={Math.max(
              4,
              layout.stampFrame.height - layout.stampFrame.innerInset * 2,
            )}
            rx={Math.max(2, layout.stampFrame.rx - 2.5)}
            fill="none"
            stroke={layout.stampFrame.borderColor}
            strokeOpacity={0.78}
            strokeWidth={layout.stampFrame.innerStrokeWidth}
            strokeDasharray="4 2.5"
          />
        </g>
      ) : null}

      {layout.markerSweep ? (
        <g>
          <polygon
            points={formatSvgPoints(layout.markerSweep.polygonPoints)}
            fill={layout.markerSweep.fillColor}
            fillOpacity={layout.markerSweep.fillOpacity}
          />
          <line
            x1={layout.markerSweep.highlightLine.x1}
            y1={layout.markerSweep.highlightLine.y1}
            x2={layout.markerSweep.highlightLine.x2}
            y2={layout.markerSweep.highlightLine.y2}
            stroke="#ffffff"
            strokeOpacity={0.38}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </g>
      ) : null}

      {layout.ribbonBanner ? (
        <g>
          <polygon
            points={formatSvgPoints(layout.ribbonBanner.leftTailPoints)}
            fill={layout.ribbonBanner.tailFillColor}
            stroke={layout.ribbonBanner.strokeColor}
            strokeWidth={layout.ribbonBanner.strokeWidth}
            strokeLinejoin="round"
          />
          <polygon
            points={formatSvgPoints(layout.ribbonBanner.rightTailPoints)}
            fill={layout.ribbonBanner.tailFillColor}
            stroke={layout.ribbonBanner.strokeColor}
            strokeWidth={layout.ribbonBanner.strokeWidth}
            strokeLinejoin="round"
          />
          <polygon
            points={formatSvgPoints(layout.ribbonBanner.leftFoldPoints)}
            fill={layout.ribbonBanner.foldFillColor}
            stroke={layout.ribbonBanner.strokeColor}
            strokeWidth={Math.max(1, layout.ribbonBanner.strokeWidth * 0.75)}
            strokeLinejoin="round"
          />
          <polygon
            points={formatSvgPoints(layout.ribbonBanner.rightFoldPoints)}
            fill={layout.ribbonBanner.foldFillColor}
            stroke={layout.ribbonBanner.strokeColor}
            strokeWidth={Math.max(1, layout.ribbonBanner.strokeWidth * 0.75)}
            strokeLinejoin="round"
          />
          <rect
            x={layout.ribbonBanner.centerRect.x}
            y={layout.ribbonBanner.centerRect.y}
            width={layout.ribbonBanner.centerRect.width}
            height={layout.ribbonBanner.centerRect.height}
            rx={layout.ribbonBanner.centerRect.rx}
            fill={layout.ribbonBanner.fillColor}
            stroke={layout.ribbonBanner.strokeColor}
            strokeWidth={layout.ribbonBanner.strokeWidth}
          />
        </g>
      ) : null}

      {layout.quizPill ? (
        <g>
          <rect
            x={layout.quizPill.x}
            y={layout.quizPill.y}
            width={layout.quizPill.width}
            height={layout.quizPill.height}
            rx={layout.quizPill.rx}
            fill={layout.quizPill.bgFill}
            stroke={layout.quizPill.borderColor}
            strokeWidth={layout.quizPill.strokeWidth}
          />
          <circle
            cx={layout.quizPill.dotCx}
            cy={layout.quizPill.dotCy}
            r={layout.quizPill.dotR}
            fill={layout.quizPill.dotColor}
          />
        </g>
      ) : null}

      {layout.arched ? (
        <path
          d={layout.arched.accentRuleD}
          fill="none"
          stroke={layout.arched.accentColor}
          strokeOpacity={0.65}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ) : null}

      {renderTextLayers()}
    </g>
  );
}

/**
 * Renders crisp Franco-Belgian / clean educational inline SVG artwork in a 0..64 viewBox.
 */
export function renderStickerGraphic(
  kind: string,
  color?: string,
  label?: string,
): React.JSX.Element {
  const spec = getStickerSpec(kind);
  const fill = color || spec.defaultColor;
  const ink = "#18181b";

  if (isImageTextKind(spec.kind)) {
    const previewW = 160;
    const previewH = Math.round(
      clamp((spec.defaultHeight / Math.max(1, spec.defaultWidth)) * previewW, 44, 78),
    );
    const layout = computeImageTextLayout(
      spec.kind,
      previewW,
      previewH,
      fill,
      label?.trim() || spec.defaultLabel,
      false,
    );
    const scale = 60 / previewW;
    const offsetX = (64 - previewW * scale) / 2;
    const offsetY = (64 - previewH * scale) / 2;
    return (
      <g transform={`translate(${offsetX} ${offsetY}) scale(${scale})`}>
        {renderImageTextArtwork(layout, previewW, previewH, {
          uniqueId: `icon-${spec.kind}`,
        })}
      </g>
    );
  }

  switch (spec.kind) {
    case "arrow-right":
      return (
        <g>
          <path
            d="M8 22 H34 V12 L56 32 L34 52 V42 H8 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-left":
      return (
        <g>
          <path
            d="M56 22 H30 V12 L8 32 L30 52 V42 H56 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-up":
      return (
        <g>
          <path
            d="M22 56 V30 H12 L32 8 L52 30 H42 V56 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-down":
      return (
        <g>
          <path
            d="M22 8 V34 H12 L32 56 L52 34 H42 V8 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-curved":
      return (
        <g>
          <path
            d="M12 48 C12 24, 24 16, 40 16 V8 L56 22 L40 36 V28 C29 28, 24 33, 24 48 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "lightbulb":
      return (
        <g>
          {/* Radiant educational rays */}
          <g stroke={ink} strokeWidth={2.5} strokeLinecap="round">
            <line x1="32" y1="4" x2="32" y2="9" />
            <line x1="12" y1="12" x2="16" y2="16" />
            <line x1="52" y1="12" x2="48" y2="16" />
            <line x1="7" y1="28" x2="12" y2="28" />
            <line x1="57" y1="28" x2="52" y2="28" />
          </g>
          {/* Bulb glass */}
          <path
            d="M32 13 C22 13, 16 20, 16 29 C16 35, 20 39, 23 43 L24 47 H40 L41 43 C44 39, 48 35, 48 29 C48 20, 42 13, 32 13 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          {/* Filament highlight */}
          <path
            d="M27 32 Q32 25 37 32 M32 32 V43"
            fill="none"
            stroke={ink}
            strokeWidth={2.2}
            strokeLinecap="round"
          />
          {/* Screw base */}
          <rect
            x="24"
            y="47"
            width="16"
            height="6"
            rx="2"
            fill="#e4e4e7"
            stroke={ink}
            strokeWidth={2.6}
          />
          <path
            d="M26 53 H38 L36 58 H28 Z"
            fill="#a1a1aa"
            stroke={ink}
            strokeWidth={2.4}
            strokeLinejoin="round"
          />
        </g>
      );
    case "checkmark":
      return (
        <g>
          <circle
            cx="32"
            cy="32"
            r="25"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
          />
          <path
            d="M20 33 L28 41 L45 23"
            fill="none"
            stroke="#ffffff"
            strokeWidth={5.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case "question":
      return (
        <g>
          <path
            d="M20 22 C20 13, 26 9, 33 9 C41 9, 46 14, 46 21 C46 28, 39 30, 36 34 C34.5 36, 34 38, 34 41 H27 C27 35, 29 31, 33 28 C36 26, 38 24, 38 21 C38 17.5, 35.5 16, 32.5 16 C29 16, 27 18.5, 27 22 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <circle
            cx="30.5"
            cy="52"
            r="4.5"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
          />
        </g>
      );
    case "star":
      return (
        <g>
          <polygon
            points="32,6 39.6,21.8 57,24.2 44.3,36.2 47.4,53.5 32,45.2 16.6,53.5 19.7,36.2 7,24.2 24.4,21.8"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <circle cx="27" cy="24" r="3" fill="#ffffff" opacity="0.55" />
        </g>
      );
    case "exclamation":
      return (
        <g>
          <path
            d="M25 10 H39 L36 39 H28 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <circle
            cx="32"
            cy="51"
            r="5.2"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
          />
        </g>
      );
    case "microscope":
      return (
        <g>
          {/* Base plate */}
          <path
            d="M14 54 H50 C52 54 53 56 51 58 H13 C11 56 12 54 14 54 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.8}
            strokeLinejoin="round"
          />
          {/* Curved C-arm */}
          <path
            d="M36 24 C47 26, 48 45, 34 54 H42 C53 45, 52 21, 36 18 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.8}
            strokeLinejoin="round"
          />
          {/* Specimen stage */}
          <rect
            x="16"
            y="40"
            width="22"
            height="4.5"
            rx="2"
            fill="#e4e4e7"
            stroke={ink}
            strokeWidth={2.5}
          />
          {/* Optical tube */}
          <path
            d="M29 10 L37 13 L31 33 L23 30 Z"
            fill="#ffffff"
            stroke={ink}
            strokeWidth={2.8}
            strokeLinejoin="round"
          />
          {/* Eyepiece */}
          <path
            d="M29 6 L39 9.5 L37.5 14 L27.5 10.5 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.6}
            strokeLinejoin="round"
          />
          {/* Objective nose */}
          <rect
            x="23"
            y="31"
            width="7"
            height="5"
            rx="1.5"
            fill="#a1a1aa"
            stroke={ink}
            strokeWidth={2.4}
          />
          {/* Focus knob */}
          <circle
            cx="44"
            cy="33"
            r="3.8"
            fill="#fef08a"
            stroke={ink}
            strokeWidth={2.4}
          />
        </g>
      );
    case "burst":
      return (
        <g>
          <polygon
            points="32,4 39,17 54,10 49,25 61,32 49,39 54,54 39,47 32,60 25,47 10,54 15,39 3,32 15,25 10,10 25,17"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <polygon
            points="32,14 36.5,23 46,19 42.5,28.5 51,32 42.5,35.5 46,45 36.5,41 32,50 27.5,41 18,45 21.5,35.5 13,32 21.5,28.5 18,19 27.5,23"
            fill="#fef08a"
            stroke="none"
            opacity="0.88"
          />
          {!label && (
            <text
              x="32"
              y="37"
              textAnchor="middle"
              fill={ink}
              fontSize="16"
              fontWeight="800"
            >
              !
            </text>
          )}
        </g>
      );
    case "shape-rect":
      return (
        <g>
          <rect
            x="8"
            y="14"
            width="48"
            height="36"
            rx="6"
            fill={fill}
            fillOpacity={0.22}
            stroke={fill}
            strokeWidth={3.2}
            strokeLinejoin="round"
          />
        </g>
      );
    case "shape-circle":
      return (
        <g>
          <circle
            cx="32"
            cy="32"
            r="22"
            fill={fill}
            fillOpacity={0.22}
            stroke={fill}
            strokeWidth={3.2}
          />
        </g>
      );
    case "shape-arrow":
      return (
        <g>
          <path
            d="M7 29.5 H42 V19 L57 32 L42 45 V34.5 H7 C5.2 34.5 5.2 29.5 7 29.5 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "shape-curved-arrow":
      return (
        <g>
          <path
            d="M11 49 C12 24, 26 16, 48 21"
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.78}
            strokeWidth={8.5}
            strokeLinecap="round"
          />
          <path
            d="M39 11 L53 22 L38 30"
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.78}
            strokeWidth={8.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M11 49 C12 24, 26 16, 48 21"
            fill="none"
            stroke={fill}
            strokeWidth={5.2}
            strokeLinecap="round"
          />
          <path
            d="M39 11 L53 22 L38 30"
            fill="none"
            stroke={fill}
            strokeWidth={5.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case "shape-highlight":
      return (
        <g>
          <rect
            x="6"
            y="22"
            width="52"
            height="20"
            rx="8"
            fill={fill}
            fillOpacity={0.55}
            style={{ mixBlendMode: "multiply" }}
          />
          <line
            x1="12"
            y1="32"
            x2="52"
            y2="32"
            stroke={ink}
            strokeOpacity={0.22}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </g>
      );
    case "shape-ring":
      return (
        <g>
          <circle
            cx="32"
            cy="32"
            r="21"
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.85}
            strokeWidth={9}
          />
          <circle
            cx="32"
            cy="32"
            r="21"
            fill="none"
            stroke={fill}
            strokeWidth={5.5}
          />
        </g>
      );
    case "shape-line":
      return (
        <g>
          <line
            x1="8"
            y1="44"
            x2="56"
            y2="20"
            stroke="#ffffff"
            strokeOpacity={0.8}
            strokeWidth={7.5}
            strokeLinecap="round"
          />
          <line
            x1="8"
            y1="44"
            x2="56"
            y2="20"
            stroke={fill}
            strokeWidth={4.5}
            strokeLinecap="round"
          />
        </g>
      );
  }
}

export interface StickerMutationMeta {
  coalesceKey?: string;
  label?: string;
}

export interface StickerLayerProps {
  page: ComicPage;
  pageWidth: number;
  pageHeight: number;
  panels?: readonly ResolvedPanelGeometry[];
  activeTool?: EditorTool;
  activeStickerKind?: string;
  selectedStickerId?: string | null;
  zoom?: number;
  readOnly?: boolean;
  snapToGuides?: boolean;
  onAlignmentGuidesChange?: (guides: AlignmentGuide[]) => void;
  asSvgGroup?: boolean;
  className?: string;
  onSelectSticker?: (stickerId: string | null) => void;
  onSetActiveTool?: (tool: EditorTool) => void;
  onCreateSticker?: (sticker: ComicSticker, meta?: StickerMutationMeta) => void;
  onUpdateSticker?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onCommitSticker?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onDeleteSticker?: (stickerId: string) => void;
}

const MIN_STICKER_SIZE = 28;
const DRAG_THRESHOLD_PX = 2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function clientToPagePoint(
  el: SVGGraphicsElement | null,
  clientX: number,
  clientY: number,
  fallbackOrigin: { clientX: number; clientY: number; pageX: number; pageY: number },
  zoom: number,
): Point2D {
  const target = el?.ownerSVGElement ?? el;
  if (target) {
    const ctm = target.getScreenCTM();
    if (ctm) {
      try {
        const inv = ctm.inverse();
        return {
          x: clientX * inv.a + clientY * inv.c + inv.e,
          y: clientX * inv.b + clientY * inv.d + inv.f,
        };
      } catch {
        // Fall through to zoom-delta fallback.
      }
    }
  }
  const safeZoom = Math.max(0.1, zoom);
  return {
    x: fallbackOrigin.pageX + (clientX - fallbackOrigin.clientX) / safeZoom,
    y: fallbackOrigin.pageY + (clientY - fallbackOrigin.clientY) / safeZoom,
  };
}

function findPanelAtPoint(
  point: Point2D,
  panels?: readonly ResolvedPanelGeometry[],
): ResolvedPanelGeometry | undefined {
  if (!panels || panels.length === 0) return undefined;
  for (const panel of panels) {
    if (panel.polygon.length >= 3 && pointInPolygon(point, panel.polygon)) {
      return panel;
    }
  }
  return panels.find(
    (panel) =>
      point.x >= panel.bounds.x &&
      point.x <= panel.bounds.x + panel.bounds.width &&
      point.y >= panel.bounds.y &&
      point.y <= panel.bounds.y + panel.bounds.height,
  );
}

function resolveDragScale(
  el: SVGGraphicsElement | null,
  pageWidth: number,
  zoom: number,
): number {
  const sheetEl =
    (el?.closest?.('[data-fumetto-sheet="true"]') as HTMLElement | null) ??
    (el?.ownerSVGElement as unknown as HTMLElement | null);
  return getViewportRenderedScale(sheetEl, pageWidth, zoom);
}

interface StickerMoveDrag {
  stickerId: string;
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  renderedScale: number;
  snapIndex: SnapIndex;
  startX: number;
  startY: number;
  width: number;
  height: number;
  hasMoved: boolean;
  latestPatch: Partial<Omit<ComicSticker, "id">> | null;
}

interface StickerResizeDrag {
  stickerId: string;
  corner: ResizeCorner;
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  renderedScale: number;
  snapIndex: SnapIndex;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  startRotation: number;
  latestPatch: Partial<Omit<ComicSticker, "id">> | null;
}

interface StickerItemProps {
  sticker: ComicSticker;
  pageWidth: number;
  pageHeight: number;
  zoom: number;
  isSelected: boolean;
  isEditing: boolean;
  readOnly: boolean;
  snapToGuides: boolean;
  snapBoxes: readonly SnapBox[];
  onAlignmentGuidesChange?: (guides: AlignmentGuide[]) => void;
  onSelect: (stickerId: string) => void;
  onStartEdit: (stickerId: string) => void;
  onEndEdit: () => void;
  onUpdate?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onCommit?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onDelete?: (stickerId: string) => void;
}

function StickerItem({
  sticker,
  pageWidth,
  pageHeight,
  zoom,
  isSelected,
  isEditing,
  readOnly,
  snapToGuides,
  snapBoxes,
  onAlignmentGuidesChange,
  onSelect,
  onStartEdit,
  onEndEdit,
  onUpdate,
  onCommit,
  onDelete,
}: StickerItemProps): React.JSX.Element {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.a11y ? i18nCtx.LL : getLL();

  const groupRef = useRef<SVGGElement | null>(null);
  const editorInputRef = useRef<HTMLTextAreaElement | null>(null);
  const moveDragRef = useRef<StickerMoveDrag | null>(null);
  const resizeDragRef = useRef<StickerResizeDrag | null>(null);
  const dragSeqRef = useRef(0);
  const lastGuidesRef = useRef<AlignmentGuide[]>([]);
  const onAlignmentGuidesChangeRef = useRef(onAlignmentGuidesChange);
  onAlignmentGuidesChangeRef.current = onAlignmentGuidesChange;

  const emitAlignmentGuides = useCallback((nextGuides: AlignmentGuide[]) => {
    if (sameSnapGuides(lastGuidesRef.current, nextGuides)) return;
    lastGuidesRef.current = nextGuides;
    onAlignmentGuidesChangeRef.current?.(nextGuides);
  }, []);

  useEffect(() => {
    return () => {
      if (lastGuidesRef.current.length > 0) {
        lastGuidesRef.current = [];
        onAlignmentGuidesChangeRef.current?.([]);
      }
    };
  }, []);

  const normalizedKind = normalizeStickerKind(sticker.kind);
  const isImageText = isImageTextStickerKind(normalizedKind);
  const isBoundsShape = isBoundsAwareShapeKind(normalizedKind);

  const [draftLabel, setDraftLabel] = useState(
    () =>
      sticker.label ??
      (isImageText ? getDefaultImageTextLabel(normalizedKind) : ""),
  );

  useEffect(() => {
    if (!isEditing) return;
    const frame = requestAnimationFrame(() => {
      editorInputRef.current?.focus();
      editorInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [isEditing]);

  const beginInlineEdit = useCallback(() => {
    setDraftLabel(
      sticker.label ??
        (isImageText ? getDefaultImageTextLabel(normalizedKind) : ""),
    );
    onStartEdit(sticker.id);
  }, [isImageText, normalizedKind, onStartEdit, sticker.id, sticker.label]);

  const commitInlineLabel = useCallback(
    (nextValue: string) => {
      const trimmed = nextValue.trim();
      const fallback = isImageText
        ? getDefaultImageTextLabel(normalizedKind)
        : "";
      const finalLabel = trimmed.length > 0 ? trimmed : fallback;
      if (finalLabel !== (sticker.label ?? "")) {
        onCommit?.(
          sticker.id,
          { label: finalLabel },
          { label: "Edit image text" },
        );
      }
      onEndEdit();
    },
    [isImageText, normalizedKind, onCommit, onEndEdit, sticker.id, sticker.label],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<SVGGElement>) => {
      if (readOnly || !isImageText) return;
      e.stopPropagation();
      onSelect(sticker.id);
      beginInlineEdit();
    },
    [readOnly, isImageText, onSelect, beginInlineEdit, sticker.id],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (readOnly || isEditing || e.button !== 0) return;
      e.stopPropagation();

      onSelect(sticker.id);
      groupRef.current?.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const renderedScale = resolveDragScale(groupRef.current, pageWidth, zoom);
      const snapIndex = buildSnapIndex([...snapBoxes]);

      moveDragRef.current = {
        stickerId: sticker.id,
        pointerId: e.pointerId,
        coalesceKey: `sticker-move:${sticker.id}:${dragSeqRef.current}`,
        startClientX: e.clientX,
        startClientY: e.clientY,
        renderedScale,
        snapIndex,
        startX: sticker.x,
        startY: sticker.y,
        width: sticker.width,
        height: sticker.height,
        hasMoved: false,
        latestPatch: null,
      };
    },
    [
      isEditing,
      onSelect,
      pageWidth,
      readOnly,
      snapBoxes,
      sticker.height,
      sticker.id,
      sticker.width,
      sticker.x,
      sticker.y,
      zoom,
    ],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const drag = moveDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      if (!drag.hasMoved) {
        const screenDist = Math.hypot(
          e.clientX - drag.startClientX,
          e.clientY - drag.startClientY,
        );
        if (screenDist < DRAG_THRESHOLD_PX) return;
        drag.hasMoved = true;
      }

      const delta = clientDeltaToCanvas(
        e.clientX - drag.startClientX,
        e.clientY - drag.startClientY,
        drag.renderedScale,
      );

      let rawDx = delta.x;
      let rawDy = delta.y;
      let axisLock: "x" | "y" | null = null;
      if (e.shiftKey) {
        if (Math.abs(rawDx) >= Math.abs(rawDy)) {
          rawDy = 0;
          axisLock = "x";
        } else {
          rawDx = 0;
          axisLock = "y";
        }
      }

      const maxX = Math.max(0, pageWidth - drag.width);
      const maxY = Math.max(0, pageHeight - drag.height);
      let candidateX = clamp(drag.startX + rawDx, 0, maxX);
      let candidateY = clamp(drag.startY + rawDy, 0, maxY);

      if (snapToGuides && !e.altKey) {
        const movingBox = rectToSnapBox({
          x: candidateX,
          y: candidateY,
          width: drag.width,
          height: drag.height,
        });
        const snap = snapMovingBox(movingBox, drag.snapIndex.boxes, {
          mode: "smart",
          canvas: { width: pageWidth, height: pageHeight },
          zoom: drag.renderedScale,
          index: drag.snapIndex,
          ctrlMeasures: e.ctrlKey || e.metaKey,
        });
        if (axisLock !== "y") {
          candidateX = clamp(candidateX + snap.offsetX, 0, maxX);
        }
        if (axisLock !== "x") {
          candidateY = clamp(candidateY + snap.offsetY, 0, maxY);
        }
        emitAlignmentGuides(snap.guides);
      } else {
        emitAlignmentGuides([]);
      }

      const nextX = roundCoord(candidateX);
      const nextY = roundCoord(candidateY);

      const patch: Partial<Omit<ComicSticker, "id">> = { x: nextX, y: nextY };
      drag.latestPatch = patch;
      onUpdate?.(drag.stickerId, patch, {
        coalesceKey: drag.coalesceKey,
        label: "Move sticker",
      });
    },
    [emitAlignmentGuides, onUpdate, pageHeight, pageWidth, snapToGuides],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const drag = moveDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }

      moveDragRef.current = null;
      emitAlignmentGuides([]);
      if (drag.hasMoved && drag.latestPatch) {
        onCommit?.(drag.stickerId, drag.latestPatch, {
          coalesceKey: drag.coalesceKey,
          label: "Move sticker",
        });
      }
    },
    [emitAlignmentGuides, onCommit],
  );

  const handleResizePointerDown = useCallback(
    (corner: ResizeCorner) => (e: React.PointerEvent<SVGRectElement>) => {
      if (readOnly || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const renderedScale = resolveDragScale(groupRef.current, pageWidth, zoom);
      const snapIndex = buildSnapIndex([...snapBoxes]);

      resizeDragRef.current = {
        stickerId: sticker.id,
        corner,
        pointerId: e.pointerId,
        coalesceKey: `sticker-resize:${sticker.id}:${dragSeqRef.current}`,
        startClientX: e.clientX,
        startClientY: e.clientY,
        renderedScale,
        snapIndex,
        startX: sticker.x,
        startY: sticker.y,
        startWidth: sticker.width,
        startHeight: sticker.height,
        startRotation: sticker.rotation ?? 0,
        latestPatch: null,
      };
    },
    [
      pageWidth,
      readOnly,
      snapBoxes,
      sticker.height,
      sticker.id,
      sticker.rotation,
      sticker.width,
      sticker.x,
      sticker.y,
      zoom,
    ],
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      const delta = clientDeltaToCanvas(
        e.clientX - drag.startClientX,
        e.clientY - drag.startClientY,
        drag.renderedScale,
      );

      let resized = computeResizedBoxRect({
        corner: drag.corner,
        startX: drag.startX,
        startY: drag.startY,
        startWidth: drag.startWidth,
        startHeight: drag.startHeight,
        minWidth: MIN_STICKER_SIZE,
        minHeight: MIN_STICKER_SIZE,
        rotationDeg: drag.startRotation,
        rawDx: delta.x,
        rawDy: delta.y,
        pageWidth,
        pageHeight,
        preserveAspect: e.shiftKey,
      });

      if (
        snapToGuides &&
        !e.altKey &&
        !e.shiftKey &&
        Math.abs(drag.startRotation) < 1e-3
      ) {
        const isWest = drag.corner === "nw" || drag.corner === "sw";
        const isNorth = drag.corner === "nw" || drag.corner === "ne";
        const edgeX = isWest ? resized.x : resized.x + resized.width;
        const edgeY = isNorth ? resized.y : resized.y + resized.height;
        const snap = snapResizePoint(edgeX, edgeY, drag.snapIndex.boxes, {
          mode: "smart",
          canvas: { width: pageWidth, height: pageHeight },
          zoom: drag.renderedScale,
          index: drag.snapIndex,
          moving: rectToSnapBox(resized),
          resizeWidth: true,
          resizeHeight: true,
        });
        const nextEdgeX = clamp(edgeX - snap.offsetX, 0, pageWidth);
        const nextEdgeY = clamp(edgeY - snap.offsetY, 0, pageHeight);
        let nextX = resized.x;
        let nextY = resized.y;
        let nextW = resized.width;
        let nextH = resized.height;

        if (isWest) {
          const right = resized.x + resized.width;
          nextX = Math.min(nextEdgeX, right - MIN_STICKER_SIZE);
          nextW = right - nextX;
        } else {
          nextW = Math.max(MIN_STICKER_SIZE, nextEdgeX - resized.x);
        }
        if (isNorth) {
          const bottom = resized.y + resized.height;
          nextY = Math.min(nextEdgeY, bottom - MIN_STICKER_SIZE);
          nextH = bottom - nextY;
        } else {
          nextH = Math.max(MIN_STICKER_SIZE, nextEdgeY - resized.y);
        }

        resized = {
          x: roundCoord(nextX),
          y: roundCoord(nextY),
          width: roundCoord(nextW),
          height: roundCoord(nextH),
        };
        emitAlignmentGuides(snap.guides);
      } else {
        emitAlignmentGuides([]);
      }

      const patch: Partial<Omit<ComicSticker, "id">> = resized;
      drag.latestPatch = patch;
      onUpdate?.(drag.stickerId, patch, {
        coalesceKey: drag.coalesceKey,
        label: "Resize sticker",
      });
    },
    [emitAlignmentGuides, onUpdate, pageHeight, pageWidth, snapToGuides],
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }

      resizeDragRef.current = null;
      emitAlignmentGuides([]);
      if (drag.latestPatch) {
        onCommit?.(drag.stickerId, drag.latestPatch, {
          coalesceKey: drag.coalesceKey,
          label: "Resize sticker",
        });
      }
    },
    [emitAlignmentGuides, onCommit],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGGElement>) => {
      if (readOnly || !isSelected || isEditing) return;

      if (isImageText && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        beginInlineEdit();
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        onDelete?.(sticker.id);
        return;
      }

      const step = e.shiftKey ? 10 : 2;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dy = -step;
      else if (e.key === "ArrowDown") dy = step;
      else return;

      e.preventDefault();
      e.stopPropagation();
      const maxX = Math.max(0, pageWidth - sticker.width);
      const maxY = Math.max(0, pageHeight - sticker.height);
      onUpdate?.(
        sticker.id,
        {
          x: roundCoord(clamp(sticker.x + dx, 0, maxX)),
          y: roundCoord(clamp(sticker.y + dy, 0, maxY)),
        },
        {
          coalesceKey: `sticker-nudge:${sticker.id}`,
          label: "Move sticker",
        },
      );
    },
    [
      beginInlineEdit,
      isEditing,
      isImageText,
      isSelected,
      onDelete,
      onUpdate,
      pageHeight,
      pageWidth,
      readOnly,
      sticker.height,
      sticker.id,
      sticker.width,
      sticker.x,
      sticker.y,
    ],
  );

  const cx = sticker.x + sticker.width / 2;
  const cy = sticker.y + sticker.height / 2;
  const rotation = sticker.rotation ?? 0;
  const rotationTransform =
    Math.abs(rotation) > 1e-3 ? `rotate(${rotation} ${cx} ${cy})` : undefined;

  const invScale = 1 / Math.max(0.25, zoom);
  const handleSize = 8 * invScale;
  const halfHandle = handleSize / 2;
  const framePad = 3 * invScale;

  const cornerHandles: Array<{
    corner: ResizeCorner;
    x: number;
    y: number;
    cursorClass: string;
  }> = [
    {
      corner: "nw",
      x: sticker.x - framePad,
      y: sticker.y - framePad,
      cursorClass: styles.cursorNwse,
    },
    {
      corner: "ne",
      x: sticker.x + sticker.width + framePad,
      y: sticker.y - framePad,
      cursorClass: styles.cursorNesw,
    },
    {
      corner: "sw",
      x: sticker.x - framePad,
      y: sticker.y + sticker.height + framePad,
      cursorClass: styles.cursorNesw,
    },
    {
      corner: "se",
      x: sticker.x + sticker.width + framePad,
      y: sticker.y + sticker.height + framePad,
      cursorClass: styles.cursorNwse,
    },
  ];

  const imageTextLayout = useMemo(() => {
    if (!isImageText) return null;
    return computeImageTextLayout(
      normalizedKind,
      sticker.width,
      sticker.height,
      sticker.color,
      sticker.label,
      false,
    );
  }, [
    isImageText,
    normalizedKind,
    sticker.width,
    sticker.height,
    sticker.color,
    sticker.label,
  ]);

  const spec = getStickerSpec(sticker.kind);
  const activeColor = sticker.color || spec.defaultColor;

  const renderBoundsAwareShape = (): React.ReactNode => {
    const w = Math.max(4, sticker.width);
    const h = Math.max(4, sticker.height);
    const pad = 2.5;

    if (normalizedKind === "shape-rect") {
      const rx = Math.min(10, Math.min(w, h) * 0.16);
      return (
        <rect
          className={styles.stickerGraphic}
          x={sticker.x + pad}
          y={sticker.y + pad}
          width={Math.max(4, w - pad * 2)}
          height={Math.max(4, h - pad * 2)}
          rx={rx}
          fill={activeColor}
          fillOpacity={0.22}
          stroke={activeColor}
          strokeWidth={3}
          strokeLinejoin="round"
        />
      );
    }

    if (normalizedKind === "shape-circle") {
      return (
        <ellipse
          className={styles.stickerGraphic}
          cx={cx}
          cy={cy}
          rx={Math.max(2, w / 2 - pad)}
          ry={Math.max(2, h / 2 - pad)}
          fill={activeColor}
          fillOpacity={0.22}
          stroke={activeColor}
          strokeWidth={3}
        />
      );
    }

    if (normalizedKind === "shape-highlight") {
      const rx = Math.min(12, h * 0.36);
      return (
        <rect
          className={styles.stickerGraphic}
          x={sticker.x + 1}
          y={sticker.y + 1}
          width={Math.max(4, w - 2)}
          height={Math.max(4, h - 2)}
          rx={rx}
          fill={activeColor}
          fillOpacity={0.44}
          style={{ mixBlendMode: "multiply" }}
        />
      );
    }

    if (normalizedKind === "shape-ring") {
      const ringStroke = clamp(Math.min(w, h) * 0.1, 4, 10);
      const rx = Math.max(2, w / 2 - ringStroke / 2 - 2);
      const ry = Math.max(2, h / 2 - ringStroke / 2 - 2);
      return (
        <g className={styles.stickerGraphic}>
          {/* Transparent hit area so user can click inside ring to drag */}
          <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="transparent" />
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.82}
            strokeWidth={ringStroke + 3}
          />
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke={activeColor}
            strokeWidth={ringStroke}
          />
        </g>
      );
    }

    // shape-line
    const strokeW = clamp(Math.min(w, h) * 0.18, 3, 7);
    const inset = Math.min(8, w * 0.08);
    return (
      <g className={styles.stickerGraphic}>
        <rect
          x={sticker.x}
          y={sticker.y}
          width={w}
          height={h}
          fill="transparent"
        />
        <line
          x1={sticker.x + inset}
          y1={cy}
          x2={sticker.x + w - inset}
          y2={cy}
          stroke="#ffffff"
          strokeOpacity={0.78}
          strokeWidth={strokeW + 2.5}
          strokeLinecap="round"
        />
        <line
          x1={sticker.x + inset}
          y1={cy}
          x2={sticker.x + w - inset}
          y2={cy}
          stroke={activeColor}
          strokeWidth={strokeW}
          strokeLinecap="round"
        />
      </g>
    );
  };

  const renderImageText = (): React.ReactNode => {
    if (!imageTextLayout) return null;

    return (
      <g
        className={styles.stickerGraphic}
        transform={`translate(${sticker.x} ${sticker.y})`}
      >
        <rect
          x={0}
          y={0}
          width={sticker.width}
          height={sticker.height}
          fill="transparent"
        />
        {renderImageTextArtwork(
          imageTextLayout,
          sticker.width,
          sticker.height,
          {
            uniqueId: sticker.id,
            hideText: isEditing,
            textClassName: styles.imageTextSvg,
          },
        )}
      </g>
    );
  };

  return (
    <g
      ref={groupRef}
      className={`${styles.stickerGroup} ${
        readOnly ? styles.stickerGroupReadOnly : ""
      } ${isEditing ? styles.bubbleGroupEditing : ""}`}
      transform={rotationTransform}
      tabIndex={readOnly ? undefined : 0}
      role="group"
      aria-label={sticker.label || normalizedKind}
      data-sticker-id={sticker.id}
      data-sticker-kind={normalizedKind}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
    >
      {isImageText ? (
        renderImageText()
      ) : isBoundsShape ? (
        renderBoundsAwareShape()
      ) : (
        /* Crisp nested SVG scales the 64x64 educational stamp cleanly to any width/height */
        <svg
          className={styles.stickerGraphic}
          x={sticker.x}
          y={sticker.y}
          width={sticker.width}
          height={sticker.height}
          viewBox="0 0 64 64"
          preserveAspectRatio="xMidYMid meet"
        >
          {renderStickerGraphic(sticker.kind, sticker.color, sticker.label)}
        </svg>
      )}

      {/* Inline text editor for double-clicked image-text-* stickers */}
      {isImageText && isEditing && !readOnly && imageTextLayout ? (
        <foreignObject
          className={styles.inlineEditorForeignObject}
          x={sticker.x}
          y={sticker.y}
          width={Math.max(48, sticker.width)}
          height={Math.max(28, sticker.height)}
          data-fumetto-inline-editor={sticker.id}
        >
          <div
            className={styles.inlineEditorWrapper}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <textarea
              ref={editorInputRef}
              className={styles.inlineEditorTextarea}
              value={draftLabel}
              aria-label="Edit image text"
              style={{
                fontFamily: imageTextLayout.fontStack,
                fontSize: `${clamp(imageTextLayout.fontSize, 13, 32)}px`,
                fontWeight: imageTextLayout.fontWeight,
                color: imageTextLayout.inlineEditorColor,
                textAlign: "center",
                lineHeight: 1.15,
              }}
              onChange={(e) => {
                const next = e.currentTarget.value;
                setDraftLabel(next);
                onUpdate?.(
                  sticker.id,
                  { label: next },
                  {
                    coalesceKey: `sticker-text:${sticker.id}`,
                    label: "Edit image text",
                  },
                );
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onEndEdit();
                  return;
                }
                if (
                  e.key === "Enter" &&
                  (!e.shiftKey || e.metaKey || e.ctrlKey)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  commitInlineLabel(e.currentTarget.value);
                }
              }}
              onBlur={(e) => commitInlineLabel(e.currentTarget.value)}
            />
          </div>
        </foreignObject>
      ) : null}

      {/* Optional sticker text label (image-text-* renders its label directly above) */}
      {!isImageText && sticker.label && sticker.label.trim().length > 0 && (
        <text
          className={styles.stickerLabel}
          x={cx}
          y={
            normalizedKind === "burst"
              ? cy + Math.min(sticker.width, sticker.height) * 0.08
              : sticker.y + sticker.height + 14
          }
          textAnchor="middle"
          fill="#18181b"
          fontSize={clamp(Math.min(sticker.width, sticker.height) * 0.22, 11, 18)}
        >
          {sticker.label}
        </text>
      )}

      {/* Selection frame & 4 corner resize handles */}
      {isSelected && !readOnly && (
        <g className={styles.selectionChrome} data-fumetto-ui-chrome="true">
          <rect
            className={styles.selectionFrame}
            x={sticker.x - framePad}
            y={sticker.y - framePad}
            width={sticker.width + framePad * 2}
            height={sticker.height + framePad * 2}
            rx={4 * invScale}
            strokeWidth={1.25}
          />
          {cornerHandles.map(({ corner, x, y, cursorClass }) => (
            <rect
              key={corner}
              role="presentation"
              aria-label={LL.a11y.resizeHandle()}
              className={`${styles.resizeHandle} ${cursorClass}`}
              data-resize-handle={corner}
              x={x - halfHandle}
              y={y - halfHandle}
              width={handleSize}
              height={handleSize}
              rx={1.5 * invScale}
              strokeWidth={1.5}
              onPointerDown={handleResizePointerDown(corner)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
          ))}
        </g>
      )}
    </g>
  );
}

export function StickerLayer({
  page,
  pageWidth,
  pageHeight,
  panels,
  activeTool: activeToolProp,
  activeStickerKind = "star",
  selectedStickerId: selectedStickerIdProp,
  zoom: zoomProp,
  readOnly: readOnlyProp,
  snapToGuides: snapToGuidesProp,
  onAlignmentGuidesChange,
  asSvgGroup = false,
  className,
  onSelectSticker,
  onSetActiveTool,
  onCreateSticker,
  onUpdateSticker,
  onCommitSticker,
  onDeleteSticker,
}: StickerLayerProps): React.JSX.Element {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.inspector ? i18nCtx.LL : getLL();

  const storeActiveTool = useUiStore((s) => s.activeTool);
  const storeSelectedStickerId = useUiStore((s) => s.selectedStickerId);
  const storeZoom = useUiStore((s) => s.zoom);
  const storeReadOnly = useUiStore((s) => s.readOnly);
  const storeSnapToGuides = useUiStore((s) => s.snapToGuides);

  const activeTool = activeToolProp ?? storeActiveTool;
  const selectedStickerId =
    selectedStickerIdProp !== undefined
      ? selectedStickerIdProp
      : storeSelectedStickerId;
  const zoom = zoomProp ?? storeZoom;
  const readOnly = readOnlyProp ?? storeReadOnly;
  const snapToGuides = snapToGuidesProp ?? storeSnapToGuides;

  const placementRectRef = useRef<SVGRectElement | null>(null);
  const [editingStickerId, setEditingStickerId] = useState<string | null>(null);

  const activeEditingStickerId =
    !readOnly && editingStickerId && selectedStickerId === editingStickerId
      ? editingStickerId
      : null;

  const handleStartEdit = useCallback((stickerId: string) => {
    setEditingStickerId(stickerId);
  }, []);

  const handleEndEdit = useCallback(() => {
    setEditingStickerId(null);
  }, []);

  const selectSticker = useCallback(
    (stickerId: string | null) => {
      if (onSelectSticker) {
        onSelectSticker(stickerId);
      } else {
        useUiStore.getState().selectSticker(stickerId);
      }
    },
    [onSelectSticker],
  );

  const setActiveTool = useCallback(
    (tool: EditorTool) => {
      if (onSetActiveTool) {
        onSetActiveTool(tool);
      } else {
        useUiStore.getState().setActiveTool(tool);
      }
    },
    [onSetActiveTool],
  );

  const sortedStickers = useMemo(() => {
    return page.stickers
      .map((sticker, index) => ({ sticker, index }))
      .sort((a, b) => a.sticker.zIndex - b.sticker.zIndex || a.index - b.index)
      .map((entry) => entry.sticker);
  }, [page.stickers]);

  // Precompute SnapBoxes for panels + bubbles + sibling stickers
  const sharedSnapBoxes = useMemo<SnapBox[]>(() => {
    const boxes: SnapBox[] = [];
    if (panels) {
      for (const panel of panels) {
        boxes.push(rectToSnapBox(panel.bounds));
      }
    }
    for (const bubble of page.bubbles) {
      boxes.push(rectToSnapBox(bubble));
    }
    return boxes;
  }, [panels, page.bubbles]);

  const stickerBoxEntries = useMemo(
    () => sortedStickers.map((s) => ({ id: s.id, box: rectToSnapBox(s) })),
    [sortedStickers],
  );

  const isPlacing = !readOnly && activeTool === "sticker";

  const handlePlacementPointerDown = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      if (readOnly || activeTool !== "sticker" || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      const clickPt = clientToPagePoint(
        placementRectRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: e.clientX,
          clientY: e.clientY,
          pageX: pageWidth / 2,
          pageY: pageHeight / 2,
        },
        zoom,
      );

      const spec = getStickerSpec(activeStickerKind);
      const width = Math.min(spec.defaultWidth, Math.max(MIN_STICKER_SIZE, pageWidth));
      const height = Math.min(
        spec.defaultHeight,
        Math.max(MIN_STICKER_SIZE, pageHeight),
      );
      const x = roundCoord(
        clamp(clickPt.x - width / 2, 0, Math.max(0, pageWidth - width)),
      );
      const y = roundCoord(
        clamp(clickPt.y - height / 2, 0, Math.max(0, pageHeight - height)),
      );
      const panel = findPanelAtPoint(clickPt, panels);
      const maxZIndex = page.stickers.reduce(
        (acc, s) => Math.max(acc, s.zIndex),
        0,
      );

      const effectiveLocale =
        (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
      const sticker = createStickerDefaults(
        spec.kind,
        {
          panelId: panel?.panelId,
          x,
          y,
          width,
          height,
          zIndex: maxZIndex + 1,
        },
        effectiveLocale,
      );

      onCreateSticker?.(sticker, { label: "Add sticker" });
      selectSticker(sticker.id);
      setActiveTool("select");
    },
    [
      activeStickerKind,
      activeTool,
      i18nCtx?.locale,
      onCreateSticker,
      page.stickers,
      pageHeight,
      pageWidth,
      panels,
      readOnly,
      selectSticker,
      setActiveTool,
      zoom,
    ],
  );

  const content = (
    <g data-fumetto-layer="stickers">
      {sortedStickers.map((sticker) => {
        const snapBoxes: SnapBox[] = [
          ...sharedSnapBoxes,
          ...stickerBoxEntries
            .filter((entry) => entry.id !== sticker.id)
            .map((entry) => entry.box),
        ];
        return (
          <StickerItem
            key={sticker.id}
            sticker={sticker}
            pageWidth={pageWidth}
            pageHeight={pageHeight}
            zoom={zoom}
            isSelected={selectedStickerId === sticker.id}
            isEditing={activeEditingStickerId === sticker.id}
            readOnly={readOnly}
            snapToGuides={snapToGuides}
            snapBoxes={snapBoxes}
            onAlignmentGuidesChange={onAlignmentGuidesChange}
            onSelect={selectSticker}
            onStartEdit={handleStartEdit}
            onEndEdit={handleEndEdit}
            onUpdate={onUpdateSticker}
            onCommit={onCommitSticker}
            onDelete={onDeleteSticker}
          />
        );
      })}

      {isPlacing && (
        <rect
          ref={placementRectRef}
          className={styles.placementSurface}
          x={0}
          y={0}
          width={pageWidth}
          height={pageHeight}
          data-fumetto-ui-chrome="true"
          data-sticker-placement-kind={normalizeStickerKind(activeStickerKind)}
          onPointerDown={handlePlacementPointerDown}
        />
      )}
    </g>
  );

  if (asSvgGroup) {
    return content;
  }

  return (
    <svg
      className={
        className
          ? `${styles.stickerLayerSvg} ${className}`
          : styles.stickerLayerSvg
      }
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      width={pageWidth}
      height={pageHeight}
      aria-label={LL.inspector.stickerTab()}
    >
      {content}
    </svg>
  );
}
