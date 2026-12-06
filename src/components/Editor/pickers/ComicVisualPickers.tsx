import type React from "react";
import { useCallback, useId, useRef } from "react";
import type { ColoringFilterStyle } from "@/playback/coloringFilter";
import type {
  BubbleTailStyle,
  BubbleVariant,
  PageFormatId,
  PanelBorderStyle,
} from "@/types/comic";
import styles from "./ComicVisualPickers.module.scss";

// ============================================================================
// Shared Radiogroup Keyboard Navigation Helper
// ============================================================================

function handleRadiogroupKeyDown<T extends string>(
  event: React.KeyboardEvent<HTMLButtonElement>,
  options: readonly T[],
  currentIndex: number,
  columns: number,
  disabled: boolean | undefined,
  onChange: (value: T) => void,
  buttonRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>,
): void {
  if (disabled || options.length === 0) return;

  let nextIndex: number | null = null;
  const count = options.length;

  switch (event.key) {
    case "ArrowRight":
      nextIndex = (currentIndex + 1) % count;
      break;
    case "ArrowLeft":
      nextIndex = (currentIndex - 1 + count) % count;
      break;
    case "ArrowDown":
      nextIndex = (currentIndex + columns) % count;
      break;
    case "ArrowUp":
      nextIndex = (currentIndex - columns + count) % count;
      break;
    case "Home":
      nextIndex = 0;
      break;
    case "End":
      nextIndex = count - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  const nextValue = options[nextIndex];
  if (nextValue !== undefined) {
    onChange(nextValue);
    buttonRefs.current[nextIndex]?.focus();
  }
}

// ============================================================================
// 1. BubbleTypePicker — 16 Custom SVG Comic Bubble Silhouettes
// ============================================================================

export const BUBBLE_VARIANT_ORDER: readonly BubbleVariant[] = [
  // Dialogue (6)
  "speech",
  "round-rect",
  "thought",
  "whisper",
  "radio",
  "wavy",
  // Emphasis (5)
  "shout",
  "burst",
  "double-border",
  "focus-lines",
  "sfx",
  // Captions & Teaching (5)
  "caption",
  "narration",
  "ribbon",
  "sticky-note",
  "blank-fill",
];

export function renderBubbleSilhouette(
  variant: BubbleVariant,
  artClassName: string = styles.bubbleArt,
): React.ReactNode {
  switch (variant) {
    case "speech":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Classic smooth oval speech balloon with curved bottom-left tail */}
          <path
            d="M 32 4.5 C 46.5 4.5 55 9.2 55 17 C 55 24.8 46.5 29 32 29 C 28.4 29 25.3 28.7 22.6 28 C 20.1 31.6 16.5 34.1 12.6 35 C 15.1 32.3 16.2 29.4 16 26.5 C 11.4 24.4 9 21.1 9 17 C 9 9.2 17.5 4.5 32 4.5 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line
            x1="21"
            y1="14.5"
            x2="43"
            y2="14.5"
            stroke="#a1a1aa"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <line
            x1="24.5"
            y1="20"
            x2="39.5"
            y2="20"
            stroke="#d4d4d8"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );

    case "round-rect":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Franco-Belgian clean rounded-rectangle speech balloon */}
          <path
            d="M 16 4.5 H 48 Q 55 4.5 55 11.5 V 21.5 Q 55 28.5 48 28.5 H 23.5 C 21 31.8 17.5 34.1 13.5 35 C 15.8 32.5 16.9 30.2 16.8 28.5 H 16 Q 9 28.5 9 21.5 V 11.5 Q 9 4.5 16 4.5 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line
            x1="18"
            y1="14"
            x2="46"
            y2="14"
            stroke="#a1a1aa"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <line
            x1="21"
            y1="19.5"
            x2="40"
            y2="19.5"
            stroke="#d4d4d8"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );

    case "thought":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Fluffy 8-lobe scalloped thought cloud + 2 descending thought dots */}
          <path
            d="M 50.5 16.2 Q 56.2 21.4 45.2 22.8 Q 42.2 29.2 32 25.6 Q 21.8 29.2 18.8 22.8 Q 7.8 21.4 13.5 16.2 Q 7.8 11 18.8 9.6 Q 21.8 3.2 32 6.8 Q 42.2 3.2 45.2 9.6 Q 56.2 11 50.5 16.2 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.95"
            strokeLinejoin="round"
          />
          <circle
            cx="20.5"
            cy="31"
            r="2.6"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.8"
          />
          <circle
            cx="14"
            cy="34.6"
            r="1.65"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.6"
          />
        </svg>
      );

    case "whisper":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Soft dashed-stroke oval speech balloon with delicate curved tail */}
          <path
            d="M 32 5 C 46.2 5 54.5 9.5 54.5 17 C 54.5 24.5 46.2 28.8 32 28.8 C 28.5 28.8 25.4 28.5 22.8 27.8 C 20.4 31.3 16.9 33.6 13.2 34.5 C 15.5 32 16.5 29.2 16.3 26.4 C 11.8 24.3 9.5 21 9.5 17 C 9.5 9.5 17.8 5 32 5 Z"
            fill="#ffffff"
            stroke="#52525b"
            strokeWidth="1.75"
            strokeDasharray="3.4 2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="26" cy="17" r="1.35" fill="#a1a1aa" />
          <circle cx="32" cy="17" r="1.35" fill="#a1a1aa" />
          <circle cx="38" cy="17" r="1.35" fill="#a1a1aa" />
        </svg>
      );

    case "radio":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Jagged electric / radio / phone voice balloon */}
          <path
            d="M 11 7 L 17 4.5 L 22 7.5 L 28 4.5 L 34 7.5 L 40 4.5 L 46 7.5 L 53 5 L 52.5 11.5 L 56.5 16.5 L 52.5 21.5 L 55 27.5 L 47 26.5 L 41 29.5 L 35 26.5 L 29 29.5 L 23.5 27 L 14.5 35 L 18 26.5 L 10 28 L 12 22 L 7.5 17 L 12 12 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.85"
            strokeLinejoin="miter"
            strokeMiterlimit="3"
          />
          <path
            d="M 22 17 L 27 14 L 30 20 L 34.5 13.5 L 38 19 L 42 16.5"
            fill="none"
            stroke="#a1a1aa"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "wavy":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Wobbly / shaky / nervous wavy-edge balloon */}
          <path
            d="M 14 10 Q 19 4.5 25 7.5 Q 31 3.5 37 7.5 Q 43 4 49 9 Q 56 12 53.5 18 Q 56 24.5 49 26.5 Q 43 30.5 37 27.5 Q 31 31 24.5 27.5 C 21.5 31.2 18 33.8 14 34.8 C 16 32.2 17 29.8 17 27 Q 9.5 25.5 11 19 Q 8 13.5 14 10 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path
            d="M 21 17.5 Q 24.5 14.5 28 17.5 T 35 17.5 T 42.5 17.5"
            fill="none"
            stroke="#a1a1aa"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    case "shout":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Dynamic multi-point comic starburst burst with razor spikes */}
          <polygon
            points="32,3 36.4,9.8 44.6,4.8 45,12 55.6,10.2 50.4,17.4 58.2,21.5 49.4,24.4 53.6,32.6 43.4,28.5 39.8,35.2 33.4,29.2 25.4,35.5 24,28.4 13.4,32 17.6,24.4 6.8,21.8 15,17 10.4,9.5 20.6,12 22.2,4.6 28.6,10"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.85"
            strokeLinejoin="miter"
            strokeMiterlimit="3"
          />
          {/* Crisp graphic exclamation cue */}
          <line
            x1="32"
            y1="14.2"
            x2="32"
            y2="20.2"
            stroke="#18181b"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="32" cy="24" r="1.35" fill="#18181b" />
        </svg>
      );

    case "burst":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Dense radial flash / eureka burst with alternating major and minor spikes */}
          <polygon
            points="32,2.5 35,9.8 40.5,4.2 40.6,11.2 48.8,5.8 45.6,13.2 55.5,10 49.2,16.6 58.5,19 49.5,21.8 56.5,27.5 46,25.4 49.5,33 41,28 40.5,35.4 34.6,29.2 31.5,35.8 27.8,29.2 21.8,35 22.2,28 13.8,32.6 17.6,25.4 7.5,27.4 14.5,21.8 5.5,19 14.8,16.6 8.5,10 18.4,13.2 15.2,5.8 23.4,11.2 23.5,4.2 29,9.8"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.65"
            strokeLinejoin="miter"
            strokeMiterlimit="3"
          />
          <circle cx="32" cy="19" r="3.4" fill="#fde047" stroke="#18181b" strokeWidth="1.3" />
        </svg>
      );

    case "double-border":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Double-outlined emphasis oval speech balloon */}
          <path
            d="M 32 4 C 47 4 56 8.8 56 16.8 C 56 24.8 47 29.2 32 29.2 C 28.4 29.2 25.2 28.9 22.5 28.2 C 20 31.8 16.4 34.2 12.5 35 C 15 32.4 16.1 29.5 15.9 26.6 C 11.2 24.5 8.5 21 8.5 16.8 C 8.5 8.8 17 4 32 4 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.95"
            strokeLinejoin="round"
          />
          <ellipse
            cx="32.2"
            cy="16.6"
            rx="19.2"
            ry="9"
            fill="none"
            stroke="#18181b"
            strokeWidth="1.25"
          />
          <line
            x1="22.5"
            y1="16.6"
            x2="42"
            y2="16.6"
            stroke="#a1a1aa"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );

    case "focus-lines":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Soft radial emphasis / focus frame with inward speed rays */}
          <g stroke="#18181b" strokeWidth="1.45" strokeLinecap="round">
            <line x1="32" y1="2.5" x2="32" y2="8" />
            <line x1="45" y1="3.5" x2="42" y2="9" />
            <line x1="55.5" y1="8.5" x2="49.5" y2="12.5" />
            <line x1="59.5" y1="19" x2="52" y2="19" />
            <line x1="55.5" y1="29.5" x2="49.5" y2="25.5" />
            <line x1="45" y1="34.5" x2="42" y2="29" />
            <line x1="32" y1="35.5" x2="32" y2="30" />
            <line x1="19" y1="34.5" x2="22" y2="29" />
            <line x1="8.5" y1="29.5" x2="14.5" y2="25.5" />
            <line x1="4.5" y1="19" x2="12" y2="19" />
            <line x1="8.5" y1="8.5" x2="14.5" y2="12.5" />
            <line x1="19" y1="3.5" x2="22" y2="9" />
          </g>
          <ellipse
            cx="32"
            cy="19"
            rx="17.5"
            ry="10.2"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.7"
          />
          <line
            x1="23"
            y1="19"
            x2="41"
            y2="19"
            stroke="#a1a1aa"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );

    case "caption":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Crisp rectangular narrator caption box with warm accent tint */}
          <rect
            x="8"
            y="7"
            width="48"
            height="24"
            rx="1.6"
            fill="#fef9c3"
            stroke="#18181b"
            strokeWidth="1.95"
          />
          <rect
            x="9"
            y="8"
            width="46"
            height="3.5"
            fill="#fde047"
            opacity="0.7"
          />
          <line
            x1="15"
            y1="17.5"
            x2="46"
            y2="17.5"
            stroke="#3f3f46"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <line
            x1="15"
            y1="23.5"
            x2="36"
            y2="23.5"
            stroke="#71717a"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );

    case "narration":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Chamfered / corner-notched storybook narration plaque */}
          <path
            d="M 14 6 L 50 6 L 56 12 L 56 26 L 50 32 L 14 32 L 8 26 L 8 12 Z"
            fill="#f4f4f5"
            stroke="#18181b"
            strokeWidth="1.95"
            strokeLinejoin="round"
          />
          <path
            d="M 16 9.5 L 48 9.5 L 52.2 13.7 L 52.2 24.3 L 48 28.5 L 16 28.5 L 11.8 24.3 L 11.8 13.7 Z"
            fill="#ffffff"
            stroke="#a1a1aa"
            strokeWidth="0.95"
            strokeLinejoin="round"
          />
          <line
            x1="20"
            y1="16.5"
            x2="44"
            y2="16.5"
            stroke="#52525b"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <line
            x1="24"
            y1="22"
            x2="40"
            y2="22"
            stroke="#a1a1aa"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );

    case "ribbon":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Classic swallowtail comic banner / ribbon scroll */}
          <path
            d="M 6 9.5 H 58 L 52.5 19 L 58 28.5 H 6 L 11.5 19 Z"
            fill="#fef9c3"
            stroke="#18181b"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <line
            x1="16"
            y1="12"
            x2="16"
            y2="26"
            stroke="#71717a"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <line
            x1="48"
            y1="12"
            x2="48"
            y2="26"
            stroke="#71717a"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <line
            x1="22"
            y1="19"
            x2="42"
            y2="19"
            stroke="#3f3f46"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "sticky-note":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Folded-corner classroom sticky note */}
          <path
            d="M 14 5 H 50 V 25 L 42 33 H 14 Z"
            fill="#fef08a"
            stroke="#18181b"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path
            d="M 42 33 V 25 H 50 Z"
            fill="#fde047"
            stroke="#18181b"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
          <line
            x1="20"
            y1="13.5"
            x2="43"
            y2="13.5"
            stroke="#52525b"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <line
            x1="20"
            y1="19.5"
            x2="37"
            y2="19.5"
            stroke="#71717a"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    case "sfx":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Radiating kinetic speed rays */}
          <line
            x1="6"
            y1="7"
            x2="13"
            y2="11"
            stroke="#18181b"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <line
            x1="58"
            y1="6.5"
            x2="51"
            y2="11"
            stroke="#18181b"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <line
            x1="5.5"
            y1="30.5"
            x2="13"
            y2="27"
            stroke="#18181b"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <line
            x1="58.5"
            y1="31"
            x2="51.5"
            y2="27.5"
            stroke="#18181b"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          {/* Bold angled comic impact starburst */}
          <g transform="rotate(-7 32 19)">
            <polygon
              points="32,4.5 36.8,12.2 46.8,7.5 44.2,16 54.5,19.2 44.5,23.2 47.6,31.2 37.2,26.8 32,34.2 26.8,26.8 16.4,31.2 19.5,23.2 9.5,19.2 19.8,16 17.2,7.5 27.2,12.2"
              fill="#fde68a"
              stroke="#18181b"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            {/* High-impact graphic lightning flash */}
            <polygon
              points="34.2,11.5 27.2,19.8 31.8,19.8 29.8,26.8 37,18.2 32.3,18.2"
              fill="#dc2626"
              stroke="#18181b"
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      );

    case "blank-fill":
      return (
        <svg
          viewBox="0 0 64 38"
          className={artClassName}
          aria-hidden="true"
        >
          {/* Rounded dashed student write-in box with ruled answer lines */}
          <rect
            x="8"
            y="6"
            width="48"
            height="26"
            rx="6"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.8"
            strokeDasharray="4.2 2.4"
            strokeLinecap="round"
          />
          <line
            x1="15"
            y1="16.5"
            x2="49"
            y2="16.5"
            stroke="#a1a1aa"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <line
            x1="15"
            y1="24"
            x2="41"
            y2="24"
            stroke="#a1a1aa"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          {/* Subtle active writing cursor / pen nib cue */}
          <path
            d="M 44.5 24 L 47.8 20.7 L 49.4 22.3 L 46.1 25.6 L 44.2 25.9 Z"
            fill="#18181b"
          />
        </svg>
      );
  }
}

export interface BubbleTypePickerProps {
  value: BubbleVariant;
  onChange: (variant: BubbleVariant) => void;
  labels: Record<BubbleVariant, string>;
  disabled?: boolean;
  /** Column layout: 4-column compact visual gallery (default) or 2-column gallery. */
  columns?: 2 | 4;
  ariaLabel?: string;
  className?: string;
}

export const BubbleTypePicker: React.FC<BubbleTypePickerProps> = ({
  value,
  onChange,
  labels,
  disabled,
  columns = 4,
  ariaLabel,
  className,
}) => {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const setButtonRef = useCallback(
    (index: number) => (node: HTMLButtonElement | null) => {
      buttonRefs.current[index] = node;
    },
    [],
  );

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={[
        styles.bubbleGrid,
        columns === 4 ? styles.bubbleGridCompact : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {BUBBLE_VARIANT_ORDER.map((variant, index) => {
        const selected = value === variant;
        const label = labels[variant];
        return (
          <button
            key={variant}
            ref={setButtonRef(index)}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            tabIndex={disabled ? -1 : selected ? 0 : -1}
            disabled={disabled}
            data-tooltip={label}
            data-tooltip-placement="top"
            className={[
              styles.visualTile,
              selected ? styles.visualTileSelected : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(variant)}
            onKeyDown={(e) =>
              handleRadiogroupKeyDown(
                e,
                BUBBLE_VARIANT_ORDER,
                index,
                columns,
                disabled,
                onChange,
                buttonRefs,
              )
            }
          >
            {renderBubbleSilhouette(variant)}
            <span className={styles.tileLabel}>{label}</span>
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// 2. TailStylePicker — 3 Visual SVG Silhouette Tiles
// ============================================================================

const TAIL_STYLE_ORDER: readonly BubbleTailStyle[] = [
  "curved",
  "straight",
  "thought",
];

function renderTailSilhouette(style: BubbleTailStyle): React.ReactNode {
  switch (style) {
    case "curved":
      return (
        <svg viewBox="0 0 48 30" className={styles.tailArt} aria-hidden="true">
          {/* Smooth speech bubble bottom rim flowing into a graceful curved comic tail */}
          <path
            d="M 6 5 C 6 11.5 11.5 14 19 14 C 19.3 18.2 17.5 22.4 12.5 26 C 19.6 24.4 25.5 20 27.6 14 L 33 14 C 39.2 14 42 11 42 5"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "straight":
      return (
        <svg viewBox="0 0 48 30" className={styles.tailArt} aria-hidden="true">
          {/* Smooth speech bubble bottom rim with crisp straight triangular pointer */}
          <path
            d="M 6 5 C 6 11.5 11.5 14 18.5 14 L 13 26.2 L 28.5 14 L 33 14 C 39.2 14 42 11 42 5"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "thought":
      return (
        <svg viewBox="0 0 48 30" className={styles.tailArt} aria-hidden="true">
          {/* Gentle scalloped cloud underside + descending thought circles */}
          <path
            d="M 7 6.5 Q 11.5 13 18 10.5 Q 24 14.5 30 10.5 Q 36.5 13 41 6.5"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="23.5"
            cy="17.2"
            r="2.7"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.8"
          />
          <circle
            cx="18.2"
            cy="22.3"
            r="2"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.7"
          />
          <circle
            cx="13.6"
            cy="26"
            r="1.35"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.5"
          />
        </svg>
      );
  }
}

export interface TailStylePickerProps {
  value: BubbleTailStyle;
  onChange: (style: BubbleTailStyle) => void;
  labels: Record<BubbleTailStyle, string>;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const TailStylePicker: React.FC<TailStylePickerProps> = ({
  value,
  onChange,
  labels,
  disabled,
  ariaLabel,
  className,
}) => {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const setButtonRef = useCallback(
    (index: number) => (node: HTMLButtonElement | null) => {
      buttonRefs.current[index] = node;
    },
    [],
  );

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={[styles.tileGrid3, className ?? ""].filter(Boolean).join(" ")}
    >
      {TAIL_STYLE_ORDER.map((tailStyle, index) => {
        const selected = value === tailStyle;
        const label = labels[tailStyle];
        return (
          <button
            key={tailStyle}
            ref={setButtonRef(index)}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            tabIndex={disabled ? -1 : selected ? 0 : -1}
            disabled={disabled}
            data-tooltip={label}
            data-tooltip-placement="top"
            className={[
              styles.compactTile,
              selected ? styles.compactTileSelected : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(tailStyle)}
            onKeyDown={(e) =>
              handleRadiogroupKeyDown(
                e,
                TAIL_STYLE_ORDER,
                index,
                3,
                disabled,
                onChange,
                buttonRefs,
              )
            }
          >
            {renderTailSilhouette(tailStyle)}
            <span className={styles.tileLabel}>{label}</span>
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// 3. BorderStylePicker — 3 Visual SVG Frame Preview Tiles
// ============================================================================

const BORDER_STYLE_ORDER: readonly PanelBorderStyle[] = [
  "clean",
  "rough",
  "none",
];

function renderBorderSilhouette(style: PanelBorderStyle): React.ReactNode {
  switch (style) {
    case "clean":
      return (
        <svg
          viewBox="0 0 48 32"
          className={styles.borderArt}
          aria-hidden="true"
        >
          {/* Crisp solid vector ink comic panel frame */}
          <rect
            x="6.5"
            y="4.5"
            width="35"
            height="23"
            rx="0.5"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="2.1"
          />
          {/* Subtle inner comic horizon cue */}
          <path
            d="M 8 26 L 17.5 17.5 L 25.5 23 L 32 15.5 L 40 26 Z"
            fill="#f4f4f5"
          />
          <circle cx="15" cy="11.5" r="2.2" fill="#e4e4e7" />
        </svg>
      );

    case "rough":
      return (
        <svg
          viewBox="0 0 48 32"
          className={styles.borderArt}
          aria-hidden="true"
        >
          {/* Organic hand-drawn paper surface */}
          <path
            d="M 6.8 5.2 Q 24 3.7 41.2 5.1 Q 42.3 16 41.1 27.1 Q 24 28.4 6.9 27.2 Q 5.7 16 6.8 5.2 Z"
            fill="#ffffff"
          />
          <path
            d="M 8.5 26 L 17.5 17.8 L 25.5 23 L 32 15.8 L 39.5 26 Z"
            fill="#f4f4f5"
          />
          <circle cx="15" cy="11.5" r="2.2" fill="#e4e4e7" />
          {/* Primary organic wobbly ink stroke with slight corner overshoot */}
          <path
            d="M 5.6 5.4 C 15 4.1 31 5.6 42.2 4.7 M 41.2 3.8 C 42.2 13 40.7 20.5 41.5 28.2 M 42.4 27.2 C 31.5 28.3 16.5 26.8 5.8 27.6 M 6.8 28.4 C 5.8 19.5 7.4 12.2 6.5 4"
            fill="none"
            stroke="#18181b"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          {/* Delicate secondary double-ink sketch pass */}
          <path
            d="M 7.3 4.5 C 18.5 5.4 33 4.3 40.9 5.5 C 41.6 14.5 41.8 21.5 40.7 26.8 C 29.5 27.4 15 28 7.4 26.7 C 6.6 18.5 6.4 11 7.3 4.5 Z"
            fill="none"
            stroke="#18181b"
            strokeWidth="0.95"
            opacity="0.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case "none":
      return (
        <svg
          viewBox="0 0 48 32"
          className={styles.borderArt}
          aria-hidden="true"
        >
          {/* Borderless artwork surface with whisper-light perimeter */}
          <rect
            x="7"
            y="5"
            width="34"
            height="22"
            rx="1.5"
            fill="#ffffff"
            stroke="#d4d4d8"
            strokeWidth="0.9"
            strokeDasharray="2 2.5"
          />
          <path
            d="M 8.5 26 L 17.5 17.5 L 25.5 23 L 32 15.5 L 39.5 26 Z"
            fill="#f4f4f5"
          />
          <circle cx="15" cy="11.5" r="2.2" fill="#e4e4e7" />
          {/* Subtle corner crop marks indicating borderless bleed/art */}
          <path
            d="M 6.5 10 L 6.5 4.5 L 12 4.5 M 36 4.5 L 41.5 4.5 L 41.5 10 M 41.5 22 L 41.5 27.5 L 36 27.5 M 12 27.5 L 6.5 27.5 L 6.5 22"
            fill="none"
            stroke="#71717a"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export interface BorderStylePickerProps {
  value: PanelBorderStyle;
  onChange: (style: PanelBorderStyle) => void;
  labels: Record<PanelBorderStyle, string>;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const BorderStylePicker: React.FC<BorderStylePickerProps> = ({
  value,
  onChange,
  labels,
  disabled,
  ariaLabel,
  className,
}) => {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const setButtonRef = useCallback(
    (index: number) => (node: HTMLButtonElement | null) => {
      buttonRefs.current[index] = node;
    },
    [],
  );

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={[styles.tileGrid3, className ?? ""].filter(Boolean).join(" ")}
    >
      {BORDER_STYLE_ORDER.map((borderStyle, index) => {
        const selected = value === borderStyle;
        const label = labels[borderStyle];
        return (
          <button
            key={borderStyle}
            ref={setButtonRef(index)}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            tabIndex={disabled ? -1 : selected ? 0 : -1}
            disabled={disabled}
            data-tooltip={label}
            data-tooltip-placement="top"
            className={[
              styles.compactTile,
              selected ? styles.compactTileSelected : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(borderStyle)}
            onKeyDown={(e) =>
              handleRadiogroupKeyDown(
                e,
                BORDER_STYLE_ORDER,
                index,
                3,
                disabled,
                onChange,
                buttonRefs,
              )
            }
          >
            {renderBorderSilhouette(borderStyle)}
            <span className={styles.tileLabel}>{label}</span>
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// 4. InkStylePicker — Coloring Line Art vs 45° Ben-Day Halftone Dots
// ============================================================================

const INK_STYLE_ORDER: readonly ColoringFilterStyle[] = [
  "coloring",
  "comic-halftone",
];

export interface InkStylePickerProps {
  value: ColoringFilterStyle;
  onChange: (style: ColoringFilterStyle) => void;
  labels: { coloring: string; halftone: string };
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const InkStylePicker: React.FC<InkStylePickerProps> = ({
  value,
  onChange,
  labels,
  disabled,
  ariaLabel,
  className,
}) => {
  const uid = useId();
  const halftonePatternId = `fumetto-benday-${uid}`;
  const clipColoringId = `fumetto-ink-clip-c-${uid}`;
  const clipHalftoneId = `fumetto-ink-clip-h-${uid}`;
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const setButtonRef = useCallback(
    (index: number) => (node: HTMLButtonElement | null) => {
      buttonRefs.current[index] = node;
    },
    [],
  );

  const labelFor = (style: ColoringFilterStyle): string =>
    style === "coloring" ? labels.coloring : labels.halftone;

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={[styles.tileGrid2, className ?? ""].filter(Boolean).join(" ")}
    >
      {INK_STYLE_ORDER.map((inkStyle, index) => {
        const selected = value === inkStyle;
        const label = labelFor(inkStyle);
        const isHalftone = inkStyle === "comic-halftone";
        const clipId = isHalftone ? clipHalftoneId : clipColoringId;

        return (
          <button
            key={inkStyle}
            ref={setButtonRef(index)}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            tabIndex={disabled ? -1 : selected ? 0 : -1}
            disabled={disabled}
            data-tooltip={label}
            data-tooltip-placement="top"
            className={[
              styles.inkStyleCard,
              selected ? styles.inkStyleCardSelected : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(inkStyle)}
            onKeyDown={(e) =>
              handleRadiogroupKeyDown(
                e,
                INK_STYLE_ORDER,
                index,
                2,
                disabled,
                onChange,
                buttonRefs,
              )
            }
          >
            <svg
              viewBox="0 0 84 44"
              className={styles.inkStyleArt}
              aria-hidden="true"
            >
              <defs>
                <clipPath id={clipId}>
                  <rect x="3" y="3" width="78" height="38" rx="3" />
                </clipPath>
                {isHalftone && (
                  <pattern
                    id={halftonePatternId}
                    width="4"
                    height="4"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <circle cx="2" cy="2" r="1.05" fill="#18181b" />
                  </pattern>
                )}
              </defs>

              {/* Pure white printable comic paper */}
              <rect x="3" y="3" width="78" height="38" rx="3" fill="#ffffff" />

              <g clipPath={`url(#${clipId})`}>
                {/* Optional 45° Ben-Day shadow dot screen in sky band & mountain shadow facets */}
                {isHalftone && (
                  <>
                    <rect
                      x="3"
                      y="3"
                      width="78"
                      height="11"
                      fill={`url(#${halftonePatternId})`}
                      opacity="0.32"
                    />
                    <polygon
                      points="28,16 42,33 34,39 22,39 28,24"
                      fill={`url(#${halftonePatternId})`}
                      opacity="0.72"
                    />
                    <polygon
                      points="57,12 81,39 59,39 54,24"
                      fill={`url(#${halftonePatternId})`}
                      opacity="0.78"
                    />
                  </>
                )}

                {/* Crisp black Franco-Belgian sun circle */}
                <circle
                  cx="20"
                  cy="14"
                  r="4.8"
                  fill="#ffffff"
                  stroke="#18181b"
                  strokeWidth="1.7"
                />

                {/* Back mountain peak */}
                <path
                  d="M 38 35 L 57 12 L 81 38"
                  fill={isHalftone ? "none" : "#ffffff"}
                  stroke="#18181b"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />

                {/* Front mountain peak */}
                <path
                  d="M 4 38 L 28 16 L 47 36"
                  fill={isHalftone ? "none" : "#ffffff"}
                  stroke="#18181b"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />

                {/* Crisp shadow ridge crease on halftone version */}
                {isHalftone && (
                  <>
                    <path
                      d="M 28 16 L 26.5 24 L 31 31"
                      fill="none"
                      stroke="#18181b"
                      strokeWidth="1.15"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 57 12 L 54.5 23 L 58.5 34"
                      fill="none"
                      stroke="#18181b"
                      strokeWidth="1.15"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {/* Rolling foreground ground line */}
                <path
                  d="M 3 36 Q 28 31 50 36 T 81 35 L 81 42 L 3 42 Z"
                  fill="#ffffff"
                  stroke="#18181b"
                  strokeWidth="1.65"
                  strokeLinejoin="round"
                />
              </g>

              {/* Outer comic panel ink border */}
              <rect
                x="3"
                y="3"
                width="78"
                height="38"
                rx="3"
                fill="none"
                stroke="#18181b"
                strokeWidth="1.8"
              />
            </svg>
            <span className={styles.tileLabel}>{label}</span>
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// 5. PanelSplitActions — Segmented Visual Panel-Split Diagram Bar
// ============================================================================

export interface PanelSplitActionLabels {
  splitH: string;
  splitV: string;
  splitDiag: string;
  merge?: string;
  delete?: string;
}

export interface PanelSplitActionsProps {
  onSplitH: () => void;
  onSplitV: () => void;
  onSplitDiag: () => void;
  onMerge?: () => void;
  canMerge?: boolean;
  onDelete?: () => void;
  canDelete?: boolean;
  labels: PanelSplitActionLabels;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const PanelSplitActions: React.FC<PanelSplitActionsProps> = ({
  onSplitH,
  onSplitV,
  onSplitDiag,
  onMerge,
  canMerge = false,
  onDelete,
  canDelete = false,
  labels,
  disabled,
  ariaLabel,
  className,
}) => {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={[styles.actionBarRow, className ?? ""]
        .filter(Boolean)
        .join(" ")}
    >
      <div className={styles.segmentedGroup}>
        {/* Horizontal split: top & bottom comic panels */}
        <button
          type="button"
          className={styles.segmentedActionBtn}
          disabled={disabled}
          aria-label={labels.splitH}
          data-tooltip={labels.splitH}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSplitH}
        >
          <svg
            viewBox="0 0 20 20"
            className={styles.splitIconSvg}
            aria-hidden="true"
          >
            <rect
              x="2.75"
              y="2.75"
              width="14.5"
              height="5.75"
              rx="1.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <rect
              x="2.75"
              y="11.5"
              width="14.5"
              height="5.75"
              rx="1.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <line
              x1="4.5"
              y1="10"
              x2="15.5"
              y2="10"
              stroke="currentColor"
              strokeWidth="1.15"
              strokeDasharray="2 1.8"
              strokeLinecap="round"
              opacity="0.65"
            />
          </svg>
        </button>

        {/* Vertical split: left & right comic panels */}
        <button
          type="button"
          className={styles.segmentedActionBtn}
          disabled={disabled}
          aria-label={labels.splitV}
          data-tooltip={labels.splitV}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSplitV}
        >
          <svg
            viewBox="0 0 20 20"
            className={styles.splitIconSvg}
            aria-hidden="true"
          >
            <rect
              x="2.75"
              y="2.75"
              width="5.75"
              height="14.5"
              rx="1.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <rect
              x="11.5"
              y="2.75"
              width="5.75"
              height="14.5"
              rx="1.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <line
              x1="10"
              y1="4.5"
              x2="10"
              y2="15.5"
              stroke="currentColor"
              strokeWidth="1.15"
              strokeDasharray="2 1.8"
              strokeLinecap="round"
              opacity="0.65"
            />
          </svg>
        </button>

        {/* Diagonal slanted comic panel split */}
        <button
          type="button"
          className={styles.segmentedActionBtn}
          disabled={disabled}
          aria-label={labels.splitDiag}
          data-tooltip={labels.splitDiag}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSplitDiag}
        >
          <svg
            viewBox="0 0 20 20"
            className={styles.splitIconSvg}
            aria-hidden="true"
          >
            <path
              d="M 3.2 2.75 L 11.1 2.75 L 6.9 17.25 L 3.2 17.25 Q 2.75 17.25 2.75 16.8 L 2.75 3.2 Q 2.75 2.75 3.2 2.75 Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d="M 13.7 2.75 L 16.8 2.75 Q 17.25 2.75 17.25 3.2 L 17.25 16.8 Q 17.25 17.25 16.8 17.25 L 9.5 17.25 Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {/* Merge adjacent panels */}
        {onMerge && (
          <button
            type="button"
            className={styles.segmentedActionBtn}
            disabled={disabled || !canMerge}
            aria-label={labels.merge}
            data-tooltip={labels.merge}
            data-tooltip-placement="top"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onMerge}
          >
            <svg
              viewBox="0 0 20 20"
              className={styles.splitIconSvg}
              aria-hidden="true"
            >
              <rect
                x="2.75"
                y="2.75"
                width="14.5"
                height="14.5"
                rx="1.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <line
                x1="10"
                y1="5.2"
                x2="10"
                y2="14.8"
                stroke="currentColor"
                strokeWidth="1.15"
                strokeDasharray="1.8 1.8"
                strokeLinecap="round"
                opacity="0.45"
              />
              {/* Left & right inward merge chevrons */}
              <path
                d="M 5.6 8.2 L 7.6 10 L 5.6 11.8 M 14.4 8.2 L 12.4 10 L 14.4 11.8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </div>

      {/* Delete panel — isolated minimal danger action */}
      {onDelete && (
        <button
          type="button"
          className={styles.dangerIconBtn}
          disabled={disabled || !canDelete}
          aria-label={labels.delete}
          data-tooltip={labels.delete}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onDelete}
        >
          <svg
            viewBox="0 0 18 18"
            className={styles.actionIconSvg}
            aria-hidden="true"
          >
            <path
              d="M 3.25 5 L 14.75 5 M 7 5 L 7.5 3.25 L 10.5 3.25 L 11 5 M 4.75 5 L 5.4 14.1 C 5.45 14.75 6 15.25 6.65 15.25 L 11.35 15.25 C 12 15.25 12.55 14.75 12.6 14.1 L 13.25 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <line
              x1="7.5"
              y1="7.8"
              x2="7.7"
              y2="12.5"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
            <line
              x1="10.5"
              y1="7.8"
              x2="10.3"
              y2="12.5"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
};

// ============================================================================
// 6. ArrangeBar — Fika ButtonGroup (Z-Order + Duplicate) + Minimal Danger
// ============================================================================

export interface ArrangeBarLabels {
  bringForward: string;
  sendBackward: string;
  duplicate: string;
  delete: string;
}

export interface ArrangeBarProps {
  onBringForward: () => void;
  onSendBackward: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  labels: ArrangeBarLabels;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const ArrangeBar: React.FC<ArrangeBarProps> = ({
  onBringForward,
  onSendBackward,
  onDuplicate,
  onDelete,
  labels,
  disabled,
  ariaLabel,
  className,
}) => {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={[styles.actionBarRow, className ?? ""]
        .filter(Boolean)
        .join(" ")}
    >
      <div className={styles.segmentedGroup}>
        {/* Bring Forward */}
        <button
          type="button"
          className={styles.segmentedActionBtn}
          disabled={disabled}
          aria-label={labels.bringForward}
          data-tooltip={labels.bringForward}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onBringForward}
        >
          <svg
            viewBox="0 0 18 18"
            className={styles.actionIconSvg}
            aria-hidden="true"
          >
            {/* Back layer (receded) */}
            <path
              d="M 10.5 7.5 L 14 7.5 C 14.55 7.5 15 7.95 15 8.5 L 15 14 C 15 14.55 14.55 15 14 15 L 8.5 15 C 7.95 15 7.5 14.55 7.5 14 L 7.5 10.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.5"
            />
            {/* Front elevated layer */}
            <rect
              x="3"
              y="3"
              width="7.5"
              height="7.5"
              rx="1.3"
              fill="currentColor"
              fillOpacity="0.14"
              stroke="currentColor"
              strokeWidth="1.45"
            />
            {/* Upward arrow cue */}
            <path
              d="M 13.75 5.6 L 13.75 2.75 M 12.1 4.2 L 13.75 2.55 L 15.4 4.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {/* Send Backward */}
        <button
          type="button"
          className={styles.segmentedActionBtn}
          disabled={disabled}
          aria-label={labels.sendBackward}
          data-tooltip={labels.sendBackward}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSendBackward}
        >
          <svg
            viewBox="0 0 18 18"
            className={styles.actionIconSvg}
            aria-hidden="true"
          >
            {/* Upper layer outline */}
            <path
              d="M 7.5 10.5 L 4 10.5 C 3.45 10.5 3 10.05 3 9.5 L 3 4 C 3 3.45 3.45 3 4 3 L 9.5 3 C 10.05 3 10.5 3.45 10.5 4 L 10.5 7.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.5"
            />
            {/* Back layer target */}
            <rect
              x="7.5"
              y="7.5"
              width="7.5"
              height="7.5"
              rx="1.3"
              fill="currentColor"
              fillOpacity="0.14"
              stroke="currentColor"
              strokeWidth="1.45"
            />
            {/* Downward arrow cue */}
            <path
              d="M 4.25 12.4 L 4.25 15.25 M 2.6 13.8 L 4.25 15.45 L 5.9 13.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {/* Duplicate */}
        <button
          type="button"
          className={styles.segmentedActionBtn}
          disabled={disabled}
          aria-label={labels.duplicate}
          data-tooltip={labels.duplicate}
          data-tooltip-placement="top"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onDuplicate}
        >
          <svg
            viewBox="0 0 18 18"
            className={styles.actionIconSvg}
            aria-hidden="true"
          >
            <path
              d="M 6.5 12.25 L 4.25 12.25 C 3.56 12.25 3 11.69 3 11 L 3 4.25 C 3 3.56 3.56 3 4.25 3 L 11 3 C 11.69 3 12.25 3.56 12.25 4.25 L 12.25 6.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.6"
            />
            <rect
              x="6.25"
              y="6.25"
              width="8.75"
              height="8.75"
              rx="1.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.45"
            />
            <path
              d="M 10.625 8.8 V 12.45 M 8.8 10.625 H 12.45"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      {/* Minimal danger action */}
      <button
        type="button"
        className={styles.dangerIconBtn}
        disabled={disabled}
        aria-label={labels.delete}
        data-tooltip={labels.delete}
        data-tooltip-placement="top"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onDelete}
      >
        <svg
          viewBox="0 0 18 18"
          className={styles.actionIconSvg}
          aria-hidden="true"
        >
          <path
            d="M 3.25 5 L 14.75 5 M 7 5 L 7.5 3.25 L 10.5 3.25 L 11 5 M 4.75 5 L 5.4 14.1 C 5.45 14.75 6 15.25 6.65 15.25 L 11.35 15.25 C 12 15.25 12.55 14.75 12.6 14.1 L 13.25 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="7.5"
            y1="7.8"
            x2="7.7"
            y2="12.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <line
            x1="10.5"
            y1="7.8"
            x2="10.3"
            y2="12.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
};

// ============================================================================
// 7. PageFormatIcon — Crisp 16x16 Exact-Proportion Frame Icon for InkSelect
// ============================================================================

interface FormatFrameGeom {
  x: number;
  y: number;
  width: number;
  height: number;
  divider: "portrait" | "landscape" | "strip-3" | "grid-4";
}

/**
 * Exact visual proportions matching `PAGE_FORMATS` in `src/model/pageFormats.ts`:
 * - a4-portrait: 794/1123 (0.707)
 * - a4-landscape: 1123/794 (1.414)
 * - letter-portrait: 816/1056 (0.773)
 * - classroom-16x9: 1280/720 (1.778)
 * - classroom-4x3: 1024/768 (1.333)
 * - square-strip: 1000/1000 (1.000)
 */
const PAGE_FORMAT_GEOM: Readonly<Record<PageFormatId, FormatFrameGeom>> = {
  "a4-portrait": {
    x: 3.6,
    y: 1.75,
    width: 8.8,
    height: 12.5,
    divider: "portrait",
  },
  "a4-landscape": {
    x: 1.75,
    y: 3.6,
    width: 12.5,
    height: 8.8,
    divider: "landscape",
  },
  "letter-portrait": {
    x: 3.25,
    y: 1.9,
    width: 9.5,
    height: 12.2,
    divider: "portrait",
  },
  "classroom-16x9": {
    x: 1.4,
    y: 4.3,
    width: 13.2,
    height: 7.4,
    divider: "strip-3",
  },
  "classroom-4x3": {
    x: 1.9,
    y: 3.4,
    width: 12.2,
    height: 9.2,
    divider: "landscape",
  },
  "square-strip": {
    x: 2.5,
    y: 2.5,
    width: 11,
    height: 11,
    divider: "grid-4",
  },
};

export interface PageFormatIconProps {
  formatId: PageFormatId;
  size?: number;
  className?: string;
}

export const PageFormatIcon: React.FC<PageFormatIconProps> = ({
  formatId,
  size = 16,
  className,
}) => {
  const geom = PAGE_FORMAT_GEOM[formatId] ?? PAGE_FORMAT_GEOM["a4-portrait"];
  const cx = geom.x + geom.width / 2;
  const cy = geom.y + geom.height / 2;
  const thirdW = geom.width / 3;

  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={[styles.pageFormatIcon, className ?? ""]
        .filter(Boolean)
        .join(" ")}
      aria-hidden="true"
    >
      <rect
        x={geom.x}
        y={geom.y}
        width={geom.width}
        height={geom.height}
        rx="1.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      {geom.divider === "portrait" && (
        <line
          x1={geom.x + 1.5}
          y1={cy}
          x2={geom.x + geom.width - 1.5}
          y2={cy}
          stroke="currentColor"
          strokeWidth="0.9"
          opacity="0.38"
        />
      )}
      {geom.divider === "landscape" && (
        <line
          x1={cx}
          y1={geom.y + 1.5}
          x2={cx}
          y2={geom.y + geom.height - 1.5}
          stroke="currentColor"
          strokeWidth="0.9"
          opacity="0.38"
        />
      )}
      {geom.divider === "strip-3" && (
        <>
          <line
            x1={geom.x + thirdW}
            y1={geom.y + 1.4}
            x2={geom.x + thirdW}
            y2={geom.y + geom.height - 1.4}
            stroke="currentColor"
            strokeWidth="0.85"
            opacity="0.38"
          />
          <line
            x1={geom.x + thirdW * 2}
            y1={geom.y + 1.4}
            x2={geom.x + thirdW * 2}
            y2={geom.y + geom.height - 1.4}
            stroke="currentColor"
            strokeWidth="0.85"
            opacity="0.38"
          />
        </>
      )}
      {geom.divider === "grid-4" && (
        <>
          <line
            x1={geom.x + 1.5}
            y1={cy}
            x2={geom.x + geom.width - 1.5}
            y2={cy}
            stroke="currentColor"
            strokeWidth="0.85"
            opacity="0.38"
          />
          <line
            x1={cx}
            y1={geom.y + 1.5}
            x2={cx}
            y2={geom.y + geom.height - 1.5}
            stroke="currentColor"
            strokeWidth="0.85"
            opacity="0.38"
          />
        </>
      )}
    </svg>
  );
};
