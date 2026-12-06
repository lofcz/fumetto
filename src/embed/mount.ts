import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setFumettoAiPageInsert } from "@/configs/aiPageInsert";
import { createComicStore } from "@/store/comicStore";
import { createUiStore, useUiStore } from "@/store/uiStore";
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

  // Create an isolated container inside `host` so remounts never reuse a React 19 root node
  const mountContainer = host.ownerDocument.createElement("div");
  mountContainer.setAttribute("data-fumetto-mount", "true");
  mountContainer.style.width = "100%";
  mountContainer.style.height = "100%";
  mountContainer.style.minWidth = "0";
  mountContainer.style.minHeight = "0";
  mountContainer.style.display = "flex";
  mountContainer.style.flexDirection = "column";
  host.appendChild(mountContainer);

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

    if (mountContainer.parentNode === host) {
      host.removeChild(mountContainer);
    }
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
    root = createRoot(mountContainer);
    root.render(
      createElement(EmbedRoot, {
        comicStore,
        uiStore,
        initialLocale,
        showTopBar: options.showTopBar ?? true,
        className: options.className,
        assetBaseUrl: options.assetBaseUrl,
        onMediaUpload: options.onMediaUpload,
        portalContainer: options.portalContainer,
        enableKeyboardShortcuts: options.enableKeyboardShortcuts ?? true,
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
