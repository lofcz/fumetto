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
import {
  EDUCATIONAL_STICKERS,
  type EducationalStickerKind,
  normalizeStickerKind,
  renderStickerGraphic,
} from "@/components/Canvas/StickerLayer";
import { getStickerLabel } from "@/components/Editor/editorHelpers";
import { InkTabs, type InkTabItem } from "@/components/ui";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import type { FumettoLocale } from "@/types/comic";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import {
  GEOMETRIC_SHAPE_KINDS,
  isImageTextKind,
} from "@/utils/stickerArtwork";
import styles from "./ShapesStickersPopover.module.scss";

export type ShapesStickersTab = "shapes" | "stamps";

export interface ShapesStickersPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  activeKind?: string | null;
  defaultTab?: ShapesStickersTab;
  locale?: FumettoLocale;
  disabled?: boolean;
  onSelectKind: (kind: EducationalStickerKind) => void;
  onClose: () => void;
  className?: string;
}

interface GalleryCopy {
  ariaLabel: string;
  tabs: Readonly<Record<ShapesStickersTab, string>>;
}

const GALLERY_COPY: Readonly<Record<FumettoLocale, GalleryCopy>> = {
  en: {
    ariaLabel: "Shapes and stamps",
    tabs: {
      shapes: "Shapes",
      stamps: "Stamps",
    },
  },
  cs: {
    ariaLabel: "Tvary a razítka",
    tabs: {
      shapes: "Tvary",
      stamps: "Razítka",
    },
  },
  sk: {
    ariaLabel: "Tvary a pečiatky",
    tabs: {
      shapes: "Tvary",
      stamps: "Pečiatky",
    },
  },
  pl: {
    ariaLabel: "Kształty i pieczątki",
    tabs: {
      shapes: "Kształty",
      stamps: "Pieczątki",
    },
  },
};

const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;
const POPOVER_WIDTH = 348;
const POPOVER_ESTIMATED_HEIGHT = 300;

interface PopoverPosition {
  top: number;
  left: number;
  placement: "bottom" | "top";
  ready: boolean;
}

const SHAPE_SET: ReadonlySet<string> = new Set(GEOMETRIC_SHAPE_KINDS);

function inferTabForKind(
  kind: string | null | undefined,
  fallback: ShapesStickersTab,
): ShapesStickersTab {
  if (!kind) return fallback;
  const norm = normalizeStickerKind(kind);
  if (SHAPE_SET.has(norm)) return "shapes";
  if (isImageTextKind(norm)) return fallback;
  return "stamps";
}

export const ShapesStickersPopover: React.FC<ShapesStickersPopoverProps> = memo(
  ({
    open,
    anchorEl,
    activeKind = null,
    defaultTab = "shapes",
    locale: localeProp,
    disabled = false,
    onSelectKind,
    onClose,
    className,
  }) => {
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const LL = useMemo(() => getLL(effectiveLocale), [effectiveLocale]);
    const copy = GALLERY_COPY[effectiveLocale] ?? GALLERY_COPY.en;

    const [activeTab, setActiveTab] = useState<ShapesStickersTab>(() =>
      inferTabForKind(activeKind, defaultTab),
    );
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
    const [position, setPosition] = useState<PopoverPosition>({
      top: 0,
      left: 0,
      placement: "bottom",
      ready: false,
    });

    // Sync initial tab whenever the popover opens
    useEffect(() => {
      if (open) {
        setActiveTab(inferTabForKind(activeKind, defaultTab));
      }
    }, [open, activeKind, defaultTab]);

    const shapeItems = useMemo(
      () => EDUCATIONAL_STICKERS.filter((item) => item.category === "shape"),
      [],
    );
    const stampItems = useMemo(
      () =>
        EDUCATIONAL_STICKERS.filter(
          (item) =>
            item.category !== "shape" && item.category !== "image-text",
        ),
      [],
    );

    const tabItems = useMemo<InkTabItem[]>(
      () => [
        { key: "shapes", label: copy.tabs.shapes },
        { key: "stamps", label: copy.tabs.stamps },
      ],
      [copy.tabs],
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
    }, [open, portalTarget, activeTab, updatePosition]);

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
      (kind: EducationalStickerKind) => {
        if (disabled) return;
        onSelectKind(kind);
        onClose();
      },
      [disabled, onSelectKind, onClose],
    );

    if (!open || !portalTarget) {
      return null;
    }

    const normalizedActive = activeKind ? normalizeStickerKind(activeKind) : null;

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
        <div className={styles.tabsHeader}>
          <InkTabs
            tabs={tabItems}
            value={activeTab}
            card
            onChange={(key) => setActiveTab(key as ShapesStickersTab)}
          />
        </div>

        {activeTab === "shapes" ? (
          <div
            className={styles.gridShapes}
            role="group"
            aria-label={copy.tabs.shapes}
          >
            {shapeItems.map((item) => {
              const isActive = normalizedActive === item.kind;
              const label = getStickerLabel(item.kind, LL, effectiveLocale);
              return (
                <button
                  key={item.kind}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isActive}
                  data-sticker-option={item.kind}
                  className={[styles.tile, isActive ? styles.tileActive : ""]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleSelect(item.kind)}
                >
                  <svg
                    viewBox="0 0 64 64"
                    className={styles.artIcon}
                    aria-hidden="true"
                  >
                    {renderStickerGraphic(item.kind, item.defaultColor)}
                  </svg>
                  <span className={styles.tileLabel}>{label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div
            className={styles.gridStamps}
            role="group"
            aria-label={copy.tabs.stamps}
          >
            {stampItems.map((item) => {
              const isActive = normalizedActive === item.kind;
              const label = getStickerLabel(item.kind, LL, effectiveLocale);
              return (
                <button
                  key={item.kind}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isActive}
                  data-sticker-option={item.kind}
                  className={[styles.tile, isActive ? styles.tileActive : ""]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleSelect(item.kind)}
                >
                  <svg
                    viewBox="0 0 64 64"
                    className={styles.stampIcon}
                    aria-hidden="true"
                  >
                    {renderStickerGraphic(item.kind, item.defaultColor)}
                  </svg>
                  <span className={styles.tileLabel}>{label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );

    return createPortal(content, portalTarget);
  },
);

ShapesStickersPopover.displayName = "ShapesStickersPopover";

export default ShapesStickersPopover;
