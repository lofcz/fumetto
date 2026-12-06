declare let __webpack_public_path__: string;
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import "./EmbedRoot.module.scss";
import { setFumettoAiPageInsert } from "@/configs/aiPageInsert";
import { createComicStore } from "@/store/comicStore";
import { createUiStore, useUiStore } from "@/store/uiStore";
import {
  EMBED_PORTAL_CLASS,
  EMBED_ROOT_CLASS,
  registerEmbedPortal,
  unregisterEmbedPortal,
} from "@/utils/portal";
import { bindTooltips } from "@/utils/tooltipBindCore";
import { createFumettoController } from "./createController";
import { EmbedRoot } from "./EmbedRoot";
import { ensureEmbedLocalesLoaded, normalizeEmbedLocale } from "./localeBridge";
import type {
  FumettoController,
  FumettoMountOptions,
  FumettoMountResult,
} from "./types";

const activeMountsByHost = new WeakMap<HTMLElement, FumettoMountResult>();
const activeTeardownByController = new WeakMap<FumettoController, () => void>();

/**
 * Mounts the embedded Fumetto educational comic editor into `host` using React 19 `createRoot`,
 * wired to the typed Agentic Bridge and imperative `FumettoController`.
 */
export function mountFumetto(
  host: HTMLElement,
  options: FumettoMountOptions = {},
): FumettoMountResult {
  if (!host || typeof host.appendChild !== "function") {
    throw new Error("mountFumetto requires a valid host HTMLElement.");
  }

  // Deterministically tear down any previous mount on the same host element
  const existing = activeMountsByHost.get(host);
  if (existing) {
    existing.destroy();
  }

  // Defense-in-depth: align webpack/rspack public path if host provides assetBaseUrl
  if (options.assetBaseUrl) {
    __webpack_public_path__ = options.assetBaseUrl.endsWith("/")
      ? options.assetBaseUrl
      : `${options.assetBaseUrl}/`;
  }

  ensureEmbedLocalesLoaded();

  const initialLocale = normalizeEmbedLocale(
    options.locale ?? options.document?.locale ?? useUiStore.getState().locale,
  );

  // Isolate Zustand stores per mount so simultaneous or overlapping mounts never clobber each other
  const comicStore = createComicStore(options.document);
  const uiStore = createUiStore({
    locale: initialLocale,
    readOnly: options.readOnly ?? false,
    activePageIndex: 0,
    activePageId: comicStore.getState().document.pages[0]?.id ?? null,
  });

  const ownerDoc = host.ownerDocument ?? document;

  // Apply `.fumetto-embed-root` ONCE on `host` (restored cleanly on teardown)
  const hadEmbedRootClass = host.classList.contains(EMBED_ROOT_CLASS);
  if (!hadEmbedRootClass) {
    host.classList.add(EMBED_ROOT_CLASS);
  }
  const extraClassTokens = (options.className ?? "")
    .split(/\s+/)
    .filter((token) => token.length > 0 && !host.classList.contains(token));
  for (const token of extraClassTokens) {
    host.classList.add(token);
  }

  // Create isolated `.fumetto-embed-app` inside `host` so remounts never reuse a React 19 root node
  const appRoot = ownerDoc.createElement("div");
  appRoot.className = "fumetto-embed-app";
  appRoot.setAttribute("data-fumetto-mount", "true");
  host.appendChild(appRoot);

  // Mount `.fumetto-embed-portal` on `options.portalContainer ?? document.body` so host
  // `overflow: hidden`, `transform`, or `contain` ancestors never clip/shift popovers or fullscreen playback
  const portalHost =
    options.portalContainer ?? ownerDoc.body ?? ownerDoc.documentElement;
  const portalRoot = ownerDoc.createElement("div");
  portalRoot.className = EMBED_PORTAL_CLASS;
  portalRoot.setAttribute("data-fumetto-portal", "true");
  portalRoot.style.cssText =
    "position:fixed;inset:0;z-index:2147483646;pointer-events:none;";
  portalHost.appendChild(portalRoot);
  registerEmbedPortal(host, portalRoot);

  const unbindAppTooltips = bindTooltips(appRoot);
  const unbindPortalTooltips = bindTooltips(portalRoot);

  const stageElementRef: { current: Element | null } = { current: null };

  let tornDown = false;
  let root: Root | null = null;
  let controller!: FumettoController;
  let mountResult!: FumettoMountResult;

  const teardown = (): void => {
    if (tornDown) return;
    tornDown = true;

    if (activeMountsByHost.get(host) === mountResult) {
      activeMountsByHost.delete(host);
    }
    if (controller) {
      activeTeardownByController.delete(controller);
    }
    stageElementRef.current = null;

    unbindAppTooltips();
    unbindPortalTooltips();

    if (controller) {
      controller.destroy();
    } else {
      setFumettoAiPageInsert(null);
    }

    const currentRoot = root;
    root = null;
    if (currentRoot) {
      try {
        currentRoot.unmount();
      } catch {
        // Ignore unmount errors if host already detached the container
      }
    }

    if (appRoot.parentNode === host) {
      host.removeChild(appRoot);
    }

    unregisterEmbedPortal(host, portalRoot);
    if (portalRoot.parentNode) {
      portalRoot.parentNode.removeChild(portalRoot);
    }

    if (!hadEmbedRootClass) {
      host.classList.remove(EMBED_ROOT_CLASS);
    }
    for (const token of extraClassTokens) {
      host.classList.remove(token);
    }
    host.removeAttribute("data-fumetto-locale");
    host.removeAttribute("data-fumetto-readonly");
    host.removeAttribute("data-fumetto-keyboard-shortcuts");
    host.removeAttribute("data-fumetto-asset-base-url");
  };

  controller = createFumettoController({
    initialDocument: options.document,
    initialLocale,
    initialReadOnly: options.readOnly ?? false,
    initialAiPageInsert: options.aiPageInsert ?? null,
    comicStore,
    uiStore,
    onChange: options.onChange,
    onChangeDebounceMs: options.onChangeDebounceMs,
    getStageElement: () => stageElementRef.current,
    onDestroy: teardown,
  });

  mountResult = {
    controller,
    destroy: teardown,
    unmount: teardown,
  };

  activeMountsByHost.set(host, mountResult);
  activeTeardownByController.set(controller, teardown);

  try {
    root = createRoot(appRoot);
    root.render(
      createElement(EmbedRoot, {
        comicStore,
        uiStore,
        initialLocale,
        showTopBar: options.showTopBar ?? true,
        showLocaleSwitcher: options.showLocaleSwitcher ?? false,
        showExamples: options.showExamples ?? false,
        showFileMenu: options.showFileMenu ?? false,
        showExportButton: options.showExportButton ?? true,
        exportTabs: options.exportTabs,
        className: options.className,
        assetBaseUrl: options.assetBaseUrl,
        onMediaUpload: options.onMediaUpload,
        portalContainer: portalRoot,
        enableKeyboardShortcuts: options.enableKeyboardShortcuts ?? true,
        managedHost: true,
        hostElement: host,
        onStageElementChange: (el: Element | null) => {
          stageElementRef.current = el;
        },
      }),
    );
  } catch (error) {
    teardown();
    throw error;
  }

  if (options.onReady && !tornDown) {
    options.onReady(controller);
  }

  return mountResult;
}

/**
 * Deterministically unmounts a mounted Fumetto instance by host `HTMLElement`,
 * `FumettoMountResult`, or `FumettoController`.
 */
export function unmountFumetto(
  target: HTMLElement | FumettoMountResult | FumettoController | null | undefined,
): void {
  if (!target) return;

  if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement) {
    const mounted = activeMountsByHost.get(target);
    mounted?.destroy();
    return;
  }

  if (typeof target === "object") {
    if ("controller" in target && typeof target.destroy === "function") {
      target.destroy();
      return;
    }
    const teardown = activeTeardownByController.get(target as FumettoController);
    if (teardown) {
      teardown();
      return;
    }
    if ("destroy" in target && typeof target.destroy === "function") {
      target.destroy();
    }
  }
}
