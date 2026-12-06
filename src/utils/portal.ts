export const APP_SHELL_ID = "fumetto-shell";
export const APP_PORTALS_ID = "fumetto-portals";
export const EMBED_ROOT_CLASS = "fumetto-embed-root";
export const EMBED_PORTAL_CLASS = "fumetto-embed-portal";

let portalTarget: HTMLElement | null = null;

export function setFumettoPortalTarget(target: HTMLElement | null): void {
  portalTarget = target;
}

export function clearFumettoPortalTarget(target: HTMLElement): void {
  if (portalTarget === target) {
    portalTarget = null;
  }
}

/**
 * Overlay mount for the standalone app.
 * Mounts inside `#fumetto-shell` (falling back to `.fumetto-root` or
 * `document.documentElement`) — never `document.body`.
 */
export function ensureAppPortalRoot(): HTMLElement {
  const existing = document.getElementById(APP_PORTALS_ID);
  if (existing instanceof HTMLElement) {
    return existing;
  }

  const portals = document.createElement("div");
  portals.id = APP_PORTALS_ID;
  const shell =
    document.getElementById(APP_SHELL_ID) ??
    document.querySelector<HTMLElement>(".fumetto-root");
  if (shell) {
    shell.appendChild(portals);
  } else {
    document.documentElement.appendChild(portals);
  }
  return portals;
}

export function getFumettoPortalTarget(): HTMLElement {
  if (portalTarget?.isConnected) {
    return portalTarget;
  }
  return ensureAppPortalRoot();
}

/**
 * Resolves the portal target for tooltips and floating overlays:
 * - Embed mode: the element's own `.fumetto-embed-portal` inside its
 *   `.fumetto-embed-root` (or the embed root itself if no portal child exists).
 * - Standalone mode: `#fumetto-portals` inside `#fumetto-shell`.
 * Never falls back to `document.body`.
 */
export function resolveFumettoPortalTarget(el?: Element | null): HTMLElement {
  const embedRoot = el?.closest(`.${EMBED_ROOT_CLASS}`);
  if (embedRoot instanceof HTMLElement) {
    const scoped = embedRoot.querySelector<HTMLElement>(
      `:scope > .${EMBED_PORTAL_CLASS}`,
    );
    if (scoped?.isConnected) return scoped;
    return embedRoot;
  }

  const directPortal = el?.closest<HTMLElement>(`.${EMBED_PORTAL_CLASS}`);
  if (directPortal?.isConnected) return directPortal;

  if (el?.closest(`#${APP_SHELL_ID}`)) {
    return ensureAppPortalRoot();
  }

  return getFumettoPortalTarget();
}
