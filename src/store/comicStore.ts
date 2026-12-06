import { deepEqual } from "fast-equals";
import type { Patch } from "immer";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createBlankDocument } from "../model/presets";
import { cloneDocument } from "../model/serialization";
import type { FumettoDocument } from "../types/comic";
import {
  executeComicBatch,
  executeComicCommand,
  getDefaultCommandLabel,
  type ComicBatchOptions,
  type ComicBatchResult,
  type ComicCommandDataMap,
  type ComicCommandEnvelope,
  type ComicCommandResult,
  type ComicCommandType,
} from "./commands";
import {
  applyRedo,
  applyUndo,
  beginBatch as beginHistoryBatch,
  buildHistoryList,
  cloneHistoryEntry,
  clonePatch,
  commitBatch as commitHistoryBatch,
  createHistoryState,
  DEFAULT_MAX_HISTORY_BYTES,
  DEFAULT_MAX_HISTORY_ENTRIES,
  hasActiveBatch,
  jumpToHistoryIndex,
  mergePatchPairs,
  produceWithHistory,
  pushHistoryEntry as pushHistoryEntryPure,
  rollbackBatch as rollbackHistoryBatch,
  type BeginBatchOptions,
  type BuildHistoryListOptions,
  type CommitBatchOptions,
  type HistoryBatch,
  type HistoryEntry,
  type HistoryListEntry,
  type HistoryRecordOptions,
  type HistorySource,
  type HistoryState,
} from "./history";

export type ComicCommandEventKind =
  | "command"
  | "batch"
  | "external"
  | "undo"
  | "redo"
  | "jump"
  | "reset"
  | "rollback";

export interface ComicCommandEvent {
  kind: ComicCommandEventKind;
  document: FumettoDocument;
  documentVersion: number;
  command?: ComicCommandEnvelope;
  result?: ComicCommandResult;
  commands?: readonly ComicCommandEnvelope[];
  batchResult?: ComicBatchResult;
  historyEntry?: HistoryEntry | null;
  steps?: number;
  timestamp: number;
}

export type ComicCommandListener = (event: ComicCommandEvent) => void;

export interface ExternalPatchOptions {
  label?: string;
  source?: HistorySource;
  commit?: boolean;
  coalesceKey?: string;
  coalesceWindowMs?: number;
  timestamp?: number;
}

export interface ComicStoreFullSnapshot {
  document: FumettoDocument;
  documentVersion: number;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  batchStack: HistoryBatch<FumettoDocument>[];
  pendingPatches: Patch[];
  pendingInversePatches: Patch[];
  pendingLabel?: string;
  pendingSource: HistorySource;
}

export interface CreateComicStoreOptions {
  maxHistoryEntries?: number;
  maxHistoryBytes?: number;
}

export interface ComicStoreState {
  document: FumettoDocument;
  documentVersion: number;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  historyEntries: HistoryListEntry[];
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  isBatchActive: boolean;
  hasPendingHistory: boolean;
}

export interface ComicStoreActions {
  execute: <T extends ComicCommandType>(
    envelope: ComicCommandEnvelope<T>,
  ) => ComicCommandResult<ComicCommandDataMap[T]>;
  executeBatch: (
    commands: readonly ComicCommandEnvelope[],
    options?: ComicBatchOptions,
  ) => ComicBatchResult;
  beginBatch: (label: string, options?: BeginBatchOptions) => void;
  commitBatch: (options?: CommitBatchOptions) => HistoryEntry | null;
  rollbackBatch: () => boolean;
  undo: () => HistoryEntry | null;
  redo: () => HistoryEntry | null;
  jumpToHistory: (targetIndex: number) => number;
  getHistoryList: (options?: BuildHistoryListOptions) => HistoryListEntry[];
  /**
   * Atomically applies an externally computed document & Immer patch pair
   * (e.g. from `createAgenticApi` / `createFumettoController`) onto this store's
   * single-source-of-truth document and history stack.
   */
  applyExternalPatches: (
    nextDoc: FumettoDocument,
    patches: readonly Patch[],
    inversePatches: readonly Patch[],
    options?: ExternalPatchOptions,
  ) => HistoryEntry | null;
  /**
   * Directly pushes forward/inverse Immer patches into this store's history stack
   * and syncs derived undo/redo state.
   */
  pushHistoryEntry: (
    patches: readonly Patch[],
    inversePatches: readonly Patch[],
    options: HistoryRecordOptions,
  ) => HistoryEntry | null;
  /**
   * Flushes any buffered `commit: false` mutations into a single undoable history entry.
   */
  commitPendingHistory: (
    options?: Partial<HistoryRecordOptions>,
  ) => HistoryEntry | null;
  /**
   * Replaces the live document while recording a single undoable root-replacement
   * history entry so Undo restores the prior document cleanly.
   */
  replaceDocumentWithHistory: (
    doc: FumettoDocument,
    options?: ExternalPatchOptions,
  ) => HistoryEntry | null;
  /**
   * Captures a deep, immutable snapshot of document + full history/batch/pending state
   * for atomic rollback across multi-step operations.
   */
  takeFullSnapshot: () => ComicStoreFullSnapshot;
  /**
   * Restores a previously captured full snapshot atomically.
   */
  restoreFullSnapshot: (snapshot: ComicStoreFullSnapshot) => void;
  resetDocument: (
    doc: FumettoDocument,
    options?: { preserveHistory?: boolean },
  ) => void;
  hydrateHistory: (past: HistoryEntry[], future: HistoryEntry[]) => void;
  clearHistory: () => void;
  subscribeCommand: (listener: ComicCommandListener) => () => void;
}

export type ComicStore = ComicStoreState & ComicStoreActions;

function deriveHistoryFields(
  history: HistoryState<FumettoDocument>,
  hasPending: boolean,
  historyEntries: HistoryListEntry[],
): Pick<
  ComicStoreState,
  | "undoStack"
  | "redoStack"
  | "historyEntries"
  | "canUndo"
  | "canRedo"
  | "undoCount"
  | "redoCount"
  | "isBatchActive"
  | "hasPendingHistory"
> {
  const batchActive = hasActiveBatch(history);
  return {
    undoStack: history.undoStack,
    redoStack: history.redoStack,
    historyEntries,
    canUndo: !batchActive && (history.undoStack.length > 0 || hasPending),
    canRedo: !batchActive && history.redoStack.length > 0,
    undoCount: history.undoStack.length,
    redoCount: history.redoStack.length,
    isBatchActive: batchActive,
    hasPendingHistory: hasPending,
  };
}

function isValidHistoryEntry(entry: unknown): entry is HistoryEntry {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.label === "string" &&
    typeof candidate.timestamp === "number" &&
    Array.isArray(candidate.patches) &&
    Array.isArray(candidate.inversePatches)
  );
}

export function createComicStore(
  initialDocument?: FumettoDocument,
  storeOptions?: CreateComicStoreOptions,
): UseBoundStore<StoreApi<ComicStore>> {
  const initialDoc: FumettoDocument = initialDocument
    ? { ...cloneDocument(initialDocument), readingDirection: "ltr" }
    : createBlankDocument();

  const maxEntries =
    storeOptions?.maxHistoryEntries ?? DEFAULT_MAX_HISTORY_ENTRIES;
  const maxBytes = storeOptions?.maxHistoryBytes ?? DEFAULT_MAX_HISTORY_BYTES;

  let historyState: HistoryState<FumettoDocument> =
    createHistoryState<FumettoDocument>({ maxEntries, maxBytes });
  let initialHistoryTimestamp = Date.now();
  let cachedUndoStackRef: HistoryEntry[] | null = null;
  let cachedRedoStackRef: HistoryEntry[] | null = null;
  let cachedInitialTimestamp = -1;
  let cachedHistoryEntries: HistoryListEntry[] = [];
  let pendingPatches: Patch[] = [];
  let pendingInversePatches: Patch[] = [];
  let pendingLabel: string | undefined;
  let pendingSource: HistorySource = "ui";

  const listeners = new Set<ComicCommandListener>();

  const hasPending = (): boolean =>
    pendingPatches.length > 0 || pendingInversePatches.length > 0;

  const getCachedHistoryEntries = (): HistoryListEntry[] => {
    if (
      cachedUndoStackRef === historyState.undoStack &&
      cachedRedoStackRef === historyState.redoStack &&
      cachedInitialTimestamp === initialHistoryTimestamp
    ) {
      return cachedHistoryEntries;
    }
    cachedUndoStackRef = historyState.undoStack;
    cachedRedoStackRef = historyState.redoStack;
    cachedInitialTimestamp = initialHistoryTimestamp;
    cachedHistoryEntries = buildHistoryList(
      historyState.undoStack,
      historyState.redoStack,
      { initialTimestamp: initialHistoryTimestamp },
    );
    return cachedHistoryEntries;
  };

  const getDerivedHistory = (pending: boolean = hasPending()) =>
    deriveHistoryFields(historyState, pending, getCachedHistoryEntries());

  const clearPending = (): void => {
    pendingPatches = [];
    pendingInversePatches = [];
    pendingLabel = undefined;
    pendingSource = "ui";
  };

  const emit = (event: ComicCommandEvent): void => {
    if (listeners.size === 0) return;
    for (const listener of Array.from(listeners)) {
      listener(event);
    }
  };

  const recordMutationPatches = (
    patches: readonly Patch[],
    inversePatches: readonly Patch[],
    options: {
      label: string;
      source?: HistorySource;
      commit?: boolean;
      coalesceKey?: string;
      coalesceWindowMs?: number;
      timestamp?: number;
    },
  ): { didRecord: boolean; entry: HistoryEntry | null } => {
    const commit = options.commit !== false;
    const source: HistorySource = options.source ?? "ui";

    if (hasActiveBatch(historyState)) {
      if (patches.length === 0 && inversePatches.length === 0) {
        return { didRecord: false, entry: null };
      }
      historyState = pushHistoryEntryPure(historyState, patches, inversePatches, {
        label: options.label,
        source,
        coalesceKey: options.coalesceKey,
        coalesceWindowMs: options.coalesceWindowMs,
        timestamp: options.timestamp,
      });
      return { didRecord: true, entry: null };
    }

    if (!commit) {
      if (patches.length === 0 && inversePatches.length === 0) {
        return { didRecord: false, entry: null };
      }
      const merged = mergePatchPairs(
        pendingPatches,
        pendingInversePatches,
        patches,
        inversePatches,
      );
      pendingPatches = merged.patches;
      pendingInversePatches = merged.inversePatches;
      pendingLabel = options.label || pendingLabel;
      pendingSource = source;
      // Live document mutated: any prior redo branch is now invalid and must be cleared.
      if (historyState.redoStack.length > 0) {
        historyState = {
          ...historyState,
          redoStack: [],
        };
      }
      return { didRecord: false, entry: null };
    }

    let finalPatches: readonly Patch[] = patches;
    let finalInverse: readonly Patch[] = inversePatches;
    let effectiveLabel = options.label;
    let effectiveSource = source;

    if (hasPending()) {
      const merged = mergePatchPairs(
        pendingPatches,
        pendingInversePatches,
        patches,
        inversePatches,
      );
      finalPatches = merged.patches;
      finalInverse = merged.inversePatches;
      effectiveLabel = options.label || pendingLabel || "edit";
      effectiveSource = options.source ?? pendingSource;
      clearPending();
    }

    if (finalPatches.length === 0 && finalInverse.length === 0) {
      return { didRecord: false, entry: null };
    }

    historyState = pushHistoryEntryPure(
      historyState,
      finalPatches,
      finalInverse,
      {
        label: effectiveLabel,
        source: effectiveSource,
        coalesceKey: options.coalesceKey,
        coalesceWindowMs: options.coalesceWindowMs,
        timestamp: options.timestamp,
      },
    );

    const entry =
      historyState.undoStack.length > 0
        ? historyState.undoStack[historyState.undoStack.length - 1]
        : null;

    return { didRecord: true, entry };
  };

  const flushPendingIntoHistory = (
    options?: Partial<HistoryRecordOptions>,
  ): HistoryEntry | null => {
    if (hasActiveBatch(historyState) || !hasPending()) {
      return null;
    }
    const patches = pendingPatches;
    const inversePatches = pendingInversePatches;
    const label = options?.label ?? pendingLabel ?? "uncommitted";
    const source = options?.source ?? pendingSource;
    clearPending();

    historyState = pushHistoryEntryPure(historyState, patches, inversePatches, {
      label,
      source,
      coalesceKey: options?.coalesceKey,
      coalesceWindowMs: options?.coalesceWindowMs,
      timestamp: options?.timestamp,
    });

    return historyState.undoStack.length > 0
      ? historyState.undoStack[historyState.undoStack.length - 1]
      : null;
  };

  return create<ComicStore>((set, get) => ({
    document: initialDoc,
    documentVersion: 0,
    ...getDerivedHistory(false),

    execute: <T extends ComicCommandType>(
      envelope: ComicCommandEnvelope<T>,
    ): ComicCommandResult<ComicCommandDataMap[T]> => {
      const currentDoc = get().document;
      const result = executeComicCommand(currentDoc, envelope);

      if (!result.ok || result.dryRun) {
        return result;
      }

      const commit = envelope.meta?.commit !== false;
      const didMutate =
        result.document !== currentDoc ||
        result.patches.length > 0 ||
        result.inversePatches.length > 0;
      const willFlushPending =
        commit && !hasActiveBatch(historyState) && hasPending();

      if (!didMutate && !willFlushPending) {
        return result;
      }

      const recorded = recordMutationPatches(
        result.patches,
        result.inversePatches,
        {
          label: envelope.meta?.label ?? getDefaultCommandLabel(envelope.type),
          source: envelope.meta?.source ?? "ui",
          commit,
          coalesceKey: envelope.meta?.coalesceKey,
          coalesceWindowMs: envelope.meta?.coalesceWindowMs,
        },
      );

      const finalResult: ComicCommandResult<ComicCommandDataMap[T]> =
        willFlushPending && !result.committed && recorded.didRecord
          ? { ...result, committed: true }
          : result;

      const nextVersion = didMutate
        ? get().documentVersion + 1
        : get().documentVersion;

      set({
        document: finalResult.document,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "command",
        document: finalResult.document,
        documentVersion: nextVersion,
        command: envelope,
        result: finalResult,
        historyEntry: recorded.entry,
        timestamp: Date.now(),
      });

      return finalResult;
    },

    executeBatch: (
      commands: readonly ComicCommandEnvelope[],
      options?: ComicBatchOptions,
    ): ComicBatchResult => {
      const currentDoc = get().document;
      const batchResult = executeComicBatch(currentDoc, commands, options);

      if (batchResult.dryRun || batchResult.rolledBack) {
        return batchResult;
      }

      const commit = options?.commit !== false;
      const hasChanges =
        batchResult.document !== currentDoc ||
        batchResult.patches.length > 0 ||
        batchResult.inversePatches.length > 0;
      const willFlushPending =
        commit && !hasActiveBatch(historyState) && hasPending();

      if (!hasChanges && !willFlushPending) {
        return batchResult;
      }

      const firstValidCmd = commands.find(
        (cmd): cmd is ComicCommandEnvelope =>
          Boolean(cmd && typeof cmd === "object" && typeof cmd.type === "string"),
      );
      const defaultLabel =
        commands.length === 1 && firstValidCmd
          ? getDefaultCommandLabel(firstValidCmd.type)
          : `batch(${commands.length})`;

      const recorded = recordMutationPatches(
        batchResult.patches,
        batchResult.inversePatches,
        {
          label: options?.label ?? defaultLabel,
          source: options?.source ?? "ui",
          commit,
          coalesceKey: options?.coalesceKey,
          coalesceWindowMs: options?.coalesceWindowMs,
        },
      );

      const finalBatchResult: ComicBatchResult =
        willFlushPending && !batchResult.committed && recorded.didRecord
          ? { ...batchResult, committed: true }
          : batchResult;

      const nextVersion = hasChanges
        ? get().documentVersion + 1
        : get().documentVersion;

      set({
        document: finalBatchResult.document,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "batch",
        document: finalBatchResult.document,
        documentVersion: nextVersion,
        commands,
        batchResult: finalBatchResult,
        historyEntry: recorded.entry,
        timestamp: Date.now(),
      });

      return finalBatchResult;
    },

    beginBatch: (label: string, options?: BeginBatchOptions): void => {
      // Flush any pending uncommitted edits before capturing the batch rollback snapshot
      // so rollback restores to the exact pre-batch state and history stays consistent.
      if (!hasActiveBatch(historyState) && hasPending()) {
        flushPendingIntoHistory();
      }
      historyState = beginHistoryBatch(
        historyState,
        get().document,
        label,
        options,
      );
      set(getDerivedHistory());
    },

    commitBatch: (options?: CommitBatchOptions): HistoryEntry | null => {
      const committed = commitHistoryBatch(historyState, options);
      historyState = committed.history;
      set(getDerivedHistory());

      if (committed.entry) {
        emit({
          kind: "batch",
          document: get().document,
          documentVersion: get().documentVersion,
          historyEntry: committed.entry,
          timestamp: Date.now(),
        });
      }

      return committed.entry;
    },

    rollbackBatch: (): boolean => {
      const rolled = rollbackHistoryBatch(historyState);
      historyState = rolled.history;
      if (rolled.restoredState === null) {
        set(getDerivedHistory());
        return false;
      }

      if (rolled.restoredState === get().document) {
        set(getDerivedHistory());
        return true;
      }

      const nextVersion = get().documentVersion + 1;
      set({
        document: rolled.restoredState,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "rollback",
        document: rolled.restoredState,
        documentVersion: nextVersion,
        timestamp: Date.now(),
      });

      return true;
    },

    undo: (): HistoryEntry | null => {
      if (hasActiveBatch(historyState)) {
        return null;
      }

      // Flush pending uncommitted edits into a candidate history state first so
      // pressing Undo reverts uncommitted changes cleanly instead of skipping them.
      let candidateHistory = historyState;
      const hadPending = hasPending();
      if (hadPending) {
        candidateHistory = pushHistoryEntryPure(
          historyState,
          pendingPatches,
          pendingInversePatches,
          {
            label: pendingLabel ?? "uncommitted",
            source: pendingSource,
          },
        );
      }

      const res = applyUndo(get().document, candidateHistory);
      if (!res.entry) {
        return null;
      }

      if (hadPending) {
        clearPending();
      }
      historyState = res.history;
      const nextVersion = get().documentVersion + 1;

      set({
        document: res.state,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "undo",
        document: res.state,
        documentVersion: nextVersion,
        historyEntry: res.entry,
        steps: -1,
        timestamp: Date.now(),
      });

      return res.entry;
    },

    redo: (): HistoryEntry | null => {
      const res = applyRedo(get().document, historyState);
      if (!res.entry) {
        return null;
      }

      historyState = res.history;
      const nextVersion = get().documentVersion + 1;

      set({
        document: res.state,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "redo",
        document: res.state,
        documentVersion: nextVersion,
        historyEntry: res.entry,
        steps: 1,
        timestamp: Date.now(),
      });

      return res.entry;
    },

    jumpToHistory: (targetIndex: number): number => {
      if (hasActiveBatch(historyState)) {
        return 0;
      }

      let candidateHistory = historyState;
      const hadPending = hasPending();
      if (hadPending) {
        candidateHistory = pushHistoryEntryPure(
          historyState,
          pendingPatches,
          pendingInversePatches,
          {
            label: pendingLabel ?? "uncommitted",
            source: pendingSource,
          },
        );
      }

      const res = jumpToHistoryIndex(get().document, candidateHistory, targetIndex);
      if (res.steps === 0) {
        return 0;
      }

      if (hadPending) {
        clearPending();
      }
      historyState = res.history;
      const nextVersion = get().documentVersion + 1;

      set({
        document: res.state,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "jump",
        document: res.state,
        documentVersion: nextVersion,
        steps: res.steps,
        timestamp: Date.now(),
      });

      return res.steps;
    },

    getHistoryList: (options?: BuildHistoryListOptions): HistoryListEntry[] => {
      if (!options) {
        return getCachedHistoryEntries();
      }
      return buildHistoryList(historyState.undoStack, historyState.redoStack, {
        initialTimestamp: initialHistoryTimestamp,
        ...options,
      });
    },

    applyExternalPatches: (
      nextDoc: FumettoDocument,
      patches: readonly Patch[],
      inversePatches: readonly Patch[],
      options?: ExternalPatchOptions,
    ): HistoryEntry | null => {
      const currentDoc = get().document;
      const normalizedDoc: FumettoDocument =
        nextDoc.readingDirection === "ltr"
          ? nextDoc
          : { ...nextDoc, readingDirection: "ltr" };

      const commit = options?.commit !== false;
      const didMutate =
        normalizedDoc !== currentDoc ||
        patches.length > 0 ||
        inversePatches.length > 0;
      const willFlushPending =
        commit && !hasActiveBatch(historyState) && hasPending();

      if (!didMutate && !willFlushPending) {
        return null;
      }

      const recorded = recordMutationPatches(patches, inversePatches, {
        label: options?.label ?? "external",
        source: options?.source ?? "agent",
        commit,
        coalesceKey: options?.coalesceKey,
        coalesceWindowMs: options?.coalesceWindowMs,
        timestamp: options?.timestamp,
      });

      const nextVersion = didMutate
        ? get().documentVersion + 1
        : get().documentVersion;

      set({
        document: normalizedDoc,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "external",
        document: normalizedDoc,
        documentVersion: nextVersion,
        historyEntry: recorded.entry,
        timestamp: Date.now(),
      });

      return recorded.entry;
    },

    pushHistoryEntry: (
      patches: readonly Patch[],
      inversePatches: readonly Patch[],
      options: HistoryRecordOptions,
    ): HistoryEntry | null => {
      const recorded = recordMutationPatches(patches, inversePatches, {
        label: options.label,
        source: options.source ?? "ui",
        commit: true,
        coalesceKey: options.coalesceKey,
        coalesceWindowMs: options.coalesceWindowMs,
        timestamp: options.timestamp,
      });

      if (!recorded.didRecord) {
        return null;
      }

      set(getDerivedHistory());
      return recorded.entry;
    },

    commitPendingHistory: (
      options?: Partial<HistoryRecordOptions>,
    ): HistoryEntry | null => {
      const entry = flushPendingIntoHistory(options);
      if (!entry) {
        return null;
      }
      set(getDerivedHistory());
      emit({
        kind: "batch",
        document: get().document,
        documentVersion: get().documentVersion,
        historyEntry: entry,
        timestamp: Date.now(),
      });
      return entry;
    },

    replaceDocumentWithHistory: (
      doc: FumettoDocument,
      options?: ExternalPatchOptions,
    ): HistoryEntry | null => {
      const currentDoc = get().document;
      const nextDoc: FumettoDocument = {
        ...cloneDocument(doc),
        readingDirection: "ltr",
      };
      const produced = produceWithHistory(currentDoc, () => nextDoc);
      return get().applyExternalPatches(
        produced.nextState,
        produced.patches,
        produced.inversePatches,
        {
          label: options?.label ?? "replaceDocument",
          source: options?.source ?? "agent",
          commit: options?.commit,
          coalesceKey: options?.coalesceKey,
          coalesceWindowMs: options?.coalesceWindowMs,
          timestamp: options?.timestamp,
        },
      );
    },

    takeFullSnapshot: (): ComicStoreFullSnapshot => ({
      document: cloneDocument(get().document),
      documentVersion: get().documentVersion,
      undoStack: historyState.undoStack.map(cloneHistoryEntry),
      redoStack: historyState.redoStack.map(cloneHistoryEntry),
      batchStack: historyState.batchStack.map((batch) => ({
        ...batch,
        snapshot: cloneDocument(batch.snapshot),
        patches: batch.patches.map(clonePatch),
        inversePatches: batch.inversePatches.map(clonePatch),
      })),
      pendingPatches: pendingPatches.map(clonePatch),
      pendingInversePatches: pendingInversePatches.map(clonePatch),
      ...(pendingLabel !== undefined ? { pendingLabel } : {}),
      pendingSource,
    }),

    restoreFullSnapshot: (snapshot: ComicStoreFullSnapshot): void => {
      const prevDoc = get().document;
      const restoredDoc: FumettoDocument = {
        ...cloneDocument(snapshot.document),
        readingDirection: "ltr",
      };

      historyState = {
        undoStack: snapshot.undoStack.map(cloneHistoryEntry),
        redoStack: snapshot.redoStack.map(cloneHistoryEntry),
        batchStack: snapshot.batchStack.map((batch) => ({
          ...batch,
          snapshot: cloneDocument(batch.snapshot),
          patches: batch.patches.map(clonePatch),
          inversePatches: batch.inversePatches.map(clonePatch),
        })),
        maxEntries,
        maxBytes,
      };
      pendingPatches = snapshot.pendingPatches.map(clonePatch);
      pendingInversePatches = snapshot.pendingInversePatches.map(clonePatch);
      pendingLabel = snapshot.pendingLabel;
      pendingSource = snapshot.pendingSource;

      set({
        document: restoredDoc,
        documentVersion: snapshot.documentVersion,
        ...getDerivedHistory(),
      });

      if (restoredDoc !== prevDoc) {
        emit({
          kind: "rollback",
          document: restoredDoc,
          documentVersion: snapshot.documentVersion,
          timestamp: Date.now(),
        });
      }
    },

    resetDocument: (
      doc: FumettoDocument,
      options?: { preserveHistory?: boolean },
    ): void => {
      const currentDoc = get().document;
      const nextDoc: FumettoDocument = {
        ...cloneDocument(doc),
        readingDirection: "ltr",
      };

      let historyEntry: HistoryEntry | null = null;

      if (options?.preserveHistory) {
        // Close any open batch before external replacement.
        if (hasActiveBatch(historyState)) {
          historyState = {
            ...historyState,
            batchStack: [],
          };
        }
        // Record a root-replacement patch when the document actually changed so
        // pre-existing Immer undo patches can never point at stale paths/indices.
        if (!deepEqual(currentDoc, nextDoc)) {
          const produced = produceWithHistory(currentDoc, () => nextDoc);
          const recorded = recordMutationPatches(
            produced.patches,
            produced.inversePatches,
            {
              label: "external.replace",
              source: "agent",
              commit: true,
            },
          );
          historyEntry = recorded.entry;
        }
      } else {
        clearPending();
        initialHistoryTimestamp = Date.now();
        historyState = createHistoryState<FumettoDocument>({
          maxEntries,
          maxBytes,
        });
      }

      const nextVersion = get().documentVersion + 1;

      set({
        document: nextDoc,
        documentVersion: nextVersion,
        ...getDerivedHistory(),
      });

      emit({
        kind: "reset",
        document: nextDoc,
        documentVersion: nextVersion,
        ...(historyEntry ? { historyEntry } : {}),
        timestamp: Date.now(),
      });
    },

    hydrateHistory: (past: HistoryEntry[], future: HistoryEntry[]): void => {
      clearPending();
      const validPast = Array.isArray(past)
        ? past.filter(isValidHistoryEntry)
        : [];
      const validFuture = Array.isArray(future)
        ? future.filter(isValidHistoryEntry)
        : [];
      historyState = createHistoryState<FumettoDocument>({
        undoStack: validPast,
        redoStack: validFuture,
        maxEntries,
        maxBytes,
      });
      set(getDerivedHistory(false));
    },

    clearHistory: (): void => {
      clearPending();
      initialHistoryTimestamp = Date.now();
      historyState = createHistoryState<FumettoDocument>({
        maxEntries,
        maxBytes,
      });
      set(getDerivedHistory(false));
    },

    subscribeCommand: (listener: ComicCommandListener): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  }));
}

export const useComicStore: UseBoundStore<StoreApi<ComicStore>> =
  createComicStore();
