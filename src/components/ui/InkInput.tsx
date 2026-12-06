import type React from "react";
import { forwardRef, useCallback, useRef } from "react";
import styles from "./InkInput.module.scss";

export interface InkInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  leadingIcon?: React.ReactNode;
  trailing?: React.ReactNode;
  size?: "md" | "sm";
  invalid?: boolean;
  inputClassName?: string;
}

export const InkInput = forwardRef<HTMLInputElement, InkInputProps>(
  function InkInput(
    {
      leadingIcon,
      trailing,
      size = "md",
      invalid = false,
      className,
      inputClassName,
      style,
      disabled,
      type = "text",
      ...rest
    },
    forwardedRef,
  ) {
    const innerRef = useRef<HTMLInputElement | null>(null);

    const setInputRef = useCallback(
      (node: HTMLInputElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const handleRootMouseDown = useCallback(
      (event: React.MouseEvent<HTMLDivElement>) => {
        if (disabled) return;
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (
          target === innerRef.current ||
          target.closest("button, a, [role='button']")
        ) {
          return;
        }
        event.preventDefault();
        innerRef.current?.focus();
      },
      [disabled],
    );

    const rootClassName = [styles.root, className].filter(Boolean).join(" ");
    const resolvedInputClassName = [styles.input, inputClassName]
      .filter(Boolean)
      .join(" ");

    return (
      <div
        className={rootClassName}
        style={style}
        data-size={size}
        data-disabled={disabled ? "true" : undefined}
        data-invalid={invalid ? "true" : undefined}
        onMouseDown={handleRootMouseDown}
      >
        {leadingIcon ? (
          <span className={styles.leadingIcon} aria-hidden="true">
            {leadingIcon}
          </span>
        ) : null}
        <input
          ref={setInputRef}
          type={type}
          disabled={disabled}
          className={resolvedInputClassName}
          aria-invalid={invalid || rest["aria-invalid"]}
          {...rest}
        />
        {trailing ? <span className={styles.trailing}>{trailing}</span> : null}
      </div>
    );
  },
);

InkInput.displayName = "InkInput";

export default InkInput;
