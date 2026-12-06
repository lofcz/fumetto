import { X } from "lucide-react";
import {
  type AnimationEvent,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useEmbedPortalContainer } from "@/embed/EmbedRoot";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import styles from "./InkModal.module.scss";

type OverlayPhase = "closed" | "enter" | "open" | "leave";

function useOverlayPhase(visible: boolean) {
  const [phase, setPhase] = useState<OverlayPhase>(() =>
    visible ? "enter" : "closed",
  );

  if (visible && (phase === "closed" || phase === "leave")) {
    setPhase("enter");
  } else if (!visible && (phase === "enter" || phase === "open")) {
    setPhase("leave");
  }

  const onAnimationEnd = useCallback((event: AnimationEvent) => {
    if (event.target !== event.currentTarget) return;
    setPhase((current) => {
      if (current === "enter") return "open";
      if (current === "leave") return "closed";
      return current;
    });
  }, []);

  return {
    phase,
    onAnimationEnd,
    shown: phase !== "closed",
    entering: phase === "enter",
    leaving: phase === "leave",
  };
}

function useHoldAfterOpen(open: boolean) {
  const [held, setHeld] = useState(() => open);
  if (open && !held) setHeld(true);
  return held;
}

function resolveModalPortalTarget(
  embedPortal: HTMLElement | null,
  el?: Element | null,
): HTMLElement | null {
  if (embedPortal?.isConnected) return embedPortal;
  if (typeof document === "undefined") return null;

  const embedRoot = el?.closest(".fumetto-embed-root");
  if (embedRoot instanceof HTMLElement) {
    const scoped = embedRoot.querySelector<HTMLElement>(
      ":scope > .fumetto-embed-portal",
    );
    if (scoped?.isConnected) return scoped;
    return embedRoot;
  }

  const shell = document.getElementById("fumetto-shell");
  if (shell instanceof HTMLElement) return shell;

  return document.body;
}

export interface InkModalProps {
  visible?: boolean;
  open?: boolean;
  width?: number;
  closeButton?: boolean;
  closeOnClickMask?: boolean;
  closeOnEsc?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  contentStyle?: CSSProperties;
  wrapStyle?: CSSProperties;
  className?: string;
  onUpdateVisible?: (payload: boolean) => void;
  onClosed?: () => void;
  onClose?: () => void;
  children?: ReactNode;
}

export const InkModal = memo((props: InkModalProps) => {
  const i18n = useI18nContext();
  const LL = i18n?.LL?.common ? i18n.LL : getLL();

  const visible = Boolean(props.visible ?? props.open ?? false);
  const width = props.width ?? 480;
  const closeButton = props.closeButton ?? false;
  const closeOnClickMask = props.closeOnClickMask ?? true;
  const closeOnEsc = props.closeOnEsc ?? true;
  const wrapStyle = props.wrapStyle || {};

  const embedPortal = useEmbedPortalContainer();
  const modalRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const portalLockedRef = useRef(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(() =>
    resolveModalPortalTarget(embedPortal),
  );
  const { phase, onAnimationEnd, shown, entering, leaving } =
    useOverlayPhase(visible);
  const held = useHoldAfterOpen(shown);
  const composingEscapeRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const onUpdateVisibleRef = useRef(props.onUpdateVisible);
  const onClosedRef = useRef(props.onClosed);
  const onCloseRef = useRef(props.onClose);
  onUpdateVisibleRef.current = props.onUpdateVisible;
  onClosedRef.current = props.onClosed;
  onCloseRef.current = props.onClose;

  const contentStyle: CSSProperties = {
    width: `${width}px`,
    ...(props.contentStyle || {}),
  };

  const animClass =
    phase === "enter"
      ? styles["modal-zoom-enter-active"]
      : phase === "leave"
        ? styles["modal-zoom-leave-active"]
        : "";
  const maskAnimClass =
    phase === "enter"
      ? styles["modal-mask-enter-active"]
      : phase === "leave"
        ? styles["modal-mask-leave-active"]
        : "";

  useLayoutEffect(() => {
    if (embedPortal?.isConnected) {
      portalLockedRef.current = true;
      setPortalTarget((prev) => (prev === embedPortal ? prev : embedPortal));
      return;
    }
    if (portalLockedRef.current) return;
    const next = resolveModalPortalTarget(embedPortal, modalRef.current);
    portalLockedRef.current = true;
    setPortalTarget((prev) => (prev === next ? prev : next));
  }, [embedPortal]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (visible) {
      const active = document.activeElement;
      previousFocusRef.current = active instanceof HTMLElement ? active : null;
      Promise.resolve().then(() => modalRef.current?.focus());
      return;
    }
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && prev.isConnected) {
      Promise.resolve().then(() => {
        if (prev.isConnected && !modalRef.current?.contains(prev)) {
          prev.focus({ preventScroll: true });
        }
      });
    }
  }, [visible]);

  const close = useCallback(() => {
    onUpdateVisibleRef.current?.(false);
    onClosedRef.current?.();
    onCloseRef.current?.();
  }, []);

  const onEsc = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Escape") return;
      const composing =
        event.nativeEvent.isComposing || composingEscapeRef.current;
      composingEscapeRef.current = false;
      if (composing) return;
      if (visibleRef.current && closeOnEsc) {
        event.stopPropagation();
        close();
      }
    },
    [closeOnEsc, close],
  );

  const onClickMask = useCallback(() => {
    if (entering) return;
    if (closeOnClickMask) close();
  }, [entering, closeOnClickMask, close]);

  const modalNode = (
    <div
      className={[
        styles.modal,
        leaving ? styles.leaving : "",
        props.className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      ref={modalRef}
      style={{
        ...wrapStyle,
        ...(shown ? {} : { display: "none" }),
      }}
      tabIndex={-1}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape" && !event.repeat) {
          composingEscapeRef.current = event.nativeEvent.isComposing;
        }
      }}
      onKeyUp={onEsc}
    >
      <div
        className={[styles.mask, maskAnimClass].filter(Boolean).join(" ")}
        onClick={onClickMask}
      />
      <div
        className={[styles["modal-content"], animClass]
          .filter(Boolean)
          .join(" ")}
        role="dialog"
        aria-modal="true"
        aria-label={props.ariaLabel}
        aria-labelledby={props.ariaLabelledBy}
        aria-describedby={props.ariaDescribedBy}
        style={contentStyle}
        onAnimationEnd={onAnimationEnd}
      >
        {closeButton ? (
          <button
            type="button"
            className={styles["close-btn"]}
            aria-label={LL.common.close()}
            onClick={close}
          >
            <X size={16} strokeWidth={2} />
          </button>
        ) : null}
        {held ? props.children : null}
      </div>
    </div>
  );

  if (typeof document === "undefined" || !portalTarget) {
    return shown ? modalNode : null;
  }

  return createPortal(modalNode, portalTarget);
});

InkModal.displayName = "InkModal";

export default InkModal;
