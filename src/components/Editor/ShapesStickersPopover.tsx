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
  IMAGE_TEXT_KINDS,
  type ImageTextStickerKind,
} from "@/utils/stickerArtwork";
import styles from "./ShapesStickersPopover.module.scss";

export type ShapesStickersTab = "shapes" | "image-text" | "stamps";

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
  imageTextHints: Readonly<Record<ImageTextStickerKind, string>>;
  imageTextSamples: Readonly<Record<ImageTextStickerKind, string>>;
}

const GALLERY_COPY: Readonly<Record<FumettoLocale, GalleryCopy>> = {
  en: {
    ariaLabel: "Shapes, image text, and stamps",
    tabs: {
      shapes: "Shapes",
      "image-text": "Image Text",
      stamps: "Stamps",
    },
    imageTextHints: {
      "image-text-impact": "Bold outlined comic title over art",
      "image-text-hand": "Handwritten caption with crisp halo",
      "image-text-stamp": "Framed comic stamp badge",
    },
    imageTextSamples: {
      "image-text-impact": "BOOM!",
      "image-text-hand": "Meanwhile...",
      "image-text-stamp": "TOP SECRET",
    },
  },
  cs: {
    ariaLabel: "Tvary, text v obraze a razítka",
    tabs: {
      shapes: "Tvary",
      "image-text": "Text v obraze",
      stamps: "Razítka",
    },
    imageTextHints: {
      "image-text-impact": "Výrazný komiksový titulek s obrysem",
      "image-text-hand": "Ruční popisek s bílým lemem",
      "image-text-stamp": "Zarámované komiksové razítko",
    },
    imageTextSamples: {
      "image-text-impact": "BUM!",
      "image-text-hand": "Mezitím...",
      "image-text-stamp": "TAJNÉ",
    },
  },
  sk: {
    ariaLabel: "Tvary, text v obraze a pečiatky",
    tabs: {
      shapes: "Tvary",
      "image-text": "Text v obraze",
      stamps: "Pečiatky",
    },
    imageTextHints: {
      "image-text-impact": "Výrazný komiksový titulok s obrysom",
      "image-text-hand": "Ručný popisok s bielym lemom",
      "image-text-stamp": "Zarámovaná komiksová pečiatka",
    },
    imageTextSamples: {
      "image-text-impact": "BUM!",
      "image-text-hand": "Medzitým...",
      "image-text-stamp": "TAJNÉ",
    },
  },
  pl: {
    ariaLabel: "Kształty, tekst na obrazie i pieczątki",
    tabs: {
      shapes: "Kształty",
      "image-text": "Tekst na obrazie",
      stamps: "Pieczątki",
    },
    imageTextHints: {
      "image-text-impact": "Wyrazisty tytuł komiksowy z konturem",
      "image-text-hand": "Odręczny podpis z jasną obwódką",
      "image-text-stamp": "Ramkowa pieczątka komiksowa",
    },
    imageTextSamples: {
      "image-text-impact": "BUM!",
      "image-text-hand": "Tymczasem...",
      "image-text-stamp": "TAJNE",
    },
  },
};

const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;
const POPOVER_WIDTH = 348;
const POPOVER_ESTIMATED_HEIGHT = 340;

interface PopoverPosition {
  top: number;
  left: number;
  placement: "bottom" | "top";
  ready: boolean;
}

const SHAPE_SET: ReadonlySet<string> = new Set(GEOMETRIC_SHAPE_KINDS);
const IMAGE_TEXT_SET: ReadonlySet<string> = new Set(IMAGE_TEXT_KINDS);

function inferTabForKind(
  kind: string | null | undefined,
  fallback: ShapesStickersTab,
): ShapesStickersTab {
  if (!kind) return fallback;
  const norm = normalizeStickerKind(kind);
  if (SHAPE_SET.has(norm)) return "shapes";
  if (IMAGE_TEXT_SET.has(norm)) return "image-text";
  return "stamps";
}

function renderWideImageTextPreview(
  kind: ImageTextStickerKind,
  sample: string,
): React.ReactNode {
  if (kind === "image-text-impact") {
    return (
      <svg
        viewBox="0 0 112 40"
        className={styles.imageTextPreview}
        aria-hidden="true"
      >
        <g transform="rotate(-4 56 20)">
          <text
            x="56"
            y="22"
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily='"Bangers", "Comic Relief", sans-serif'
            fontSize="26"
            letterSpacing="1.2"
            fill="none"
            stroke="#ffffff"
            strokeWidth="7"
            strokeLinejoin="round"
          >
            {sample}
          </text>
          <text
            x="56"
            y="22"
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily='"Bangers", "Comic Relief", sans-serif'
            fontSize="26"
            letterSpacing="1.2"
            fill="#ef4444"
            stroke="#18181b"
            strokeWidth="2.5"
            paintOrder="stroke fill"
            strokeLinejoin="round"
          >
            {sample}
          </text>
        </g>
      </svg>
    );
  }

  if (kind === "image-text-hand") {
    return (
      <svg
        viewBox="0 0 112 40"
        className={styles.imageTextPreview}
        aria-hidden="true"
      >
        <rect
          x="4"
          y="6"
          width="104"
          height="28"
          rx="6"
          fill="#e4e4e7"
          opacity="0.55"
        />
        <text
          x="56"
          y="21"
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily='"Shantell Sans Variable", "Patrick Hand", cursive'
          fontSize="16"
          fontWeight="700"
          fill="#18181b"
          stroke="#ffffff"
          strokeWidth="5"
          paintOrder="stroke fill"
          strokeLinejoin="round"
        >
          {sample}
        </text>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 112 40"
      className={styles.imageTextPreview}
      aria-hidden="true"
    >
      <g transform="rotate(-4 56 20)">
        <rect
          x="8"
          y="5"
          width="96"
          height="30"
          rx="6"
          fill="#ffffff"
          stroke="#dc2626"
          strokeWidth="2.5"
        />
        <rect
          x="11.5"
          y="8.5"
          width="89"
          height="23"
          rx="3.5"
          fill="none"
          stroke="#dc2626"
          strokeOpacity="0.75"
          strokeWidth="1.1"
          strokeDasharray="3.5 2"
        />
        <text
          x="56"
          y="20.5"
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily='"Nunito Variable", sans-serif'
          fontSize="12"
          fontWeight="800"
          letterSpacing="1"
          fill="#dc2626"
        >
          {sample}
        </text>
      </g>
    </svg>
  );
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
    const imageTextItems = useMemo(
      () =>
        EDUCATIONAL_STICKERS.filter((item) => item.category === "image-text"),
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
        { key: "image-text", label: copy.tabs["image-text"] },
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
                  {isActive ? (
                    <span className={styles.activeDot} aria-hidden="true" />
                  ) : null}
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
        ) : activeTab === "image-text" ? (
          <div
            className={styles.gridImageText}
            role="group"
            aria-label={copy.tabs["image-text"]}
          >
            {imageTextItems.map((item) => {
              const kind = item.kind as ImageTextStickerKind;
              const isActive = normalizedActive === kind;
              const label = getStickerLabel(kind, LL, effectiveLocale);
              const hint = copy.imageTextHints[kind];
              const sample = copy.imageTextSamples[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isActive}
                  data-sticker-option={kind}
                  className={[
                    styles.tile,
                    styles.imageTextTile,
                    isActive ? styles.tileActive : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleSelect(kind)}
                >
                  {renderWideImageTextPreview(kind, sample)}
                  <span className={styles.imageTextMeta}>
                    <span className={styles.imageTextTitle}>{label}</span>
                    <span className={styles.imageTextHint}>{hint}</span>
                  </span>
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
                  aria-label={label}
                  data-tooltip={label}
                  data-tooltip-placement="top"
                  data-sticker-option={item.kind}
                  className={[styles.tile, isActive ? styles.tileActive : ""]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleSelect(item.kind)}
                >
                  {isActive ? (
                    <span className={styles.activeDot} aria-hidden="true" />
                  ) : null}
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
