import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import "@/assets/styles/fonts.scss";
import "@/assets/styles/global.scss";
import "./EmbedRoot.module.scss";
import { EditorShell } from "@/components/Editor/EditorShell";
import TypesafeI18n, { useI18nContext } from "@/i18n/i18n-react";
import { loadLocale } from "@/i18n/i18n-util.sync";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { FumettoLocale } from "@/types/comic";
import {
  EMBED_PORTAL_CLASS,
  registerEmbedPortal,
  unregisterEmbedPortal,
} from "@/utils/portal";
import { bindTooltips } from "@/utils/tooltipBindCore";
import {
  applyEmbedLocale,
  ensureEmbedLocalesLoaded,
  normalizeEmbedLocale,
  registerEmbedLocaleSetter,
} from "./localeBridge";
import type { FumettoExportTabs, FumettoMediaUploadHandler } from "./types";

const EMBED_DEFAULT_EXPORT_TABS: Readonly<Required<FumettoExportTabs>> = {
  pdf: true,
  png: true,
  svg: true,
  json: false,
};

const EmbedPortalContext = createContext<HTMLElement | null>(null);

/**
 * Returns the active `.fumetto-embed-portal` DOM node for the nearest `<EmbedRoot />`.
 */
export function useEmbedPortalContainer(): HTMLElement | null {
  return useContext(EmbedPortalContext);
}

export interface EmbedRootProps {
  /** Comic Zustand store instance (defaults to shared `useComicStore`). */
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  /** UI Zustand store instance (defaults to shared `useUiStore`). */
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  /** Initial locale passed into `<TypesafeI18n>`. */
  initialLocale?: FumettoLocale;
  /** Show or hide the editor top toolbar (default: `true`). */
  showTopBar?: boolean;
  /** Show or hide the locale switcher dropdown in the top bar (default: `false` in embed). */
  showLocaleSwitcher?: boolean;
  /** Show or hide built-in standalone demo examples in the file menu (default: `false` in embed). */
  showExamples?: boolean;
  /** Show or hide the File / Examples menu button in the top bar (default: `false` in embed). */
  showFileMenu?: boolean;
  /** Show or hide the Export button in the top bar (default: `true`). */
  showExportButton?: boolean;
  /** Controls which export formats are shown in the Export modal (default: `{ pdf: true, png: true, svg: true, json: false }`). */
  exportTabs?: FumettoExportTabs;
  /** Optional extra CSS class appended to `.fumetto-embed-root`. */
  className?: string;
  /** Optional host-configured static asset base URL (CSS / fonts). */
  assetBaseUrl?: string;
  /** Optional host media upload handler for dropped/picked panel & character images. */
  onMediaUpload?: FumettoMediaUploadHandler;
  /** Optional portal host container override; defaults to `document.body`. */
  portalContainer?: HTMLElement | null;
  /** Enable scoped stage keyboard shortcuts (default: `true`). */
  enableKeyboardShortcuts?: boolean;
  /** Callback tracking the live ComicStage `.comicSheet` DOM element for screenshot capture. */
  onStageElementChange?: (element: Element | null) => void;
  /** Internal: set by `mountFumetto` when host/app/portal elements and tooltips are already managed. */
  managedHost?: boolean;
  /** Internal: `.fumetto-embed-root` host element when `managedHost` is true. */
  hostElement?: HTMLElement | null;
}

interface EmbedLocaleSyncProps {
  locale: FumettoLocale;
  uiStore: StoreApi<UiStore>;
}

const EmbedLocaleSync: React.FC<EmbedLocaleSyncProps> = ({
  locale,
  uiStore,
}) => {
  const { locale: activeI18nLocale, setLocale } = useI18nContext();

  useEffect(() => {
    return registerEmbedLocaleSetter((nextLocale) => {
      loadLocale(nextLocale);
      setLocale(nextLocale);
    }, uiStore);
  }, [setLocale, uiStore]);

  useEffect(() => {
    if (activeI18nLocale !== locale) {
      loadLocale(locale);
      setLocale(locale);
    }
  }, [activeI18nLocale, locale, setLocale]);

  return null;
};

/**
 * Scoped React root for embedded Fumetto instances.
 * Wraps `<EditorShell />` inside `<TypesafeI18n>` and `.fumetto-embed-root` > `.fumetto-embed-app`
 * with a dedicated `.fumetto-embed-portal` mounted on `portalContainer ?? document.body`.
 */
export const EmbedRoot: React.FC<EmbedRootProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  initialLocale,
  showTopBar = true,
  showLocaleSwitcher = false,
  showExamples = false,
  showFileMenu = false,
  showExportButton = true,
  exportTabs,
  className,
  assetBaseUrl,
  onMediaUpload,
  portalContainer: explicitPortalContainer,
  enableKeyboardShortcuts = true,
  onStageElementChange,
  managedHost = false,
  hostElement = null,
}) => {
  ensureEmbedLocalesLoaded();

  const storeLocale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const resolvedLocale = normalizeEmbedLocale(storeLocale ?? initialLocale);
  const [mountLocale] = useState<FumettoLocale>(() => {
    const start = normalizeEmbedLocale(initialLocale ?? storeLocale);
    loadLocale(start);
    return start;
  });

  const resolvedExportTabs = useMemo<FumettoExportTabs>(
    () => ({
      ...EMBED_DEFAULT_EXPORT_TABS,
      ...exportTabs,
    }),
    [exportTabs],
  );

  const rootDivRef = useRef<HTMLDivElement | null>(null);
  const appDivRef = useRef<HTMLDivElement | null>(null);
  const [unmanagedPortalEl, setUnmanagedPortalEl] = useState<HTMLElement | null>(
    null,
  );
  const portalEl = managedHost
    ? (explicitPortalContainer ?? null)
    : unmanagedPortalEl;

  // Sync data-* metadata attributes onto host element when mounted via mountFumetto
  useEffect(() => {
    if (!managedHost || !hostElement) return;
    hostElement.setAttribute("data-fumetto-locale", resolvedLocale);
    hostElement.setAttribute("data-fumetto-readonly", readOnly ? "true" : "false");
    hostElement.setAttribute(
      "data-fumetto-keyboard-shortcuts",
      enableKeyboardShortcuts ? "true" : "false",
    );
    if (assetBaseUrl) {
      hostElement.setAttribute("data-fumetto-asset-base-url", assetBaseUrl);
    } else {
      hostElement.removeAttribute("data-fumetto-asset-base-url");
    }
  }, [
    managedHost,
    hostElement,
    resolvedLocale,
    readOnly,
    enableKeyboardShortcuts,
    assetBaseUrl,
  ]);

  // When rendered directly in React (not via mountFumetto), manage the document.body
  // portal root, portal registry, and single delegated tooltip bindings on both roots.
  useLayoutEffect(() => {
    if (managedHost) return;
    const rootDiv = rootDivRef.current;
    const appDiv = appDivRef.current;
    if (!rootDiv || !appDiv || typeof document === "undefined") return;

    const ownerDoc = rootDiv.ownerDocument ?? document;
    const portalHost =
      explicitPortalContainer ?? ownerDoc.body ?? ownerDoc.documentElement;
    const createdPortal = ownerDoc.createElement("div");
    createdPortal.className = EMBED_PORTAL_CLASS;
    createdPortal.setAttribute("data-fumetto-portal", "true");
    createdPortal.style.cssText =
      "position:fixed;inset:0;z-index:2147483646;pointer-events:none;";
    portalHost.appendChild(createdPortal);

    registerEmbedPortal(rootDiv, createdPortal);
    setUnmanagedPortalEl(createdPortal);

    const disposeAppTooltips = bindTooltips(appDiv);
    const disposePortalTooltips = bindTooltips(createdPortal);

    return () => {
      disposeAppTooltips();
      disposePortalTooltips();
      unregisterEmbedPortal(rootDiv, createdPortal);
      if (createdPortal.parentNode) {
        createdPortal.parentNode.removeChild(createdPortal);
      }
      setUnmanagedPortalEl((prev) => (prev === createdPortal ? null : prev));
    };
  }, [managedHost, explicitPortalContainer]);

  const handleStageSheetRef = useCallback(
    (node: HTMLDivElement | null) => {
      onStageElementChange?.(node);
    },
    [onStageElementChange],
  );

  const handleLocaleChange = useCallback(
    (nextLocale: FumettoLocale) => {
      applyEmbedLocale(nextLocale, { uiStore });
    },
    [uiStore],
  );

  const handleDropPanelImageFile = useCallback(
    async (panelId: string, file: File) => {
      if (!onMediaUpload || uiStore.getState().readOnly) return;
      const doc = comicStore.getState().document;
      const ui = uiStore.getState();
      const page =
        (ui.activePageId
          ? doc.pages.find((p) => p.id === ui.activePageId)
          : undefined) ??
        doc.pages[ui.activePageIndex] ??
        doc.pages[0];
      if (!page) return;

      const uploadedUrl = await onMediaUpload(file, {
        panelId,
        pageId: page.id,
      });
      if (!uploadedUrl) return;

      comicStore.getState().execute({
        type: "panels.setImage",
        payload: {
          pageId: page.id,
          panelId,
          imageUrl: uploadedUrl,
        },
        meta: {
          source: "ui",
          label: "Upload panel image",
          commit: true,
        },
      });
    },
    [comicStore, uiStore, onMediaUpload],
  );

  const handleUploadCharacterImage = useCallback(
    async (file: File): Promise<string> => {
      if (!onMediaUpload) {
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") {
              resolve(reader.result);
            } else {
              reject(new Error("Failed to read character reference image"));
            }
          };
          reader.onerror = () =>
            reject(
              reader.error ?? new Error("Failed to read character reference image"),
            );
          reader.readAsDataURL(file);
        });
      }
      return await onMediaUpload(file);
    },
    [onMediaUpload],
  );

  const shellContent = (
    <EmbedPortalContext.Provider value={portalEl}>
      <TypesafeI18n locale={mountLocale}>
        <EmbedLocaleSync locale={resolvedLocale} uiStore={uiStore} />
        <EditorShell
          comicStore={comicStore}
          uiStore={uiStore}
          hideTopBar={!showTopBar}
          showLocaleSwitcher={showLocaleSwitcher}
          showExamples={showExamples}
          showFileMenu={showFileMenu}
          showExportButton={showExportButton}
          exportTabs={resolvedExportTabs}
          enableKeyboardShortcuts={enableKeyboardShortcuts}
          stageSheetRef={handleStageSheetRef}
          onLocaleChange={handleLocaleChange}
          onDropPanelImageFile={
            onMediaUpload ? handleDropPanelImageFile : undefined
          }
          onUploadCharacterImage={
            onMediaUpload ? handleUploadCharacterImage : undefined
          }
        />
      </TypesafeI18n>
    </EmbedPortalContext.Provider>
  );

  if (managedHost) {
    return shellContent;
  }

  const rootClassName = ["fumetto-embed-root", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={rootDivRef}
      className={rootClassName}
      data-fumetto-locale={resolvedLocale}
      data-fumetto-readonly={readOnly ? "true" : "false"}
      data-fumetto-keyboard-shortcuts={
        enableKeyboardShortcuts ? "true" : "false"
      }
      {...(assetBaseUrl ? { "data-fumetto-asset-base-url": assetBaseUrl } : {})}
    >
      <div ref={appDivRef} className="fumetto-embed-app">
        {shellContent}
      </div>
    </div>
  );
};
