import type React from "react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { InkScrollArea } from "@/components/ui/InkScrollArea";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import type { BubbleVariant, FumettoLocale } from "@/types/comic";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import styles from "./BubblePoolPopover.module.scss";
import { renderBubbleSilhouette } from "./pickers/ComicVisualPickers";

export interface BubblePoolPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  activeVariant?: BubbleVariant | null;
  locale?: FumettoLocale;
  disabled?: boolean;
  onSelectVariant: (variant: BubbleVariant) => void;
  onClose: () => void;
  className?: string;
}

const DIALOGUE_VARIANTS: readonly BubbleVariant[] = [
  "speech",
  "round-rect",
  "thought",
  "whisper",
  "radio",
  "wavy",
];

const EMPHASIS_VARIANTS: readonly BubbleVariant[] = [
  "shout",
  "burst",
  "double-border",
  "focus-lines",
  "sfx",
];

const CAPTIONS_TEACHING_VARIANTS: readonly BubbleVariant[] = [
  "caption",
  "narration",
  "ribbon",
  "sticky-note",
  "blank-fill",
];

const ALL_VARIANTS: readonly BubbleVariant[] = [
  ...DIALOGUE_VARIANTS,
  ...EMPHASIS_VARIANTS,
  ...CAPTIONS_TEACHING_VARIANTS,
];

const GRID_COLUMNS = 4;
const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;
const POPOVER_WIDTH = 344;
const POPOVER_ESTIMATED_HEIGHT = 420;

interface PopoverPosition {
  top: number;
  left: number;
  placement: "bottom" | "top";
  ready: boolean;
}

function getBubbleVariantLabels(
  LL: ReturnType<typeof getLL>,
): Record<BubbleVariant, string> {
  return {
    speech: LL.bubbles.speech(),
    thought: LL.bubbles.thought(),
    shout: LL.bubbles.shout(),
    whisper: LL.bubbles.whisper(),
    caption: LL.bubbles.caption(),
    narration: LL.bubbles.narration(),
    sfx: LL.bubbles.sfx(),
    "blank-fill": LL.bubbles.blankFill(),
    "round-rect": LL.bubbles.roundRect(),
    radio: LL.bubbles.radio(),
    wavy: LL.bubbles.wavy(),
    burst: LL.bubbles.burst(),
    "double-border": LL.bubbles.doubleBorder(),
    ribbon: LL.bubbles.ribbon(),
    "sticky-note": LL.bubbles.stickyNote(),
    "focus-lines": LL.bubbles.focusLines(),
  };
}

export const BubblePoolPopover: React.FC<BubblePoolPopoverProps> = memo(
  ({
    open,
    anchorEl,
    activeVariant = null,
    locale: localeProp,
    disabled = false,
    onSelectVariant,
    onClose,
    className,
  }) => {
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const LL = useMemo(
      () =>
        !localeProp && i18nCtx?.LL?.bubbles
          ? i18nCtx.LL
          : getLL(effectiveLocale),
      [effectiveLocale, i18nCtx, localeProp],
    );
    const variantLabels = useMemo(() => getBubbleVariantLabels(LL), [LL]);

    const popoverRef = useRef<HTMLDivElement | null>(null);
    const tileRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
    const [position, setPosition] = useState<PopoverPosition>({
      top: 0,
      left: 0,
      placement: "bottom",
      ready: false,
    });

    useLayoutEffect(() => {
      if (!open || typeof document === "undefined") {
        return;
      }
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

      // Center horizontally under the anchor when space permits, clamped to viewport
      const centeredLeft = rect.left + rect.width / 2 - width / 2;
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(centeredLeft, vw - VIEWPORT_MARGIN - width),
      );

      setPosition({
        top,
        left,
        placement,
        ready: true,
      });
    }, [anchorEl]);

    useLayoutEffect(() => {
      if (!open) {
        setPosition((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      if (!portalTarget) return;
      updatePosition();
    }, [open, portalTarget, updatePosition]);

    // Dismiss on outside click or Escape, and keep anchored on resize / external scroll
    useEffect(() => {
      if (!open || typeof document === "undefined") return;

      const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (popoverRef.current?.contains(target)) return;
        if (anchorEl?.contains(target)) return;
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

    const handleSelect = useCallback(
      (variant: BubbleVariant) => {
        if (disabled) return;
        onSelectVariant(variant);
        onClose();
      },
      [disabled, onSelectVariant, onClose],
    );

    const handleTileKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLButtonElement>, flatIndex: number) => {
        const total = ALL_VARIANTS.length;
        let nextIndex: number | null = null;
        switch (event.key) {
          case "ArrowRight":
            nextIndex = (flatIndex + 1) % total;
            break;
          case "ArrowLeft":
            nextIndex = (flatIndex - 1 + total) % total;
            break;
          case "ArrowDown":
            nextIndex = (flatIndex + GRID_COLUMNS) % total;
            break;
          case "ArrowUp":
            nextIndex = (flatIndex - GRID_COLUMNS + total) % total;
            break;
          case "Home":
            nextIndex = 0;
            break;
          case "End":
            nextIndex = total - 1;
            break;
          default:
            return;
        }
        event.preventDefault();
        tileRefs.current[nextIndex]?.focus();
      },
      [],
    );

    if (!open || !portalTarget) {
      return null;
    }

    const popoverClassName = [styles.popover, className]
      .filter(Boolean)
      .join(" ");

    const renderGroup = (
      title: string,
      variants: readonly BubbleVariant[],
      indexOffset: number,
    ) => (
      <section className={styles.gallerySection} aria-label={title}>
        <div className={styles.sectionLabel}>{title}</div>
        <div className={styles.tileGrid}>
          {variants.map((variant, idx) => {
            const flatIndex = indexOffset + idx;
            const isActive = activeVariant === variant;
            const label = variantLabels[variant];
            return (
              <button
                key={variant}
                ref={(node) => {
                  tileRefs.current[flatIndex] = node;
                }}
                type="button"
                disabled={disabled}
                aria-pressed={isActive}
                aria-label={label}
                data-tooltip={label}
                data-tooltip-placement="top"
                data-bubble-variant={variant}
                className={`${styles.tile} ${isActive ? styles.tileActive : ""}`}
                onClick={() => handleSelect(variant)}
                onKeyDown={(e) => handleTileKeyDown(e, flatIndex)}
              >
                {renderBubbleSilhouette(variant, styles.bubbleArt)}
                <span className={styles.tileLabel}>{label}</span>
              </button>
            );
          })}
        </div>
      </section>
    );

    const content = (
      <div
        ref={popoverRef}
        className={popoverClassName}
        role="dialog"
        aria-label={LL.topBar.bubblesMode()}
        data-placement={position.placement}
        style={{
          top: position.top,
          left: position.left,
          visibility: position.ready ? "visible" : "hidden",
        }}
      >
        <InkScrollArea axis="y" className={styles.scrollBody}>
          <div className={styles.scrollContent}>
            {renderGroup(LL.bubbles.categoryDialogue(), DIALOGUE_VARIANTS, 0)}
            {renderGroup(
              LL.bubbles.categoryEmphasis(),
              EMPHASIS_VARIANTS,
              DIALOGUE_VARIANTS.length,
            )}
            {renderGroup(
              LL.bubbles.categoryCaptionsTeaching(),
              CAPTIONS_TEACHING_VARIANTS,
              DIALOGUE_VARIANTS.length + EMPHASIS_VARIANTS.length,
            )}
          </div>
        </InkScrollArea>
      </div>
    );

    return createPortal(content, portalTarget);
  },
);

BubblePoolPopover.displayName = "BubblePoolPopover";

export default BubblePoolPopover;
