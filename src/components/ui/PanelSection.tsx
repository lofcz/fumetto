import { type CSSProperties, type ReactNode, memo } from "react";
import styles from "./PanelSection.module.scss";

export interface PanelSectionProps {
  label?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export const panelSectionStyles = styles;

export const PanelSection = memo(function PanelSection({
  label,
  action,
  children,
  className,
  style,
}: PanelSectionProps) {
  const sectionClassName = [styles.panelSection, className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={sectionClassName} style={style}>
      {label || action ? (
        <div className={styles.panelSectionHeader}>
          {label ? <div className={styles.panelSectionLabel}>{label}</div> : null}
          {action ? <div className={styles.panelSectionAction}>{action}</div> : null}
        </div>
      ) : null}
      <div className={styles.panelSectionBody}>{children}</div>
    </section>
  );
});

PanelSection.displayName = "PanelSection";

export default PanelSection;
