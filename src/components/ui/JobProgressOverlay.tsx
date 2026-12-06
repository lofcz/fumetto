import { memo, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEmbedPortalContainer } from "@/embed/EmbedRoot";
import InkProgress from "./InkProgress";
import styles from "./JobProgressOverlay.module.scss";

const CLOSE_HOLD_MS = 400;

export interface JobProgressLabels {
  running: string;
  preparing?: string;
  finishing?: string;
  pageProgress?: (params: { current: number; total: number }) => string;
  slideProgress?: (params: { current: number; total: number }) => string;
}

export interface JobProgressOverlayProps {
  loading: boolean;
  /** Fraction in `[0, 1]`. Omit for indeterminate Ink loader animation. */
  progress?: number;
  current?: number;
  total?: number;
  /** Optional direct status caption overriding `labels`. */
  tip?: string;
  labels?: JobProgressLabels;
  mask?: boolean;
  className?: string;
}

function formatProgressTip(
  running: boolean,
  current: number,
  total: number,
  labels?: JobProgressLabels,
): string {
  if (!labels) return "";
  if (!running) return labels.running;
  if (!current || !total) return labels.preparing ?? labels.running;
  if (current > total) return labels.finishing ?? labels.running;
  const stepFormatter = labels.pageProgress ?? labels.slideProgress;
  if (stepFormatter) return stepFormatter({ current, total });
  return labels.running;
}

function resolveOverlayPortalTarget(
  embedPortal: HTMLElement | null,
): HTMLElement | null {
  if (embedPortal?.isConnected) return embedPortal;
  if (typeof document === "undefined") return null;

  const shell = document.getElementById("fumetto-shell");
  if (shell instanceof HTMLElement) return shell;

  const portal = document.querySelector<HTMLElement>(".fumetto-embed-portal");
  if (portal?.isConnected) return portal;

  return document.body;
}

const InkLoader = memo(() => {
  const gooId = `ink-goo-${useId().replace(/:/g, "")}`;

  return (
    <div className={styles["ink-loader"]} aria-hidden="true">
      <svg className={styles.field} viewBox="0 0 96 96">
        <defs>
          <filter id={gooId} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur in="SourceGraphic" stdDeviation="5.5" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -8"
              result="goo"
            />
            <feBlend in="SourceGraphic" in2="goo" />
          </filter>
        </defs>
        <g filter={`url(#${gooId})`}>
          <circle
            className={`${styles.drop} ${styles.core}`}
            cx="48"
            cy="48"
            r="11"
          />
          <circle
            className={`${styles.drop} ${styles.a}`}
            cx="48"
            cy="48"
            r="9"
          />
          <circle
            className={`${styles.drop} ${styles.b}`}
            cx="48"
            cy="48"
            r="8"
          />
          <circle
            className={`${styles.drop} ${styles.c}`}
            cx="48"
            cy="48"
            r="7"
          />
        </g>
      </svg>
    </div>
  );
});

InkLoader.displayName = "InkLoader";

export const JobProgressOverlay = memo((props: JobProgressOverlayProps) => {
  const {
    loading,
    progress: rawProgress,
    current = 0,
    total = 0,
    tip: explicitTip,
    labels,
    mask = true,
    className,
  } = props;

  const embedPortal = useEmbedPortalContainer();
  const hasNumericProgress = rawProgress !== undefined;
  const liveProgress = hasNumericProgress
    ? Math.min(1, Math.max(0, Number(rawProgress) || 0))
    : 0;

  const peakRef = useRef(0);
  const seenRef = useRef(false);
  const [holding, setHolding] = useState(false);

  if (loading && hasNumericProgress) {
    peakRef.current = Math.max(peakRef.current, liveProgress);
  }

  useEffect(() => {
    if (loading) {
      seenRef.current = true;
      setHolding(true);
      return;
    }
    if (!seenRef.current) return;
    const id = window.setTimeout(() => {
      seenRef.current = false;
      setHolding(false);
      peakRef.current = 0;
    }, CLOSE_HOLD_MS);
    return () => window.clearTimeout(id);
  }, [loading]);

  const visible = loading || holding;
  if (!visible) return null;

  const progress = loading ? Math.max(peakRef.current, liveProgress) : 1;
  const resolvedTip =
    explicitTip ?? formatProgressTip(visible, current, total, labels);

  const overlayNode = (
    <div
      className={[
        styles["fullscreen-spin"],
        mask ? styles.mask : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="status"
      aria-live="polite"
    >
      <div className={styles.spin}>
        {hasNumericProgress ? <InkProgress progress={progress} /> : <InkLoader />}
        {resolvedTip ? <div className={styles.text}>{resolvedTip}</div> : null}
      </div>
    </div>
  );

  const portalTarget = resolveOverlayPortalTarget(embedPortal);
  if (typeof document === "undefined" || !portalTarget) {
    return overlayNode;
  }

  return createPortal(overlayNode, portalTarget);
});

JobProgressOverlay.displayName = "JobProgressOverlay";

export default JobProgressOverlay;
