import { Check, ChevronDown } from "lucide-react";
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
import { resolveFumettoPortalTarget } from "@/utils/portal";
import { InkScrollArea } from "./InkScrollArea";
import styles from "./InkSelect.module.scss";

export interface InkSelectOption<T extends string | number = string> {
  value: T;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  style?: React.CSSProperties;
  disabled?: boolean;
}

export interface InkSelectProps<T extends string | number = string> {
  value: T;
  options: ReadonlyArray<InkSelectOption<T>>;
  onChange: (value: T) => void;
  variant?: "quiet" | "outline";
  size?: "sm" | "md";
  disabled?: boolean;
  ariaLabel?: string;
  tooltip?: string;
  tooltipPlacement?: string;
  id?: string;
  className?: string;
  menuWidth?: number | "trigger";
}

const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;
const MAX_MENU_HEIGHT = 264;
const MENU_PADDING_Y = 8;

interface MenuPosition {
  top: number;
  left: number;
  width?: number;
  minWidth?: number;
  maxWidth: number;
  maxListHeight: number;
  placement: "bottom" | "top";
  ready: boolean;
}

function findFirstEnabledIndex<T extends string | number>(
  options: ReadonlyArray<InkSelectOption<T>>,
): number {
  return options.findIndex((opt) => !opt.disabled);
}

function findLastEnabledIndex<T extends string | number>(
  options: ReadonlyArray<InkSelectOption<T>>,
): number {
  for (let i = options.length - 1; i >= 0; i -= 1) {
    if (!options[i]?.disabled) return i;
  }
  return -1;
}

function findNextEnabledIndex<T extends string | number>(
  options: ReadonlyArray<InkSelectOption<T>>,
  startIndex: number,
  delta: 1 | -1,
): number {
  const len = options.length;
  if (len === 0) return -1;
  const base =
    startIndex >= 0 && startIndex < len
      ? startIndex
      : delta > 0
        ? -1
        : len;
  for (let step = 1; step <= len; step += 1) {
    const idx = (base + delta * step + len * 2) % len;
    if (!options[idx]?.disabled) return idx;
  }
  return -1;
}

function InkSelectInner<T extends string | number = string>(
  props: InkSelectProps<T>,
): React.ReactElement {
  const {
    value,
    options,
    onChange,
    variant = "quiet",
    size = "md",
    disabled = false,
    ariaLabel,
    tooltip,
    tooltipPlacement,
    id,
    className,
    menuWidth,
  } = props;

  const reactId = useId();
  const listboxId = `${id ?? reactId}-listbox`;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const typeaheadRef = useRef<{ buffer: string; timer: number | null }>({
    buffer: "",
    timer: null,
  });

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [menuPos, setMenuPos] = useState<MenuPosition>({
    top: 0,
    left: 0,
    maxWidth: 300,
    maxListHeight: MAX_MENU_HEIGHT,
    placement: "bottom",
    ready: false,
  });

  // Close immediately if the control becomes disabled while open
  if (disabled && open) {
    setOpen(false);
  }
  const isOpen = open && !disabled;

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  );
  const selectedOption =
    selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setMenuPos((prev) => (prev.ready ? { ...prev, ready: false } : prev));
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus({ preventScroll: true });
      });
    }
  }, []);

  const openMenu = useCallback(
    (initialIndex?: number) => {
      if (disabled || options.length === 0) return;
      const targetEl = triggerRef.current;
      if (typeof document !== "undefined") {
        setPortalTarget(resolveFumettoPortalTarget(targetEl));
      }
      const nextIndex =
        typeof initialIndex === "number" &&
        initialIndex >= 0 &&
        !options[initialIndex]?.disabled
          ? initialIndex
          : selectedIndex >= 0 && !options[selectedIndex]?.disabled
            ? selectedIndex
            : findFirstEnabledIndex(options);
      setActiveIndex(nextIndex);
      setOpen(true);
    },
    [disabled, options, selectedIndex],
  );

  const selectOption = useCallback(
    (option: InkSelectOption<T>) => {
      if (option.disabled) return;
      if (option.value !== value) {
        onChange(option.value);
      }
      closeMenu(true);
    },
    [closeMenu, onChange, value],
  );

  // Clear pending typeahead timer on unmount
  useEffect(() => {
    const state = typeaheadRef.current;
    return () => {
      if (state.timer !== null) {
        window.clearTimeout(state.timer);
      }
    };
  }, []);

  // Measure and position the portaled popover with viewport flip & clamp
  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const menuEl = menuRef.current;
    if (!triggerEl || !menuEl || typeof window === "undefined") return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = triggerEl.getBoundingClientRect();
    const maxViewportWidth = Math.max(120, vw - VIEWPORT_MARGIN * 2);

    let width: number | undefined;
    let minWidth: number | undefined;
    if (typeof menuWidth === "number") {
      width = Math.min(menuWidth, maxViewportWidth);
    } else if (menuWidth === "trigger") {
      width = Math.min(rect.width, maxViewportWidth);
    } else {
      minWidth = Math.min(
        Math.max(rect.width, variant === "quiet" ? 160 : 120),
        maxViewportWidth,
      );
    }

    const measuredWidth = width ?? Math.max(minWidth ?? 0, menuEl.offsetWidth);
    const effectiveWidth = Math.min(measuredWidth, maxViewportWidth);

    const listEl = menuEl.querySelector<HTMLElement>("[data-ink-select-list]");
    const naturalListHeight = listEl
      ? listEl.scrollHeight
      : menuEl.scrollHeight;
    const naturalTotalHeight = naturalListHeight + MENU_PADDING_Y + 2;

    const spaceBelow = vh - rect.bottom - MENU_GAP - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - MENU_GAP - VIEWPORT_MARGIN;
    const desiredTotalHeight = Math.min(
      MAX_MENU_HEIGHT + MENU_PADDING_Y + 2,
      naturalTotalHeight,
    );

    const placement: "bottom" | "top" =
      spaceBelow >= desiredTotalHeight || spaceBelow >= spaceAbove
        ? "bottom"
        : "top";

    const availableSpace = placement === "bottom" ? spaceBelow : spaceAbove;
    const maxListHeight = Math.max(
      80,
      Math.min(MAX_MENU_HEIGHT, availableSpace - MENU_PADDING_Y - 2),
    );
    const renderedHeight = Math.min(
      naturalTotalHeight,
      maxListHeight + MENU_PADDING_Y + 2,
    );

    const top =
      placement === "bottom"
        ? Math.min(
            Math.max(VIEWPORT_MARGIN, rect.bottom + MENU_GAP),
            Math.max(VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN - renderedHeight),
          )
        : Math.max(VIEWPORT_MARGIN, rect.top - MENU_GAP - renderedHeight);

    let left = rect.left;
    if (left + effectiveWidth > vw - VIEWPORT_MARGIN) {
      left = rect.right - effectiveWidth;
    }
    left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(left, vw - VIEWPORT_MARGIN - effectiveWidth),
    );

    setMenuPos({
      top,
      left,
      width,
      minWidth,
      maxWidth: maxViewportWidth,
      maxListHeight,
      placement,
      ready: true,
    });
  }, [menuWidth, variant]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, options.length, updatePosition]);

  // Scroll selected option into view on initial open & focus listbox
  useEffect(() => {
    if (!isOpen) return;
    const menuEl = menuRef.current;
    if (!menuEl) return;

    menuEl.focus({ preventScroll: true });

    const viewport = scrollViewportRef.current;
    if (viewport && selectedIndex >= 0) {
      const selectedNode = menuEl.querySelector<HTMLElement>(
        `[data-option-index="${selectedIndex}"]`,
      );
      if (selectedNode) {
        const targetScrollTop =
          selectedNode.offsetTop -
          (viewport.clientHeight - selectedNode.offsetHeight) / 2;
        viewport.scrollTop = Math.max(0, targetScrollTop);
      }
    }
  }, [isOpen, selectedIndex]);

  // Keep active keyboard-navigated option visible in scroll area
  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;
    const menuEl = menuRef.current;
    const viewport = scrollViewportRef.current;
    if (!menuEl || !viewport) return;
    const activeNode = menuEl.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    if (!activeNode) return;
    const nodeTop = activeNode.offsetTop;
    const nodeBottom = nodeTop + activeNode.offsetHeight;
    if (nodeTop < viewport.scrollTop) {
      viewport.scrollTop = nodeTop;
    } else if (nodeBottom > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = nodeBottom - viewport.clientHeight;
    }
  }, [isOpen, activeIndex]);

  // Dismiss on outside pointerdown, window resize, or external scroll; capture Escape
  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };

    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    };

    const onResize = () => updatePosition();
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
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
  }, [isOpen, closeMenu, updatePosition]);

  const handleTypeahead = useCallback(
    (char: string) => {
      const state = typeaheadRef.current;
      if (state.timer !== null) {
        window.clearTimeout(state.timer);
      }
      state.buffer = `${state.buffer}${char.toLowerCase()}`;
      state.timer = window.setTimeout(() => {
        state.buffer = "";
        state.timer = null;
      }, 500);

      const query = state.buffer;
      const start = activeIndex >= 0 ? activeIndex : 0;
      for (let offset = 0; offset < options.length; offset += 1) {
        const idx = (start + offset) % options.length;
        const opt = options[idx];
        if (!opt || opt.disabled) continue;
        if (opt.label.toLowerCase().startsWith(query)) {
          setActiveIndex(idx);
          return;
        }
      }
    },
    [activeIndex, options],
  );

  const handleOpenKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      switch (event.key) {
        case "ArrowDown": {
          event.preventDefault();
          setActiveIndex((prev) => findNextEnabledIndex(options, prev, 1));
          break;
        }
        case "ArrowUp": {
          event.preventDefault();
          setActiveIndex((prev) => findNextEnabledIndex(options, prev, -1));
          break;
        }
        case "Home": {
          event.preventDefault();
          setActiveIndex(findFirstEnabledIndex(options));
          break;
        }
        case "End": {
          event.preventDefault();
          setActiveIndex(findLastEnabledIndex(options));
          break;
        }
        case "Enter":
        case " ": {
          event.preventDefault();
          const opt = activeIndex >= 0 ? options[activeIndex] : undefined;
          if (opt && !opt.disabled) {
            selectOption(opt);
          }
          break;
        }
        case "Escape": {
          event.preventDefault();
          event.stopPropagation();
          closeMenu(true);
          break;
        }
        case "Tab": {
          closeMenu(false);
          break;
        }
        default: {
          if (
            event.key.length === 1 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            event.preventDefault();
            handleTypeahead(event.key);
          }
        }
      }
    },
    [activeIndex, closeMenu, handleTypeahead, options, selectOption],
  );

  const handleTriggerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (isOpen) {
        handleOpenKeyDown(event);
        return;
      }
      switch (event.key) {
        case "ArrowDown":
        case "ArrowUp":
        case "Enter":
        case " ": {
          event.preventDefault();
          openMenu();
          break;
        }
        case "Home": {
          event.preventDefault();
          openMenu(findFirstEnabledIndex(options));
          break;
        }
        case "End": {
          event.preventDefault();
          openMenu(findLastEnabledIndex(options));
          break;
        }
        default:
          break;
      }
    },
    [disabled, handleOpenKeyDown, isOpen, openMenu, options],
  );

  const handleTriggerClick = useCallback(() => {
    if (disabled) return;
    if (isOpen) {
      closeMenu(false);
    } else {
      openMenu();
    }
  }, [closeMenu, disabled, isOpen, openMenu]);

  const activeOptionId =
    isOpen && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  const triggerClasses = [
    styles.trigger,
    variant === "outline" ? styles.outline : styles.quiet,
    size === "sm" ? styles.sm : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const menuNode = isOpen ? (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      tabIndex={-1}
      aria-label={ariaLabel}
      aria-activedescendant={activeOptionId}
      data-placement={menuPos.placement}
      className={styles.menu}
      style={{
        top: `${menuPos.top}px`,
        left: `${menuPos.left}px`,
        width: menuPos.width !== undefined ? `${menuPos.width}px` : undefined,
        minWidth:
          menuPos.minWidth !== undefined ? `${menuPos.minWidth}px` : undefined,
        maxWidth: `${menuPos.maxWidth}px`,
        visibility: menuPos.ready ? "visible" : "hidden",
      }}
      onKeyDown={handleOpenKeyDown}
    >
      <InkScrollArea
        axis="y"
        className={styles.scrollArea}
        style={{ maxHeight: `${menuPos.maxListHeight}px` }}
        scrollRef={scrollViewportRef}
      >
        <div className={styles.optionList} data-ink-select-list="">
          {options.map((option, idx) => {
            const isSelected = option.value === value;
            const isActive = idx === activeIndex;
            const hasCustomFont = Boolean(option.style?.fontFamily);
            const optionClasses = [
              styles.option,
              isSelected ? styles.optionSelected : "",
              isActive ? styles.optionActive : "",
              option.disabled ? styles.optionDisabled : "",
              hasCustomFont ? styles.optionCustomFont : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <div
                key={String(option.value)}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                data-option-index={idx}
                className={optionClasses}
                onMouseDown={(event) => event.preventDefault()}
                onPointerMove={() => {
                  if (!option.disabled && activeIndex !== idx) {
                    setActiveIndex(idx);
                  }
                }}
                onClick={() => selectOption(option)}
              >
                <span className={styles.optionLead}>
                  {option.icon !== undefined ? (
                    <span className={styles.optionIcon} aria-hidden="true">
                      {option.icon}
                    </span>
                  ) : null}
                  <span className={styles.optionText}>
                    <span className={styles.optionLabel} style={option.style}>
                      {option.label}
                    </span>
                    {option.description ? (
                      <span className={styles.optionDescription}>
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className={styles.optionCheck} aria-hidden="true">
                  {isSelected ? <Check size={14} strokeWidth={2.25} /> : null}
                </span>
              </div>
            );
          })}
        </div>
      </InkScrollArea>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-label={ariaLabel}
        disabled={disabled}
        className={triggerClasses}
        data-overlay-open={isOpen ? "" : undefined}
        data-tooltip={isOpen ? undefined : tooltip}
        data-tooltip-placement={isOpen ? undefined : tooltipPlacement}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={styles.triggerContent}>
          {selectedOption?.icon !== undefined ? (
            <span className={styles.triggerIcon} aria-hidden="true">
              {selectedOption.icon}
            </span>
          ) : null}
          <span
            className={styles.triggerLabel}
            style={selectedOption?.style}
          >
            {selectedOption?.label ?? String(value)}
          </span>
        </span>
        <span className={styles.chevron} aria-hidden="true">
          <ChevronDown
            size={variant === "outline" ? 13 : 14}
            strokeWidth={2}
          />
        </span>
      </button>
      {menuNode && portalTarget ? createPortal(menuNode, portalTarget) : null}
    </>
  );
}

export const InkSelect = memo(InkSelectInner) as typeof InkSelectInner & {
  displayName?: string;
};

InkSelect.displayName = "InkSelect";

export default InkSelect;
