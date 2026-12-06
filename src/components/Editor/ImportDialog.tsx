import { ArrowLeftRight, X } from "lucide-react";
import {
  type ChangeEvent,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  InkDialog,
  InkDialogChoice,
  InkDialogChoices,
  InkDialogIntro,
  JobProgressOverlay,
  type JobProgressLabels,
} from "@/components/ui";
import { useI18nContext } from "@/i18n/useI18n";
import { migrateFumettoDocument } from "@/model/serialization";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { FumettoDocument, FumettoLocale } from "@/types/comic";

export interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Optional JSON file already chosen by the caller. When omitted, clicking Replace opens a file picker. */
  file?: File | null;
  /** Optional isolated comic store instance (defaults to shared `useComicStore`). */
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  /** Optional isolated UI store instance (defaults to shared `useUiStore`). */
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  /** Optional callback fired after a valid comic document has been imported. */
  onImported?: (doc: FumettoDocument) => void;
}

interface ImportDialogCopy {
  kicker: string;
  title: string;
  subtitleWithFile: (fileName: string) => string;
  subtitleDefault: string;
  replaceTitle: string;
  replaceHint: string;
  cancelTitle: string;
  cancelHint: string;
  importing: string;
  preparing: string;
  finishing: string;
  pageProgress: (params: { current: number; total: number }) => string;
  invalidFileError: string;
}

const IMPORT_COPY: Record<FumettoLocale, ImportDialogCopy> = {
  en: {
    kicker: "Import JSON",
    title: "Import comic file?",
    subtitleWithFile: (fileName) =>
      `Ready to load "${fileName}". This replaces the pages in the current comic (you can still undo).`,
    subtitleDefault:
      "Choose a Fumetto JSON comic file to load. This replaces the current comic (you can still undo).",
    replaceTitle: "Replace current comic",
    replaceHint: "Load the imported JSON comic into the editor.",
    cancelTitle: "Cancel",
    cancelHint: "Keep the current comic unchanged.",
    importing: "Importing…",
    preparing: "Reading file…",
    finishing: "Loading comic…",
    pageProgress: ({ current, total }) => `Page ${current} of ${total}`,
    invalidFileError:
      "This file is not a valid Fumetto comic JSON document. Check the file and try again.",
  },
  cs: {
    kicker: "Import JSON",
    title: "Importovat soubor komiksu?",
    subtitleWithFile: (fileName) =>
      `Připraveno k načtení „${fileName}“. Nahradí stránky aktuálního komiksu (lze vrátit krokem Zpět).`,
    subtitleDefault:
      "Vyberte JSON soubor komiksu Fumetto. Nahradí aktuální komiks (lze vrátit krokem Zpět).",
    replaceTitle: "Nahradit aktuální komiks",
    replaceHint: "Načte importovaný JSON komiks do editoru.",
    cancelTitle: "Zrušit",
    cancelHint: "Ponechá aktuální komiks beze změny.",
    importing: "Probíhá import…",
    preparing: "Načítáme soubor…",
    finishing: "Připravujeme komiks…",
    pageProgress: ({ current, total }) => `Strana ${current} z ${total}`,
    invalidFileError:
      "Tento soubor není platný JSON komiks Fumetto. Zkontrolujte soubor a zkuste to znovu.",
  },
  sk: {
    kicker: "Import JSON",
    title: "Importovať súbor komiksu?",
    subtitleWithFile: (fileName) =>
      `Pripravené na načítanie „${fileName}“. Nahradí strany aktuálneho komiksu (možno vrátiť krokom Späť).`,
    subtitleDefault:
      "Vyberte JSON súbor komiksu Fumetto. Nahradí aktuálny komiks (možno vrátiť krokom Späť).",
    replaceTitle: "Nahradiť aktuálny komiks",
    replaceHint: "Načíta importovaný JSON komiks do editora.",
    cancelTitle: "Zrušiť",
    cancelHint: "Ponechá aktuálny komiks bez zmeny.",
    importing: "Prebieha import…",
    preparing: "Čítame súbor…",
    finishing: "Pripravujeme komiks…",
    pageProgress: ({ current, total }) => `Strana ${current} z ${total}`,
    invalidFileError:
      "Tento súbor nie je platný JSON komiks Fumetto. Skontrolujte súbor a skúste to znova.",
  },
  pl: {
    kicker: "Import JSON",
    title: "Zaimportować plik komiksu?",
    subtitleWithFile: (fileName) =>
      `Gotowy do wczytania „${fileName}”. Zastąpi strony bieżącego komiksu (możesz cofnąć zmianę).`,
    subtitleDefault:
      "Wybierz plik JSON komiksu Fumetto. Zastąpi bieżący komiks (możesz cofnąć zmianę).",
    replaceTitle: "Zastąp bieżący komiks",
    replaceHint: "Wczyta zaimportowany komiks JSON do edytora.",
    cancelTitle: "Anuluj",
    cancelHint: "Pozostawi bieżący komiks bez zmian.",
    importing: "Trwa import…",
    preparing: "Odczytywanie pliku…",
    finishing: "Wczytywanie komiksu…",
    pageProgress: ({ current, total }) => `Strona ${current} z ${total}`,
    invalidFileError:
      "Ten plik nie jest prawidłowym dokumentem JSON komiksu Fumetto. Sprawdź plik i spróbuj ponownie.",
  },
};

const yieldPaint = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

export const ImportDialog = memo((props: ImportDialogProps) => {
  const {
    open,
    onClose,
    file = null,
    comicStore = useComicStore,
    uiStore = useUiStore,
    onImported,
  } = props;

  const storeLocale = useStore(uiStore, (s) => s.locale);
  const i18n = useI18nContext();
  const locale: FumettoLocale =
    (i18n?.locale as FumettoLocale | undefined) ?? storeLocale ?? "en";
  const copy = IMPORT_COPY[locale] ?? IMPORT_COPY.en;

  const titleId = useId();
  const subtitleId = useId();
  const replaceBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importPage, setImportPage] = useState(0);
  const [importTotal, setImportTotal] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const progressLabels = useMemo<JobProgressLabels>(
    () => ({
      running: copy.importing,
      preparing: copy.preparing,
      finishing: copy.finishing,
      pageProgress: copy.pageProgress,
    }),
    [copy],
  );

  useEffect(() => {
    if (!open) return;
    setErrorMessage(null);
    let cancelled = false;
    let frame = 0;
    queueMicrotask(() => {
      if (cancelled) return;
      frame = requestAnimationFrame(() => replaceBtnRef.current?.focus());
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [open, file]);

  const handleCancel = useCallback(() => {
    if (importing) return;
    setErrorMessage(null);
    onClose();
  }, [importing, onClose]);

  const runImportFile = useCallback(
    async (targetFile: File) => {
      if (importing) return;
      setImporting(true);
      setErrorMessage(null);
      setImportProgress(0.15);
      setImportPage(0);
      setImportTotal(0);
      await yieldPaint();

      try {
        const rawText = await targetFile.text();
        setImportProgress(0.45);
        await yieldPaint();

        const migrated = migrateFumettoDocument(rawText);
        if (!migrated.ok) {
          setErrorMessage(copy.invalidFileError);
          setImportProgress(0);
          return;
        }

        const nextDoc = migrated.document;
        const totalPages = nextDoc.pages.length;
        setImportTotal(totalPages);
        setImportPage(totalPages);
        setImportProgress(0.8);
        await yieldPaint();

        comicStore.getState().replaceDocumentWithHistory(nextDoc, {
          label: "Import JSON comic",
          source: "ui",
        });

        const ui = uiStore.getState();
        ui.setActivePageIndex(0);
        ui.setActivePageId(nextDoc.pages[0]?.id ?? null);
        ui.clearSelection();

        setImportPage(totalPages + 1);
        setImportProgress(1);
        onImported?.(nextDoc);
        onClose();
      } catch {
        setErrorMessage(copy.invalidFileError);
        setImportProgress(0);
      } finally {
        setImporting(false);
      }
    },
    [importing, comicStore, uiStore, onImported, onClose, copy.invalidFileError],
  );

  const handleReplace = useCallback(() => {
    if (importing) return;
    if (file) {
      void runImportFile(file);
      return;
    }
    fileInputRef.current?.click();
  }, [importing, file, runImportFile]);

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const picked = event.target.files?.[0] ?? null;
      event.target.value = "";
      if (!picked) return;
      void runImportFile(picked);
    },
    [runImportFile],
  );

  const subtitle = file
    ? copy.subtitleWithFile(file.name)
    : copy.subtitleDefault;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.fumetto.json,application/json"
        style={{ display: "none" }}
        onChange={handleFileInputChange}
      />

      <InkDialog
        visible={open}
        width={440}
        closeButton={!importing}
        closeOnClickMask={!importing}
        closeOnEsc={!importing}
        labelledBy={titleId}
        describedBy={subtitleId}
        onClose={handleCancel}
      >
        <InkDialogIntro
          kicker={copy.kicker}
          title={copy.title}
          subtitle={subtitle}
          titleId={titleId}
          subtitleId={subtitleId}
        />

        <InkDialogChoices>
          <InkDialogChoice
            buttonRef={replaceBtnRef}
            icon={<ArrowLeftRight size={18} strokeWidth={2} />}
            name={copy.replaceTitle}
            hint={copy.replaceHint}
            emphasis
            disabled={importing}
            onClick={handleReplace}
          />
          <InkDialogChoice
            icon={<X size={18} strokeWidth={2} />}
            name={copy.cancelTitle}
            hint={copy.cancelHint}
            disabled={importing}
            onClick={handleCancel}
          />
        </InkDialogChoices>

        {errorMessage ? (
          <div
            role="alert"
            style={{
              marginTop: 14,
              padding: "10px 12px",
              borderRadius: 8,
              backgroundColor: "var(--fumetto-danger-surface, #fef2f2)",
              color: "var(--fumetto-danger, #dc2626)",
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            {errorMessage}
          </div>
        ) : null}
      </InkDialog>

      <JobProgressOverlay
        loading={importing}
        progress={importProgress}
        current={importPage}
        total={importTotal}
        labels={progressLabels}
      />
    </>
  );
});

ImportDialog.displayName = "ImportDialog";

export default ImportDialog;
