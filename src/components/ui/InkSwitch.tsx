import { type CSSProperties, type KeyboardEvent, memo } from "react";
import styles from "./InkSwitch.module.scss";

export interface InkSwitchProps {
  value?: boolean;
  checked?: boolean;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "data-tooltip"?: string;
  "data-tooltip-placement"?: string;
  onUpdateValue?: (payload: boolean) => void;
  onChange?: (payload: boolean) => void;
}

export const InkSwitch = memo((props: InkSwitchProps) => {
  const {
    value,
    checked,
    disabled = false,
    className,
    style,
    id,
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabelledBy,
    "data-tooltip": dataTooltip,
    "data-tooltip-placement": dataTooltipPlacement,
    onUpdateValue,
    onChange,
  } = props;

  const isOn = Boolean(value ?? checked ?? false);

  const toggle = () => {
    if (disabled) return;
    const next = !isOn;
    onUpdateValue?.(next);
    onChange?.(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (disabled) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      toggle();
    }
  };

  const classes = [
    styles.switch,
    isOn ? styles.active : "",
    disabled ? styles.disabled : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      id={id}
      role="switch"
      aria-checked={isOn}
      aria-disabled={disabled || undefined}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      tabIndex={disabled ? -1 : 0}
      className={classes}
      style={style}
      data-tooltip={dataTooltip}
      data-tooltip-placement={dataTooltipPlacement}
      onClick={toggle}
      onKeyDown={handleKeyDown}
    >
      <span className={styles["switch-core"]} />
    </span>
  );
});

InkSwitch.displayName = "InkSwitch";

export default InkSwitch;
