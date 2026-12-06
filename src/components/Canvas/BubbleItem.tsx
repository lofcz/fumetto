import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveComicFontStack } from "@/configs/fonts";
import {
  buildBubbleSvg,
  computeGuideLineXRange,
  computeResizedBoxRect,
  getDefaultBubbleStyle,
  isBubbleHiddenByWordlessMode,
  resolveInlineEditorKeyAction,
  shouldCommitInlineEditOnUnmount,
  shouldRenderBubbleGuideLines,
} from "@/geometry/bubbles";
import { fitBubbleText } from "@/geometry/textFit";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import type {
  BubbleTail,
  ComicBubble,
  ComicStyleOptions,
  ComicThemeId,
} from "@/types/comic";
import {
  ensureMathLiveLoaded,
  formatBubblePlainFallback,
  getMathLiveVersion,
  renderBubbleRichHtml,
  subscribeMathLiveLoaded,
  textContainsMathOrFim,
  textHasPartialFimBlanks,
} from "@/utils/bubbleMathFim";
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
import styles from "./BubbleLayer.module.scss";
import { TailHandle, type TailMutationMeta } from "./TailHandle";

export interface BubbleMutationMeta {
  coalesceKey?: string;
  label?: string;
}

export type ResizeCorner = "nw" | "ne" | "sw" | "se";

export interface BubbleItemProps {
  bubble: ComicBubble;
  pageWidth: number;
  pageHeight: number;
  styleOptions: ComicStyleOptions;
  themeId?: ComicThemeId;
  zoom?: number;
  isSelected?: boolean;
  isEditing?: boolean;
  readOnly?: boolean;
  snapToGuides?: boolean;
  snapBoxes?: readonly SnapBox[];
  onAlignmentGuidesChange?: (guides: AlignmentGuide[]) => void;
  onSelect?: (bubbleId: string, additive?: boolean) => void;
  onStartEditing?: (bubbleId: string) => void;
  onStopEditing?: () => void;
  onUpdateBubble?: (
    bubbleId: string,
    patch: Partial<Omit<ComicBubble, "id">>,
    meta?: BubbleMutationMeta,
  ) => void;
  onCommitBubble?: (
    bubbleId: string,
    patch: Partial<Omit<ComicBubble, "id">>,
    meta?: BubbleMutationMeta,
  ) => void;
  onDeleteBubble?: (bubbleId: string) => void;
}

const MIN_BUBBLE_WIDTH = 56;
const MIN_BUBBLE_HEIGHT = 36;
const DRAG_THRESHOLD_PX = 2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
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

interface MoveDragState {
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  renderedScale: number;
  snapIndex: SnapIndex;
  startX: number;
  startY: number;
  startTail?: BubbleTail;
  hasMoved: boolean;
  latestPatch: Partial<Omit<ComicBubble, "id">> | null;
}

interface ResizeDragState {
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
  latestPatch: Partial<Omit<ComicBubble, "id">> | null;
}

interface InlineBubbleEditorProps {
  bubble: ComicBubble;
  textBox: { x: number; y: number; width: number; height: number };
  fontStack: string;
  fontWeight: number;
  textAlign: NonNullable<ComicBubble["textAlign"]>;
  preferredFontSize: number;
  textColor: string;
  locale?: string;
  placeholder: string;
  defaultPlaceholder: string;
  ariaLabel: string;
  onCommit: (nextValue: string, options?: { skipStopEditing?: boolean }) => void;
  onCancel: () => void;
}

function InlineBubbleEditor({
  bubble,
  textBox,
  fontStack,
  fontWeight,
  textAlign,
  preferredFontSize,
  textColor,
  locale,
  placeholder,
  defaultPlaceholder,
  ariaLabel,
  onCommit,
  onCancel,
}: InlineBubbleEditorProps): React.JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const committedRef = useRef(false);
  const [initialText] = useState(bubble.text);
  const [draftText, setDraftText] = useState(bubble.text);
  const draftStateRef = useRef({ draftText: bubble.text, onCommit });

  useEffect(() => {
    draftStateRef.current.draftText = draftText;
    draftStateRef.current.onCommit = onCommit;
  }, [draftText, onCommit]);

  // Flush uncommitted text if the editor is unmounted before blur (e.g. clicking backdrop or a panel).
  useEffect(() => {
    committedRef.current = false;
    const stateBox = draftStateRef.current;
    return () => {
      const shouldCommit = shouldCommitInlineEditOnUnmount({
        alreadyFinalized: committedRef.current,
        initialText,
        draftText: stateBox.draftText,
      });
      committedRef.current = true;
      if (shouldCommit) {
        stateBox.onCommit(stateBox.draftText, { skipStopEditing: true });
      }
    };
  }, [initialText]);

  useEffect(() => {
    const frameId = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus({ preventScroll: true });
      if (textarea.value === defaultPlaceholder) {
        textarea.select();
      } else {
        const len = textarea.value.length;
        textarea.setSelectionRange(len, len);
      }
    });
    return () => cancelAnimationFrame(frameId);
  }, [defaultPlaceholder]);

  const liveFit = useMemo(
    () =>
      fitBubbleText(
        draftText,
        bubble.width,
        bubble.height,
        fontStack,
        preferredFontSize,
        bubble.variant,
        fontWeight,
      ),
    [
      bubble.height,
      bubble.variant,
      bubble.width,
      draftText,
      fontStack,
      fontWeight,
      preferredFontSize,
    ],
  );

  const finalize = useCallback(
    (value: string) => {
      if (committedRef.current) return;
      committedRef.current = true;
      onCommit(value);
    },
    [onCommit],
  );

  const cancel = useCallback(() => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCancel();
  }, [onCancel]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      e.stopPropagation();

      // Respect IME composition for Czech/Slovak/Polish dead keys and multi-step inputs.
      const action = resolveInlineEditorKeyAction({
        key: e.key,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        isComposing: isComposingRef.current || e.nativeEvent.isComposing,
        keyCode: e.keyCode,
      });

      if (action === "cancel") {
        e.preventDefault();
        cancel();
        return;
      }

      if (action === "commit") {
        e.preventDefault();
        finalize(e.currentTarget.value);
      }
    },
    [cancel, finalize],
  );

  return (
    <foreignObject
      className={styles.inlineEditorForeignObject}
      x={textBox.x}
      y={textBox.y}
      width={Math.max(24, textBox.width)}
      height={Math.max(20, textBox.height)}
      data-fumetto-inline-editor={bubble.id}
    >
      <div
        className={styles.inlineEditorWrapper}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <textarea
          ref={textareaRef}
          className={styles.inlineEditorTextarea}
          value={draftText}
          lang={locale}
          dir="ltr"
          spellCheck
          aria-label={ariaLabel}
          placeholder={placeholder}
          style={{
            fontFamily: fontStack,
            fontSize: `${liveFit.fontSize}px`,
            fontWeight,
            lineHeight: `${liveFit.lineHeight}px`,
            color: textColor,
            textAlign,
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            draftStateRef.current.draftText = nextVal;
            setDraftText(nextVal);
          }}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false;
            const nextVal = e.currentTarget.value;
            draftStateRef.current.draftText = nextVal;
            setDraftText(nextVal);
          }}
          onKeyDown={handleKeyDown}
          onBlur={(e) => finalize(e.currentTarget.value)}
        />
      </div>
    </foreignObject>
  );
}

export function BubbleItem({
  bubble,
  pageWidth,
  pageHeight,
  styleOptions,
  themeId = "dyslexia-contrast",
  zoom = 1,
  isSelected = false,
  isEditing = false,
  readOnly = false,
  snapToGuides = true,
  snapBoxes,
  onAlignmentGuidesChange,
  onSelect,
  onStartEditing,
  onStopEditing,
  onUpdateBubble,
  onCommitBubble,
  onDeleteBubble,
}: BubbleItemProps): React.JSX.Element | null {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.a11y ? i18nCtx.LL : getLL();

  const groupRef = useRef<SVGGElement | null>(null);
  const moveDragRef = useRef<MoveDragState | null>(null);
  const resizeDragRef = useRef<ResizeDragState | null>(null);
  const dragSeqRef = useRef(0);
  const editSessionRef = useRef(0);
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

  const hasRichMathOrFim = useMemo(
    () => textContainsMathOrFim(bubble.text),
    [bubble.text],
  );
  const hasPartialFim = useMemo(
    () => textHasPartialFimBlanks(bubble.text),
    [bubble.text],
  );
  const isPartialFim = Boolean(styleOptions.worksheetBlankBubbles) && hasPartialFim;

  const [mathLiveRev, setMathLiveRev] = useState(() => getMathLiveVersion());
  useEffect(() => {
    if (!hasRichMathOrFim) return;
    let active = true;
    const unsubscribe = subscribeMathLiveLoaded(() => {
      if (active) setMathLiveRev(getMathLiveVersion());
    });
    void ensureMathLiveLoaded().catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [hasRichMathOrFim]);

  const defaults = useMemo(
    () => getDefaultBubbleStyle(bubble.variant, themeId),
    [bubble.variant, themeId],
  );

  const useRough =
    Boolean(bubble.rough) || styleOptions.borderStyle === "rough";

  const geometry = useMemo(() => {
    const raw = buildBubbleSvg(bubble, {
      themeId,
      worksheetBlankBubbles: styleOptions.worksheetBlankBubbles,
      roughOverride: useRough,
    });
    if (!styleOptions.coloringMode) return raw;
    return {
      ...raw,
      fill: bubble.variant === "sfx" ? "none" : "#ffffff",
      stroke: bubble.variant === "sfx" ? "none" : "#18181b",
      textColor: "#18181b",
    };
  }, [
    bubble,
    styleOptions.coloringMode,
    styleOptions.worksheetBlankBubbles,
    themeId,
    useRough,
  ]);

  const rawFontFamily =
    bubble.fontFamily ||
    (bubble.variant === "sfx" ||
    bubble.variant === "shout" ||
    bubble.variant === "burst"
      ? defaults.fontFamily
      : styleOptions.defaultFontFamily || defaults.fontFamily);
  const fontStack = useMemo(
    () => resolveComicFontStack(rawFontFamily),
    [rawFontFamily],
  );
  const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
  const textAlign = bubble.textAlign ?? defaults.textAlign;
  const preferredFontSize =
    bubble.fontSize ??
    (bubble.variant === "sfx"
      ? defaults.fontSize
      : styleOptions.defaultFontSize || defaults.fontSize);

  const fitSourceText = useMemo(
    () =>
      hasRichMathOrFim
        ? formatBubblePlainFallback(
            bubble.text,
            Boolean(styleOptions.worksheetBlankBubbles),
          )
        : bubble.text,
    [bubble.text, hasRichMathOrFim, styleOptions.worksheetBlankBubbles],
  );

  const fitResult = useMemo(
    () =>
      fitBubbleText(
        fitSourceText,
        bubble.width,
        bubble.height,
        fontStack,
        preferredFontSize,
        bubble.variant,
        fontWeight,
      ),
    [
      bubble.height,
      bubble.variant,
      bubble.width,
      fitSourceText,
      fontStack,
      fontWeight,
      preferredFontSize,
    ],
  );

  const richBubbleHtml = useMemo(() => {
    if (!hasRichMathOrFim) return "";
    // mathLiveRev ensures re-render with crisp .ML__mathlive markup once loaded
    void mathLiveRev;
    return renderBubbleRichHtml(bubble.text, {
      worksheetMode: Boolean(styleOptions.worksheetBlankBubbles),
      coloringMode: Boolean(styleOptions.coloringMode),
    });
  }, [
    bubble.text,
    hasRichMathOrFim,
    mathLiveRev,
    styleOptions.coloringMode,
    styleOptions.worksheetBlankBubbles,
  ]);

  const commitInlineEdit = useCallback(
    (nextValue: string, options?: { skipStopEditing?: boolean }) => {
      editSessionRef.current += 1;
      const normalized = nextValue.replace(/\r\n?/g, "\n").normalize("NFC");
      if (normalized !== bubble.text) {
        const meta: BubbleMutationMeta = {
          coalesceKey: `bubble-text:${bubble.id}:${editSessionRef.current}`,
          label: "Edit bubble text",
        };
        onUpdateBubble?.(bubble.id, { text: normalized }, meta);
        onCommitBubble?.(bubble.id, { text: normalized }, meta);
      }
      if (!options?.skipStopEditing) {
        onStopEditing?.();
      }
    },
    [bubble.id, bubble.text, onCommitBubble, onStopEditing, onUpdateBubble],
  );

  const cancelInlineEdit = useCallback(() => {
    onStopEditing?.();
  }, [onStopEditing]);

  const handleTailUpdate = useCallback(
    (bubbleId: string, tail: BubbleTail, meta?: TailMutationMeta) => {
      onUpdateBubble?.(bubbleId, { tail }, meta);
    },
    [onUpdateBubble],
  );

  const handleTailCommit = useCallback(
    (bubbleId: string, tail: BubbleTail, meta?: TailMutationMeta) => {
      onCommitBubble?.(bubbleId, { tail }, meta);
    },
    [onCommitBubble],
  );

  const handleBodyPointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (readOnly || isEditing || e.button !== 0) return;
      e.stopPropagation();

      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      onSelect?.(bubble.id, additive);
      groupRef.current?.focus({ preventScroll: true });

      if (bubble.locked) return;

      e.currentTarget.setPointerCapture(e.pointerId);
      dragSeqRef.current += 1;
      const renderedScale = resolveDragScale(groupRef.current, pageWidth, zoom);
      const snapIndex = buildSnapIndex(snapBoxes ? [...snapBoxes] : []);

      moveDragRef.current = {
        pointerId: e.pointerId,
        coalesceKey: `bubble-move:${bubble.id}:${dragSeqRef.current}`,
        startClientX: e.clientX,
        startClientY: e.clientY,
        renderedScale,
        snapIndex,
        startX: bubble.x,
        startY: bubble.y,
        startTail: bubble.tail ? { ...bubble.tail } : undefined,
        hasMoved: false,
        latestPatch: null,
      };
    },
    [
      bubble.id,
      bubble.locked,
      bubble.tail,
      bubble.x,
      bubble.y,
      isEditing,
      onSelect,
      pageWidth,
      readOnly,
      snapBoxes,
      zoom,
    ],
  );

  const handleBodyPointerMove = useCallback(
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

      const maxX = Math.max(0, pageWidth - bubble.width);
      const maxY = Math.max(0, pageHeight - bubble.height);
      let candidateX = clamp(drag.startX + rawDx, 0, maxX);
      let candidateY = clamp(drag.startY + rawDy, 0, maxY);

      if (snapToGuides && !e.altKey) {
        const movingBox = rectToSnapBox({
          x: candidateX,
          y: candidateY,
          width: bubble.width,
          height: bubble.height,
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

      const appliedDx = nextX - drag.startX;
      const appliedDy = nextY - drag.startY;

      const patch: Partial<Omit<ComicBubble, "id">> = {
        x: nextX,
        y: nextY,
      };

      // Move the tail along with the bubble unless Alt is held to keep the tail tip pinned.
      if (drag.startTail && drag.startTail.enabled && !e.altKey) {
        patch.tail = {
          ...drag.startTail,
          tipX: roundCoord(clamp(drag.startTail.tipX + appliedDx, 0, pageWidth)),
          tipY: roundCoord(clamp(drag.startTail.tipY + appliedDy, 0, pageHeight)),
        };
      }

      drag.latestPatch = patch;
      onUpdateBubble?.(bubble.id, patch, {
        coalesceKey: drag.coalesceKey,
        label: "Move bubble",
      });
    },
    [
      bubble.height,
      bubble.id,
      bubble.width,
      emitAlignmentGuides,
      onUpdateBubble,
      pageHeight,
      pageWidth,
      snapToGuides,
    ],
  );

  const handleBodyPointerUp = useCallback(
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
        onCommitBubble?.(bubble.id, drag.latestPatch, {
          coalesceKey: drag.coalesceKey,
          label: "Move bubble",
        });
      }
    },
    [bubble.id, emitAlignmentGuides, onCommitBubble],
  );

  const handleBodyDoubleClick = useCallback(
    (e: React.MouseEvent<SVGGElement>) => {
      if (readOnly || bubble.locked) return;
      e.stopPropagation();
      e.preventDefault();
      onStartEditing?.(bubble.id);
    },
    [bubble.id, bubble.locked, onStartEditing, readOnly],
  );

  const handleGroupKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGGElement>) => {
      if (readOnly || isEditing) return;

      if (e.key === "Enter" && isSelected && !bubble.locked) {
        e.preventDefault();
        e.stopPropagation();
        onStartEditing?.(bubble.id);
        return;
      }

      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        isSelected &&
        !bubble.locked
      ) {
        e.preventDefault();
        e.stopPropagation();
        onDeleteBubble?.(bubble.id);
        return;
      }

      if (isSelected && !bubble.locked) {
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
        const maxX = Math.max(0, pageWidth - bubble.width);
        const maxY = Math.max(0, pageHeight - bubble.height);
        const nextX = roundCoord(clamp(bubble.x + dx, 0, maxX));
        const nextY = roundCoord(clamp(bubble.y + dy, 0, maxY));
        const appliedDx = nextX - bubble.x;
        const appliedDy = nextY - bubble.y;
        const patch: Partial<Omit<ComicBubble, "id">> = { x: nextX, y: nextY };
        if (bubble.tail?.enabled) {
          patch.tail = {
            ...bubble.tail,
            tipX: roundCoord(clamp(bubble.tail.tipX + appliedDx, 0, pageWidth)),
            tipY: roundCoord(clamp(bubble.tail.tipY + appliedDy, 0, pageHeight)),
          };
        }
        onUpdateBubble?.(bubble.id, patch, {
          coalesceKey: `bubble-nudge:${bubble.id}`,
          label: "Move bubble",
        });
      }
    },
    [
      bubble.height,
      bubble.id,
      bubble.locked,
      bubble.tail,
      bubble.width,
      bubble.x,
      bubble.y,
      isEditing,
      isSelected,
      onDeleteBubble,
      onStartEditing,
      onUpdateBubble,
      pageHeight,
      pageWidth,
      readOnly,
    ],
  );

  const handleResizePointerDown = useCallback(
    (corner: ResizeCorner) => (e: React.PointerEvent<SVGRectElement>) => {
      if (readOnly || bubble.locked || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const renderedScale = resolveDragScale(groupRef.current, pageWidth, zoom);
      const snapIndex = buildSnapIndex(snapBoxes ? [...snapBoxes] : []);

      resizeDragRef.current = {
        corner,
        pointerId: e.pointerId,
        coalesceKey: `bubble-resize:${bubble.id}:${dragSeqRef.current}`,
        startClientX: e.clientX,
        startClientY: e.clientY,
        renderedScale,
        snapIndex,
        startX: bubble.x,
        startY: bubble.y,
        startWidth: bubble.width,
        startHeight: bubble.height,
        startRotation: bubble.rotation ?? 0,
        latestPatch: null,
      };
    },
    [
      bubble.height,
      bubble.id,
      bubble.locked,
      bubble.rotation,
      bubble.width,
      bubble.x,
      bubble.y,
      pageWidth,
      readOnly,
      snapBoxes,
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
        minWidth: MIN_BUBBLE_WIDTH,
        minHeight: MIN_BUBBLE_HEIGHT,
        rotationDeg: drag.startRotation,
        rawDx: delta.x,
        rawDy: delta.y,
        pageWidth,
        pageHeight,
      });

      if (snapToGuides && !e.altKey && Math.abs(drag.startRotation) < 1e-3) {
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
          nextX = Math.min(nextEdgeX, right - MIN_BUBBLE_WIDTH);
          nextW = right - nextX;
        } else {
          nextW = Math.max(MIN_BUBBLE_WIDTH, nextEdgeX - resized.x);
        }
        if (isNorth) {
          const bottom = resized.y + resized.height;
          nextY = Math.min(nextEdgeY, bottom - MIN_BUBBLE_HEIGHT);
          nextH = bottom - nextY;
        } else {
          nextH = Math.max(MIN_BUBBLE_HEIGHT, nextEdgeY - resized.y);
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

      const patch: Partial<Omit<ComicBubble, "id">> = resized;
      drag.latestPatch = patch;
      onUpdateBubble?.(bubble.id, patch, {
        coalesceKey: drag.coalesceKey,
        label: "Resize bubble",
      });
    },
    [
      bubble.id,
      emitAlignmentGuides,
      onUpdateBubble,
      pageHeight,
      pageWidth,
      snapToGuides,
    ],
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
        onCommitBubble?.(bubble.id, drag.latestPatch, {
          coalesceKey: drag.coalesceKey,
          label: "Resize bubble",
        });
      }
    },
    [bubble.id, emitAlignmentGuides, onCommitBubble],
  );

  // Wordless mode cleanly hides dialogue bubbles while preserving explicit blank-fill boxes.
  if (isBubbleHiddenByWordlessMode(bubble.variant, styleOptions.wordlessMode)) {
    return null;
  }

  // In global worksheetBlankBubbles mode, hide dialogue text so students can write on printouts —
  // EXCEPT when the bubble uses partial FIM blanks ([[...]] / \box / \blank{}), which mask only
  // the blanked spans while keeping surrounding prose & math visible!
  const shouldHideTextForWorksheet =
    (styleOptions.worksheetBlankBubbles &&
      bubble.variant !== "sfx" &&
      !isPartialFim) ||
    (bubble.variant === "blank-fill" && bubble.text.trim().length === 0);

  const showGuideLines = shouldRenderBubbleGuideLines({
    variant: bubble.variant,
    text: bubble.text,
    worksheetBlankBubbles: styleOptions.worksheetBlankBubbles,
    isEditing,
    guideLinesY: geometry.guideLinesY,
  });

  const cx = bubble.x + bubble.width / 2;
  const cy = bubble.y + bubble.height / 2;
  const rotation = bubble.rotation ?? 0;
  const rotationTransform =
    Math.abs(rotation) > 1e-3 ? `rotate(${rotation} ${cx} ${cy})` : undefined;

  const invScale = 1 / Math.max(0.25, zoom);
  const handleSize = 8 * invScale;
  const halfHandle = handleSize / 2;
  const framePad = 3 * invScale;

  const { textBox } = geometry;
  const textAnchor =
    textAlign === "left" ? "start" : textAlign === "right" ? "end" : "middle";
  const textX =
    textAlign === "left"
      ? textBox.x
      : textAlign === "right"
        ? textBox.x + textBox.width
        : textBox.x + textBox.width / 2;

  const totalTextHeight =
    fitResult.lines.length > 0
      ? fitResult.lines.length * fitResult.lineHeight
      : fitResult.lineHeight;
  const firstLineBaselineY = roundCoord(
    textBox.y +
      Math.max(0, (textBox.height - totalTextHeight) / 2) +
      fitResult.fontSize * 0.82,
  );

  const groupClasses = [
    styles.bubbleGroup,
    bubble.locked ? styles.bubbleGroupLocked : "",
    isEditing ? styles.bubbleGroupEditing : "",
    readOnly ? styles.bubbleGroupReadOnly : "",
  ]
    .filter(Boolean)
    .join(" ");

  const hasVisibleBody =
    geometry.fill !== "none" ||
    (geometry.stroke !== "none" && geometry.strokeWidth > 0);

  const cornerHandles: Array<{
    corner: ResizeCorner;
    x: number;
    y: number;
    cursorClass: string;
  }> = [
    {
      corner: "nw",
      x: bubble.x - framePad,
      y: bubble.y - framePad,
      cursorClass: styles.cursorNwse,
    },
    {
      corner: "ne",
      x: bubble.x + bubble.width + framePad,
      y: bubble.y - framePad,
      cursorClass: styles.cursorNesw,
    },
    {
      corner: "sw",
      x: bubble.x - framePad,
      y: bubble.y + bubble.height + framePad,
      cursorClass: styles.cursorNesw,
    },
    {
      corner: "se",
      x: bubble.x + bubble.width + framePad,
      y: bubble.y + bubble.height + framePad,
      cursorClass: styles.cursorNwse,
    },
  ];

  return (
    <g
      ref={groupRef}
      className={groupClasses}
      transform={rotationTransform}
      tabIndex={readOnly ? undefined : 0}
      role="group"
      aria-label={bubble.text || LL.bubbles.defaultText()}
      data-bubble-id={bubble.id}
      data-bubble-variant={bubble.variant}
      onPointerDown={handleBodyPointerDown}
      onPointerMove={handleBodyPointerMove}
      onPointerUp={handleBodyPointerUp}
      onPointerCancel={handleBodyPointerUp}
      onDoubleClick={handleBodyDoubleClick}
      onKeyDown={handleGroupKeyDown}
    >
      {/* Transparent hit area for borderless SFX or quick selection */}
      {!hasVisibleBody && !readOnly && (
        <rect
          className={styles.bubbleHitArea}
          x={bubble.x}
          y={bubble.y}
          width={bubble.width}
          height={bubble.height}
          rx={6}
        />
      )}

      {/* Bubble shape: clean SVG union path or roughjs hand-drawn paths */}
      <g className={styles.bubbleBody}>
        {hasVisibleBody &&
          (geometry.roughPaths ? (
            <>
              {geometry.fill !== "none" && geometry.fill !== "transparent" && (
                <path
                  d={geometry.roughPaths.fillPath ?? geometry.combinedPath}
                  fill={geometry.fill}
                  stroke="none"
                />
              )}
              {geometry.stroke !== "none" && geometry.strokeWidth > 0 && (
                <path
                  d={geometry.roughPaths.strokePath}
                  fill="none"
                  stroke={geometry.stroke}
                  strokeWidth={geometry.strokeWidth}
                  strokeDasharray={geometry.strokeDasharray}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </>
          ) : (
            <path
              d={geometry.combinedPath}
              fill={geometry.fill}
              stroke={geometry.stroke}
              strokeWidth={geometry.strokeWidth}
              strokeDasharray={geometry.strokeDasharray}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

        {/* Secondary accent paths (double-border inset, sticky-note fold, ribbon ticks, focus-lines rays) */}
        {geometry.accentPaths &&
          geometry.stroke !== "none" &&
          geometry.strokeWidth > 0 &&
          geometry.accentPaths.map((d, idx) => (
            <path
              key={`accent-${idx}`}
              d={d}
              fill="none"
              stroke={geometry.stroke}
              strokeWidth={roundCoord(Math.max(1, geometry.strokeWidth * 0.78))}
              strokeDasharray={geometry.strokeDasharray}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

        {/* Thought bubble graduated trailing dots */}
        {geometry.thoughtDots.map((dot, idx) => (
          <ellipse
            key={idx}
            cx={dot.cx}
            cy={dot.cy}
            rx={dot.rx ?? dot.r}
            ry={dot.ry ?? dot.r}
            fill={geometry.fill}
            stroke={geometry.stroke}
            strokeWidth={geometry.strokeWidth}
            strokeDasharray={geometry.strokeDasharray}
          />
        ))}
      </g>

      {/* Worksheet blank-bubble ruled writing lines (hidden when filled text is displayed) */}
      {showGuideLines && geometry.guideLinesY && (
        <g data-bubble-guides={bubble.id}>
          {geometry.guideLinesY.map((lineY, idx) => {
            const { x1, x2 } = computeGuideLineXRange(textBox);
            return (
              <line
                key={idx}
                className={styles.guideLine}
                x1={x1}
                x2={x2}
                y1={lineY}
                y2={lineY}
                stroke={geometry.textColor}
                strokeWidth={1}
                strokeDasharray={
                  bubble.variant === "blank-fill" ? "4 3" : undefined
                }
              />
            );
          })}
        </g>
      )}

      {/* Rich MathLive LaTeX + Partial FIM bubble text */}
      {!isEditing &&
        !shouldHideTextForWorksheet &&
        hasRichMathOrFim &&
        bubble.text.trim().length > 0 && (
          <foreignObject
            className={styles.richTextForeignObject}
            x={textBox.x}
            y={textBox.y}
            width={Math.max(16, textBox.width)}
            height={Math.max(14, textBox.height)}
            data-bubble-rich-text={bubble.id}
          >
            <div
              className="fumetto-rich-bubble-host"
              style={{
                fontFamily: fontStack,
                fontSize: `${fitResult.fontSize}px`,
                fontWeight,
                lineHeight: 1.32,
                color: geometry.textColor,
                textAlign,
              }}
              dangerouslySetInnerHTML={{ __html: richBubbleHtml }}
            />
          </foreignObject>
        )}

      {/* Fitted SVG text lines (hidden while inline-editing, rich math/FIM, or full blank worksheet mode) */}
      {!isEditing &&
        !shouldHideTextForWorksheet &&
        !hasRichMathOrFim &&
        fitResult.lines.length > 0 && (
        <text
          className={
            bubble.variant === "sfx" ? styles.bubbleSfxText : styles.bubbleText
          }
          x={roundCoord(textX)}
          y={firstLineBaselineY}
          textAnchor={textAnchor}
          fill={geometry.textColor}
          fontFamily={fontStack}
          fontSize={fitResult.fontSize}
          fontWeight={fontWeight}
          strokeWidth={bubble.variant === "sfx" ? 3 : undefined}
        >
          {fitResult.lines.map((line, index) => (
            <tspan
              key={index}
              x={roundCoord(textX)}
              dy={index === 0 ? 0 : fitResult.lineHeight}
            >
              {line.length > 0 ? line : "\u00A0"}
            </tspan>
          ))}
        </text>
      )}

      {/* Inline editing textarea overlay with full CS/SK/PL IME & diacritics support */}
      {isEditing && !readOnly && (
        <InlineBubbleEditor
          key={bubble.id}
          bubble={bubble}
          textBox={textBox}
          fontStack={fontStack}
          fontWeight={fontWeight}
          textAlign={textAlign}
          preferredFontSize={preferredFontSize}
          textColor={geometry.textColor}
          locale={i18nCtx?.locale}
          placeholder={
            bubble.variant === "blank-fill"
              ? LL.stage.blankBubblePrompt()
              : LL.bubbles.defaultText()
          }
          defaultPlaceholder={LL.bubbles.defaultText()}
          ariaLabel={LL.inspector.bubbleText()}
          onCommit={commitInlineEdit}
          onCancel={cancelInlineEdit}
        />
      )}

      {/* Selection frame, overflow indicator, resize handles & tail handles (editor chrome) */}
      {isSelected && !readOnly && (
        <g className={styles.selectionChrome} data-fumetto-ui-chrome="true">
          <rect
            className={
              bubble.locked ? styles.selectionFrameLocked : styles.selectionFrame
            }
            x={bubble.x - framePad}
            y={bubble.y - framePad}
            width={bubble.width + framePad * 2}
            height={bubble.height + framePad * 2}
            rx={4 * invScale}
            strokeWidth={1.25}
          />

          {/* Subtle overflow indicator badge when text overflows minFontSize */}
          {fitResult.overflow && !shouldHideTextForWorksheet && (
            <g className={styles.overflowBadge}>
              <circle
                className={styles.overflowBadgeCircle}
                cx={bubble.x + bubble.width + framePad}
                cy={bubble.y - framePad - 10 * invScale}
                r={7 * invScale}
                strokeWidth={1.5}
              />
              <text
                className={styles.overflowBadgeMark}
                x={bubble.x + bubble.width + framePad}
                y={bubble.y - framePad - 7 * invScale}
                textAnchor="middle"
                fontSize={10 * invScale}
              >
                !
              </text>
            </g>
          )}

          {/* 4 corner resize handles */}
          {!isEditing &&
            !bubble.locked &&
            cornerHandles.map(({ corner, x, y, cursorClass }) => (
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

          {/* Interactive amber/ink tail tip & bend midpoint handles */}
          {!isEditing && !bubble.locked && bubble.tail?.enabled && (
            <TailHandle
              bubble={bubble}
              pageWidth={pageWidth}
              pageHeight={pageHeight}
              zoom={zoom}
              readOnly={readOnly}
              snapToGuides={snapToGuides}
              onUpdateTail={handleTailUpdate}
              onCommitTail={handleTailCommit}
            />
          )}
        </g>
      )}
    </g>
  );
}
