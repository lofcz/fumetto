import {
  ExternalLink,
  LayoutGrid,
  Package,
  Palette,
  Play,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { BUBLA_LOCALES } from "@/i18n/locale";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { BublaLocale } from "@/types/comic";
import {
  DEMO_STARTER_IDS,
  DemoGallery,
  getDemoStarterMeta,
  type DemoStarterId,
} from "./DemoGallery";
import styles from "./Demo.module.scss";

export const BUBLA_GITHUB_URL = "https://github.com/lofcz/bubla";
export const BUBLA_NPM_URL = "https://www.npmjs.com/package/bubla";

interface DemoBannerCopy {
  examplesButton: string;
  coloringMode: string;
  drawingPlayback: string;
  localeAriaLabel: string;
  githubLabel: string;
  npmLabel: string;
}

const DEMO_BANNER_COPY: Readonly<Record<BublaLocale, DemoBannerCopy>> = {
  en: {
    examplesButton: "Examples",
    coloringMode: "Coloring",
    drawingPlayback: "Drawing Playback",
    localeAriaLabel: "Switch language",
    githubLabel: "GitHub",
    npmLabel: "npm",
  },
  cs: {
    examplesButton: "Ukázky",
    coloringMode: "Omalovánka",
    drawingPlayback: "Přehrávání kresby",
    localeAriaLabel: "Přepnout jazyk",
    githubLabel: "GitHub",
    npmLabel: "npm",
  },
  sk: {
    examplesButton: "Ukážky",
    coloringMode: "Omaľovanka",
    drawingPlayback: "Prehrávanie kresby",
    localeAriaLabel: "Prepnúť jazyk",
    githubLabel: "GitHub",
    npmLabel: "npm",
  },
  pl: {
    examplesButton: "Przykłady",
    coloringMode: "Kolorowanka",
    drawingPlayback: "Odtwarzanie rysunku",
    localeAriaLabel: "Zmień język",
    githubLabel: "GitHub",
    npmLabel: "npm",
  },
};

export interface DemoBannerProps {
  activeStarterId?: DemoStarterId | null;
  locale: BublaLocale;
  onSelectStarter: (id: DemoStarterId) => void;
  onChangeLocale: (locale: BublaLocale) => void;
  onOpenPlayback?: () => void;
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  className?: string;
}

export const DemoBanner: React.FC<DemoBannerProps> = ({
  activeStarterId = null,
  locale,
  onSelectStarter,
  onChangeLocale,
  onOpenPlayback,
  comicStore = useComicStore,
  uiStore = useUiStore,
  className,
}) => {
  const [galleryOpen, setGalleryOpen] = useState(false);

  const coloringMode = useStore(
    comicStore,
    (state) => state.document.styleOptions.coloringMode,
  );
  const execute = useStore(comicStore, (state) => state.execute);
  const setPlaybackOpen = useStore(uiStore, (state) => state.setPlaybackOpen);

  const copy = DEMO_BANNER_COPY[locale] ?? DEMO_BANNER_COPY.en;

  const quickStarters = useMemo(
    () => DEMO_STARTER_IDS.map((id) => getDemoStarterMeta(id, locale)),
    [locale],
  );

  const handleToggleColoring = () => {
    execute({
      type: "comic.toggleColoringMode",
      payload: { enabled: !coloringMode },
      meta: { source: "ui" },
    });
  };

  const handleOpenPlayback = () => {
    if (onOpenPlayback) {
      onOpenPlayback();
      return;
    }
    setPlaybackOpen(true);
  };

  return (
    <>
      <header
        className={className ? `${styles.banner} ${className}` : styles.banner}
        data-testid="bubla-demo-banner"
      >
        <div className={styles.bannerLeft}>
          <a
            href={BUBLA_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.brand}
          >
            <svg
              className={styles.brandMark}
              viewBox="0 0 64 64"
              aria-hidden="true"
            >
              <rect x="2" y="2" width="60" height="60" rx="15" fill="#18181b" />
              <path
                d="M32 13C19.85 13 10 20.62 10 30.02c0 4.58 2.34 8.74 6.14 11.79-.55 3.63-2.29 6.72-4.64 9.02-.38.37-.15 1.02.38 1.04 5.21.2 10.3-1.41 13.79-4.18 2.02.45 4.14.69 6.33.69 12.15 0 22-7.62 22-17.02S44.15 13 32 13Z"
                fill="#ffffff"
              />
              <rect x="21" y="24.5" width="22" height="4" rx="2" fill="#18181b" />
              <rect x="21" y="32" width="14.5" height="4" rx="2" fill="#18181b" />
            </svg>
            <span className={styles.brandName}>bubla</span>
            <span className={styles.demoBadge}>Demo</span>
          </a>

          <span className={styles.divider} aria-hidden="true" />

          <button
            type="button"
            className={styles.galleryTrigger}
            data-overlay-open={galleryOpen ? "" : undefined}
            onClick={() => setGalleryOpen(true)}
          >
            <LayoutGrid size={14} />
            <span>{copy.examplesButton}</span>
          </button>

          <nav
            className={styles.quickStarters}
            aria-label={copy.examplesButton}
          >
            {quickStarters.map((starter) => {
              const isActive = activeStarterId === starter.id;
              return (
                <button
                  key={starter.id}
                  type="button"
                  className={styles.starterPill}
                  aria-pressed={isActive}
                  onClick={() => onSelectStarter(starter.id)}
                  title={starter.title}
                >
                  {starter.shortLabel}
                </button>
              );
            })}
          </nav>
        </div>

        <div className={styles.bannerRight}>
          <button
            type="button"
            className={styles.actionChip}
            aria-pressed={coloringMode}
            aria-label={copy.coloringMode}
            onClick={handleToggleColoring}
            title={copy.coloringMode}
          >
            <Palette size={14} />
            <span className={styles.actionChipLabel}>{copy.coloringMode}</span>
          </button>

          <button
            type="button"
            className={styles.playbackChip}
            aria-label={copy.drawingPlayback}
            onClick={handleOpenPlayback}
            title={copy.drawingPlayback}
          >
            <Play size={13} fill="currentColor" />
            <span className={styles.actionChipLabel}>
              {copy.drawingPlayback}
            </span>
          </button>

          <div
            className={styles.localeGroup}
            role="group"
            aria-label={copy.localeAriaLabel}
          >
            {BUBLA_LOCALES.map((loc) => {
              const isActive = locale === loc;
              return (
                <button
                  key={loc}
                  type="button"
                  className={`${styles.localeBtn}${isActive ? ` ${styles.isActive}` : ""}`}
                  aria-pressed={isActive}
                  onClick={() => onChangeLocale(loc)}
                >
                  {loc.toUpperCase()}
                </button>
              );
            })}
          </div>

          <div className={styles.externalLinks}>
            <a
              href={BUBLA_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.externalLink}
              title={BUBLA_GITHUB_URL}
            >
              <span>{copy.githubLabel}</span>
              <ExternalLink size={12} />
            </a>
            <a
              href={BUBLA_NPM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.externalLink}
              title={BUBLA_NPM_URL}
            >
              <Package size={13} />
              <span>{copy.npmLabel}</span>
            </a>
          </div>
        </div>
      </header>

      <DemoGallery
        open={galleryOpen}
        activeStarterId={activeStarterId}
        locale={locale}
        onSelectStarter={onSelectStarter}
        onClose={() => setGalleryOpen(false)}
      />
    </>
  );
};
