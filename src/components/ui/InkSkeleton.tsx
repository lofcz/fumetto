import React, { memo } from "react";
import styles from "./InkSkeleton.module.scss";

export type InkSkeletonVariant = "rect" | "panel" | "card" | "text";

export interface InkSkeletonProps {
  variant?: InkSkeletonVariant;
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
  style?: React.CSSProperties;
  "aria-label"?: string;
  "data-fumetto-ui-chrome"?: "true";
}

function toCssDimension(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "number" ? `${value}px` : value;
}

/**
 * Calm Fika Ink shimmer skeleton primitive.
 * Renders a subtle Zinc (`#f4f4f5` -> `#e9e9ec` -> `#f4f4f5`) 1.5s linear sweep
 * that automatically respects `prefers-reduced-motion: reduce`.
 */
export const InkSkeleton = memo(function InkSkeleton({
  variant = "rect",
  width,
  height,
  radius,
  className,
  style,
  "aria-label": ariaLabel,
  "data-fumetto-ui-chrome": uiChrome,
}: InkSkeletonProps) {
  const mergedStyle: React.CSSProperties = {
    ...(width !== undefined ? { width: toCssDimension(width) } : null),
    ...(height !== undefined ? { height: toCssDimension(height) } : null),
    ...(radius !== undefined ? { borderRadius: toCssDimension(radius) } : null),
    ...style,
  };

  const variantClass =
    variant === "panel"
      ? styles["variant-panel"]
      : variant === "card"
        ? styles["variant-card"]
        : variant === "text"
          ? styles["variant-text"]
          : styles["variant-rect"];

  const classes = className
    ? `${styles.skeleton} ${variantClass} ${className}`
    : `${styles.skeleton} ${variantClass}`;

  return (
    <span
      className={classes}
      style={mergedStyle}
      role={ariaLabel ? "status" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      data-ink-skeleton={variant}
      data-fumetto-ui-chrome={uiChrome}
    />
  );
});

InkSkeleton.displayName = "InkSkeleton";

export default InkSkeleton;
