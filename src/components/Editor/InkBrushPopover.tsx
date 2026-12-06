import { Trash2 } from "lucide-react";
import type React from "react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { InkColorSwatchRow, InkSlider } from "@/components/ui";
import { useI18nContext } from "@/i18n/useI18n";
import type { FumettoLocale, InkBrushMode } from "@/types/comic";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import styles from "./InkBrushPopover.module.scss";

export interface InkBrushPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  brushMode: InkBrushMode;
  color: string;
  size: number;
  opacity: number;
  strokeCount?: number;
  locale?: FumettoLocale;
  disabled?: boolean;
  onChangeBrushMode: (mode: InkBrushMode) => void;
  onChangeColor: (color: string) => void;
  onChangeSize: (size: number) => void;
  onChangeOpacity: (opacity: number) => void;
  onClearPageInk?: () => void;
  onClose: () => void;
  className?: string;
}

interface InkBrushCopy {
  ariaLabel: string;
  brushSection: string;
  colorSection: string;
  sizeLabel: string;
  opacityLabel: string;
  clearPageInk: string;
  customColor: string;
  brushes: Readonly<Record<InkBrushMode, string>>;
}

const INK_BRUSH_COPY: Readonly<Record<FumettoLocale, InkBrushCopy>> = {
  en: {
    ariaLabel: "Ink brush settings",
    brushSection: "Brush",
    colorSection: "Ink color",
    sizeLabel: "Size",
    opacityLabel: "Opacity",
    clearPageInk: "Clear page ink",
    customColor: "Custom ink color",
    brushes: {
      "g-pen": "G-Pen",
      marker: "Marker",
      highlighter: "Highlight",
      crayon: "Crayon",
      eraser: "Eraser",
    },
  },
  cs: {
    ariaLabel: "Nastavení štětce a tuše",
    brushSection: "Štětec",
    colorSection: "Barva tuše",
    sizeLabel: "Velikost",
    opacityLabel: "Průhlednost",
    clearPageInk: "Smazat tuš na stránce",
    customColor: "Vlastní barva tuše",
    brushes: {
      "g-pen": "Pero",
      marker: "Fix",
      highlighter: "Zvýrazň.",
      crayon: "Tužka",
      eraser: "Guma",
    },
  },
  sk: {
    ariaLabel: "Nastavenie štetca a tušu",
    brushSection: "Štetec",
    colorSection: "Farba tušu",
    sizeLabel: "Veľkosť",
    opacityLabel: "Priehľadnosť",
    clearPageInk: "Vymazať tuš na stránke",
    customColor: "Vlastná farba tušu",
    brushes: {
      "g-pen": "Pero",
      marker: "Fixka",
      highlighter: "Zvýrazň.",
      crayon: "Ceruzka",
      eraser: "Guma",
    },
  },
  pl: {
    ariaLabel: "Ustawienia pędzla i tuszu",
    brushSection: "Pędzel",
    colorSection: "Kolor tuszu",
    sizeLabel: "Rozmiar",
    opacityLabel: "Krycie",
    clearPageInk: "Wyczyść tusz na stronie",
    customColor: "Własny kolor tuszu",
    brushes: {
      "g-pen": "Pióro",
      marker: "Marker",
      highlighter: "Zakreśl.",
      crayon: "Kredka",
      eraser: "Gumka",
    },
  },
};

const BRUSH_MODES: readonly InkBrushMode[] = [
  "g-pen",
  "marker",
  "highlighter",
  "crayon",
  "eraser",
];

const INK_SWATCHES: readonly string[] = [
  "#18181b",
  "#dc2626",
  "#2563eb",
  "#16a34a",
  "#f59e0b",
  "#7c3aed",
  "#fde047",
];

const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;
const POPOVER_WIDTH = 316;
const POPOVER_ESTIMATED_HEIGHT = 330;

interface PopoverPosition {
  top: number;
  left: number;
  placement: "bottom" | "top";
  ready: boolean;
}

function renderBrushIcon(mode: InkBrushMode): React.ReactNode {
  switch (mode) {
    case "g-pen":
      return (
        <svg viewBox="0 0 24 24" className={styles.brushIcon} aria-hidden="true">
          {/* Classic manga G-Pen steel comic nib */}
          <path
            d="M12 2.5 L16.5 11.5 L14.5 19.5 H9.5 L7.5 11.5 Z"
            fill="#ffffff"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <line
            x1="12"
            y1="2.8"
            x2="12"
            y2="12"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12.6" r="1.45" fill="currentColor" />
          <path
            d="M8.5 19.5 H15.5 V21.5 H8.5 Z"
            fill="currentColor"
          />
        </svg>
      );

    case "marker":
      return (
        <svg viewBox="0 0 24 24" className={styles.brushIcon} aria-hidden="true">
          {/* Bold felt-tip educational marker */}
          <path
            d="M9.5 3.5 H14.5 L15.5 7.5 H8.5 Z"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M7.5 7.5 H16.5 L17.5 20.5 C17.5 21.1 17 21.5 16.4 21.5 H7.6 C7 21.5 6.5 21.1 6.5 20.5 Z"
            fill="#ffffff"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <line
            x1="8"
            y1="12.5"
            x2="16"
            y2="12.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      );

    case "highlighter":
      return (
        <svg viewBox="0 0 24 24" className={styles.brushIcon} aria-hidden="true">
          {/* Wide chisel-tip translucent highlighter */}
          <rect
            x="4"
            y="18.2"
            width="16"
            height="3.2"
            rx="1.6"
            fill="#facc15"
            opacity="0.72"
          />
          <path
            d="M9 3.5 L15 5.2 L15 8.5 H9 Z"
            fill="#facc15"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M7.5 8.5 H16.5 V16.5 H7.5 Z"
            fill="#ffffff"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <line
            x1="10.2"
            y1="12.5"
            x2="13.8"
            y2="12.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case "crayon":
      return (
        <svg viewBox="0 0 24 24" className={styles.brushIcon} aria-hidden="true">
          {/* Textured sketch pencil / crayon */}
          <path
            d="M12 2.8 L15.8 8.2 V20.5 H8.2 V8.2 Z"
            fill="#ffffff"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path
            d="M10.4 5.2 H13.6 L12 2.8 Z"
            fill="currentColor"
          />
          <path
            d="M8.5 11.2 H15.5 M8.5 14.2 H15.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeDasharray="2 1.6"
            strokeLinecap="round"
          />
          <path
            d="M9.6 17.5 Q12 16.3 14.4 17.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );

    case "eraser":
      return (
        <svg viewBox="0 0 24 24" className={styles.brushIcon} aria-hidden="true">
          {/* Angled block eraser with clean wipe baseline */}
          <path
            d="M14.2 4.2 L20.4 10.4 L11.4 19.4 H6.4 L3.8 16.8 Z"
            fill="#ffffff"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path
            d="M14.2 4.2 L20.4 10.4 L16 14.8 L9.8 8.6 Z"
            fill="#fecaca"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <line
            x1="4.5"
            y1="20.5"
            x2="20"
            y2="20.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray="3 2.2"
          />
        </svg>
      );
  }
}

export const InkBrushPopover: React.FC<InkBrushPopoverProps> = memo(
  ({
    open,
    anchorEl,
    brushMode,
    color,
    size,
    opacity,
    strokeCount = 0,
    locale: localeProp,
    disabled = false,
    onChangeBrushMode,
    onChangeColor,
    onChangeSize,
    onChangeOpacity,
    onClearPageInk,
    onClose,
    className,
  }) => {
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const copy = INK_BRUSH_COPY[effectiveLocale] ?? INK_BRUSH_COPY.en;

    const popoverRef = useRef<HTMLDivElement | null>(null);
    const brushBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
    const [position, setPosition] = useState<PopoverPosition>({
      top: 0,
      left: 0,
      placement: "bottom",
      ready: false,
    });

    const isEraser = brushMode === "eraser";
    const clampedSize = Math.min(36, Math.max(2, Math.round(size || 5)));
    const opacityPercent = Math.min(
      100,
      Math.max(15, Math.round((Number.isFinite(opacity) ? opacity : 1) * 100)),
    );

    useLayoutEffect(() => {
      if (!open || typeof document === "undefined") return;
      setPortalTarget(resolveFumettoPortalTarget(anchorEl));
    }, [open, anchorEl]);

    const updatePosition = useCallback(() => {
      if (!anchorEl || typeof window === "undefined") return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = anchorEl.getBoundingClientRect();
      const popoverEl = popoverRef.current;

      const width = Math.min(
        popoverEl?.offsetWidth || POPOVER_WIDTH,
        Math.max(240, vw - VIEWPORT_MARGIN * 2),
      );
      const height = popoverEl?.offsetHeight || POPOVER_ESTIMATED_HEIGHT;

      const spaceBelow = vh - rect.bottom - POPOVER_GAP - VIEWPORT_MARGIN;
      const spaceAbove = rect.top - POPOVER_GAP - VIEWPORT_MARGIN;
      const placement: "bottom" | "top" =
        spaceBelow >= height || spaceBelow >= spaceAbove ? "bottom" : "top";

      const top =
        placement === "bottom"
          ? Math.min(
              Math.max(VIEWPORT_MARGIN, rect.bottom + POPOVER_GAP),
              Math.max(VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN - height),
            )
          : Math.max(VIEWPORT_MARGIN, rect.top - POPOVER_GAP - height);

      const centeredLeft = rect.left + rect.width / 2 - width / 2;
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(centeredLeft, vw - VIEWPORT_MARGIN - width),
      );

      setPosition({ top, left, placement, ready: true });
    }, [anchorEl]);

    useLayoutEffect(() => {
      if (!open) {
        setPosition((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      if (!portalTarget) return;
      updatePosition();
    }, [open, portalTarget, updatePosition]);

    useEffect(() => {
      if (!open || typeof document === "undefined") return;

      const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (popoverRef.current?.contains(target)) return;
        if (anchorEl?.contains(target)) return;
        // Keep open while interacting with a nested portaled InkColorPicker dialog
        if (
          target instanceof Element &&
          target.closest('[role="dialog"]') !== null
        ) {
          return;
        }
        onClose();
      };

      const onKeyDownCapture = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        requestAnimationFrame(() => {
          anchorEl?.focus({ preventScroll: true });
        });
      };

      const onResize = () => updatePosition();
      const onScroll = (event: Event) => {
        const target = event.target as Node | null;
        if (target && popoverRef.current?.contains(target)) return;
        updatePosition();
      };

      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDownCapture, true);
      window.addEventListener("resize", onResize);
      window.addEventListener("scroll", onScroll, true);

      return () => {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDownCapture, true);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("scroll", onScroll, true);
      };
    }, [open, anchorEl, onClose, updatePosition]);

    const handleBrushKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        if (disabled) return;
        const count = BRUSH_MODES.length;
        let next: number | null = null;
        if (event.key === "ArrowRight") next = (index + 1) % count;
        else if (event.key === "ArrowLeft") next = (index - 1 + count) % count;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = count - 1;
        else return;

        event.preventDefault();
        const nextMode = BRUSH_MODES[next];
        if (nextMode) {
          onChangeBrushMode(nextMode);
          brushBtnRefs.current[next]?.focus();
        }
      },
      [disabled, onChangeBrushMode],
    );

    if (!open || !portalTarget) {
      return null;
    }

    const previewDotSize = Math.max(
      3,
      Math.min(16, Math.round((clampedSize / 36) * 14 + 2)),
    );

    const content = (
      <div
        ref={popoverRef}
        className={[styles.popover, className].filter(Boolean).join(" ")}
        role="dialog"
        aria-label={copy.ariaLabel}
        data-placement={position.placement}
        style={{
          top: position.top,
          left: position.left,
          visibility: position.ready ? "visible" : "hidden",
        }}
      >
        {/* Brush / Eraser Mode Selector */}
        <section className={styles.section} aria-label={copy.brushSection}>
          <div className={styles.sectionHeader}>
            <span className={styles.sectionLabel}>{copy.brushSection}</span>
          </div>
          <div
            className={styles.brushGrid}
            role="radiogroup"
            aria-label={copy.brushSection}
          >
            {BRUSH_MODES.map((mode, idx) => {
              const active = brushMode === mode;
              const label = copy.brushes[mode];
              return (
                <button
                  key={mode}
                  ref={(node) => {
                    brushBtnRefs.current[idx] = node;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={label}
                  tabIndex={active ? 0 : -1}
                  disabled={disabled}
                  data-ink-brush-option={mode}
                  className={[
                    styles.brushBtn,
                    active ? styles.brushBtnActive : "",
                    mode === "eraser" ? styles.brushBtnEraser : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => onChangeBrushMode(mode)}
                  onKeyDown={(e) => handleBrushKeyDown(e, idx)}
                >
                  {renderBrushIcon(mode)}
                  <span className={styles.brushLabel}>{label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Ink Color Swatch Row */}
        <section
          className={[styles.section, isEraser ? styles.mutedControl : ""]
            .filter(Boolean)
            .join(" ")}
          aria-label={copy.colorSection}
        >
          <div className={styles.sectionHeader}>
            <span className={styles.sectionLabel}>{copy.colorSection}</span>
          </div>
          <InkColorSwatchRow
            value={color}
            swatches={INK_SWATCHES}
            customLabel={copy.customColor}
            disabled={disabled || isEraser}
            onChange={onChangeColor}
          />
        </section>

        {/* Size & Opacity Sliders */}
        <section className={styles.section}>
          <div className={styles.sliderStack}>
            <div className={styles.sliderRow}>
              <div className={styles.sliderLabelRow}>
                <span className={styles.fieldLabel}>{copy.sizeLabel}</span>
                <span className={styles.sizePreviewDotWrap} aria-hidden="true">
                  <span
                    className={styles.sizePreviewDot}
                    style={{
                      width: `${previewDotSize}px`,
                      height: `${previewDotSize}px`,
                      backgroundColor: isEraser ? "#dc2626" : color,
                      opacity: isEraser
                        ? 0.45
                        : brushMode === "highlighter"
                          ? Math.min(0.45, (opacityPercent / 100) * 0.45)
                          : opacityPercent / 100,
                    }}
                  />
                </span>
              </div>
              <InkSlider
                value={clampedSize}
                min={2}
                max={36}
                step={1}
                suffix="px"
                ariaLabel={copy.sizeLabel}
                disabled={disabled}
                onChange={onChangeSize}
              />
            </div>

            <div
              className={[
                styles.sliderRow,
                isEraser ? styles.mutedControl : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div className={styles.sliderLabelRow}>
                <span className={styles.fieldLabel}>{copy.opacityLabel}</span>
              </div>
              <InkSlider
                value={opacityPercent}
                min={15}
                max={100}
                step={5}
                suffix="%"
                ariaLabel={copy.opacityLabel}
                disabled={disabled || isEraser}
                onChange={(pct) =>
                  onChangeOpacity(Math.round(pct) / 100)
                }
              />
            </div>
          </div>
        </section>

        {/* Clear Page Ink Action */}
        {onClearPageInk ? (
          <section className={styles.section}>
            <div className={styles.footerRow}>
              <button
                type="button"
                className={styles.clearBtn}
                disabled={disabled || strokeCount <= 0}
                onClick={onClearPageInk}
              >
                <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                <span>{copy.clearPageInk}</span>
                {strokeCount > 0 ? (
                  <span className={styles.countBadge}>{strokeCount}</span>
                ) : null}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    );

    return createPortal(content, portalTarget);
  },
);

InkBrushPopover.displayName = "InkBrushPopover";

export default InkBrushPopover;
