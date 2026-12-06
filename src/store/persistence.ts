import Dexie, { type Table } from "dexie";
import {
  deserializeDocument,
  migrateFumettoDocument,
  serializeDocument,
  type DeserializeResult,
} from "../model/serialization";
import type { FumettoDocument, FumettoLocale } from "../types/comic";
import {
  DEFAULT_MAX_HISTORY_BYTES,
  DEFAULT_MAX_HISTORY_ENTRIES,
  trimHistoryStack,
  type HistoryEntry,
} from "./history";
import type { UiPreferences } from "./uiStore";

export const DEFAULT_FUMETTO_DB_NAME = "fumetto-editor-db";
export const DEFAULT_UI_PREFERENCES_KEY = "fumetto:ui-preferences";
export const FUMETTO_FILE_EXTENSION = ".fumetto.json";

const VALID_LOCALES: ReadonlySet<FumettoLocale> = new Set([
  "en",
  "cs",
  "sk",
  "pl",
]);

export interface StoredDraftRecord {
  id: string;
  title: string;
  updatedAt: number;
  /** Empty string in v2+ (payload stored in `draftPayloads`); populated in v1 legacy records. */
  documentJson: string;
  pageCount: number;
}

export interface StoredDraftPayloadRecord {
  id: string;
  documentJson: string;
}

export interface StoredHistoryRecord {
  docId: string;
  updatedAt: number;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Optional structural fingerprint of the document when history was saved. */
  documentFingerprint?: string;
}

export type PersistenceErrorKind = "quota" | "unavailable" | "corrupt" | "unknown";

export type PersistenceResult<T> =
  | { ok: true; value: T }
  | { ok: false; kind: PersistenceErrorKind; error: string; cause?: unknown };

const UNAVAILABLE_ERROR_NAMES: ReadonlySet<string> = new Set([
  "MissingAPIError",
  "SecurityError",
  "OpenFailedError",
  "DatabaseClosedError",
  "InvalidStateError",
  "VersionError",
  "NotFoundError",
]);

function extractErrorNames(error: unknown): string[] {
  const names: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const rec = current as Record<string, unknown>;
    if (typeof rec.name === "string") {
      names.push(rec.name);
    }
    current = rec.inner ?? rec.cause;
  }
  return names;
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const names = extractErrorNames(error);
  if (
    names.some(
      (n) =>
        n === "QuotaExceededError" ||
        n === "NS_ERROR_DOM_QUOTA_REACHED" ||
        n === "QuotaExceeded",
    )
  ) {
    return true;
  }
  const rec = error as Record<string, unknown>;
  if (rec.code === 22 || rec.code === 1014) {
    return true;
  }
  const message = typeof rec.message === "string" ? rec.message : "";
  return /quota/i.test(message);
}

export function isIndexedDbUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const names = extractErrorNames(error);
  return names.some((n) => UNAVAILABLE_ERROR_NAMES.has(n));
}

export function classifyPersistenceError(error: unknown): {
  kind: PersistenceErrorKind;
  message: string;
} {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Storage operation failed";
  if (isQuotaExceededError(error)) {
    return { kind: "quota", message };
  }
  if (isIndexedDbUnavailableError(error)) {
    return { kind: "unavailable", message };
  }
  if (error instanceof SyntaxError) {
    return { kind: "corrupt", message };
  }
  return { kind: "unknown", message };
}

/**
 * Computes a compact deterministic structural fingerprint of a document so
 * hydrated history snapshots can detect stale/diverged documents before applying patches.
 */
export function computeDocumentFingerprint(doc: FumettoDocument): string {
  const pageParts = doc.pages.map((page) => {
    const panelIds = Object.keys(page.panels).sort().join(",");
    const bubbleIds = page.bubbles.map((b) => b.id).join(",");
    const stickerIds = page.stickers.map((s) => s.id).join(",");
    const strokeIds = page.inkStrokes.map((st) => st.id).join(",");
    return `${page.id}[p:${panelIds}|b:${bubbleIds}|s:${stickerIds}|i:${strokeIds}]`;
  });
  const charIds = doc.characters.map((c) => c.id).join(",");
  return `${doc.id}#${doc.version}#${doc.pages.length}#c:${charIds}#${pageParts.join(";")}`;
}

export class FumettoDatabase extends Dexie {
  drafts!: Table<StoredDraftRecord, string>;
  draftPayloads!: Table<StoredDraftPayloadRecord, string>;
  history!: Table<StoredHistoryRecord, string>;

  constructor(dbName: string = DEFAULT_FUMETTO_DB_NAME) {
    super(dbName);
    this.version(1).stores({
      drafts: "id, updatedAt, title",
      history: "docId, updatedAt",
    });
    this.version(2)
      .stores({
        drafts: "id, updatedAt, title",
        draftPayloads: "id",
        history: "docId, updatedAt",
      })
      .upgrade(async (tx) => {
        const draftsTable = tx.table<StoredDraftRecord, string>("drafts");
        const payloadsTable = tx.table<StoredDraftPayloadRecord, string>(
          "draftPayloads",
        );
        const existing = await draftsTable.toArray();
        for (const record of existing) {
          if (
            typeof record.documentJson === "string" &&
            record.documentJson.length > 0
          ) {
            await payloadsTable.put({
              id: record.id,
              documentJson: record.documentJson,
            });
            await draftsTable.put({
              ...record,
              documentJson: "",
            });
          }
        }
      });
  }
}

const dbInstances = new Map<string, FumettoDatabase>();

export function getFumettoDb(
  dbName: string = DEFAULT_FUMETTO_DB_NAME,
): FumettoDatabase {
  let instance = dbInstances.get(dbName);
  if (!instance) {
    instance = new FumettoDatabase(dbName);
    dbInstances.set(dbName, instance);
  }
  return instance;
}

function parseOrMigrateDraftJson(rawJson: unknown): FumettoDocument | null {
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return null;
  }
  const parsed = deserializeDocument(rawJson);
  if (parsed.ok) {
    return parsed.document;
  }
  const migrated = migrateFumettoDocument(rawJson);
  return migrated.ok ? migrated.document : null;
}

function isValidStoredHistoryEntry(entry: unknown): entry is HistoryEntry {
  if (!entry || typeof entry !== "object") return false;
  const rec = entry as Record<string, unknown>;
  return (
    typeof rec.id === "string" &&
    typeof rec.label === "string" &&
    typeof rec.timestamp === "number" &&
    Array.isArray(rec.patches) &&
    Array.isArray(rec.inversePatches)
  );
}

export async function saveDocumentDraft(
  doc: FumettoDocument,
  db?: FumettoDatabase,
): Promise<void> {
  const database = db ?? getFumettoDb();
  const documentJson = serializeDocument(doc);
  const now = Date.now();

  if (database.draftPayloads && typeof database.transaction === "function") {
    const metaRecord: StoredDraftRecord = {
      id: doc.id,
      title: doc.title,
      updatedAt: now,
      documentJson: "",
      pageCount: doc.pages.length,
    };
    const payloadRecord: StoredDraftPayloadRecord = {
      id: doc.id,
      documentJson,
    };
    await database.transaction(
      "rw",
      database.drafts,
      database.draftPayloads,
      async () => {
        await database.draftPayloads.put(payloadRecord);
        await database.drafts.put(metaRecord);
      },
    );
    return;
  }

  const record: StoredDraftRecord = {
    id: doc.id,
    title: doc.title,
    updatedAt: now,
    documentJson,
    pageCount: doc.pages.length,
  };
  await database.drafts.put(record);
}

export async function saveDocumentDraftSafe(
  doc: FumettoDocument,
  db?: FumettoDatabase,
): Promise<PersistenceResult<void>> {
  try {
    await saveDocumentDraft(doc, db);
    return { ok: true, value: undefined };
  } catch (error) {
    const classified = classifyPersistenceError(error);
    return {
      ok: false,
      kind: classified.kind,
      error: classified.message,
      cause: error,
    };
  }
}

export async function loadDocumentDraft(
  docId: string,
  db?: FumettoDatabase,
): Promise<FumettoDocument | null> {
  try {
    const database = db ?? getFumettoDb();
    let rawJson: unknown;
    if (database.draftPayloads) {
      const payload = await database.draftPayloads.get(docId);
      if (payload && typeof payload.documentJson === "string" && payload.documentJson.length > 0) {
        rawJson = payload.documentJson;
      }
    }
    if (rawJson === undefined) {
      const record = await database.drafts.get(docId);
      if (!record) {
        return null;
      }
      rawJson = record.documentJson;
    }
    return parseOrMigrateDraftJson(rawJson);
  } catch {
    return null;
  }
}

export async function listDocumentDrafts(
  db?: FumettoDatabase,
): Promise<
  Array<Pick<StoredDraftRecord, "id" | "title" | "updatedAt" | "pageCount">>
> {
  try {
    const database = db ?? getFumettoDb();
    const records = await database.drafts
      .orderBy("updatedAt")
      .reverse()
      .toArray();
    return records.map(({ id, title, updatedAt, pageCount }) => ({
      id,
      title,
      updatedAt,
      pageCount,
    }));
  } catch {
    return [];
  }
}

export async function deleteDocumentDraft(
  docId: string,
  db?: FumettoDatabase,
): Promise<void> {
  const database = db ?? getFumettoDb();
  if (database.draftPayloads) {
    await Promise.all([
      database.drafts.delete(docId),
      database.draftPayloads.delete(docId),
    ]);
    return;
  }
  await database.drafts.delete(docId);
}

export async function saveHistorySnapshot(
  docId: string,
  past: HistoryEntry[],
  future: HistoryEntry[],
  db?: FumettoDatabase,
  options?: {
    documentFingerprint?: string;
    maxEntries?: number;
    maxBytes?: number;
  },
): Promise<void> {
  const database = db ?? getFumettoDb();
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_HISTORY_ENTRIES;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_HISTORY_BYTES;
  const boundedPast = trimHistoryStack(past, maxEntries, maxBytes);
  const boundedFuture = trimHistoryStack(future, maxEntries, maxBytes);

  const record: StoredHistoryRecord = {
    docId,
    updatedAt: Date.now(),
    past: boundedPast,
    future: boundedFuture,
    ...(options?.documentFingerprint !== undefined
      ? { documentFingerprint: options.documentFingerprint }
      : {}),
  };
  await database.history.put(record);
}

export async function saveHistorySnapshotSafe(
  docId: string,
  past: HistoryEntry[],
  future: HistoryEntry[],
  db?: FumettoDatabase,
  options?: {
    documentFingerprint?: string;
    maxEntries?: number;
    maxBytes?: number;
  },
): Promise<PersistenceResult<void>> {
  try {
    await saveHistorySnapshot(docId, past, future, db, options);
    return { ok: true, value: undefined };
  } catch (error) {
    const classified = classifyPersistenceError(error);
    return {
      ok: false,
      kind: classified.kind,
      error: classified.message,
      cause: error,
    };
  }
}

export async function loadHistorySnapshot(
  docId: string,
  db?: FumettoDatabase,
  options?: { expectedFingerprint?: string },
): Promise<{ past: HistoryEntry[]; future: HistoryEntry[] } | null> {
  try {
    const database = db ?? getFumettoDb();
    const record = await database.history.get(docId);
    if (!record) {
      return null;
    }
    if (
      options?.expectedFingerprint !== undefined &&
      record.documentFingerprint !== undefined &&
      record.documentFingerprint !== options.expectedFingerprint
    ) {
      return null;
    }
    return {
      past: Array.isArray(record.past)
        ? record.past.filter(isValidStoredHistoryEntry)
        : [],
      future: Array.isArray(record.future)
        ? record.future.filter(isValidStoredHistoryEntry)
        : [],
    };
  } catch {
    return null;
  }
}

export async function clearHistorySnapshots(
  docId: string,
  db?: FumettoDatabase,
): Promise<void> {
  const database = db ?? getFumettoDb();
  await database.history.delete(docId);
}

export async function saveDraftToIndexedDb(
  doc: FumettoDocument,
  db?: FumettoDatabase,
): Promise<void> {
  await saveDocumentDraft(doc, db);
}

export async function loadDraftFromIndexedDb(
  docId?: string,
  db?: FumettoDatabase,
): Promise<FumettoDocument | null> {
  try {
    const database = db ?? getFumettoDb();
    if (docId) {
      return await loadDocumentDraft(docId, database);
    }

    const records = await database.drafts
      .orderBy("updatedAt")
      .reverse()
      .toArray();

    for (const record of records) {
      let rawJson: unknown;
      if (database.draftPayloads) {
        const payload = await database.draftPayloads.get(record.id);
        if (
          payload &&
          typeof payload.documentJson === "string" &&
          payload.documentJson.length > 0
        ) {
          rawJson = payload.documentJson;
        }
      }
      if (rawJson === undefined) {
        rawJson = record.documentJson;
      }
      const doc = parseOrMigrateDraftJson(rawJson);
      if (doc) {
        return doc;
      }
    }

    return null;
  } catch {
    return null;
  }
}

export async function clearDraftFromIndexedDb(
  docId?: string,
  db?: FumettoDatabase,
): Promise<void> {
  const database = db ?? getFumettoDb();
  if (docId) {
    const tasks: Promise<unknown>[] = [
      database.drafts.delete(docId),
      database.history.delete(docId),
    ];
    if (database.draftPayloads) {
      tasks.push(database.draftPayloads.delete(docId));
    }
    await Promise.all(tasks);
    return;
  }
  const tasks: Promise<unknown>[] = [
    database.drafts.clear(),
    database.history.clear(),
  ];
  if (database.draftPayloads) {
    tasks.push(database.draftPayloads.clear());
  }
  await Promise.all(tasks);
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis === "undefined" || !("localStorage" in globalThis)) {
      return null;
    }
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadUiPreferences(
  storageKey: string = DEFAULT_UI_PREFERENCES_KEY,
): Partial<UiPreferences> {
  const storage = getSafeStorage();
  if (!storage) {
    return {};
  }

  try {
    const raw = storage.getItem(storageKey);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    const record = parsed as Record<string, unknown>;
    const prefs: Partial<UiPreferences> = {};

    if (
      typeof record.locale === "string" &&
      VALID_LOCALES.has(record.locale as FumettoLocale)
    ) {
      prefs.locale = record.locale as FumettoLocale;
    }
    if (typeof record.showGrid === "boolean") {
      prefs.showGrid = record.showGrid;
    }
    if (typeof record.showReadingOrderBadges === "boolean") {
      prefs.showReadingOrderBadges = record.showReadingOrderBadges;
    }
    if (typeof record.snapToGuides === "boolean") {
      prefs.snapToGuides = record.snapToGuides;
    }
    if (typeof record.leftSidebarOpen === "boolean") {
      prefs.leftSidebarOpen = record.leftSidebarOpen;
    }
    if (typeof record.rightSidebarOpen === "boolean") {
      prefs.rightSidebarOpen = record.rightSidebarOpen;
    }

    return prefs;
  } catch {
    return {};
  }
}

export function saveUiPreferences(
  prefs: Partial<UiPreferences>,
  storageKey: string = DEFAULT_UI_PREFERENCES_KEY,
): void {
  const storage = getSafeStorage();
  if (!storage) {
    return;
  }

  try {
    const existing = loadUiPreferences(storageKey);
    const merged: Partial<UiPreferences> = {
      ...existing,
      ...prefs,
    };
    storage.setItem(storageKey, JSON.stringify(merged));
  } catch {
    // Ignore storage quota or private-mode access errors.
  }
}

export function sanitizeFumettoFilename(title: string): string {
  const withoutControls = Array.from(title.trim())
    .filter((char) => char.charCodeAt(0) >= 32)
    .join("");
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);

  const base = cleaned.length > 0 ? cleaned : "comic";
  return base.toLowerCase().endsWith(FUMETTO_FILE_EXTENSION)
    ? base
    : `${base}${FUMETTO_FILE_EXTENSION}`;
}

export function downloadFumettoDocument(
  doc: FumettoDocument,
  filename?: string,
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    throw new Error("downloadFumettoDocument requires a browser DOM environment");
  }

  const json = serializeDocument(doc, { pretty: true });
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename
      ? filename.endsWith(FUMETTO_FILE_EXTENSION)
        ? filename
        : `${filename}${FUMETTO_FILE_EXTENSION}`
      : sanitizeFumettoFilename(doc.title);
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

export async function importFumettoDocumentFromFile(
  file: File,
  options?: { migrate?: boolean },
): Promise<DeserializeResult> {
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to read file";
    return {
      ok: false,
      error: message,
      issues: [{ path: "$", message }],
    };
  }
  const strict = deserializeDocument(text);
  if (strict.ok || options?.migrate === false) {
    return strict;
  }
  const migrated = migrateFumettoDocument(text);
  return migrated.ok ? migrated : strict;
}

export function pickAndImportFumettoDocument(options?: {
  migrate?: boolean;
}): Promise<DeserializeResult | null> {
  if (typeof document === "undefined") {
    return Promise.reject(
      new Error("pickAndImportFumettoDocument requires a browser DOM environment"),
    );
  }

  return new Promise<DeserializeResult | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = `${FUMETTO_FILE_EXTENSION},application/json,.json`;
    input.style.display = "none";

    let settled = false;
    const cleanup = () => {
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    const finish = (result: DeserializeResult | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      importFumettoDocumentFromFile(file, options).then(
        (result) => finish(result),
        (error) => {
          const message =
            error instanceof Error ? error.message : "Failed to read file";
          finish({
            ok: false,
            error: message,
            issues: [{ path: "$", message }],
          });
        },
      );
    });

    input.addEventListener("cancel", () => finish(null));

    document.body.appendChild(input);
    input.click();
  });
}
