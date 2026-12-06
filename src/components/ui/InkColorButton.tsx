import { ChevronDown } from "lucide-react";
import {
  type CSSProperties,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import {
  InkColorPicker,
  isLightColor,
  isTransparentColor,
  normalizeHexColor,
  parseColorToRgb,
  rgbToHex,
} from "./InkColorPicker";
import styles from "./InkColorButton.module.scss";

const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;

interface PopoverCoords {
  left: number;
  top: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function computePopoverCoords(
  triggerEl: HTMLElement,
  popoverEl: HTMLElement,
  portalTarget: HTMLElement,
): PopoverCoords {
  const triggerRect = triggerEl.getBoundingClientRect();
  const popoverRect = popoverEl.getBoundingClientRect();
  const portalRect = portalTarget.getBoundingClientRect();

  const popW = popoverRect.width || 248;
  const popH = popoverRect.height || 310;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const maxVx = Math.max(VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN);
  const maxVy = Math.max(VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN);

  const alignHorizontalToTrigger = (): number => {
    // Prefer left-aligned with trigger; align right edge if overflowing right
    let candidate = triggerRect.left;
    if (candidate + popW + VIEWPORT_MARGIN > vw) {
      candidate = triggerRect.right - popW;
    }
    return clamp(candidate, VIEWPORT_MARGIN, maxVx);
  };

  let vx: number;
  let vy: number;

  const spaceBelow = vh - triggerRect.bottom - VIEWPORT_MARGIN;
  const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;
  const spaceLeft = triggerRect.left - VIEWPORT_MARGIN;
  const spaceRight = vw - triggerRect.right - VIEWPORT_MARGIN;

  if (spaceBelow >= popH + POPOVER_GAP) {
    // Below trigger
    vy = triggerRect.bottom + POPOVER_GAP;
    vx = alignHorizontalToTrigger();
  } else if (spaceAbove >= popH + POPOVER_GAP) {
    // Above trigger
    vy = triggerRect.top - POPOVER_GAP - popH;
    vx = alignHorizontalToTrigger();
  } else if (spaceLeft >= popW + POPOVER_GAP) {
    // Left of trigger (ideal for right-hand inspector panels)
    vx = triggerRect.left - POPOVER_GAP - popW;
    vy = clamp(triggerRect.top, VIEWPORT_MARGIN, maxVy);
  } else if (spaceRight >= popW + POPOVER_GAP) {
    // Right of trigger
    vx = triggerRect.right + POPOVER_GAP;
    vy = clamp(triggerRect.top, VIEWPORT_MARGIN, maxVy);
  } else {
    // Fallback: best vertical side, strictly clamped inside viewport
    vx = alignHorizontalToTrigger();
    vy = clamp(
      spaceBelow >= spaceAbove
        ? triggerRect.bottom + POPOVER_GAP
        : triggerRect.top - POPOVER_GAP - popH,
      VIEWPORT_MARGIN,
      maxVy,
    );
  }

  return {
    left: Math.round(vx - portalRect.left),
    top: Math.round(vy - portalRect.top),
  };
}

export interface InkColorButtonProps {
  value: string;
  onChange: (color: string) => void;
  /** Optional callback fired on discrete picks, hex commit, or drag end. */
  onCommit?: (color: string) => void;
  presets?: readonly string[];
  allowTransparent?: boolean;
  transparentLabel?: string;
  disabled?: boolean;
  ariaLabel?: string;
  tooltip?: string;
  tooltipPlacement?: string;
  compact?: boolean;
  /** Show hex label beside the swatch chip (defaults to `!compact`). */
  showHex?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const InkColorButton = memo((props: InkColorButtonProps) => {
  const {
    value,
    onChange,
    onCommit,
    presets,
    allowTransparent = false,
    transparentLabel = "None",
    disabled = false,
    ariaLabel,
    tooltip,
    tooltipPlacement = "top",
    compact = false,
    showHex,
    className,
    style,
  } = props;

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const isTransparent = isTransparentColor(value);
  const displayHex = useMemo(() => {
    if (isTransparent) return null;
    const rgb = parseColorToRgb(value);
    return rgb ? rgbToHex(rgb).toUpperCase() : value.toUpperCase();
  }, [isTransparent, value]);

  const light = !isTransparent && isLightColor(value);
  const shouldShowHex = showHex ?? !compact;

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setCoords(null);
    if (restoreFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (disabled && open) {
      close(false);
    }
  }, [disabled, open, close]);

  const reposition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const popoverEl = popoverRef.current;
    if (!triggerEl || !popoverEl || !portalTarget) return;
    setCoords(computePopoverCoords(triggerEl, popoverEl, portalTarget));
  }, [portalTarget]);

  const handleToggle = useCallback(() => {
    if (disabled) return;
    if (open) {
      close(false);
      return;
    }
    if (typeof document !== "undefined") {
      setPortalTarget(resolveFumettoPortalTarget(triggerRef.current));
    }
    setCoords(null);
    setOpen(true);
  }, [disabled, open, close]);

  // Synchronously position before paint whenever popover opens
  useLayoutEffect(() => {
    if (!open || !portalTarget) return;
    reposition();
  }, [open, portalTarget, reposition]);

  // Keep anchored on resize / scroll and close on outside click or Escape
  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      close(false);
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close(true);
    };

    const handleReposition = () => {
      reposition();
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleReposition, { passive: true });
    document.addEventListener("scroll", handleReposition, {
      capture: true,
      passive: true,
    });

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleReposition);
      document.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, close, reposition]);

  const computedAriaLabel =
    ariaLabel ??
    tooltip ??
    (isTransparent ? transparentLabel : (displayHex ?? "Color"));

  const buttonClasses = [
    styles.colorBtn,
    compact ? styles.compact : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const popoverNode = open ? (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={computedAriaLabel}
      className={styles.popover}
      style={
        coords
          ? { left: `${coords.left}px`, top: `${coords.top}px` }
          : { left: 0, top: 0, visibility: "hidden" }
      }
    >
      <InkColorPicker
        value={value}
        onChange={onChange}
        onCommit={onCommit}
        presets={presets}
        allowTransparent={allowTransparent}
        transparentLabel={transparentLabel}
        disabled={disabled}
      />
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={computedAriaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-overlay-open={open ? "true" : undefined}
        data-tooltip={open ? undefined : tooltip}
        data-tooltip-placement={tooltip ? tooltipPlacement : undefined}
        className={buttonClasses}
        style={style}
        onClick={handleToggle}
      >
        <span
          className={[styles.colorBlock, light ? styles.light : ""]
            .filter(Boolean)
            .join(" ")}
          aria-hidden="true"
        >
          <span
            className={styles.colorFill}
            style={{
              display: "block",
              backgroundColor: isTransparent ? "transparent" : value,
            }}
          />
          {isTransparent ? <span className={styles.transparentSlash} /> : null}
        </span>
        {shouldShowHex ? (
          <span
            className={[
              styles.hexLabel,
              isTransparent ? styles.hexLabelMuted : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {isTransparent ? transparentLabel : displayHex}
          </span>
        ) : null}
        <ChevronDown
          size={compact ? 12 : 13}
          strokeWidth={2}
          className={[styles.chevron, open ? styles.chevronOpen : ""]
            .filter(Boolean)
            .join(" ")}
          aria-hidden="true"
        />
      </button>
      {popoverNode && portalTarget
        ? createPortal(popoverNode, portalTarget)
        : null}
    </>
  );
});

InkColorButton.displayName = "InkColorButton";

export interface InkColorSwatchRowProps {
  value: string;
  onChange: (color: string) => void;
  /** Optional callback fired on swatch click, hex commit, or picker drag end. */
  onCommit?: (color: string) => void;
  /** Optional inline quick swatches displayed before the InkColorButton popover trigger. */
  swatches?: readonly string[];
  /** Optional presets inside the opened InkColorPicker popover (defaults to Ink educational palette). */
  presets?: readonly string[];
  allowTransparent?: boolean;
  customLabel?: string;
  transparentLabel?: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const InkColorSwatchRow = memo((props: InkColorSwatchRowProps) => {
  const {
    value,
    onChange,
    onCommit,
    swatches,
    presets,
    allowTransparent = false,
    customLabel = "Custom color",
    transparentLabel = "None",
    disabled = false,
    className,
    style,
  } = props;

  const isTransparent = isTransparentColor(value);
  const normalizedValue = useMemo(() => {
    if (isTransparent) return "transparent";
    const rgb = parseColorToRgb(value);
    return rgb ? rgbToHex(rgb) : value.toLowerCase();
  }, [isTransparent, value]);

  const normalizedSwatches = useMemo(() => {
    if (!swatches || swatches.length === 0) return [];
    return swatches.map((swatch) => {
      const transparent = isTransparentColor(swatch);
      const norm = transparent
        ? "transparent"
        : (normalizeHexColor(swatch) ?? swatch.toLowerCase());
      return { raw: swatch, norm, transparent };
    });
  }, [swatches]);

  const isCustomSelected = useMemo(() => {
    if (normalizedSwatches.length === 0) return false;
    return !normalizedSwatches.some((item) => item.norm === normalizedValue);
  }, [normalizedSwatches, normalizedValue]);

  const handleSwatchClick = useCallback(
    (nextColor: string) => {
      onChange(nextColor);
      onCommit?.(nextColor);
    },
    [onChange, onCommit],
  );

  return (
    <div
      className={[styles.swatchRow, className ?? ""].filter(Boolean).join(" ")}
      style={style}
    >
      {normalizedSwatches.map(({ raw, norm, transparent }) => {
        const selected = normalizedValue === norm;
        const light = !transparent && isLightColor(raw);
        const label = transparent ? transparentLabel : norm.toUpperCase();

        return (
          <button
            key={raw}
            type="button"
            disabled={disabled}
            aria-label={label}
            aria-pressed={selected}
            data-tooltip={label}
            data-tooltip-placement="top"
            className={[
              styles.inlineSwatch,
              light ? styles.light : "",
              transparent ? styles.transparent : "",
              selected ? styles.selected : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={transparent ? undefined : { backgroundColor: raw }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              handleSwatchClick(transparent ? "transparent" : raw)
            }
          >
            {transparent ? <span className={styles.transparentSlash} /> : null}
          </button>
        );
      })}
      <InkColorButton
        compact
        value={value}
        onChange={onChange}
        onCommit={onCommit}
        presets={presets}
        allowTransparent={allowTransparent}
        transparentLabel={transparentLabel}
        disabled={disabled}
        ariaLabel={customLabel}
        tooltip={customLabel}
        className={isCustomSelected ? styles.customActive : undefined}
      />
    </div>
  );
});

InkColorSwatchRow.displayName = "InkColorSwatchRow";

export default InkColorButton;
