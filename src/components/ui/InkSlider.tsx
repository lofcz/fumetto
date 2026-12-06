import type React from "react";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import styles from "./InkSlider.module.scss";

export interface InkSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
  suffix?: string;
  showValue?: boolean;
  className?: string;
}

function getStepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const str = step.toString();
  if (str.includes("e-")) {
    const [, exp] = str.split("e-");
    return Number.parseInt(exp ?? "0", 10) || 0;
  }
  const dot = str.indexOf(".");
  return dot === -1 ? 0 : str.length - dot - 1;
}

function snapValue(
  raw: number,
  min: number,
  max: number,
  step: number,
): number {
  if (max <= min) return min;
  const clamped = Math.min(max, Math.max(min, raw));
  if (!Number.isFinite(step) || step <= 0) return clamped;
  const steps = Math.round((clamped - min) / step);
  const snapped = min + steps * step;
  const decimals = Math.max(getStepDecimals(step), getStepDecimals(min));
  const rounded = Number(snapped.toFixed(Math.min(decimals, 8)));
  return Math.min(max, Math.max(min, rounded));
}

function formatSliderValue(
  value: number,
  step: number,
  suffix?: string,
): string {
  const decimals = Math.min(getStepDecimals(step), 4);
  const displayNum = Number.isFinite(value)
    ? String(Number(value.toFixed(decimals)))
    : "0";
  if (!suffix) return displayNum;
  if (/^\s/.test(suffix)) return `${displayNum}${suffix}`;
  if (/^[%°×x]$/.test(suffix)) return `${displayNum}${suffix}`;
  return `${displayNum} ${suffix}`;
}

export const InkSlider = memo((props: InkSliderProps) => {
  const {
    value,
    min,
    max,
    step = 1,
    onChange,
    onCommit,
    disabled = false,
    ariaLabel,
    id,
    suffix,
    showValue = true,
    className,
  } = props;

  const railRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastEmittedRef = useRef<number>(value);
  const dragValueRef = useRef<number>(value);

  const [dragging, setDragging] = useState(false);

  const clampedValue = useMemo(
    () => (max <= min ? min : Math.min(max, Math.max(min, value))),
    [value, min, max],
  );

  const percentage = useMemo(() => {
    if (max <= min) return 0;
    const pct = ((clampedValue - min) / (max - min)) * 100;
    return Math.min(100, Math.max(0, pct));
  }, [clampedValue, min, max]);

  const formattedValue = useMemo(
    () => formatSliderValue(clampedValue, step, suffix),
    [clampedValue, step, suffix],
  );

  const valueFromClientX = useCallback(
    (clientX: number): number => {
      const railEl = railRef.current;
      if (!railEl || max <= min) return min;
      const rect = railEl.getBoundingClientRect();
      if (rect.width <= 0) return clampedValue;
      const ratio = Math.min(
        1,
        Math.max(0, (clientX - rect.left) / rect.width),
      );
      return snapValue(min + ratio * (max - min), min, max, step);
    },
    [clampedValue, max, min, step],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });

      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not support pointer capture
      }

      activePointerIdRef.current = event.pointerId;
      setDragging(true);

      const next = valueFromClientX(event.clientX);
      dragValueRef.current = next;
      lastEmittedRef.current = next;
      if (next !== clampedValue) {
        onChange(next);
      }
    },
    [clampedValue, disabled, onChange, valueFromClientX],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || activePointerIdRef.current !== event.pointerId) return;
      const next = valueFromClientX(event.clientX);
      dragValueRef.current = next;
      if (next !== lastEmittedRef.current) {
        lastEmittedRef.current = next;
        onChange(next);
      }
    },
    [disabled, onChange, valueFromClientX],
  );

  const finishDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>, useEventPosition: boolean) => {
      if (activePointerIdRef.current !== event.pointerId) return;
      activePointerIdRef.current = null;
      setDragging(false);

      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore if capture was already released
      }

      const finalValue = useEventPosition
        ? valueFromClientX(event.clientX)
        : dragValueRef.current;
      dragValueRef.current = finalValue;
      if (finalValue !== lastEmittedRef.current) {
        lastEmittedRef.current = finalValue;
        onChange(finalValue);
      }
      onCommit?.(finalValue);
    },
    [onChange, onCommit, valueFromClientX],
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      finishDrag(event, true);
    },
    [finishDrag],
  );

  const handlePointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      finishDrag(event, false);
    },
    [finishDrag],
  );

  const handleLostPointerCapture = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (activePointerIdRef.current !== event.pointerId) return;
      activePointerIdRef.current = null;
      setDragging(false);
      onCommit?.(dragValueRef.current);
    },
    [onCommit],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
      const pageStep = safeStep * 10;
      let next: number | null = null;

      switch (event.key) {
        case "ArrowRight":
        case "ArrowUp":
          next = snapValue(clampedValue + safeStep, min, max, safeStep);
          break;
        case "ArrowLeft":
        case "ArrowDown":
          next = snapValue(clampedValue - safeStep, min, max, safeStep);
          break;
        case "PageUp":
          next = snapValue(clampedValue + pageStep, min, max, safeStep);
          break;
        case "PageDown":
          next = snapValue(clampedValue - pageStep, min, max, safeStep);
          break;
        case "Home":
          next = min;
          break;
        case "End":
          next = max;
          break;
        default:
          return;
      }

      event.preventDefault();
      if (next !== clampedValue) {
        lastEmittedRef.current = next;
        dragValueRef.current = next;
        onChange(next);
        onCommit?.(next);
      }
    },
    [clampedValue, disabled, max, min, onChange, onCommit, step],
  );

  const rootClasses = [
    styles.root,
    dragging ? styles.rootDragging : "",
    disabled ? styles.rootDisabled : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const trackAreaClasses = [
    styles.trackArea,
    dragging ? styles.dragging : "",
    disabled ? styles.disabled : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClasses}>
      <div
        id={id}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedValue}
        aria-valuetext={formattedValue}
        aria-disabled={disabled || undefined}
        className={trackAreaClasses}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        onKeyDown={handleKeyDown}
      >
        <div ref={railRef} className={styles.rail}>
          <div className={styles.fill} style={{ width: `${percentage}%` }} />
          <div className={styles.thumb} style={{ left: `${percentage}%` }} />
        </div>
      </div>
      {showValue ? <span className={styles.value}>{formattedValue}</span> : null}
    </div>
  );
});

InkSlider.displayName = "InkSlider";

export default InkSlider;
