import { memo } from "react";
import type { PanelMediaStatus } from "@/types/comic";
import styles from "./PanelMediaSlot.module.scss";

export interface PanelMediaSlotProps {
  status: PanelMediaStatus;
  label: string;
  hint?: string;
  /** Hide the shimmer sweep (used for neutral static empty placeholders). */
  staticSurface?: boolean;
  className?: string;
}

export const PanelMediaSlot = memo(function PanelMediaSlot({
  status,
  label,
  hint,
  staticSurface = false,
  className,
}: PanelMediaSlotProps) {
  const isError = status === "error";
  const slotClassName = [
    styles.slot,
    isError ? styles.error : styles.skeleton,
    !isError && staticSurface ? styles.static : undefined,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={slotClassName}
      role={isError ? "img" : "status"}
      aria-busy={isError ? undefined : true}
      aria-live={isError ? undefined : "polite"}
      aria-label={label}
      data-fumetto-panel-media-status={status}
      data-fumetto-ui-chrome="true"
    >
      {isError && label ? <span className={styles.caption}>{label}</span> : null}
      {isError && hint ? <span className={styles.hint}>{hint}</span> : null}
    </div>
  );
});

PanelMediaSlot.displayName = "PanelMediaSlot";

export default PanelMediaSlot;
