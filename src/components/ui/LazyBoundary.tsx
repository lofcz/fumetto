import React, {
  Component,
  Suspense,
  memo,
  use,
  type ComponentProps,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { InkSkeleton } from "./InkSkeleton";
import styles from "./LazyBoundary.module.scss";

export interface RetryableLazyOptions {
  /** Automatic retry attempts after an initial dynamic import failure. Default: 2. */
  retries?: number;
  /** Base backoff delay in ms (multiplied by attempt index). Default: 350. */
  retryDelayMs?: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyComponentType = ComponentType<any>;

export type RetryableLazyComponent<T extends AnyComponentType> = React.FC<
  ComponentProps<T>
> & {
  /** Eagerly warms the dynamic module chunk (safe to call on hover/focus). */
  preload: () => Promise<{ default: T }>;
};

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function importWithRetries<T extends AnyComponentType>(
  importer: () => Promise<{ default: T }>,
  retries: number,
  retryDelayMs: number,
): Promise<{ default: T }> {
  let attempt = 0;
  for (;;) {
    try {
      return await importer();
    } catch (error) {
      if (attempt >= retries) {
        throw error;
      }
      attempt += 1;
      const delay = Math.max(0, retryDelayMs) * attempt;
      if (delay > 0) {
        await waitMs(delay);
      }
    }
  }
}

/**
 * Fika-inspired retryable lazy component wrapper.
 * Automatically retries transient chunk-load failures with linear backoff,
 * exposes `.preload()` for hover/idle warming, and transparently initiates a
 * fresh dynamic import when a parent `LazyModalBoundary` triggers Retry.
 */
export function createRetryableLazy<T extends AnyComponentType>(
  importer: () => Promise<{ default: T }>,
  options?: RetryableLazyOptions,
): RetryableLazyComponent<T> {
  const retries = Math.max(0, Math.floor(options?.retries ?? 2));
  const retryDelayMs = Math.max(0, Math.floor(options?.retryDelayMs ?? 350));

  let modulePromise: Promise<{ default: T }> | null = null;
  let resolvedComponent: T | null = null;

  const load = (): Promise<{ default: T }> => {
    if (modulePromise) {
      return modulePromise;
    }
    const promise = importWithRetries(importer, retries, retryDelayMs)
      .then((mod) => {
        resolvedComponent = mod.default;
        return mod;
      })
      .catch((err) => {
        // Reset so a manual ErrorBoundary retry initiates a fresh chunk load.
        modulePromise = null;
        throw err;
      });
    modulePromise = promise;
    return promise;
  };

  const RetryableLazy: React.FC<ComponentProps<T>> = (props) => {
    const LoadedComponent = resolvedComponent ?? use(load()).default;
    return React.createElement(LoadedComponent, props);
  };

  RetryableLazy.displayName = "RetryableLazy";

  const exported = RetryableLazy as RetryableLazyComponent<T>;
  exported.preload = () => load();
  return exported;
}

export interface LazyModalFallbackProps {
  label?: string;
}

/**
 * Lightweight centered Ink spinner + skeleton fallback shown while a lazy
 * modal chunk is downloading.
 */
export const LazyModalFallback = memo(function LazyModalFallback({
  label,
}: LazyModalFallbackProps) {
  return (
    <div
      className={styles.backdrop}
      role="status"
      aria-live="polite"
      aria-label={label ?? "Loading dialog"}
      data-fumetto-ui-chrome="true"
    >
      <div className={styles.fallbackCard}>
        <div className={styles.spinnerWrap} aria-hidden="true">
          <span className={styles.spinner} />
        </div>
        <div className={styles.skeletonLines} aria-hidden="true">
          <InkSkeleton variant="text" width="58%" height={12} />
          <InkSkeleton variant="text" width="84%" height={10} />
        </div>
      </div>
    </div>
  );
});

LazyModalFallback.displayName = "LazyModalFallback";

interface LazyErrorBoundaryProps {
  children: ReactNode;
  errorTitle: string;
  retryLabel: string;
  closeLabel: string;
  onClose?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface LazyErrorBoundaryState {
  error: Error | null;
  retryCount: number;
}

class LazyErrorBoundary extends Component<
  LazyErrorBoundaryProps,
  LazyErrorBoundaryState
> {
  state: LazyErrorBoundaryState = {
    error: null,
    retryCount: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<LazyErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  private readonly handleRetry = () => {
    this.setState((prev) => ({
      error: null,
      retryCount: prev.retryCount + 1,
    }));
  };

  private readonly handleBackdropClick = (
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    if (event.target === event.currentTarget) {
      this.props.onClose?.();
    }
  };

  render(): ReactNode {
    const { error, retryCount } = this.state;
    const { children, errorTitle, retryLabel, closeLabel, onClose } = this.props;

    if (error) {
      return (
        <div
          className={styles.backdrop}
          role="alertdialog"
          aria-modal="true"
          aria-label={errorTitle}
          onClick={this.handleBackdropClick}
          data-fumetto-ui-chrome="true"
        >
          <div className={styles.errorCard}>
            <span className={styles.errorIcon} aria-hidden="true">
              <AlertCircle size={18} strokeWidth={1.8} />
            </span>
            <p className={styles.errorTitle}>{errorTitle}</p>
            {error.message ? (
              <p className={styles.errorDetail}>{error.message}</p>
            ) : null}
            <div className={styles.errorActions}>
              <button
                type="button"
                className={styles.retryBtn}
                onClick={this.handleRetry}
              >
                <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />
                <span>{retryLabel}</span>
              </button>
              {onClose ? (
                <button
                  type="button"
                  className={styles.closeBtn}
                  onClick={onClose}
                >
                  {closeLabel}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      );
    }

    return <React.Fragment key={retryCount}>{children}</React.Fragment>;
  }
}

export interface LazyModalBoundaryProps {
  children: ReactNode;
  /** Custom Suspense fallback. Defaults to centered Ink spinner + skeleton card. */
  fallback?: ReactNode;
  /** Accessible loading label for the default fallback. */
  loadingLabel?: string;
  /** Heading shown if the lazy chunk fails to load after retries. */
  errorTitle?: string;
  /** Label for the retry action button. */
  retryLabel?: string;
  /** Label for the close action button when `onClose` is provided. */
  closeLabel?: string;
  /** Optional dismiss handler for backdrop click or Close button on load error. */
  onClose?: () => void;
  /** Optional error telemetry callback. */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** Changing this key cleanly resets any previous error boundary state. */
  resetKey?: string | number | boolean;
}

/**
 * Combines a retryable ErrorBoundary with `<Suspense>` and a lightweight
 * centered Fika Ink fallback for lazy-loaded heavy editor modals.
 */
export const LazyModalBoundary: React.FC<LazyModalBoundaryProps> = ({
  children,
  fallback,
  loadingLabel,
  errorTitle = "Unable to load dialog",
  retryLabel = "Retry",
  closeLabel = "Close",
  onClose,
  onError,
  resetKey,
}) => (
  <LazyErrorBoundary
    key={resetKey !== undefined ? String(resetKey) : undefined}
    errorTitle={errorTitle}
    retryLabel={retryLabel}
    closeLabel={closeLabel}
    onClose={onClose}
    onError={onError}
  >
    <Suspense fallback={fallback ?? <LazyModalFallback label={loadingLabel} />}>
      {children}
    </Suspense>
  </LazyErrorBoundary>
);

LazyModalBoundary.displayName = "LazyModalBoundary";
