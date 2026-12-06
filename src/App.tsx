import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { EditorShell } from "@/components/Editor/EditorShell";
import {
  createDemoStarterDocument,
  type DemoStarterId,
} from "@/demo/DemoGallery";
import styles from "@/demo/Demo.module.scss";
import { loadAllLocales, loadLocale } from "@/i18n/i18n-util.sync";
import {
  getFumettoLocale,
  isFumettoLocale,
  setFumettoLocale,
  subscribeFumettoLocale,
} from "@/i18n/locale";
import { FumettoI18nProvider, useI18nContext } from "@/i18n/useI18n";
import { useComicStore } from "@/store/comicStore";
import {
  loadDraftFromIndexedDb,
  loadUiPreferences,
  saveDraftToIndexedDb,
  saveUiPreferences,
} from "@/store/persistence";
import { useUiStore } from "@/store/uiStore";
import type { FumettoDocument, FumettoLocale } from "@/types/comic";
import { bindTooltips } from "@/utils/tooltipBindCore";

const VALID_DEMO_STARTER_IDS: ReadonlySet<string> = new Set<DemoStarterId>([
  "photosynthesis",
  "pythagoras-math",
  "velvet-revolution",
  "first-aid",
  "bees-worksheet",
  "coloring-fable",
  "blank",
]);

const AUTOSAVE_DEBOUNCE_MS = 800;

function readStarterFromUrl(): DemoStarterId | null {
  if (typeof window === "undefined") return null;
  try {
    const param = new URLSearchParams(window.location.search).get("starter");
    if (param && VALID_DEMO_STARTER_IDS.has(param)) {
      return param as DemoStarterId;
    }
  } catch {
    // Ignore non-standard location environments
  }
  return null;
}

function inferStarterIdFromDoc(doc: FumettoDocument): DemoStarterId | null {
  const demoId = doc.meta?.demoStarterId;
  if (typeof demoId === "string" && VALID_DEMO_STARTER_IDS.has(demoId)) {
    return demoId as DemoStarterId;
  }
  const starterId = doc.meta?.starterId;
  if (starterId === "illustrated-science") return "photosynthesis";
  if (starterId === "pythagoras-math") return "pythagoras-math";
  if (starterId === "velvet-revolution") return "velvet-revolution";
  if (starterId === "wordless-first-aid") return "first-aid";
  if (starterId === "worksheet-dialogue") return "bees-worksheet";
  if (starterId === "coloring-fable") return "coloring-fable";
  return null;
}

function resolveInitialLocale(explicitLocale?: FumettoLocale): FumettoLocale {
  if (explicitLocale && isFumettoLocale(explicitLocale)) {
    return explicitLocale;
  }
  if (typeof window !== "undefined") {
    try {
      const urlLocale = new URLSearchParams(window.location.search).get(
        "locale",
      );
      if (urlLocale && isFumettoLocale(urlLocale)) {
        return urlLocale;
      }
    } catch {
      // Ignore invalid location objects
    }
  }
  const saved = loadUiPreferences();
  if (saved.locale && isFumettoLocale(saved.locale)) {
    return saved.locale;
  }
  return getFumettoLocale();
}

interface I18nLocaleSyncProps {
  locale: FumettoLocale;
}

const I18nLocaleSync: React.FC<I18nLocaleSyncProps> = ({ locale }) => {
  const { locale: currentI18nLocale, setLocale } = useI18nContext();

  useEffect(() => {
    if (currentI18nLocale !== locale) {
      loadLocale(locale);
      setLocale(locale);
    }
  }, [currentI18nLocale, locale, setLocale]);

  return null;
};

export interface AppProps {
  initialLocale?: FumettoLocale;
  initialStarterId?: DemoStarterId;
  /** @deprecated DemoBanner has been removed; kept optional for caller compatibility. */
  showDemoBanner?: boolean;
}

export const App: React.FC<AppProps> = ({
  initialLocale: explicitLocale,
  initialStarterId,
}) => {
  const [locale, setLocaleState] = useState<FumettoLocale>(() => {
    loadAllLocales();
    const resolved = resolveInitialLocale(explicitLocale);
    setFumettoLocale(resolved);
    return resolved;
  });

  const [activeStarterId, setActiveStarterId] = useState<DemoStarterId | null>(
    () => initialStarterId ?? readStarterFromUrl() ?? "photosynthesis",
  );
  const [hydrated, setHydrated] = useState(false);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const starterVersionRef = useRef<number>(0);
  const skipAutosaveRef = useRef<boolean>(true);

  // Bind delegated Fika Tippy tooltips on mount
  useEffect(() => {
    const root = shellRef.current;
    if (!root) return;
    return bindTooltips(root);
  }, []);

  const loadDocumentIntoStores = useCallback(
    (doc: FumettoDocument, starterId: DemoStarterId | null) => {
      useComicStore.getState().resetDocument(doc);
      const nextVersion = useComicStore.getState().documentVersion;
      starterVersionRef.current = nextVersion;

      const ui = useUiStore.getState();
      ui.setActivePageId(doc.pages[0]?.id ?? null);
      ui.setActivePageIndex(0);
      ui.clearSelection();
      ui.resetViewport();

      setActiveStarterId(starterId);
    },
    [],
  );

  // Sync locale updates originating from EditorShell / TopBar or external callers
  useEffect(() => {
    if (useUiStore.getState().locale !== locale) {
      useUiStore.getState().setLocale(locale);
    }

    return subscribeFumettoLocale((nextLocale) => {
      setLocaleState((prev) => (prev === nextLocale ? prev : nextLocale));
      if (useUiStore.getState().locale !== nextLocale) {
        useUiStore.getState().setLocale(nextLocale);
      }
      saveUiPreferences({ locale: nextLocale });
    });
  }, [locale]);

  // Hydrate initial comic from URL ?starter=..., IndexedDB draft, or default starter
  useEffect(() => {
    let cancelled = false;

    const bootstrapDocument = async () => {
      const requestedStarter = initialStarterId ?? readStarterFromUrl();
      if (requestedStarter) {
        const doc = createDemoStarterDocument(requestedStarter, locale);
        if (!cancelled) {
          loadDocumentIntoStores(doc, requestedStarter);
          setHydrated(true);
          skipAutosaveRef.current = false;
        }
        return;
      }

      let draft: FumettoDocument | null = null;
      try {
        draft = await loadDraftFromIndexedDb();
      } catch {
        draft = null;
      }

      if (cancelled) return;

      if (draft && draft.pages.length > 0) {
        loadDocumentIntoStores(draft, inferStarterIdFromDoc(draft));
      } else {
        const starterDoc = createDemoStarterDocument("photosynthesis", locale);
        loadDocumentIntoStores(starterDoc, "photosynthesis");
      }

      setHydrated(true);
      skipAutosaveRef.current = false;
    };

    void bootstrapDocument();

    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced IndexedDB autosave whenever documentVersion advances
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = useComicStore.subscribe((state, prevState) => {
      if (skipAutosaveRef.current) return;
      if (state.documentVersion === prevState.documentVersion) return;

      if (timer !== null) {
        clearTimeout(timer);
      }
      const snapshot = state.document;
      timer = setTimeout(() => {
        timer = null;
        void saveDraftToIndexedDb(snapshot).catch(() => {
          // Ignore storage quota or private-mode IndexedDB errors
        });
      }, AUTOSAVE_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, []);

  const handleSelectStarter = useCallback(
    (id: DemoStarterId) => {
      const nextDoc = createDemoStarterDocument(id, locale);
      loadDocumentIntoStores(nextDoc, id);
      void saveDraftToIndexedDb(nextDoc).catch(() => {
        // Ignore IndexedDB errors in restricted environments
      });
    },
    [loadDocumentIntoStores, locale],
  );

  const handleImportDocument = useCallback((nextDoc: FumettoDocument) => {
    setActiveStarterId(inferStarterIdFromDoc(nextDoc));
    void saveDraftToIndexedDb(nextDoc).catch(() => {
      // Ignore IndexedDB errors in restricted environments
    });
  }, []);

  const handleChangeLocale = useCallback(
    (nextLocale: FumettoLocale) => {
      if (!isFumettoLocale(nextLocale)) return;
      loadLocale(nextLocale);
      setFumettoLocale(nextLocale);
      setLocaleState(nextLocale);
      useUiStore.getState().setLocale(nextLocale);
      saveUiPreferences({ locale: nextLocale });

      // If the user hasn't modified the active starter comic yet, switch its copy too
      const currentVersion = useComicStore.getState().documentVersion;
      if (
        activeStarterId &&
        currentVersion === starterVersionRef.current
      ) {
        const localizedStarter = createDemoStarterDocument(
          activeStarterId,
          nextLocale,
        );
        loadDocumentIntoStores(localizedStarter, activeStarterId);
      }
    },
    [activeStarterId, loadDocumentIntoStores],
  );

  return (
    <FumettoI18nProvider locale={locale}>
      <I18nLocaleSync locale={locale} />
      <div id="fumetto-shell" ref={shellRef} className={styles.appShell}>
        <div className={styles.editorViewport}>
          {hydrated ? (
            <EditorShell
              activeStarterId={activeStarterId}
              onSelectStarter={handleSelectStarter}
              onImportDocument={handleImportDocument}
              onLocaleChange={handleChangeLocale}
              showLocaleSwitcher={true}
              showExamples={true}
              showFileMenu={true}
              showExportButton={true}
              exportTabs={{ pdf: true, png: true, svg: true, json: true }}
            />
          ) : (
            <div className={styles.loadingScreen} role="status" aria-label="Loading">
              <span className={styles.loadingDot} aria-hidden="true" />
            </div>
          )}
        </div>
        <div id="fumetto-portals" />
      </div>
    </FumettoI18nProvider>
  );
};

export default App;
