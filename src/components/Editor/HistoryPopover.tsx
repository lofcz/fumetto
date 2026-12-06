import type React from "react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { InkScrollArea } from "@/components/ui";
import { useI18nContext } from "@/i18n/useI18n";
import type { HistoryListEntry } from "@/store/history";
import type { FumettoLocale } from "@/types/comic";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import styles from "./HistoryPopover.module.scss";

export interface HistoryPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  entries: readonly HistoryListEntry[];
  locale?: FumettoLocale;
  readOnly?: boolean;
  onJumpTo: (index: number) => void;
  onClose: () => void;
  className?: string;
}

interface HistoryCopy {
  title: string;
  initialState: string;
  emptyState: string;
  justNow: string;
  minutesAgo: (minutes: number) => string;
  multipleChanges: (count: number) => string;
  applyLayout: string;
  editFallback: string;
  commands: Readonly<Record<string, string>>;
}

const HISTORY_COPY: Readonly<Record<FumettoLocale, HistoryCopy>> = {
  en: {
    title: "History",
    initialState: "Initial state",
    emptyState: "No changes yet",
    justNow: "just now",
    minutesAgo: (m) => `${m}m ago`,
    multipleChanges: (n) => `Multiple changes (${n})`,
    applyLayout: "Change layout",
    editFallback: "Edit comic",
    commands: {
      "comic.setTitle": "Rename comic",
      "comic.setDescription": "Update comic details",
      "comic.setFormat": "Change page format",
      "comic.setTheme": "Change theme",
      "comic.setStyleOptions": "Update style",
      "comic.setDocument": "Replace comic",
      "comic.toggleColoringMode": "Toggle coloring mode",
      "comic.toggleWordlessMode": "Toggle wordless mode",
      "comic.toggleWorksheetBlankBubbles": "Toggle worksheet mode",
      "pages.add": "Add page",
      "pages.delete": "Delete page",
      "pages.duplicate": "Duplicate page",
      "pages.reorder": "Reorder pages",
      "pages.update": "Update page",
      "pages.applyLayout": "Change layout",
      "panels.split": "Split panel",
      "panels.delete": "Delete panel",
      "panels.updateSplit": "Resize panels",
      "panels.update": "Update panel",
      "panels.setImage": "Set panel image",
      "panels.setImageTransform": "Adjust panel image",
      "panels.setCaption": "Edit panel caption",
      "panels.setFilter": "Change panel filter",
      "panels.clearImage": "Remove panel image",
      "bubbles.add": "Add bubble",
      "bubbles.update": "Edit bubble",
      "bubbles.move": "Move bubble",
      "bubbles.resize": "Resize bubble",
      "bubbles.setTail": "Adjust bubble tail",
      "bubbles.delete": "Delete bubble",
      "bubbles.bringForward": "Bring bubble forward",
      "bubbles.sendBackward": "Send bubble backward",
      "bubbles.duplicate": "Duplicate bubble",
      "bubbles.clearAllText": "Clear dialogue text",
      "characters.add": "Add character",
      "characters.update": "Update character",
      "characters.delete": "Delete character",
      "stickers.add": "Add sticker",
      "stickers.update": "Edit sticker",
      "stickers.delete": "Delete sticker",
      "ink.addStroke": "Draw ink stroke",
      "ink.deleteStroke": "Erase ink stroke",
      "ink.clearPageStrokes": "Clear page ink",
      replaceDocument: "Replace comic",
      "external.replace": "Update comic",
      external: "Update comic",
      uncommitted: "Edit comic",
      edit: "Edit comic",
    },
  },
  cs: {
    title: "Historie",
    initialState: "Výchozí stav",
    emptyState: "Zatím žádné úpravy",
    justNow: "právě teď",
    minutesAgo: (m) => `před ${m} min`,
    multipleChanges: (n) => `Více úprav (${n})`,
    applyLayout: "Změnit rozvržení",
    editFallback: "Upravit komiks",
    commands: {
      "comic.setTitle": "Přejmenovat komiks",
      "comic.setDescription": "Upravit údaje komiksu",
      "comic.setFormat": "Změnit formát stránky",
      "comic.setTheme": "Změnit motiv",
      "comic.setStyleOptions": "Upravit styl",
      "comic.setDocument": "Nahradit komiks",
      "comic.toggleColoringMode": "Přepnout omalovánku",
      "comic.toggleWordlessMode": "Přepnout němý komiks",
      "comic.toggleWorksheetBlankBubbles": "Přepnout pracovní list",
      "pages.add": "Přidat stránku",
      "pages.delete": "Smazat stránku",
      "pages.duplicate": "Duplikovat stránku",
      "pages.reorder": "Změnit pořadí stránek",
      "pages.update": "Upravit stránku",
      "pages.applyLayout": "Změnit rozvržení",
      "panels.split": "Rozdělit panel",
      "panels.delete": "Smazat panel",
      "panels.updateSplit": "Změnit velikost panelů",
      "panels.update": "Upravit panel",
      "panels.setImage": "Nastavit obrázek panelu",
      "panels.setImageTransform": "Upravit výřez obrázku",
      "panels.setCaption": "Upravit popisek panelu",
      "panels.setFilter": "Změnit filtr panelu",
      "panels.clearImage": "Odebrat obrázek panelu",
      "bubbles.add": "Přidat bublinu",
      "bubbles.update": "Upravit bublinu",
      "bubbles.move": "Posunout bublinu",
      "bubbles.resize": "Změnit velikost bubliny",
      "bubbles.setTail": "Upravit šipku bubliny",
      "bubbles.delete": "Smazat bublinu",
      "bubbles.bringForward": "Posunout bublinu dopředu",
      "bubbles.sendBackward": "Posunout bublinu dozadu",
      "bubbles.duplicate": "Duplikovat bublinu",
      "bubbles.clearAllText": "Vymazat texty bublin",
      "characters.add": "Přidat postavu",
      "characters.update": "Upravit postavu",
      "characters.delete": "Smazat postavu",
      "stickers.add": "Přidat samolepku",
      "stickers.update": "Upravit samolepku",
      "stickers.delete": "Smazat samolepku",
      "ink.addStroke": "Kresba perem",
      "ink.deleteStroke": "Smazat tah perem",
      "ink.clearPageStrokes": "Vymazat kresbu",
      replaceDocument: "Nahradit komiks",
      "external.replace": "Aktualizovat komiks",
      external: "Aktualizovat komiks",
      uncommitted: "Upravit komiks",
      edit: "Upravit komiks",
    },
  },
  sk: {
    title: "História",
    initialState: "Východiskový stav",
    emptyState: "Zatiaľ žiadne úpravy",
    justNow: "práve teraz",
    minutesAgo: (m) => `pred ${m} min`,
    multipleChanges: (n) => `Viac úprav (${n})`,
    applyLayout: "Zmeniť rozloženie",
    editFallback: "Upraviť komiks",
    commands: {
      "comic.setTitle": "Premenovať komiks",
      "comic.setDescription": "Upraviť údaje komiksu",
      "comic.setFormat": "Zmeniť formát strany",
      "comic.setTheme": "Zmeniť motív",
      "comic.setStyleOptions": "Upraviť štýl",
      "comic.setDocument": "Nahradiť komiks",
      "comic.toggleColoringMode": "Prepnúť omaľovanku",
      "comic.toggleWordlessMode": "Prepnúť nemý komiks",
      "comic.toggleWorksheetBlankBubbles": "Prepnúť pracovný list",
      "pages.add": "Pridať stranu",
      "pages.delete": "Zmazať stranu",
      "pages.duplicate": "Duplikovať stranu",
      "pages.reorder": "Zmeniť poradie strán",
      "pages.update": "Upraviť stranu",
      "pages.applyLayout": "Zmeniť rozloženie",
      "panels.split": "Rozdeliť panel",
      "panels.delete": "Zmazať panel",
      "panels.updateSplit": "Zmeniť veľkosť panelov",
      "panels.update": "Upraviť panel",
      "panels.setImage": "Nastaviť obrázok panela",
      "panels.setImageTransform": "Upraviť výrez obrázka",
      "panels.setCaption": "Upraviť popisok panela",
      "panels.setFilter": "Zmeniť filter panela",
      "panels.clearImage": "Odstrániť obrázok panela",
      "bubbles.add": "Pridať bublinu",
      "bubbles.update": "Upraviť bublinu",
      "bubbles.move": "Posunúť bublinu",
      "bubbles.resize": "Zmeniť veľkosť bubliny",
      "bubbles.setTail": "Upraviť chvostík bubliny",
      "bubbles.delete": "Zmazať bublinu",
      "bubbles.bringForward": "Posunúť bublinu dopredu",
      "bubbles.sendBackward": "Posunúť bublinu dozadu",
      "bubbles.duplicate": "Duplikovať bublinu",
      "bubbles.clearAllText": "Vymazať texty bublín",
      "characters.add": "Pridať postavu",
      "characters.update": "Upraviť postavu",
      "characters.delete": "Zmazať postavu",
      "stickers.add": "Pridať nálepku",
      "stickers.update": "Upraviť nálepku",
      "stickers.delete": "Zmazať nálepku",
      "ink.addStroke": "Kresba perom",
      "ink.deleteStroke": "Zmazať ťah perom",
      "ink.clearPageStrokes": "Vymazať kresbu",
      replaceDocument: "Nahradiť komiks",
      "external.replace": "Aktualizovať komiks",
      external: "Aktualizovať komiks",
      uncommitted: "Upraviť komiks",
      edit: "Upraviť komiks",
    },
  },
  pl: {
    title: "Historia",
    initialState: "Stan początkowy",
    emptyState: "Brak zmian",
    justNow: "przed chwilą",
    minutesAgo: (m) => `${m} min temu`,
    multipleChanges: (n) => `Wiele zmian (${n})`,
    applyLayout: "Zmień układ",
    editFallback: "Edytuj komiks",
    commands: {
      "comic.setTitle": "Zmień tytuł komiksu",
      "comic.setDescription": "Zaktualizuj opis komiksu",
      "comic.setFormat": "Zmień format strony",
      "comic.setTheme": "Zmień motyw",
      "comic.setStyleOptions": "Zaktualizuj styl",
      "comic.setDocument": "Zastąp komiks",
      "comic.toggleColoringMode": "Przełącz kolorowankę",
      "comic.toggleWordlessMode": "Przełącz komiks bez słów",
      "comic.toggleWorksheetBlankBubbles": "Przełącz kartę pracy",
      "pages.add": "Dodaj stronę",
      "pages.delete": "Usuń stronę",
      "pages.duplicate": "Duplikuj stronę",
      "pages.reorder": "Zmień kolejność stron",
      "pages.update": "Zaktualizuj stronę",
      "pages.applyLayout": "Zmień układ",
      "panels.split": "Podziel kadr",
      "panels.delete": "Usuń kadr",
      "panels.updateSplit": "Zmień rozmiar kadrów",
      "panels.update": "Zaktualizuj kadr",
      "panels.setImage": "Ustaw obraz kadru",
      "panels.setImageTransform": "Dostosuj kadr obrazu",
      "panels.setCaption": "Edytuj podpis kadru",
      "panels.setFilter": "Zmień filtr kadru",
      "panels.clearImage": "Usuń obraz kadru",
      "bubbles.add": "Dodaj dymek",
      "bubbles.update": "Edytuj dymek",
      "bubbles.move": "Przesuń dymek",
      "bubbles.resize": "Zmień rozmiar dymka",
      "bubbles.setTail": "Dostosuj ogonek dymka",
      "bubbles.delete": "Usuń dymek",
      "bubbles.bringForward": "Przesuń dymek do przodu",
      "bubbles.sendBackward": "Przesuń dymek do tyłu",
      "bubbles.duplicate": "Duplikuj dymek",
      "bubbles.clearAllText": "Wyczyść tekst dymków",
      "characters.add": "Dodaj postać",
      "characters.update": "Edytuj postać",
      "characters.delete": "Usuń postać",
      "stickers.add": "Dodaj naklejkę",
      "stickers.update": "Edytuj naklejkę",
      "stickers.delete": "Usuń naklejkę",
      "ink.addStroke": "Rysunek piórem",
      "ink.deleteStroke": "Usuń kreskę pióra",
      "ink.clearPageStrokes": "Wyczyść rysunek",
      replaceDocument: "Zastąp komiks",
      "external.replace": "Zaktualizuj komiks",
      external: "Zaktualizuj komiks",
      uncommitted: "Edytuj komiks",
      edit: "Edytuj komiks",
    },
  },
};

const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;
const POPOVER_WIDTH = 280;
const MAX_LIST_HEIGHT = 320;
const HEADER_HEIGHT_ESTIMATE = 40;

interface PopoverPosition {
  top: number;
  left: number;
  maxListHeight: number;
  placement: "bottom" | "top";
  ready: boolean;
}

function formatHistoryLabel(entry: HistoryListEntry, copy: HistoryCopy): string {
  const raw = entry.label.trim();
  if (entry.index === 0) {
    return raw.length > 0 ? raw : copy.initialState;
  }
  if (!raw) {
    return copy.editFallback;
  }
  const direct = copy.commands[raw];
  if (direct) {
    return direct;
  }
  if (raw.startsWith("agent.")) {
    const stripped = raw.slice("agent.".length);
    const mapped = copy.commands[stripped];
    if (mapped) return mapped;
  }
  const batchMatch = /^batch\((\d+)\)$/.exec(raw);
  if (batchMatch) {
    return copy.multipleChanges(Number(batchMatch[1]));
  }
  if (raw.startsWith("Apply layout ")) {
    return copy.applyLayout;
  }
  return raw;
}

function formatHistoryTime(
  timestamp: number,
  now: number,
  copy: HistoryCopy,
): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return "";
  }
  const diffMs = Math.max(0, now - timestamp);
  if (diffMs < 45_000) {
    return copy.justNow;
  }
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 60) {
    return copy.minutesAgo(Math.max(1, diffMinutes));
  }
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export const HistoryPopover: React.FC<HistoryPopoverProps> = memo(
  ({
    open,
    anchorEl,
    entries,
    locale: localeProp,
    readOnly = false,
    onJumpTo,
    onClose,
    className,
  }) => {
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const copy = HISTORY_COPY[effectiveLocale] ?? HISTORY_COPY.en;

    const popoverRef = useRef<HTMLDivElement | null>(null);
    const scrollViewportRef = useRef<HTMLDivElement | null>(null);
    const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [now, setNow] = useState<number>(() => Date.now());
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
    const [position, setPosition] = useState<PopoverPosition>({
      top: 0,
      left: 0,
      maxListHeight: MAX_LIST_HEIGHT,
      placement: "bottom",
      ready: false,
    });

    const currentEntryIndex = useMemo(() => {
      const found = entries.findIndex((e) => e.isCurrent);
      return found >= 0 ? found : entries.length - 1;
    }, [entries]);

    useLayoutEffect(() => {
      if (!open || typeof document === "undefined") {
        return;
      }
      setPortalTarget(resolveFumettoPortalTarget(anchorEl));
    }, [open, anchorEl]);

    // Refresh relative timestamps when opened and periodically while open
    useEffect(() => {
      if (!open) return;
      setNow(Date.now());
      const timer = window.setInterval(() => {
        setNow(Date.now());
      }, 30_000);
      return () => {
        window.clearInterval(timer);
      };
    }, [open]);

    const updatePosition = useCallback(() => {
      if (!anchorEl || typeof window === "undefined") return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = anchorEl.getBoundingClientRect();
      const popoverEl = popoverRef.current;

      const width = Math.min(
        popoverEl?.offsetWidth || POPOVER_WIDTH,
        Math.max(200, vw - VIEWPORT_MARGIN * 2),
      );
      const naturalListHeight = Math.min(
        MAX_LIST_HEIGHT,
        Math.max(44, entries.length * 33 + 10),
      );
      const desiredTotalHeight = naturalListHeight + HEADER_HEIGHT_ESTIMATE + 2;

      const spaceBelow = vh - rect.bottom - POPOVER_GAP - VIEWPORT_MARGIN;
      const spaceAbove = rect.top - POPOVER_GAP - VIEWPORT_MARGIN;
      const placement: "bottom" | "top" =
        spaceBelow >= desiredTotalHeight || spaceBelow >= spaceAbove
          ? "bottom"
          : "top";

      const availableSpace = placement === "bottom" ? spaceBelow : spaceAbove;
      const maxListHeight = Math.max(
        100,
        Math.min(MAX_LIST_HEIGHT, availableSpace - HEADER_HEIGHT_ESTIMATE - 2),
      );
      const renderedHeight = Math.min(
        popoverEl?.offsetHeight || desiredTotalHeight,
        maxListHeight + HEADER_HEIGHT_ESTIMATE + 2,
      );

      const top =
        placement === "bottom"
          ? Math.min(
              Math.max(VIEWPORT_MARGIN, rect.bottom + POPOVER_GAP),
              Math.max(VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN - renderedHeight),
            )
          : Math.max(VIEWPORT_MARGIN, rect.top - POPOVER_GAP - renderedHeight);

      let left = rect.left;
      if (left + width > vw - VIEWPORT_MARGIN) {
        left = rect.right - width;
      }
      left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(left, vw - VIEWPORT_MARGIN - width),
      );

      setPosition({
        top,
        left,
        maxListHeight,
        placement,
        ready: true,
      });
    }, [anchorEl, entries.length]);

    useLayoutEffect(() => {
      if (!open) {
        setPosition((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      if (!portalTarget) return;
      updatePosition();
    }, [open, portalTarget, updatePosition]);

    // Auto-scroll current history row into view on open or cursor change
    useEffect(() => {
      if (!open || !portalTarget || currentEntryIndex < 0) return;
      const frame = requestAnimationFrame(() => {
        const viewport = scrollViewportRef.current;
        const currentNode = rowRefs.current[currentEntryIndex];
        if (!viewport || !currentNode) return;
        const targetScrollTop =
          currentNode.offsetTop -
          (viewport.clientHeight - currentNode.offsetHeight) / 2;
        viewport.scrollTop = Math.max(0, targetScrollTop);
      });
      return () => cancelAnimationFrame(frame);
    }, [open, portalTarget, currentEntryIndex, entries.length]);

    // Outside click, Escape, resize, and external scroll listeners
    useEffect(() => {
      if (!open || typeof document === "undefined") return;

      const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (popoverRef.current?.contains(target)) return;
        if (anchorEl?.contains(target)) return;
        onClose();
      };

      const onKeyDownCapture = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        requestAnimationFrame(() => {
          anchorEl?.focus({ preventScroll: true });
        });
      };

      const onResize = () => updatePosition();
      const onScroll = (event: Event) => {
        const target = event.target as Node | null;
        if (target && popoverRef.current?.contains(target)) return;
        updatePosition();
      };

      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDownCapture, true);
      window.addEventListener("resize", onResize);
      window.addEventListener("scroll", onScroll, true);

      return () => {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDownCapture, true);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("scroll", onScroll, true);
      };
    }, [open, anchorEl, onClose, updatePosition]);

    const handleSelectEntry = useCallback(
      (index: number) => {
        if (readOnly) return;
        onJumpTo(index);
        onClose();
      },
      [readOnly, onJumpTo, onClose],
    );

    const handleRowKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLButtonElement>, rowPos: number) => {
        const total = entries.length;
        if (total === 0) return;

        let nextPos: number | null = null;
        switch (event.key) {
          case "ArrowDown":
            nextPos = (rowPos + 1) % total;
            break;
          case "ArrowUp":
            nextPos = (rowPos - 1 + total) % total;
            break;
          case "Home":
            nextPos = 0;
            break;
          case "End":
            nextPos = total - 1;
            break;
          default:
            return;
        }

        event.preventDefault();
        rowRefs.current[nextPos]?.focus();
      },
      [entries.length],
    );

    if (!open || !portalTarget) {
      return null;
    }

    const totalCommits = Math.max(0, entries.length - 1);
    const currentStep =
      currentEntryIndex >= 0 ? entries[currentEntryIndex]?.index ?? 0 : 0;

    const popoverClassName = [styles.popover, className]
      .filter(Boolean)
      .join(" ");

    const content = (
      <div
        ref={popoverRef}
        className={popoverClassName}
        role="dialog"
        aria-label={copy.title}
        data-placement={position.placement}
        style={{
          top: position.top,
          left: position.left,
          visibility: position.ready ? "visible" : "hidden",
        }}
      >
        <div className={styles.header}>
          <span className={styles.title}>{copy.title}</span>
          {totalCommits > 0 && (
            <span className={styles.counter}>
              {currentStep} / {totalCommits}
            </span>
          )}
        </div>

        {entries.length === 0 ? (
          <div className={styles.empty}>{copy.emptyState}</div>
        ) : (
          <InkScrollArea
            axis="y"
            className={styles.scrollArea}
            scrollRef={scrollViewportRef}
            style={{ maxHeight: position.maxListHeight }}
          >
            <div className={styles.list} role="listbox" aria-label={copy.title}>
              {entries.map((entry, rowPos) => {
                const isFirst = rowPos === 0;
                const isLast = rowPos === entries.length - 1;
                const label = formatHistoryLabel(entry, copy);
                const timeLabel = formatHistoryTime(entry.timestamp, now, copy);

                const rowClassName = [
                  styles.row,
                  entry.isCurrent ? styles.rowCurrent : "",
                  entry.isFuture ? styles.rowFuture : "",
                  isFirst ? styles.rowFirst : "",
                  isLast ? styles.rowLast : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                const dotClassName = [
                  styles.dot,
                  entry.isCurrent
                    ? styles.dotCurrent
                    : entry.isFuture
                      ? styles.dotFuture
                      : styles.dotPast,
                ].join(" ");

                return (
                  <button
                    key={entry.index}
                    ref={(node) => {
                      rowRefs.current[rowPos] = node;
                    }}
                    type="button"
                    role="option"
                    aria-selected={entry.isCurrent}
                    aria-current={entry.isCurrent ? "step" : undefined}
                    data-history-index={entry.index}
                    data-history-current={entry.isCurrent ? "true" : undefined}
                    disabled={readOnly}
                    className={rowClassName}
                    onClick={() => handleSelectEntry(entry.index)}
                    onKeyDown={(e) => handleRowKeyDown(e, rowPos)}
                  >
                    <span className={styles.dotTrack} aria-hidden="true">
                      <span className={dotClassName} />
                    </span>
                    <span className={styles.label}>{label}</span>
                    {timeLabel ? (
                      <span className={styles.time}>{timeLabel}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </InkScrollArea>
        )}
      </div>
    );

    return createPortal(content, portalTarget);
  },
);

HistoryPopover.displayName = "HistoryPopover";

export default HistoryPopover;
