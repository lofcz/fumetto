import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import "@/assets/styles/fonts.scss";
import "@/assets/styles/global.scss";
import { EditorShell } from "@/components/Editor/EditorShell";
import TypesafeI18n, { useI18nContext } from "@/i18n/i18n-react";
import { loadLocale } from "@/i18n/i18n-util.sync";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { FumettoLocale } from "@/types/comic";
import { bindTooltips } from "@/utils/tooltipBindCore";
import {
  applyEmbedLocale,
  ensureEmbedLocalesLoaded,
  normalizeEmbedLocale,
  registerEmbedLocaleSetter,
} from "./localeBridge";
import type { FumettoMediaUploadHandler } from "./types";

const EmbedPortalContext = createContext<HTMLElement | null>(null);

/**
 * Returns the active `.fumetto-embed-portal` DOM node inside the nearest `<EmbedRoot />`.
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
  /** Optional extra CSS class appended to `.fumetto-embed-root`. */
  className?: string;
  /** Optional host-configured static asset base URL (CSS / fonts). */
  assetBaseUrl?: string;
  /** Optional host media upload handler for dropped/picked panel & character images. */
  onMediaUpload?: FumettoMediaUploadHandler;
  /** Optional portal container override; defaults to the built-in `.fumetto-embed-portal`. */
  portalContainer?: HTMLElement | null;
  /** Enable scoped stage keyboard shortcuts (default: `true`). */
  enableKeyboardShortcuts?: boolean;
  /** Callback tracking the live ComicStage `.comicSheet` DOM element for screenshot capture. */
  onStageElementChange?: (element: Element | null) => void;
}

interface EmbedLocaleSyncProps {
  locale: FumettoLocale;
}

const EmbedLocaleSync: React.FC<EmbedLocaleSyncProps> = ({ locale }) => {
  const { locale: activeI18nLocale, setLocale } = useI18nContext();

  useEffect(() => {
    return registerEmbedLocaleSetter((nextLocale) => {
      loadLocale(nextLocale);
      setLocale(nextLocale);
    });
  }, [setLocale]);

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
 * Wraps `<EditorShell />` inside `<TypesafeI18n>` and `.fumetto-embed-root`
 * with a dedicated `.fumetto-embed-portal` container for modals/popovers.
 */
export const EmbedRoot: React.FC<EmbedRootProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  initialLocale,
  showTopBar = true,
  className,
  assetBaseUrl,
  onMediaUpload,
  portalContainer: explicitPortalContainer,
  enableKeyboardShortcuts = true,
  onStageElementChange,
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

  const rootDivRef = useRef<HTMLDivElement | null>(null);
  const portalDivRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = rootDivRef.current;
    if (!root) return;
    return bindTooltips(root);
  }, []);
  const [portalEl, setPortalEl] = useState<HTMLElement | null>(
    explicitPortalContainer ?? null,
  );

  const handlePortalRef = useCallback(
    (node: HTMLDivElement | null) => {
      portalDivRef.current = node;
      setPortalEl(explicitPortalContainer ?? node);
    },
    [explicitPortalContainer],
  );

  useEffect(() => {
    if (explicitPortalContainer !== undefined) {
      setPortalEl(explicitPortalContainer ?? portalDivRef.current);
    }
  }, [explicitPortalContainer]);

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

  const handleKeyDownBubble = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (enableKeyboardShortcuts) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      // Prevent stage-level window keyboard shortcuts inside this embed when disabled
      e.nativeEvent.stopImmediatePropagation?.();
      e.stopPropagation();
    },
    [enableKeyboardShortcuts],
  );

  const rootClassName = ["fumetto-embed-root", className].filter(Boolean).join(" ");

  return (
    <div
      ref={rootDivRef}
      className={rootClassName}
      data-fumetto-locale={resolvedLocale}
      data-fumetto-readonly={readOnly ? "true" : "false"}
      data-fumetto-keyboard-shortcuts={enableKeyboardShortcuts ? "true" : "false"}
      {...(assetBaseUrl ? { "data-fumetto-asset-base-url": assetBaseUrl } : {})}
      onKeyDown={handleKeyDownBubble}
      onKeyUp={handleKeyDownBubble}
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <EmbedPortalContext.Provider value={portalEl}>
        <TypesafeI18n locale={mountLocale}>
          <EmbedLocaleSync locale={resolvedLocale} />
          <EditorShell
            comicStore={comicStore}
            uiStore={uiStore}
            hideTopBar={!showTopBar}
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
      <div
        ref={handlePortalRef}
        className="fumetto-embed-portal"
        data-fumetto-portal="true"
      />
    </div>
  );
};
