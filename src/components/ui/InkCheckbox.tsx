import { type ChangeEvent, type CSSProperties, type ReactNode, memo } from "react";
import styles from "./InkCheckbox.module.scss";

export interface InkCheckboxProps {
  value?: boolean;
  checked?: boolean;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  id?: string;
  "data-tooltip"?: string;
  "data-tooltip-placement"?: string;
  onUpdateValue?: (payload: boolean) => void;
  onChange?: (payload: boolean) => void;
  children?: ReactNode;
}

export const InkCheckbox = memo((props: InkCheckboxProps) => {
  const {
    value,
    checked,
    disabled = false,
    className,
    style,
    id,
    "data-tooltip": dataTooltip,
    "data-tooltip-placement": dataTooltipPlacement,
    onUpdateValue,
    onChange,
    children,
  } = props;

  const isChecked = Boolean(value ?? checked ?? false);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const next = event.target.checked;
    onUpdateValue?.(next);
    onChange?.(next);
  };

  const classes = [
    styles.checkbox,
    isChecked ? styles.checked : "",
    disabled ? styles.disabled : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <label
      className={classes}
      style={style}
      data-tooltip={dataTooltip}
      data-tooltip-placement={dataTooltipPlacement}
    >
      <span className={styles["checkbox-input"]} />
      <input
        id={id}
        className={styles["checkbox-original"]}
        type="checkbox"
        checked={isChecked}
        disabled={disabled}
        onChange={handleChange}
      />
      {children !== undefined ? (
        <span className={styles["checkbox-label"]}>{children}</span>
      ) : null}
    </label>
  );
});

InkCheckbox.displayName = "InkCheckbox";

export default InkCheckbox;
