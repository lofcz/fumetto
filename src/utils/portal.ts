export const APP_SHELL_ID = "fumetto-shell";
export const APP_PORTALS_ID = "fumetto-portals";
export const EMBED_ROOT_CLASS = "fumetto-embed-root";
export const EMBED_PORTAL_CLASS = "fumetto-embed-portal";

const FUMETTO_OWNER_SELECTOR = `#${APP_SHELL_ID}, .${EMBED_ROOT_CLASS}, .${EMBED_PORTAL_CLASS}`;

let portalTarget: HTMLElement | null = null;
const embedPortalsByRoot = new WeakMap<HTMLElement, HTMLElement>();
const embedRootsByPortal = new WeakMap<HTMLElement, HTMLElement>();
const activeEmbedPortals: HTMLElement[] = [];

export function setFumettoPortalTarget(target: HTMLElement | null): void {
  portalTarget = target;
}

export function clearFumettoPortalTarget(target: HTMLElement): void {
  if (portalTarget === target) {
    portalTarget = findLastConnectedEmbedPortal();
  }
}

function findLastConnectedEmbedPortal(): HTMLElement | null {
  for (let i = activeEmbedPortals.length - 1; i >= 0; i--) {
    const candidate = activeEmbedPortals[i];
    if (candidate?.isConnected) return candidate;
  }
  return null;
}

/**
 * Registers the paired `.fumetto-embed-portal` (mounted on `document.body` or a
 * host-provided container) for an `.fumetto-embed-root` host element.
 */
export function registerEmbedPortal(
  embedRoot: HTMLElement,
  portal: HTMLElement,
): void {
  embedPortalsByRoot.set(embedRoot, portal);
  embedRootsByPortal.set(portal, embedRoot);
  const existingIdx = activeEmbedPortals.indexOf(portal);
  if (existingIdx !== -1) {
    activeEmbedPortals.splice(existingIdx, 1);
  }
  activeEmbedPortals.push(portal);
  portalTarget = portal;
}

/**
 * Unregisters an embed portal on teardown and updates the active fallback target.
 */
export function unregisterEmbedPortal(
  embedRoot: HTMLElement,
  portal: HTMLElement,
): void {
  if (embedPortalsByRoot.get(embedRoot) === portal) {
    embedPortalsByRoot.delete(embedRoot);
  }
  if (embedRootsByPortal.get(portal) === embedRoot) {
    embedRootsByPortal.delete(portal);
  }
  const idx = activeEmbedPortals.indexOf(portal);
  if (idx !== -1) {
    activeEmbedPortals.splice(idx, 1);
  }
  if (portalTarget === portal) {
    portalTarget = findLastConnectedEmbedPortal();
  }
}

export function getEmbedPortalForRoot(
  embedRoot: Element | null | undefined,
): HTMLElement | null {
  if (!(embedRoot instanceof HTMLElement)) return null;
  const registered = embedPortalsByRoot.get(embedRoot);
  if (registered?.isConnected) return registered;
  const scoped = embedRoot.querySelector<HTMLElement>(
    `:scope > .${EMBED_PORTAL_CLASS}`,
  );
  if (scoped?.isConnected) return scoped;
  return null;
}

export function getEmbedRootForPortal(
  portal: Element | null | undefined,
): HTMLElement | null {
  if (!(portal instanceof HTMLElement)) return null;
  return embedRootsByPortal.get(portal) ?? null;
}

/**
 * Overlay mount for the standalone app.
 * Mounts inside `#fumetto-shell` (falling back to `.fumetto-root` or
 * `document.documentElement`).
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
  } else if (document.body) {
    document.body.appendChild(portals);
  } else {
    document.documentElement.appendChild(portals);
  }
  return portals;
}

export function getFumettoPortalTarget(): HTMLElement {
  if (portalTarget?.isConnected) {
    return portalTarget;
  }
  const activeEmbed = findLastConnectedEmbedPortal();
  if (activeEmbed) {
    return activeEmbed;
  }
  if (document.getElementById(APP_SHELL_ID) || document.querySelector(".fumetto-root")) {
    return ensureAppPortalRoot();
  }
  return document.body ?? document.documentElement;
}

/**
 * Resolves the portal target for modals, popovers, and tooltips:
 * - Embed mode: the `.fumetto-embed-portal` registered for the anchor's
 *   `.fumetto-embed-root` (mounted on `document.body` / host `portalContainer`),
 *   or the active `.fumetto-embed-portal` if already inside a portal.
 * - Standalone mode: `#fumetto-portals` inside `#fumetto-shell`.
 * - Fallback: active registered embed portal -> `#fumetto-portals` -> `document.body`.
 */
export function resolveFumettoPortalTarget(el?: Element | null): HTMLElement {
  const directPortal = el?.closest<HTMLElement>(`.${EMBED_PORTAL_CLASS}`);
  if (directPortal?.isConnected) return directPortal;

  const embedRoot = el?.closest<HTMLElement>(`.${EMBED_ROOT_CLASS}`);
  if (embedRoot) {
    const paired = getEmbedPortalForRoot(embedRoot);
    if (paired) return paired;
    const activeEmbed = findLastConnectedEmbedPortal();
    if (activeEmbed) return activeEmbed;
    return embedRoot;
  }

  if (el?.closest(`#${APP_SHELL_ID}`)) {
    return ensureAppPortalRoot();
  }

  return getFumettoPortalTarget();
}

function toDeepElement(target: EventTarget | null | undefined): Element | null {
  if (!target) return null;
  let el: Element | null = null;
  if (typeof Element !== "undefined" && target instanceof Element) {
    el = target;
  } else if (typeof Node !== "undefined" && target instanceof Node) {
    el = target.parentElement;
  }
  while (
    el &&
    "shadowRoot" in el &&
    (el as HTMLElement).shadowRoot?.activeElement
  ) {
    const inner = (el as HTMLElement).shadowRoot!.activeElement;
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

function nodeInsideContainer(
  container: Element | null | undefined,
  node: Element | null,
): boolean {
  if (!container || !node) return false;
  if (container.contains(node)) return true;
  let current: Node | null = node;
  while (current) {
    if (current === container) return true;
    if (current.parentNode) {
      current = current.parentNode;
    } else {
      const root = current.getRootNode?.();
      if (root && "host" in root) {
        current = (root as ShadowRoot).host;
      } else {
        break;
      }
    }
  }
  return false;
}

/**
 * Returns `true` only when `event` (via `composedPath()`, `event.target`, or
 * `document.activeElement`) originates inside Fumetto (`.fumetto-embed-root`,
 * `.fumetto-embed-portal`, or `#fumetto-shell`).
 *
 * When `rootEl` is provided and lives inside a specific `.fumetto-embed-root`
 * or `#fumetto-shell`, ownership is narrowed to that instance's root and its
 * paired portal so host inputs and sibling embeds are never hijacked.
 */
export function isFumettoOwnedEvent(
  event: Event,
  rootEl?: Element | null,
): boolean {
  const candidates: Element[] = [];
  const pushCandidate = (target: EventTarget | null | undefined) => {
    const el = toDeepElement(target);
    if (el && !candidates.includes(el)) {
      candidates.push(el);
    }
  };

  if (typeof event.composedPath === "function") {
    const path = event.composedPath();
    for (let i = 0; i < path.length; i++) {
      const el = toDeepElement(path[i]);
      if (el) {
        if (!candidates.includes(el)) candidates.push(el);
        break;
      }
    }
  }
  pushCandidate(event.target);

  if (typeof document !== "undefined") {
    const activeEl = toDeepElement(document.activeElement);
    if (
      activeEl &&
      activeEl !== document.body &&
      activeEl !== document.documentElement
    ) {
      pushCandidate(activeEl);
    }
  }

  if (rootEl) {
    const embedRoot = rootEl.closest<HTMLElement>(`.${EMBED_ROOT_CLASS}`);
    if (embedRoot) {
      const pairedPortal = getEmbedPortalForRoot(embedRoot);
      return candidates.some((el) => {
        if (nodeInsideContainer(embedRoot, el)) return true;
        if (pairedPortal && nodeInsideContainer(pairedPortal, el)) return true;
        if (!pairedPortal) {
          const portalAncestor = el.closest<HTMLElement>(
            `.${EMBED_PORTAL_CLASS}`,
          );
          if (portalAncestor) {
            const owner = getEmbedRootForPortal(portalAncestor);
            if (!owner || owner === embedRoot) return true;
          }
        }
        return false;
      });
    }

    const shell = rootEl.closest<HTMLElement>(`#${APP_SHELL_ID}`);
    if (shell) {
      return candidates.some((el) => nodeInsideContainer(shell, el));
    }

    const fallbackRoot = rootEl.closest(".fumetto-root") ?? rootEl;
    return candidates.some(
      (el) =>
        nodeInsideContainer(fallbackRoot, el) ||
        Boolean(el.closest(FUMETTO_OWNER_SELECTOR)),
    );
  }

  return candidates.some((el) => Boolean(el.closest(FUMETTO_OWNER_SELECTOR)));
}
