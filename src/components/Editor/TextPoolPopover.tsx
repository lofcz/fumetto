import type React from "react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  normalizeStickerKind,
  renderImageTextArtwork,
} from "@/components/Canvas/StickerLayer";
import { InkScrollArea } from "@/components/ui/InkScrollArea";
import { useI18nContext } from "@/i18n/useI18n";
import type { FumettoLocale } from "@/types/comic";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import {
  computeImageTextLayout,
  IMAGE_TEXT_PRESET_SPECS,
  isImageTextKind,
  type ImageTextCategory,
  type ImageTextPresetSpec,
  type ImageTextStickerKind,
} from "@/utils/stickerArtwork";
import styles from "./TextPoolPopover.module.scss";

export interface TextPoolPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  activeKind?: string | null;
  locale?: FumettoLocale;
  disabled?: boolean;
  onSelectKind: (kind: ImageTextStickerKind) => void;
  onClose: () => void;
  className?: string;
}

interface TextPoolCopy {
  ariaLabel: string;
  sections: Readonly<Record<ImageTextCategory, string>>;
}

const TEXT_POOL_COPY: Readonly<Record<FumettoLocale, TextPoolCopy>> = {
  en: {
    ariaLabel: "Text styles",
    sections: {
      action: "Action & Sound",
      titles: "Titles & Captions",
      badges: "Highlights & Badges",
    },
  },
  cs: {
    ariaLabel: "Styly textu",
    sections: {
      action: "Akce a zvuky",
      titles: "Nadpisy a popisky",
      badges: "Zvýraznění a štítky",
    },
  },
  sk: {
    ariaLabel: "Štýly textu",
    sections: {
      action: "Akcia a zvuky",
      titles: "Nadpisy a popisky",
      badges: "Zvýraznenie a štítky",
    },
  },
  pl: {
    ariaLabel: "Style tekstu",
    sections: {
      action: "Akcja i dźwięki",
      titles: "Tytuły i podpisy",
      badges: "Wyróżnienia i odznaki",
    },
  },
};

const SECTION_ORDER: readonly ImageTextCategory[] = [
  "action",
  "titles",
  "badges",
];

const GRID_COLUMNS = 2;
const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;
const POPOVER_WIDTH = 396;
const POPOVER_ESTIMATED_HEIGHT = 480;

const PREVIEW_W = 168;
const PREVIEW_H = 54;

interface PopoverPosition {
  top: number;
  left: number;
  placement: "bottom" | "top";
  ready: boolean;
}

interface PresetPreviewProps {
  spec: ImageTextPresetSpec;
  locale: FumettoLocale;
  idPrefix: string;
}

const PresetPreview: React.FC<PresetPreviewProps> = memo(
  ({ spec, locale, idPrefix }) => {
    const sample = spec.samples[locale] ?? spec.samples.en;
    const previewHeight =
      spec.kind === "image-text-burst" || spec.kind === "image-text-arched"
        ? 64
        : PREVIEW_H;

    const layout = useMemo(
      () =>
        computeImageTextLayout(
          spec.kind,
          PREVIEW_W,
          previewHeight,
          spec.defaultColor,
          sample,
          false,
        ),
      [spec.kind, spec.defaultColor, previewHeight, sample],
    );

    return (
      <svg
        viewBox={`0 0 ${PREVIEW_W} ${previewHeight}`}
        className={styles.previewSvg}
        aria-hidden="true"
      >
        {renderImageTextArtwork(layout, PREVIEW_W, previewHeight, {
          uniqueId: `${idPrefix}-${spec.kind}`,
        })}
      </svg>
    );
  },
);

PresetPreview.displayName = "PresetPreview";

export const TextPoolPopover: React.FC<TextPoolPopoverProps> = memo(
  ({
    open,
    anchorEl,
    activeKind = null,
    locale: localeProp,
    disabled = false,
    onSelectKind,
    onClose,
    className,
  }) => {
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const copy = TEXT_POOL_COPY[effectiveLocale] ?? TEXT_POOL_COPY.en;
    const rawId = useId();
    const idPrefix = useMemo(
      () => rawId.replace(/[^a-zA-Z0-9_-]/g, ""),
      [rawId],
    );

    const popoverRef = useRef<HTMLDivElement | null>(null);
    const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
    const [position, setPosition] = useState<PopoverPosition>({
      top: 0,
      left: 0,
      placement: "bottom",
      ready: false,
    });

    const groupedSections = useMemo(() => {
      let runningOffset = 0;
      return SECTION_ORDER.map((category) => {
        const items = IMAGE_TEXT_PRESET_SPECS.filter(
          (spec) => spec.category === category,
        );
        const offset = runningOffset;
        runningOffset += items.length;
        return { category, items, offset };
      });
    }, []);

    const totalPresets = IMAGE_TEXT_PRESET_SPECS.length;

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
        Math.max(260, vw - VIEWPORT_MARGIN * 2),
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
      (kind: ImageTextStickerKind) => {
        if (disabled) return;
        onSelectKind(kind);
        onClose();
      },
      [disabled, onSelectKind, onClose],
    );

    const handleCardKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLButtonElement>, flatIndex: number) => {
        let nextIndex: number | null = null;
        switch (event.key) {
          case "ArrowRight":
            nextIndex = (flatIndex + 1) % totalPresets;
            break;
          case "ArrowLeft":
            nextIndex = (flatIndex - 1 + totalPresets) % totalPresets;
            break;
          case "ArrowDown":
            nextIndex = (flatIndex + GRID_COLUMNS) % totalPresets;
            break;
          case "ArrowUp":
            nextIndex = (flatIndex - GRID_COLUMNS + totalPresets) % totalPresets;
            break;
          case "Home":
            nextIndex = 0;
            break;
          case "End":
            nextIndex = totalPresets - 1;
            break;
          default:
            return;
        }
        event.preventDefault();
        cardRefs.current[nextIndex]?.focus();
      },
      [totalPresets],
    );

    if (!open || !portalTarget) {
      return null;
    }

    const normalizedActive = activeKind
      ? normalizeStickerKind(activeKind)
      : null;
    const activeTextKind =
      normalizedActive && isImageTextKind(normalizedActive)
        ? normalizedActive
        : null;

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
        <InkScrollArea axis="y" className={styles.scrollBody}>
          <div className={styles.scrollContent}>
            {groupedSections.map(({ category, items, offset }) => {
              const sectionTitle = copy.sections[category];
              return (
                <section
                  key={category}
                  className={styles.gallerySection}
                  aria-label={sectionTitle}
                >
                  <div className={styles.sectionLabel}>{sectionTitle}</div>
                  <div className={styles.presetGrid} role="group">
                    {items.map((spec, idx) => {
                      const flatIndex = offset + idx;
                      const isActive = activeTextKind === spec.kind;
                      const label =
                        spec.labels[effectiveLocale] ?? spec.labels.en;
                      return (
                        <button
                          key={spec.kind}
                          ref={(node) => {
                            cardRefs.current[flatIndex] = node;
                          }}
                          type="button"
                          disabled={disabled}
                          aria-pressed={isActive}
                          data-text-preset={spec.kind}
                          className={[
                            styles.presetCard,
                            isActive ? styles.presetCardActive : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => handleSelect(spec.kind)}
                          onKeyDown={(e) => handleCardKeyDown(e, flatIndex)}
                        >
                          <PresetPreview
                            spec={spec}
                            locale={effectiveLocale}
                            idPrefix={idPrefix}
                          />
                          <span className={styles.presetLabel}>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </InkScrollArea>
      </div>
    );

    return createPortal(content, portalTarget);
  },
);

TextPoolPopover.displayName = "TextPoolPopover";

export default TextPoolPopover;
