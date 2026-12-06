import { Check, FilePlus2, Palette, X } from "lucide-react";
import type React from "react";
import { useEffect, useId, useMemo } from "react";
import { getLL } from "@/i18n/getLL";
import type { FumettoLocale } from "@/types/comic";
import {
  createDemoStarterDocument,
  DEMO_GALLERY_COPY,
  DEMO_STARTER_IDS,
  getDemoStarterMeta,
  type DemoStarterId,
  type DemoStarterOption,
} from "./demoStarters";
import styles from "./Demo.module.scss";

export {
  createDemoStarterDocument,
  DEMO_STARTER_IDS,
  getDemoStarterMeta,
  type DemoStarterId,
  type DemoStarterOption,
};

export interface DemoGalleryProps {
  open: boolean;
  activeStarterId?: DemoStarterId | null;
  locale: FumettoLocale;
  onSelectStarter: (id: DemoStarterId) => void;
  onClose: () => void;
}

export const DemoGallery: React.FC<DemoGalleryProps> = ({
  open,
  activeStarterId = null,
  locale,
  onSelectStarter,
  onClose,
}) => {
  const titleId = useId();
  const copy = DEMO_GALLERY_COPY[locale] ?? DEMO_GALLERY_COPY.en;
  const LL = getLL(locale);

  const featuredItems = useMemo(
    () => DEMO_STARTER_IDS.map((id) => getDemoStarterMeta(id, locale)),
    [locale],
  );

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={styles.modalDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={styles.modalHeader}>
          <div className={styles.modalHeadingGroup}>
            <h2 id={titleId} className={styles.modalTitle}>
              {copy.modalTitle}
            </h2>
            <p className={styles.modalSubtitle}>{copy.modalSubtitle}</p>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={LL.common.close()}
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.starterGrid}>
            {featuredItems.map((item) => {
              const isSelected = activeStarterId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.starterCard}${isSelected ? ` ${styles.isSelected}` : ""}`}
                  onClick={() => {
                    onSelectStarter(item.id);
                    onClose();
                  }}
                >
                  <div className={styles.cardPreview}>
                    {item.previewImageUrl && (
                      <img
                        src={item.previewImageUrl}
                        alt={item.title}
                        className={styles.cardPreviewImage}
                      />
                    )}
                    <div className={styles.cardBadges}>
                      <span className={styles.workflowPill}>
                        {item.workflowLabel}
                      </span>
                      {isSelected && (
                        <span className={styles.activeCheck} aria-hidden="true">
                          <Check size={13} strokeWidth={2.5} />
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={styles.cardContent}>
                    <h3 className={styles.cardTitle}>{item.title}</h3>
                    <p className={styles.cardDesc}>{item.description}</p>
                    <div className={styles.cardMetaRow}>
                      <span className={styles.metaTag}>{item.formatLabel}</span>
                      <span className={styles.metaTag}>
                        {LL.pages.panelsCount({ count: item.panelCount })}
                      </span>
                      <span className={styles.metaTag}>
                        {copy.gradesPrefix} {item.grades}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.modalFooter}>
          <div className={styles.footerExtras}>
            <button
              type="button"
              className={styles.secondaryAction}
              onClick={() => {
                onSelectStarter("coloring-fable");
                onClose();
              }}
            >
              <Palette size={14} />
              <span>{copy.coloringFableAction}</span>
            </button>
            <button
              type="button"
              className={styles.secondaryAction}
              onClick={() => {
                onSelectStarter("blank");
                onClose();
              }}
            >
              <FilePlus2 size={14} />
              <span>{copy.blankPageAction}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
