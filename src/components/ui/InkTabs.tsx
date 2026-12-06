import { OverlayScrollbars } from "overlayscrollbars";
import {
  type CSSProperties,
  type KeyboardEvent,
  type WheelEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import styles from "./InkTabs.module.scss";

export interface InkTabItem {
  key: string;
  label: string;
  color?: string;
  disabled?: boolean;
}

export interface InkTabsProps {
  tabs: ReadonlyArray<InkTabItem>;
  value: string;
  onChange: (key: string) => void;
  card?: boolean;
  spaceAround?: boolean;
  spaceBetween?: boolean;
  tabsStyle?: CSSProperties;
  tabStyle?: CSSProperties;
  className?: string;
  style?: CSSProperties;
  onHover?: (key: string) => void;
}

function tabSetKey(tabs: ReadonlyArray<InkTabItem>): string {
  return tabs.map((tab) => tab.key).join("\0");
}

export const InkTabs = memo(function InkTabs({
  tabs,
  value,
  onChange,
  card = false,
  spaceAround = false,
  spaceBetween = false,
  tabsStyle,
  tabStyle,
  className,
  style,
  onHover,
}: InkTabsProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const tabElsRef = useRef(new Map<string, HTMLElement>());
  const scrollbarsRef = useRef<ReturnType<typeof OverlayScrollbars> | null>(
    null,
  );
  const pillReadyRef = useRef(false);
  const tabSetRef = useRef(tabSetKey(tabs));
  const mountedRef = useRef(true);
  const [isScrollable, setIsScrollable] = useState(false);

  const setTabEl = useCallback((key: string, node: HTMLElement | null) => {
    const map = tabElsRef.current;
    if (node) map.set(key, node);
    else map.delete(key);
  }, []);

  const syncPill = useCallback(
    (animate: boolean) => {
      const root = tabsRef.current;
      const pill = pillRef.current;
      if (!root || !pill) return;

      const tab = tabElsRef.current.get(value);
      if (!tab) {
        delete pill.dataset.placed;
        delete pill.dataset.ready;
        return;
      }

      const x = tab.offsetLeft;
      const y = card ? tab.offsetTop : root.clientHeight - 2;
      const w = tab.offsetWidth;
      const h = card ? tab.offsetHeight : 2;
      if (w <= 0 || h <= 0) return;

      const width = `${w}px`;
      const height = `${h}px`;
      const transform = `translate3d(${x}px, ${y}px, 0)`;
      const moved =
        pill.style.transform !== transform ||
        pill.style.width !== width ||
        pill.style.height !== height;
      if (!moved && animate) {
        pill.dataset.ready = "";
        return;
      }
      if (!moved) return;

      pill.style.width = width;
      pill.style.height = height;
      pill.style.transform = transform;
      pill.style.background = tab.dataset.tabColor || "";
      if (animate) pill.dataset.ready = "";
      else delete pill.dataset.ready;
      pill.dataset.placed = "";
    },
    [card, value],
  );

  const hasHorizontalOverflow = useCallback(() => {
    if (!scrollRef.current || !tabsRef.current) return false;
    return tabsRef.current.scrollWidth > scrollRef.current.clientWidth + 1;
  }, []);

  const getScrollViewport = useCallback(() => {
    return scrollbarsRef.current?.elements().viewport ?? scrollRef.current;
  }, []);

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!isScrollable) return;
    const viewport = getScrollViewport();
    if (!viewport) return;
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    viewport.scrollLeft += delta;
  };

  const updateScrollable = useCallback(() => {
    void Promise.resolve().then(() => {
      if (!mountedRef.current) return;
      const overflowing = hasHorizontalOverflow();
      setIsScrollable(overflowing);

      if (overflowing) {
        if (!scrollbarsRef.current && scrollRef.current) {
          scrollbarsRef.current = OverlayScrollbars(scrollRef.current, {
            overflow: {
              x: "scroll",
              y: "hidden",
            },
            scrollbars: {
              visibility: "auto",
              autoHide: "leave",
              autoHideDelay: 300,
            },
          });
        } else {
          scrollbarsRef.current?.update(true);
        }
      } else if (scrollbarsRef.current) {
        scrollbarsRef.current.destroy();
        scrollbarsRef.current = null;
      }
    });
  }, [hasHorizontalOverflow]);

  useLayoutEffect(() => {
    const nextSet = tabSetKey(tabs);
    if (tabSetRef.current !== nextSet) {
      tabSetRef.current = nextSet;
      pillReadyRef.current = false;
    }
    syncPill(pillReadyRef.current);
    if (pillReadyRef.current) return;
    if (typeof requestAnimationFrame !== "function") {
      pillReadyRef.current = true;
      return;
    }
    const id = requestAnimationFrame(() => {
      pillReadyRef.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, [syncPill, tabs, value]);

  useEffect(() => {
    mountedRef.current = true;
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            updateScrollable();
            syncPill(false);
          })
        : null;
    if (resizeObserver) {
      if (scrollRef.current) resizeObserver.observe(scrollRef.current);
      if (tabsRef.current) resizeObserver.observe(tabsRef.current);
    }
    updateScrollable();
    return () => {
      mountedRef.current = false;
      resizeObserver?.disconnect();
      scrollbarsRef.current?.destroy();
      scrollbarsRef.current = null;
    };
  }, [syncPill, updateScrollable]);

  useEffect(() => {
    updateScrollable();
  }, [tabs, value, tabsStyle, tabStyle, updateScrollable]);

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const enabledTabs = tabs.filter((tab) => !tab.disabled);
    if (enabledTabs.length <= 1) return;
    const currentTab = tabs[index];
    if (!currentTab) return;
    const enabledIndex = enabledTabs.findIndex(
      (tab) => tab.key === currentTab.key,
    );
    if (enabledIndex < 0) return;

    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const nextTab =
      enabledTabs[
        (enabledIndex + step + enabledTabs.length) % enabledTabs.length
      ];
    if (!nextTab) return;
    onChange(nextTab.key);
    tabElsRef.current.get(nextTab.key)?.focus();
  };

  const scrollClassName = [
    styles.tabsScroll,
    card ? styles.card : "",
    isScrollable ? styles.scrollable : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const tabsClassName = [
    styles.tabs,
    card ? styles.card : "",
    spaceAround ? styles.spaceAround : "",
    spaceBetween ? styles.spaceBetween : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={scrollRef}
      className={scrollClassName}
      style={{ ...(tabsStyle || {}), ...style }}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={handleWheel}
    >
      <div ref={tabsRef} className={tabsClassName} role="tablist">
        <div ref={pillRef} className={styles.pill} aria-hidden="true" />
        {tabs.map((tab, index) => {
          const isActive = tab.key === value;
          const tabClassName = [
            styles.tab,
            isActive ? styles.active : "",
            tab.disabled ? styles.disabled : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={tab.key}
              ref={(node) => setTabEl(tab.key, node)}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={tab.disabled}
              className={tabClassName}
              data-toolbar-tab={tab.key}
              data-tab-color={tab.color}
              style={
                {
                  ...(tabStyle || {}),
                  "--color": tab.color,
                } as CSSProperties
              }
              onClick={() => {
                if (!tab.disabled) onChange(tab.key);
              }}
              onMouseEnter={() => {
                if (!tab.disabled) onHover?.(tab.key);
              }}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              <span className={styles.tabLabel}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});

InkTabs.displayName = "InkTabs";

export default InkTabs;
