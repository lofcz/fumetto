import { type ReactNode, type Ref, memo } from "react";
import InkModal from "./InkModal";
import styles from "./InkDialog.module.scss";

export interface InkDialogProps {
  visible?: boolean;
  open?: boolean;
  width?: number;
  closeButton?: boolean;
  closeOnClickMask?: boolean;
  closeOnEsc?: boolean;
  labelledBy?: string;
  describedBy?: string;
  onClose: () => void;
  children?: ReactNode;
}

export const InkDialog = memo((props: InkDialogProps) => {
  const visible = Boolean(props.visible ?? props.open ?? false);
  const width = props.width ?? 440;
  const closeButton = props.closeButton ?? true;

  return (
    <InkModal
      visible={visible}
      width={width}
      closeButton={closeButton}
      closeOnClickMask={props.closeOnClickMask}
      closeOnEsc={props.closeOnEsc}
      onUpdateVisible={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
    >
      <div
        className={styles["ink-dialog"]}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={props.labelledBy}
        aria-describedby={props.describedBy}
      >
        {props.children}
      </div>
    </InkModal>
  );
});

InkDialog.displayName = "InkDialog";

export interface InkDialogIntroProps {
  kicker?: string;
  title: string;
  subtitle?: string;
  titleId?: string;
  subtitleId?: string;
}

export const InkDialogIntro = memo((props: InkDialogIntroProps) => (
  <div className={styles.intro}>
    {props.kicker ? <div className={styles.kicker}>{props.kicker}</div> : null}
    <div className={styles.title} id={props.titleId}>
      {props.title}
    </div>
    {props.subtitle ? (
      <div className={styles.subtitle} id={props.subtitleId}>
        {props.subtitle}
      </div>
    ) : null}
  </div>
));

InkDialogIntro.displayName = "InkDialogIntro";

export interface InkDialogChoicesProps {
  children?: ReactNode;
}

export const InkDialogChoices = memo((props: InkDialogChoicesProps) => (
  <div className={styles.choices} role="group">
    {props.children}
  </div>
));

InkDialogChoices.displayName = "InkDialogChoices";

export interface InkDialogChoiceProps {
  icon: ReactNode;
  name: string;
  hint?: string;
  emphasis?: boolean;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onClick: () => void;
}

export const InkDialogChoice = memo((props: InkDialogChoiceProps) => (
  <button
    ref={props.buttonRef}
    type="button"
    disabled={props.disabled}
    className={[
      styles.choice,
      props.emphasis ? styles["choice-emphasis"] : "",
    ]
      .filter(Boolean)
      .join(" ")}
    onClick={props.onClick}
  >
    <span
      className={[
        styles.glyph,
        !props.emphasis ? styles["glyph-quiet"] : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-hidden="true"
    >
      {props.icon}
    </span>
    <span className={styles.copy}>
      <span className={styles.name}>{props.name}</span>
      {props.hint ? <span className={styles.hint}>{props.hint}</span> : null}
    </span>
  </button>
));

InkDialogChoice.displayName = "InkDialogChoice";

export interface InkDialogFooterProps {
  children?: ReactNode;
}

export const InkDialogFooter = memo((props: InkDialogFooterProps) => (
  <div className={styles.footer}>{props.children}</div>
));

InkDialogFooter.displayName = "InkDialogFooter";

export default InkDialog;
