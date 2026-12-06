import {
  applyPatches,
  enablePatches,
  produceWithPatches,
  type Draft,
  type Patch,
} from "immer";
import { nanoid } from "nanoid";

enablePatches();

export type HistorySource = "ui" | "agent" | "host" | "system";

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  source: HistorySource;
  coalesceKey?: string;
  patches: Patch[];
  inversePatches: Patch[];
}

export interface HistoryListEntry {
  index: number;
  label: string;
  timestamp: number;
  isCurrent: boolean;
  isFuture: boolean;
}

export interface BuildHistoryListOptions {
  /** Label for the base/initial state at index 0 (defaults to `""`). */
  initialLabel?: string;
  /** Timestamp (ms) for the base/initial state at index 0 (defaults to `0`). */
  initialTimestamp?: number;
}

export interface HistoryBatch<T = unknown> {
  id: string;
  label: string;
  source: HistorySource;
  coalesceKey?: string;
  startedAt: number;
  snapshot: T;
  patches: Patch[];
  inversePatches: Patch[];
  mutationCount: number;
}

export interface HistoryState<T = unknown> {
  /** Bounded in-memory undo stack (oldest -> newest). */
  undoStack: HistoryEntry[];
  /** Bounded in-memory redo stack (oldest -> most recently undone at top). */
  redoStack: HistoryEntry[];
  /** Active open transaction batches (supports nesting; top is current batch). */
  batchStack: HistoryBatch<T>[];
  /** Optional max number of entries retained in undoStack (default: DEFAULT_MAX_HISTORY_ENTRIES). */
  maxEntries?: number;
  /** Optional max estimated byte budget for undoStack (default: DEFAULT_MAX_HISTORY_BYTES). */
  maxBytes?: number;
}

export interface HistoryRecordOptions {
  label: string;
  source?: HistorySource;
  coalesceKey?: string;
  coalesceWindowMs?: number;
  timestamp?: number;
  maxEntries?: number;
  maxBytes?: number;
}

export interface BeginBatchOptions {
  source?: HistorySource;
  coalesceKey?: string;
  timestamp?: number;
}

export interface CommitBatchOptions {
  label?: string;
  timestamp?: number;
  coalesceWindowMs?: number;
}

export interface ProduceHistoryResult<T> {
  nextState: T;
  patches: Patch[];
  inversePatches: Patch[];
}

export const DEFAULT_COALESCE_WINDOW_MS = 400;
export const DEFAULT_MAX_HISTORY_ENTRIES = 500;
export const DEFAULT_MAX_HISTORY_BYTES = 24 * 1024 * 1024;

const entryByteSizeCache = new WeakMap<HistoryEntry, number>();

function estimateUnknownBytes(
  value: unknown,
  ancestors: WeakSet<object> = new WeakSet(),
  depth = 0,
): number {
  if (value === null || value === undefined) return 4;
  switch (typeof value) {
    case "string":
      return value.length + 2;
    case "number":
    case "boolean":
      return 8;
    case "object": {
      if (depth > 32 || ancestors.has(value)) return 8;
      ancestors.add(value);
      let bytes = 16;
      try {
        if (Array.isArray(value)) {
          for (let i = 0; i < value.length; i++) {
            bytes += estimateUnknownBytes(value[i], ancestors, depth + 1);
          }
        } else {
          for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            bytes += k.length + 4 + estimateUnknownBytes(v, ancestors, depth + 1);
          }
        }
      } finally {
        ancestors.delete(value);
      }
      return bytes;
    }
    default:
      return 8;
  }
}

export function estimateHistoryEntryBytes(entry: HistoryEntry): number {
  const cached = entryByteSizeCache.get(entry);
  if (cached !== undefined) {
    return cached;
  }
  const bytes =
    64 +
    entry.id.length +
    entry.label.length +
    estimateUnknownBytes(entry.patches) +
    estimateUnknownBytes(entry.inversePatches);
  entryByteSizeCache.set(entry, bytes);
  return bytes;
}

export function trimHistoryStack(
  undoStack: readonly HistoryEntry[],
  maxEntries: number = DEFAULT_MAX_HISTORY_ENTRIES,
  maxBytes: number = DEFAULT_MAX_HISTORY_BYTES,
): HistoryEntry[] {
  if (undoStack.length <= 1) {
    return [...undoStack];
  }

  const effectiveMaxEntries =
    Number.isFinite(maxEntries) && maxEntries >= 1
      ? Math.floor(maxEntries)
      : Number.POSITIVE_INFINITY;
  const effectiveMaxBytes =
    Number.isFinite(maxBytes) && maxBytes >= 1
      ? maxBytes
      : Number.POSITIVE_INFINITY;

  let start = 0;
  if (undoStack.length > effectiveMaxEntries) {
    start = undoStack.length - effectiveMaxEntries;
  }

  if (Number.isFinite(effectiveMaxBytes)) {
    let totalBytes = 0;
    let keepFrom = undoStack.length - 1;
    // Always retain at least the newest entry so the latest user edit is undoable.
    totalBytes += estimateHistoryEntryBytes(undoStack[keepFrom]);
    for (let i = undoStack.length - 2; i >= start; i--) {
      const entryBytes = estimateHistoryEntryBytes(undoStack[i]);
      if (totalBytes + entryBytes > effectiveMaxBytes) {
        break;
      }
      totalBytes += entryBytes;
      keepFrom = i;
    }
    start = Math.max(start, keepFrom);
  }

  return start === 0 ? [...undoStack] : undoStack.slice(start);
}

function cloneUnknownValue<T>(
  value: T,
  ancestors: WeakSet<object> = new WeakSet(),
): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (ancestors.has(value as object)) {
    return undefined as unknown as T;
  }
  ancestors.add(value as object);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => cloneUnknownValue(item, ancestors)) as unknown as T;
    }
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        copy[k] = cloneUnknownValue(v, ancestors);
      }
    }
    return copy as T;
  } finally {
    ancestors.delete(value as object);
  }
}

export function clonePatch(patch: Patch): Patch {
  return {
    op: patch.op,
    path: [...patch.path],
    ...("value" in patch ? { value: cloneUnknownValue(patch.value) } : {}),
  };
}

export function cloneHistoryEntry(entry: HistoryEntry): HistoryEntry {
  return {
    id: entry.id,
    label: entry.label,
    timestamp: entry.timestamp,
    source: entry.source,
    ...(entry.coalesceKey !== undefined ? { coalesceKey: entry.coalesceKey } : {}),
    patches: entry.patches.map(clonePatch),
    inversePatches: entry.inversePatches.map(clonePatch),
  };
}

export function createHistoryState<T = unknown>(initial?: {
  undoStack?: HistoryEntry[];
  redoStack?: HistoryEntry[];
  maxEntries?: number;
  maxBytes?: number;
}): HistoryState<T> {
  const maxEntries = initial?.maxEntries ?? DEFAULT_MAX_HISTORY_ENTRIES;
  const maxBytes = initial?.maxBytes ?? DEFAULT_MAX_HISTORY_BYTES;
  return {
    undoStack: initial?.undoStack
      ? trimHistoryStack(initial.undoStack, maxEntries, maxBytes)
      : [],
    redoStack: initial?.redoStack ? [...initial.redoStack] : [],
    batchStack: [],
    maxEntries,
    maxBytes,
  };
}

export function getActiveBatch<T>(
  history: HistoryState<T>,
): HistoryBatch<T> | null {
  return history.batchStack.length > 0
    ? history.batchStack[history.batchStack.length - 1]
    : null;
}

export function hasActiveBatch<T>(history: HistoryState<T>): boolean {
  return history.batchStack.length > 0;
}

/**
 * Executes an Immer recipe and returns the next immutable state together with
 * its forward and inverse patches.
 */
export function produceWithHistory<T>(
  current: T,
  recipe: (draft: Draft<T>) => T | Draft<T> | void,
): ProduceHistoryResult<T> {
  const [nextState, patches, inversePatches] = produceWithPatches(
    current,
    recipe as (draft: Draft<T>) => void,
  );
  return { nextState, patches, inversePatches };
}

function serializePatchPath(path: ReadonlyArray<string | number>): string {
  return JSON.stringify(path);
}

function isPrefixPath(
  a: ReadonlyArray<string | number>,
  b: ReadonlyArray<string | number>,
): boolean {
  if (a.length === b.length) return false;
  const shorter = a.length < b.length ? a : b;
  const longer = a.length < b.length ? b : a;
  for (let i = 0; i < shorter.length; i++) {
    if (shorter[i] !== longer[i]) return false;
  }
  return true;
}

function isObjectPropertyLeafPath(path: ReadonlyArray<string | number>): boolean {
  if (path.length === 0) return false;
  const last = path[path.length - 1];
  return typeof last === "string" && last !== "length";
}

function tryCompactLeafPatches(
  prevPatches: readonly Patch[],
  prevInverse: readonly Patch[],
  nextPatches: readonly Patch[],
  nextInverse: readonly Patch[],
): { patches: Patch[]; inversePatches: Patch[] } | null {
  const uniquePaths: Array<ReadonlyArray<string | number>> = [];
  const seenPaths = new Set<string>();

  const forwardFirstOp = new Map<string, "add" | "replace">();
  const forwardLatest = new Map<string, Patch>();
  const inverseLatest = new Map<string, Patch>();

  const registerPath = (path: ReadonlyArray<string | number>): string => {
    const key = serializePatchPath(path);
    if (!seenPaths.has(key)) {
      seenPaths.add(key);
      uniquePaths.push(path);
    }
    return key;
  };

  for (const list of [prevPatches, nextPatches]) {
    for (const patch of list) {
      if (patch.path.length === 0) {
        return null;
      }
      if (patch.op !== "replace" && patch.op !== "add") {
        return null;
      }
      if (patch.op === "add" && !isObjectPropertyLeafPath(patch.path)) {
        return null;
      }
      const key = registerPath(patch.path);
      const firstOp = forwardFirstOp.get(key);
      if (firstOp === undefined) {
        forwardFirstOp.set(key, patch.op);
      } else if (patch.op !== "replace") {
        // Only replace is allowed after an initial add/replace on the same leaf path.
        return null;
      }
      forwardLatest.set(key, patch);
    }
  }

  // Inverse patches apply in order: nextInverse first, then prevInverse.
  // The LAST inverse patch for any disjoint leaf path restores the earliest original state.
  for (const list of [nextInverse, prevInverse]) {
    for (const patch of list) {
      if (patch.path.length === 0) {
        return null;
      }
      if (patch.op !== "replace" && patch.op !== "remove") {
        return null;
      }
      if (patch.op === "remove" && !isObjectPropertyLeafPath(patch.path)) {
        return null;
      }
      const key = registerPath(patch.path);
      inverseLatest.set(key, patch);
    }
  }

  // Every forward path must have a matching, compatible final inverse op (and vice versa).
  if (forwardFirstOp.size !== inverseLatest.size) {
    return null;
  }
  for (const [key, firstOp] of forwardFirstOp.entries()) {
    const inv = inverseLatest.get(key);
    if (!inv) return null;
    if (firstOp === "add" && inv.op !== "remove") return null;
    if (firstOp === "replace" && inv.op !== "replace") return null;
  }

  // Only compact if no path is an ancestor/descendant of another path.
  for (let i = 0; i < uniquePaths.length; i++) {
    for (let j = i + 1; j < uniquePaths.length; j++) {
      if (isPrefixPath(uniquePaths[i], uniquePaths[j])) {
        return null;
      }
    }
  }

  const compactedForward: Patch[] = [];
  for (const [key, lastPatch] of forwardLatest.entries()) {
    const firstOp = forwardFirstOp.get(key)!;
    compactedForward.push({
      op: firstOp,
      path: lastPatch.path,
      value: lastPatch.value,
    });
  }

  return {
    patches: compactedForward,
    inversePatches: Array.from(inverseLatest.values()),
  };
}

/**
 * Composes sequential patch lists (prev followed by next).
 * Compacts disjoint leaf `replace` and object-property `add`+`replace` operations so
 * continuous drags/typing stay O(1) in size with exact earliest-state inverses,
 * and falls back to exact ordered concatenation for structural array/remove patches.
 */
export function mergePatchPairs(
  prevPatches: readonly Patch[],
  prevInverse: readonly Patch[],
  nextPatches: readonly Patch[],
  nextInverse: readonly Patch[],
): { patches: Patch[]; inversePatches: Patch[] } {
  if (prevPatches.length > 0 || nextPatches.length > 0) {
    const compacted = tryCompactLeafPatches(
      prevPatches,
      prevInverse,
      nextPatches,
      nextInverse,
    );
    if (compacted) {
      return compacted;
    }
  }

  return {
    patches: [...prevPatches, ...nextPatches],
    inversePatches: [...nextInverse, ...prevInverse],
  };
}

/**
 * Records a mutation's forward & inverse patches into history.
 * - If a transaction batch is open, merges patches into the active batch.
 * - Otherwise pushes to the unbounded `undoStack` (coalescing within `coalesceWindowMs`
 *   when `coalesceKey` and `source` match the top entry) and clears `redoStack`.
 */
export function pushHistoryEntry<T>(
  history: HistoryState<T>,
  patches: readonly Patch[],
  inversePatches: readonly Patch[],
  options: HistoryRecordOptions,
): HistoryState<T> {
  if (patches.length === 0 && inversePatches.length === 0) {
    return history;
  }

  const timestamp = options.timestamp ?? Date.now();
  const source: HistorySource = options.source ?? "ui";

  if (history.batchStack.length > 0) {
    const topIndex = history.batchStack.length - 1;
    const active = history.batchStack[topIndex];
    const merged = mergePatchPairs(
      active.patches,
      active.inversePatches,
      patches,
      inversePatches,
    );
    const updatedBatch: HistoryBatch<T> = {
      ...active,
      patches: merged.patches,
      inversePatches: merged.inversePatches,
      mutationCount: active.mutationCount + 1,
    };
    const nextBatchStack = history.batchStack.slice();
    nextBatchStack[topIndex] = updatedBatch;
    return {
      ...history,
      batchStack: nextBatchStack,
    };
  }

  const windowMs = options.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS;
  const coalesceKey =
    typeof options.coalesceKey === "string" && options.coalesceKey.length > 0
      ? options.coalesceKey
      : undefined;

  const top =
    history.undoStack.length > 0
      ? history.undoStack[history.undoStack.length - 1]
      : undefined;

  const maxEntries =
    options.maxEntries ?? history.maxEntries ?? DEFAULT_MAX_HISTORY_ENTRIES;
  const maxBytes =
    options.maxBytes ?? history.maxBytes ?? DEFAULT_MAX_HISTORY_BYTES;

  if (
    coalesceKey !== undefined &&
    top !== undefined &&
    top.coalesceKey === coalesceKey &&
    top.source === source &&
    timestamp - top.timestamp >= 0 &&
    timestamp - top.timestamp <= windowMs
  ) {
    const merged = mergePatchPairs(
      top.patches,
      top.inversePatches,
      patches,
      inversePatches,
    );
    const mergedEntry: HistoryEntry = {
      ...top,
      label: options.label || top.label,
      timestamp,
      patches: merged.patches,
      inversePatches: merged.inversePatches,
    };
    const nextUndoStack = history.undoStack.slice();
    nextUndoStack[nextUndoStack.length - 1] = mergedEntry;
    return {
      ...history,
      undoStack: trimHistoryStack(nextUndoStack, maxEntries, maxBytes),
      redoStack: [],
      batchStack: history.batchStack,
    };
  }

  const normalized = mergePatchPairs([], [], patches, inversePatches);
  const entry: HistoryEntry = {
    id: `hist_${nanoid(10)}`,
    label: options.label,
    timestamp,
    source,
    ...(coalesceKey !== undefined ? { coalesceKey } : {}),
    patches: normalized.patches,
    inversePatches: normalized.inversePatches,
  };

  return {
    ...history,
    undoStack: trimHistoryStack([...history.undoStack, entry], maxEntries, maxBytes),
    redoStack: [],
    batchStack: history.batchStack,
  };
}

/**
 * Starts a transaction batch that collapses all subsequent mutations into
 * a single atomic undo entry upon `commitBatch`, or reverts cleanly on `rollbackBatch`.
 */
export function beginBatch<T>(
  history: HistoryState<T>,
  currentState: T,
  label: string,
  options?: BeginBatchOptions,
): HistoryState<T> {
  const batch: HistoryBatch<T> = {
    id: `batch_${nanoid(10)}`,
    label,
    source: options?.source ?? "ui",
    ...(options?.coalesceKey ? { coalesceKey: options.coalesceKey } : {}),
    startedAt: options?.timestamp ?? Date.now(),
    snapshot: currentState,
    patches: [],
    inversePatches: [],
    mutationCount: 0,
  };

  return {
    ...history,
    batchStack: [...history.batchStack, batch],
  };
}

/**
 * Commits the active transaction batch.
 * - If nested inside an outer batch, folds patches into the parent batch.
 * - If outermost, pushes one atomic `HistoryEntry` onto `undoStack` (if non-empty).
 */
export function commitBatch<T>(
  history: HistoryState<T>,
  options?: CommitBatchOptions,
): { history: HistoryState<T>; entry: HistoryEntry | null } {
  if (history.batchStack.length === 0) {
    return { history, entry: null };
  }

  const nextBatchStack = history.batchStack.slice(0, -1);
  const completed = history.batchStack[history.batchStack.length - 1];
  const baseHistory: HistoryState<T> = {
    ...history,
    batchStack: nextBatchStack,
  };

  if (completed.patches.length === 0 && completed.inversePatches.length === 0) {
    return { history: baseHistory, entry: null };
  }

  const committedHistory = pushHistoryEntry(
    baseHistory,
    completed.patches,
    completed.inversePatches,
    {
      label: options?.label ?? completed.label,
      source: completed.source,
      coalesceKey: completed.coalesceKey,
      coalesceWindowMs: options?.coalesceWindowMs,
      timestamp: options?.timestamp ?? Date.now(),
    },
  );

  const entry =
    committedHistory.batchStack.length === 0 &&
    committedHistory.undoStack.length > 0
      ? committedHistory.undoStack[committedHistory.undoStack.length - 1]
      : null;

  return { history: committedHistory, entry };
}

/**
 * Aborts the active transaction batch and returns the pre-batch state snapshot.
 */
export function rollbackBatch<T>(
  history: HistoryState<T>,
): { history: HistoryState<T>; restoredState: T | null } {
  if (history.batchStack.length === 0) {
    return { history, restoredState: null };
  }

  const active = history.batchStack[history.batchStack.length - 1];
  return {
    history: {
      ...history,
      batchStack: history.batchStack.slice(0, -1),
    },
    restoredState: active.snapshot,
  };
}

/**
 * Steps one entry backward on `undoStack` using Immer `applyPatches(current, entry.inversePatches)`.
 * Returns `entry: null` when `undoStack` is empty, a batch is currently open, or patch application fails.
 */
export function applyUndo<T>(
  current: T,
  history: HistoryState<T>,
): {
  state: T;
  history: HistoryState<T>;
  entry: HistoryEntry | null;
  error?: string;
} {
  if (history.batchStack.length > 0 || history.undoStack.length === 0) {
    return { state: current, history, entry: null };
  }

  const entry = history.undoStack[history.undoStack.length - 1];
  let nextState: T;
  try {
    nextState = applyPatches(current as object, entry.inversePatches) as T;
  } catch (err) {
    return {
      state: current,
      history,
      entry: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  return {
    state: nextState,
    history: {
      ...history,
      undoStack: history.undoStack.slice(0, -1),
      redoStack: [...history.redoStack, entry],
      batchStack: history.batchStack,
    },
    entry,
  };
}

/**
 * Steps one entry forward on `redoStack` using Immer `applyPatches(current, entry.patches)`.
 * Returns `entry: null` when `redoStack` is empty, a batch is currently open, or patch application fails.
 */
export function applyRedo<T>(
  current: T,
  history: HistoryState<T>,
): {
  state: T;
  history: HistoryState<T>;
  entry: HistoryEntry | null;
  error?: string;
} {
  if (history.batchStack.length > 0 || history.redoStack.length === 0) {
    return { state: current, history, entry: null };
  }

  const entry = history.redoStack[history.redoStack.length - 1];
  let nextState: T;
  try {
    nextState = applyPatches(current as object, entry.patches) as T;
  } catch (err) {
    return {
      state: current,
      history,
      entry: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  return {
    state: nextState,
    history: {
      ...history,
      undoStack: [...history.undoStack, entry],
      redoStack: history.redoStack.slice(0, -1),
      batchStack: history.batchStack,
    },
    entry,
  };
}

/**
 * Builds a flat chronological timeline view of the history stacks suitable for
 * time-travel inspection UIs:
 * - `index = 0`: initial/base state (`isCurrent` when `undoStack` is empty).
 * - `index = 1..undoStack.length`: committed past entries (`index === undoStack.length` is current).
 * - `index = undoStack.length + 1..total`: redoable future entries in chronological redo order.
 */
export function buildHistoryList(
  undoStack: readonly HistoryEntry[],
  redoStack: readonly HistoryEntry[],
  options?: BuildHistoryListOptions,
): HistoryListEntry[] {
  const pastCount = undoStack.length;
  const futureCount = redoStack.length;
  const list: HistoryListEntry[] = new Array(1 + pastCount + futureCount);

  list[0] = {
    index: 0,
    label: options?.initialLabel ?? "",
    timestamp: options?.initialTimestamp ?? 0,
    isCurrent: pastCount === 0,
    isFuture: false,
  };

  for (let i = 0; i < pastCount; i++) {
    const entry = undoStack[i];
    const index = i + 1;
    list[index] = {
      index,
      label: entry.label,
      timestamp: entry.timestamp,
      isCurrent: index === pastCount,
      isFuture: false,
    };
  }

  // `redoStack` stores the next redoable entry at the top (`redoStack.length - 1`),
  // so walking it in reverse yields chronological forward order.
  for (let offset = 0; offset < futureCount; offset++) {
    const entry = redoStack[futureCount - 1 - offset];
    const index = pastCount + 1 + offset;
    list[index] = {
      index,
      label: entry.label,
      timestamp: entry.timestamp,
      isCurrent: false,
      isFuture: true,
    };
  }

  return list;
}

/**
 * Jumps directly to an absolute history cursor position in `[0, undoStack.length + redoStack.length]`.
 * - `0` = initial state before any recorded history entry.
 * - `undoStack.length` = current state (no-op).
 * - `undoStack.length + redoStack.length` = latest redoable state.
 * Returns signed `steps` moved (negative for undo, positive for redo, 0 for no-op).
 */
export function jumpToHistoryIndex<T>(
  current: T,
  history: HistoryState<T>,
  targetIndex: number,
): { state: T; history: HistoryState<T>; steps: number } {
  if (history.batchStack.length > 0 || !Number.isFinite(targetIndex)) {
    return { state: current, history, steps: 0 };
  }

  const total = history.undoStack.length + history.redoStack.length;
  const clamped = Math.max(0, Math.min(total, Math.floor(targetIndex)));
  const currentIndex = history.undoStack.length;

  if (clamped === currentIndex) {
    return { state: current, history, steps: 0 };
  }

  let state = current;
  let nextHistory = history;

  if (clamped < currentIndex) {
    const count = currentIndex - clamped;
    let moved = 0;
    for (let i = 0; i < count; i++) {
      const res = applyUndo(state, nextHistory);
      if (!res.entry) break;
      state = res.state;
      nextHistory = res.history;
      moved++;
    }
    return { state, history: nextHistory, steps: moved === 0 ? 0 : -moved };
  }

  const count = clamped - currentIndex;
  let moved = 0;
  for (let i = 0; i < count; i++) {
    const res = applyRedo(state, nextHistory);
    if (!res.entry) break;
    state = res.state;
    nextHistory = res.history;
    moved++;
  }
  return { state, history: nextHistory, steps: moved };
}

/**
 * Stateful convenience wrapper around the pure Immer patch history primitives.
 */
export class HistoryManager<T> {
  private current: T;
  private history: HistoryState<T>;

  constructor(
    initialState: T,
    initialHistory?: { undoStack?: HistoryEntry[]; redoStack?: HistoryEntry[] },
  ) {
    this.current = initialState;
    this.history = createHistoryState<T>(initialHistory);
  }

  get state(): T {
    return this.current;
  }

  get undoStack(): readonly HistoryEntry[] {
    return this.history.undoStack;
  }

  get redoStack(): readonly HistoryEntry[] {
    return this.history.redoStack;
  }

  get canUndo(): boolean {
    return !hasActiveBatch(this.history) && this.history.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return !hasActiveBatch(this.history) && this.history.redoStack.length > 0;
  }

  get isBatchActive(): boolean {
    return hasActiveBatch(this.history);
  }

  apply(
    recipe: (draft: Draft<T>) => T | Draft<T> | void,
    options: HistoryRecordOptions,
  ): ProduceHistoryResult<T> {
    const result = produceWithHistory(this.current, recipe);
    this.current = result.nextState;
    this.history = pushHistoryEntry(
      this.history,
      result.patches,
      result.inversePatches,
      options,
    );
    return result;
  }

  beginBatch(label: string, options?: BeginBatchOptions): void {
    this.history = beginBatch(this.history, this.current, label, options);
  }

  commitBatch(options?: CommitBatchOptions): HistoryEntry | null {
    const res = commitBatch(this.history, options);
    this.history = res.history;
    return res.entry;
  }

  rollbackBatch(): boolean {
    const res = rollbackBatch(this.history);
    this.history = res.history;
    if (res.restoredState !== null) {
      this.current = res.restoredState;
      return true;
    }
    return false;
  }

  undo(): HistoryEntry | null {
    const res = applyUndo(this.current, this.history);
    this.current = res.state;
    this.history = res.history;
    return res.entry;
  }

  redo(): HistoryEntry | null {
    const res = applyRedo(this.current, this.history);
    this.current = res.state;
    this.history = res.history;
    return res.entry;
  }

  jumpTo(index: number): number {
    const res = jumpToHistoryIndex(this.current, this.history, index);
    this.current = res.state;
    this.history = res.history;
    return res.steps;
  }

  getHistoryList(options?: BuildHistoryListOptions): HistoryListEntry[] {
    return buildHistoryList(
      this.history.undoStack,
      this.history.redoStack,
      options,
    );
  }

  reset(nextState: T): void {
    this.current = nextState;
    this.history = createHistoryState<T>();
  }
}
