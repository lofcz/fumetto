import {
  OverlayScrollbars,
  type OverflowBehavior,
  type PartialOptions,
  type ScrollbarsAutoHideBehavior,
} from "overlayscrollbars";
import type React from "react";
import { memo, useCallback, useEffect, useRef } from "react";
import styles from "./InkScrollArea.module.scss";

export type InkScrollAxis = "y" | "x" | "both";

export interface InkScrollAreaProps {
  children: React.ReactNode;
  className?: string;
  viewportClassName?: string;
  axis?: InkScrollAxis;
  autoHide?: ScrollbarsAutoHideBehavior;
  style?: React.CSSProperties;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}

function resolveOverflow(axis: InkScrollAxis): {
  x: OverflowBehavior;
  y: OverflowBehavior;
} {
  if (axis === "x") {
    return { x: "scroll", y: "hidden" };
  }
  if (axis === "both") {
    return { x: "scroll", y: "scroll" };
  }
  return { x: "hidden", y: "scroll" };
}

function buildOptions(
  axis: InkScrollAxis,
  autoHide: ScrollbarsAutoHideBehavior,
): PartialOptions {
  return {
    overflow: resolveOverflow(axis),
    scrollbars: {
      theme: "os-theme-ink",
      visibility: "auto",
      autoHide,
      autoHideDelay: 300,
    },
  };
}

export const InkScrollArea = memo((props: InkScrollAreaProps) => {
  const {
    children,
    className,
    viewportClassName,
    axis = "y",
    autoHide = "leave",
    style,
    scrollRef,
  } = props;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<OverlayScrollbars | null>(null);
  const latestOptionsRef = useRef<PartialOptions>(buildOptions(axis, autoHide));
  latestOptionsRef.current = buildOptions(axis, autoHide);

  const setViewportNode = useCallback(
    (node: HTMLDivElement | null) => {
      viewportRef.current = node;
      if (scrollRef) {
        (scrollRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [scrollRef],
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    const hostEl = hostRef.current;
    const viewportEl = viewportRef.current;
    const contentEl = contentRef.current;
    if (!hostEl || !viewportEl || !contentEl) {
      return;
    }

    const instance = OverlayScrollbars(
      {
        target: hostEl,
        elements: {
          viewport: viewportEl,
          content: contentEl,
          padding: false,
        },
      },
      latestOptionsRef.current,
    );
    instanceRef.current = instance;

    return () => {
      instanceRef.current = null;
      instance.destroy();
    };
  }, []);

  useEffect(() => {
    const instance = instanceRef.current;
    if (!instance) return;
    instance.options(buildOptions(axis, autoHide));
  }, [axis, autoHide]);

  const axisClass =
    axis === "x"
      ? styles.axisX
      : axis === "both"
        ? styles.axisBoth
        : styles.axisY;

  const rootClassName = [styles.root, axisClass, className]
    .filter(Boolean)
    .join(" ");

  const contentClassName = [styles.content, viewportClassName]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={hostRef}
      data-overlayscrollbars-initialize=""
      className={rootClassName}
      style={style}
    >
      <div ref={setViewportNode} className={styles.viewport}>
        <div ref={contentRef} className={contentClassName}>
          {children}
        </div>
      </div>
    </div>
  );
});

InkScrollArea.displayName = "InkScrollArea";

export default InkScrollArea;
