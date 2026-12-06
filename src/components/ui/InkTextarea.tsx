import type React from "react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import styles from "./InkTextarea.module.scss";

export interface InkTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  minRows?: number;
  maxRows?: number;
  invalid?: boolean;
  textareaClassName?: string;
}

export const InkTextarea = forwardRef<HTMLTextAreaElement, InkTextareaProps>(
  function InkTextarea(
    {
      minRows,
      maxRows = 8,
      rows,
      invalid = false,
      className,
      textareaClassName,
      style,
      disabled,
      value,
      defaultValue,
      onChange,
      ...rest
    },
    forwardedRef,
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const lastWidthRef = useRef<number>(-1);

    const effectiveMinRows = Math.max(1, minRows ?? rows ?? 2);
    const effectiveMaxRows = Math.max(effectiveMinRows, maxRows);

    const setTextareaRef = useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const syncHeight = useCallback(() => {
      const el = innerRef.current;
      if (!el || typeof window === "undefined") return;

      const computed = window.getComputedStyle(el);
      const fontSize = Number.parseFloat(computed.fontSize) || 13;
      const parsedLineHeight = Number.parseFloat(computed.lineHeight);
      const lineHeight = Number.isFinite(parsedLineHeight)
        ? parsedLineHeight
        : fontSize * 1.45;
      const paddingY =
        (Number.parseFloat(computed.paddingTop) || 0) +
        (Number.parseFloat(computed.paddingBottom) || 0);

      const minHeight = Math.ceil(lineHeight * effectiveMinRows + paddingY);
      const maxHeight = Math.ceil(lineHeight * effectiveMaxRows + paddingY);

      const prevScrollTop = el.scrollTop;
      el.style.height = "0px";
      const rawScrollHeight = el.scrollHeight;
      const contentHeight = rawScrollHeight > 0 ? rawScrollHeight : minHeight;
      const nextHeight = Math.min(maxHeight, Math.max(minHeight, contentHeight));

      el.style.height = `${nextHeight}px`;
      const overflows = contentHeight > maxHeight + 1;
      el.style.overflowY = overflows ? "auto" : "hidden";
      if (overflows) {
        el.scrollTop = prevScrollTop;
      }
    }, [effectiveMinRows, effectiveMaxRows]);

    useLayoutEffect(() => {
      syncHeight();
    }, [syncHeight, value, defaultValue]);

    useEffect(() => {
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === "undefined") return;
      lastWidthRef.current = el.clientWidth;

      const observer = new ResizeObserver(() => {
        const currentWidth = el.clientWidth;
        if (currentWidth !== lastWidthRef.current) {
          lastWidthRef.current = currentWidth;
          syncHeight();
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, [syncHeight]);

    const handleChange = useCallback(
      (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        onChange?.(event);
        syncHeight();
      },
      [onChange, syncHeight],
    );

    const rootClassName = [styles.root, className].filter(Boolean).join(" ");
    const resolvedTextareaClassName = [styles.textarea, textareaClassName]
      .filter(Boolean)
      .join(" ");

    return (
      <div
        className={rootClassName}
        style={style}
        data-disabled={disabled ? "true" : undefined}
        data-invalid={invalid ? "true" : undefined}
      >
        <textarea
          ref={setTextareaRef}
          rows={effectiveMinRows}
          disabled={disabled}
          value={value}
          defaultValue={defaultValue}
          className={resolvedTextareaClassName}
          aria-invalid={invalid || rest["aria-invalid"]}
          onChange={handleChange}
          {...rest}
        />
      </div>
    );
  },
);

InkTextarea.displayName = "InkTextarea";

export default InkTextarea;
