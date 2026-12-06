import { describe, expect, it } from "@rstest/core";
import { createBlankDocument } from "@/model/presets";
import { cloneDocument } from "@/model/serialization";
import {
  applyRedo,
  applyUndo,
  beginBatch,
  buildHistoryList,
  commitBatch,
  createComicStore,
  createHistoryState,
  createUiStore,
  DEFAULT_COALESCE_WINDOW_MS,
  HistoryManager,
  jumpToHistoryIndex,
  mergePatchPairs,
  produceWithHistory,
  pushHistoryEntry,
  rollbackBatch,
  type ComicCommandEvent,
  type HistoryListEntry,
} from "@/store";
import type { FumettoDocument } from "@/types/comic";

describe("history: true infinite undo/redo (150+ distinct edits)", () => {
  it("pushes 150 distinct comic edits, undoes all 150 to exact initial equality, and redoes all 150 to exact final equality", () => {
    const initialDoc = createBlankDocument({
      id: "doc-infinite-history",
      title: "Initial Comic 0",
      locale: "cs",
      layoutId: "four-grid",
    });
    const store = createComicStore(initialDoc);
    const pageId = store.getState().document.pages[0].id;
    const initialSnapshot = cloneDocument(store.getState().document);

    const checkpoints = new Map<number, FumettoDocument>();
    checkpoints.set(0, initialSnapshot);

    const TOTAL_STEPS = 150;
    const createdBubbleIds: string[] = [];

    for (let step = 1; step <= TOTAL_STEPS; step++) {
      if (step % 5 === 1) {
        const res = store.getState().execute({
          type: "comic.setTitle",
          payload: { title: `Příběh č. ${step} — Žluťoučký kůň` },
          meta: { label: `edit-title-${step}` },
        });
        expect(res.ok).toBe(true);
      } else if (step % 5 === 2) {
        const bubbleId = `bubble-${step}`;
        const res = store.getState().execute({
          type: "bubbles.add",
          payload: {
            pageId,
            bubble: {
              id: bubbleId,
              variant: step % 2 === 0 ? "speech" : "thought",
              x: 40 + (step % 10) * 20,
              y: 40 + (step % 8) * 25,
              width: 180,
              height: 90,
              text: `Replika ${step}: Zażółć gęślą jaźń`,
            },
          },
          meta: { label: `add-bubble-${step}` },
        });
        expect(res.ok).toBe(true);
        createdBubbleIds.push(bubbleId);
      } else if (step % 5 === 3 && createdBubbleIds.length > 0) {
        const targetId = createdBubbleIds[createdBubbleIds.length - 1];
        const res = store.getState().execute({
          type: "bubbles.move",
          payload: { pageId, bubbleId: targetId, dx: 12, dy: 8 },
          meta: { label: `move-bubble-${step}` },
        });
        expect(res.ok).toBe(true);
      } else if (step % 5 === 4) {
        const res = store.getState().execute({
          type: "characters.add",
          payload: {
            id: `char-${step}`,
            name: `Postava ${step}`,
            description: `Popis postavy ${step} (Ľubozvučná slovenčina)`,
          },
          meta: { label: `add-char-${step}` },
        });
        expect(res.ok).toBe(true);
      } else {
        const res = store.getState().execute({
          type: "ink.addStroke",
          payload: {
            pageId,
            stroke: {
              id: `ink-${step}`,
              points: [
                [step, step * 2, 0.5],
                [step + 15, step * 2 + 10, 0.8],
              ],
              color: "#18181b",
              size: 3,
            },
          },
          meta: { label: `add-ink-${step}` },
        });
        expect(res.ok).toBe(true);
      }

      if (step === 1 || step === 50 || step === 100 || step === 150) {
        checkpoints.set(step, cloneDocument(store.getState().document));
      }
    }

    // Confirm no artificial stack truncation (e.g. cap at 50 or 100)
    expect(store.getState().undoCount).toBe(TOTAL_STEPS);
    expect(store.getState().undoStack).toHaveLength(TOTAL_STEPS);
    expect(store.getState().redoCount).toBe(0);
    expect(store.getState().canUndo).toBe(true);
    expect(store.getState().canRedo).toBe(false);

    // Undo all 150 edits one by one and verify intermediate & initial checkpoints
    for (let remaining = TOTAL_STEPS - 1; remaining >= 0; remaining--) {
      const undone = store.getState().undo();
      expect(undone).not.toBeNull();
      expect(store.getState().undoCount).toBe(remaining);
      expect(store.getState().redoCount).toBe(TOTAL_STEPS - remaining);

      const expectedCheckpoint = checkpoints.get(remaining);
      if (expectedCheckpoint) {
        expect(store.getState().document).toEqual(expectedCheckpoint);
      }
    }

    // At step 0: exact document equality with initial state, undo exhausted
    expect(store.getState().document).toEqual(initialSnapshot);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().undo()).toBeNull();
    expect(store.getState().canRedo).toBe(true);
    expect(store.getState().redoCount).toBe(TOTAL_STEPS);

    // Redo all 150 edits one by one and verify checkpoints & exact final equality
    for (let step = 1; step <= TOTAL_STEPS; step++) {
      const redone = store.getState().redo();
      expect(redone).not.toBeNull();
      expect(store.getState().undoCount).toBe(step);
      expect(store.getState().redoCount).toBe(TOTAL_STEPS - step);

      const expectedCheckpoint = checkpoints.get(step);
      if (expectedCheckpoint) {
        expect(store.getState().document).toEqual(expectedCheckpoint);
      }
    }

    expect(store.getState().document).toEqual(checkpoints.get(TOTAL_STEPS));
    expect(store.getState().canRedo).toBe(false);
    expect(store.getState().redo()).toBeNull();
  });

  it("supports jumpToHistory forward, backward, to 0, and to end with exact snapshots", () => {
    const manager = new HistoryManager({ count: 0, text: "start" });
    const snapshots = [{ ...manager.state }];

    for (let i = 1; i <= 25; i++) {
      manager.apply(
        (draft) => {
          draft.count = i;
          draft.text = `v${i}`;
        },
        { label: `step-${i}` },
      );
      snapshots.push({ ...manager.state });
    }

    expect(manager.undoStack).toHaveLength(25);
    expect(manager.jumpTo(10)).toBe(-15);
    expect(manager.state).toEqual(snapshots[10]);

    expect(manager.jumpTo(0)).toBe(-10);
    expect(manager.state).toEqual(snapshots[0]);

    expect(manager.jumpTo(999)).toBe(25);
    expect(manager.state).toEqual(snapshots[25]);

    expect(manager.jumpTo(25)).toBe(0);
  });
});

describe("history: batch coalescing & transaction batches", () => {
  it("coalesces rapid edits sharing coalesceKey and source within the 400ms window into a single undo entry", () => {
    let doc = { x: 10, y: 20, label: "start" };
    let history = createHistoryState<typeof doc>();
    const t0 = 1_000_000;

    // 10 drag ticks spaced 30ms apart (< 400ms) -> 1 single compacted undo entry
    for (let i = 1; i <= 10; i++) {
      const produced = produceWithHistory(doc, (draft) => {
        draft.x = 10 + i * 5;
        draft.y = 20 + i * 3;
      });
      doc = produced.nextState;
      history = pushHistoryEntry(history, produced.patches, produced.inversePatches, {
        label: "drag-bubble",
        source: "ui",
        coalesceKey: "bubble:drag:b1",
        timestamp: t0 + i * 30,
      });
    }

    expect(history.undoStack).toHaveLength(1);
    expect(doc).toEqual({ x: 60, y: 50, label: "start" });
    // Leaf replace compaction keeps patches O(1) (2 fields: x & y, not 20 patches)
    expect(history.undoStack[0].patches).toHaveLength(2);
    expect(history.undoStack[0].inversePatches).toHaveLength(2);

    // Edit outside the 400ms window creates a new history entry
    const afterWindow = produceWithHistory(doc, (draft) => {
      draft.x = 200;
    });
    doc = afterWindow.nextState;
    history = pushHistoryEntry(history, afterWindow.patches, afterWindow.inversePatches, {
      label: "drag-bubble-2",
      source: "ui",
      coalesceKey: "bubble:drag:b1",
      timestamp: t0 + 10 * 30 + DEFAULT_COALESCE_WINDOW_MS + 50,
    });
    expect(history.undoStack).toHaveLength(2);

    // Different source does not coalesce even within window
    const agentEdit = produceWithHistory(doc, (draft) => {
      draft.x = 250;
    });
    doc = agentEdit.nextState;
    history = pushHistoryEntry(history, agentEdit.patches, agentEdit.inversePatches, {
      label: "agent-drag",
      source: "agent",
      coalesceKey: "bubble:drag:b1",
      timestamp: t0 + 10 * 30 + DEFAULT_COALESCE_WINDOW_MS + 60,
    });
    expect(history.undoStack).toHaveLength(3);

    // Undoing all 3 entries restores original coordinates exactly
    let cursor = applyUndo(doc, history);
    expect(cursor.state.x).toBe(200);
    cursor = applyUndo(cursor.state, cursor.history);
    expect(cursor.state).toEqual({ x: 60, y: 50, label: "start" });
    cursor = applyUndo(cursor.state, cursor.history);
    expect(cursor.state).toEqual({ x: 10, y: 20, label: "start" });

    // Redoing steps cleanly back to { x: 60, y: 50 }
    const redone = applyRedo(cursor.state, cursor.history);
    expect(redone.state).toEqual({ x: 60, y: 50, label: "start" });
  });

  it("collapses beginBatch/commitBatch (including nested batches) into one undo entry and supports rollbackBatch", () => {
    const store = createComicStore(createBlankDocument({ title: "Before Batch" }));
    const initial = cloneDocument(store.getState().document);
    const pageId = initial.pages[0].id;

    store.getState().beginBatch("layout-and-bubbles", { source: "ui" });
    expect(store.getState().isBatchActive).toBe(true);
    expect(store.getState().canUndo).toBe(false);

    store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "Batched Comic" },
    });

    // Nested inner batch folds into outer batch on commit
    store.getState().beginBatch("inner-bubbles", { source: "ui" });
    store.getState().execute({
      type: "bubbles.add",
      payload: { pageId, bubble: { id: "b-batch-1", text: "Ahoj!" } },
    });
    store.getState().execute({
      type: "bubbles.add",
      payload: { pageId, bubble: { id: "b-batch-2", text: "Nazdar!" } },
    });
    const innerEntry = store.getState().commitBatch();
    expect(innerEntry).toBeNull();
    expect(store.getState().isBatchActive).toBe(true);

    const outerEntry = store.getState().commitBatch({ label: "full-batch" });
    expect(outerEntry).not.toBeNull();
    expect(outerEntry!.label).toBe("full-batch");
    expect(store.getState().isBatchActive).toBe(false);
    expect(store.getState().undoCount).toBe(1);
    expect(store.getState().document.pages[0].bubbles).toHaveLength(2);

    // Single undo reverts all 3 batched mutations atomically
    store.getState().undo();
    expect(store.getState().document).toEqual(initial);

    // Single redo restores all 3 batched mutations atomically
    store.getState().redo();
    expect(store.getState().document.title).toBe("Batched Comic");
    expect(store.getState().document.pages[0].bubbles).toHaveLength(2);

    // Rollback batch restores exact pre-batch state without adding a history entry
    const preRollback = cloneDocument(store.getState().document);
    const undoCountBefore = store.getState().undoCount;
    store.getState().beginBatch("aborted-batch");
    store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "Should Be Discarded" },
    });
    expect(store.getState().document.title).toBe("Should Be Discarded");
    expect(store.getState().rollbackBatch()).toBe(true);
    expect(store.getState().isBatchActive).toBe(false);
    expect(store.getState().document).toEqual(preRollback);
    expect(store.getState().undoCount).toBe(undoCountBefore);

    // Pure beginBatch / commitBatch / rollbackBatch empty batch check
    const pureState = { v: 1 };
    let pureHistory = createHistoryState<typeof pureState>();
    pureHistory = beginBatch(pureHistory, pureState, "empty");
    const emptyCommit = commitBatch(pureHistory);
    expect(emptyCommit.entry).toBeNull();
    expect(emptyCommit.history.undoStack).toHaveLength(0);
    expect(rollbackBatch(emptyCommit.history).restoredState).toBeNull();
  });
});

describe("history: redo-stack clearing on new branch", () => {
  it("clears redoStack immediately when a new mutation branches after undo", () => {
    const store = createComicStore(createBlankDocument({ title: "V0" }));

    for (const title of ["V1", "V2", "V3", "V4"]) {
      store.getState().execute({
        type: "comic.setTitle",
        payload: { title },
      });
    }
    expect(store.getState().undoCount).toBe(4);
    expect(store.getState().redoCount).toBe(0);

    // Undo twice -> back to V2 with 2 entries in redoStack (V3, V4)
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().document.title).toBe("V2");
    expect(store.getState().undoCount).toBe(2);
    expect(store.getState().redoCount).toBe(2);
    expect(store.getState().canRedo).toBe(true);

    // Apply a new edit on the branch -> redoStack must be cleared completely
    store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "V2-branch-A" },
    });
    expect(store.getState().document.title).toBe("V2-branch-A");
    expect(store.getState().undoCount).toBe(3);
    expect(store.getState().redoCount).toBe(0);
    expect(store.getState().redoStack).toEqual([]);
    expect(store.getState().canRedo).toBe(false);
    expect(store.getState().redo()).toBeNull();

    // Jumping back through the new branch reaches V2 -> V1 -> V0 cleanly
    const { state: atV2 } = jumpToHistoryIndex(
      store.getState().document,
      {
        undoStack: store.getState().undoStack,
        redoStack: store.getState().redoStack,
        batchStack: [],
      },
      2,
    );
    expect(atV2.title).toBe("V2");
  });
});

describe("history regressions: single-source-of-truth, commit:false, compaction, bounds & uiStore stability", () => {
  it("keeps unified undo/redo across UI edits and applyExternalPatches / replaceDocumentWithHistory / resetDocument(preserveHistory)", () => {
    const store = createComicStore(
      createBlankDocument({ id: "doc-sot", title: "Start", locale: "cs" }),
    );
    const pageId = store.getState().document.pages[0].id;

    // UI edits: add bubble then update its text
    expect(
      store.getState().execute({
        type: "bubbles.add",
        payload: { pageId, bubble: { id: "ui_b1", text: "UI v1" } },
      }).ok,
    ).toBe(true);
    expect(
      store.getState().execute({
        type: "bubbles.update",
        payload: { pageId, bubbleId: "ui_b1", patch: { text: "UI v2" } },
      }).ok,
    ).toBe(true);

    // Agent deletes bubble via applyExternalPatches (single source of truth)
    const producedDelete = produceWithHistory(store.getState().document, (draft) => {
      draft.pages[0].bubbles.splice(0, 1);
    });
    const extEntry = store
      .getState()
      .applyExternalPatches(
        producedDelete.nextState,
        producedDelete.patches,
        producedDelete.inversePatches,
        { label: "agent.bubbles.delete", source: "agent" },
      );
    expect(extEntry).not.toBeNull();
    expect(store.getState().document.pages[0].bubbles).toHaveLength(0);
    expect(store.getState().undoCount).toBe(3);

    // UI undo cleanly reverts agent deletion without crashing, then reverts UI edits
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages[0].bubbles[0]?.text).toBe("UI v2");
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages[0].bubbles[0]?.text).toBe("UI v1");
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages[0].bubbles).toHaveLength(0);

    // Redo replays all 3 cleanly
    expect(store.getState().redo()).not.toBeNull();
    expect(store.getState().redo()).not.toBeNull();
    expect(store.getState().redo()).not.toBeNull();
    expect(store.getState().document.pages[0].bubbles).toHaveLength(0);

    // Legacy resetDocument(nextDoc, { preserveHistory: true }) also never leaves stale crashing patches
    const storeLegacy = createComicStore(createBlankDocument({ title: "Legacy" }));
    const lpId = storeLegacy.getState().document.pages[0].id;
    storeLegacy.getState().execute({
      type: "bubbles.add",
      payload: { pageId: lpId, bubble: { id: "ui_b1", text: "v1" } },
    });
    storeLegacy.getState().execute({
      type: "bubbles.update",
      payload: { pageId: lpId, bubbleId: "ui_b1", patch: { text: "v2" } },
    });
    const replacedDoc = cloneDocument(storeLegacy.getState().document);
    replacedDoc.pages[0].bubbles = [];
    storeLegacy.getState().resetDocument(replacedDoc, { preserveHistory: true });
    expect(storeLegacy.getState().document.pages[0].bubbles).toHaveLength(0);
    expect(() => storeLegacy.getState().undo()).not.toThrow();
    expect(storeLegacy.getState().document.pages[0].bubbles[0]?.text).toBe("v2");
    expect(() => storeLegacy.getState().undo()).not.toThrow();
    expect(storeLegacy.getState().document.pages[0].bubbles[0]?.text).toBe("v1");

    // replaceDocumentWithHistory + takeFullSnapshot / restoreFullSnapshot
    const snap = store.getState().takeFullSnapshot();
    const freshDoc = createBlankDocument({ id: "doc-replaced", title: "Replaced" });
    const repEntry = store
      .getState()
      .replaceDocumentWithHistory(freshDoc, { label: "comic.compose", source: "agent" });
    expect(repEntry).not.toBeNull();
    expect(store.getState().document.title).toBe("Replaced");
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.id).toBe("doc-sot");

    store.getState().restoreFullSnapshot(snap);
    expect(store.getState().document).toEqual(snap.document);
    expect(store.getState().documentVersion).toBe(snap.documentVersion);
    expect(store.getState().undoCount).toBe(snap.undoStack.length);
  });

  it("buffers commit:false mutations so image panning is undoable and clears stale redoStack", () => {
    const store = createComicStore(createBlankDocument({ title: "Pan Test" }));
    const pageId = store.getState().document.pages[0].id;
    const panelId = Object.keys(store.getState().document.pages[0].panels)[0];

    store.getState().execute({
      type: "panels.setImage",
      payload: { pageId, panelId, imageUrl: "https://example.com/img.png" },
    });
    expect(store.getState().undoCount).toBe(1);

    // Simulate 20 pointer-move frames with commit: false
    for (let i = 1; i <= 20; i++) {
      store.getState().execute({
        type: "panels.setImageTransform",
        payload: { pageId, panelId, x: i * 5, y: i * 3, scale: 1, rotation: 0 },
        meta: { commit: false },
      });
    }
    expect(store.getState().undoCount).toBe(1);
    expect(store.getState().hasPendingHistory).toBe(true);
    expect(store.getState().canUndo).toBe(true);

    // Final pointer-up with identical final transform & commit: true flushes pending pan
    const commitRes = store.getState().execute({
      type: "panels.setImageTransform",
      payload: { pageId, panelId, x: 100, y: 60, scale: 1, rotation: 0 },
      meta: { commit: true, label: "Pan image" },
    });
    expect(commitRes.ok).toBe(true);
    expect(commitRes.committed).toBe(true);
    expect(store.getState().undoCount).toBe(2);
    expect(store.getState().hasPendingHistory).toBe(false);

    // Undo reverts ONLY the pan, preserving the panel image!
    store.getState().undo();
    expect(store.getState().document.pages[0].panels[panelId].imageUrl).toBe(
      "https://example.com/img.png",
    );
    expect(store.getState().document.pages[0].panels[panelId].imageTransform).toEqual({
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
    });
    store.getState().redo();
    expect(store.getState().document.pages[0].panels[panelId].imageTransform).toEqual({
      x: 100,
      y: 60,
      scale: 1,
      rotation: 0,
    });

    // Test 2G: commit:false clears stale redoStack so redo() never throws
    const s2 = createComicStore(createBlankDocument({ title: "Redo Clear" }));
    const p2 = s2.getState().document.pages[0].id;
    s2.getState().execute({
      type: "bubbles.add",
      payload: { pageId: p2, bubble: { id: "b1", text: "v1" } },
    });
    s2.getState().execute({
      type: "bubbles.update",
      payload: { pageId: p2, bubbleId: "b1", patch: { text: "v2" } },
    });
    s2.getState().undo();
    expect(s2.getState().redoCount).toBe(1);

    s2.getState().execute({
      type: "bubbles.delete",
      payload: { pageId: p2, bubbleId: "b1" },
      meta: { commit: false },
    });
    expect(s2.getState().redoCount).toBe(0);
    expect(s2.getState().canRedo).toBe(false);
    expect(s2.getState().redo()).toBeNull();

    // Pressing undo flushes and undoes the uncommitted delete cleanly
    expect(s2.getState().undo()).not.toBeNull();
    expect(s2.getState().document.pages[0].bubbles).toHaveLength(1);
    expect(s2.getState().document.pages[0].bubbles[0].id).toBe("b1");
  });

  it("compacts add+replace typing into 1 patch and avoids coalesceKey batch inverse corruption & duplication", () => {
    // 1. Typing 54 chars into an initially absent optional field (`caption`)
    let doc: { caption?: string; count: number } = { count: 0 };
    let history = createHistoryState<typeof doc>();
    const t0 = 5_000_000;
    const text = "Příliš žluťoučký kůň úpěl ďábelské ódy — 54 characters";

    for (let i = 1; i <= text.length; i++) {
      const slice = text.slice(0, i);
      const produced = produceWithHistory(doc, (draft) => {
        draft.caption = slice;
      });
      doc = produced.nextState;
      history = pushHistoryEntry(history, produced.patches, produced.inversePatches, {
        label: "edit-caption",
        source: "ui",
        coalesceKey: "caption:p1",
        timestamp: t0 + i * 5,
      });
    }

    expect(history.undoStack).toHaveLength(1);
    expect(history.undoStack[0].patches).toHaveLength(1);
    expect(history.undoStack[0].patches[0].op).toBe("add");
    expect(history.undoStack[0].inversePatches).toHaveLength(1);
    expect(history.undoStack[0].inversePatches[0].op).toBe("remove");

    const undone = applyUndo(doc, history);
    expect(undone.state).toEqual({ count: 0 });
    expect("caption" in undone.state).toBe(false);
    const redone = applyRedo(undone.state, undone.history);
    expect(redone.state.caption).toBe(text);

    // 2. Coalescing multi-step batches must keep the earliest inverse value (no corruption or duplicates)
    const initial = { a: 1, b: 10 };
    const step1 = produceWithHistory(initial, (d) => {
      d.a = 2;
    });
    // Batch 2 mutates b twice (10 -> 20 -> 30) and a once (2 -> 3)
    const step2a = produceWithHistory(step1.nextState, (d) => {
      d.b = 20;
    });
    const step2b = produceWithHistory(step2a.nextState, (d) => {
      d.b = 30;
      d.a = 3;
    });
    const batch2Forward = [...step2a.patches, ...step2b.patches];
    const batch2Inverse = [...step2b.inversePatches, ...step2a.inversePatches];

    const merged = mergePatchPairs(
      step1.patches,
      step1.inversePatches,
      batch2Forward,
      batch2Inverse,
    );
    expect(merged.patches).toHaveLength(2);
    expect(merged.inversePatches).toHaveLength(2);

    const h2 = pushHistoryEntry(
      createHistoryState<typeof initial>(),
      merged.patches,
      merged.inversePatches,
      { label: "coalesced-batches" },
    );
    const reverted = applyUndo(step2b.nextState, h2);
    expect(reverted.state).toEqual({ a: 1, b: 10 });
    const reapplied = applyRedo(reverted.state, reverted.history);
    expect(reapplied.state).toEqual({ a: 3, b: 30 });
  });

  it("bounds undoStack by maxEntries and maxBytes and safely guards corrupt/stale hydrated patches", () => {
    const store = createComicStore(createBlankDocument({ title: "Bounded" }), {
      maxHistoryEntries: 5,
      maxHistoryBytes: 20_000,
    });
    const pageId = store.getState().document.pages[0].id;
    const panelId = Object.keys(store.getState().document.pages[0].panels)[0];

    for (let i = 1; i <= 8; i++) {
      store.getState().execute({
        type: "comic.setTitle",
        payload: { title: `T${i}` },
      });
    }
    expect(store.getState().undoCount).toBe(5);

    // Push a large payload exceeding maxHistoryBytes: retains at least the latest entry
    const bigDataUrl = `data:image/png;base64,${"A".repeat(25_000)}`;
    store.getState().execute({
      type: "panels.setImage",
      payload: { pageId, panelId, imageUrl: bigDataUrl },
    });
    expect(store.getState().undoCount).toBe(1);
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages[0].panels[panelId].imageUrl).toBeUndefined();

    // Stale/corrupt hydrated patches must not crash applyUndo / undo() / jumpToHistoryIndex
    store.getState().hydrateHistory(
      [
        {
          id: "stale-1",
          label: "stale",
          timestamp: Date.now(),
          source: "ui",
          patches: [{ op: "replace", path: ["pages", 99, "bubbles", 0, "text"], value: "x" }],
          inversePatches: [{ op: "replace", path: ["pages", 99, "bubbles", 0, "text"], value: "y" }],
        },
      ],
      [],
    );
    expect(() => store.getState().undo()).not.toThrow();
    expect(store.getState().undo()).toBeNull();
    const jumped = jumpToHistoryIndex(
      store.getState().document,
      {
        undoStack: store.getState().undoStack,
        redoStack: store.getState().redoStack,
        batchStack: [],
      },
      0,
    );
    expect(jumped.steps).toBe(0);
  });

  it("does not bump documentVersion on empty rollbackBatch and emits batch event on commitBatch", () => {
    const store = createComicStore(createBlankDocument({ title: "Batch Events" }));
    const events: ComicCommandEvent[] = [];
    const unsub = store.getState().subscribeCommand((ev) => events.push(ev));

    const v0 = store.getState().documentVersion;
    store.getState().beginBatch("empty");
    expect(store.getState().rollbackBatch()).toBe(true);
    expect(store.getState().documentVersion).toBe(v0);
    expect(events).toHaveLength(0);

    store.getState().beginBatch("real-batch");
    store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "After Batch" },
    });
    const committed = store.getState().commitBatch();
    expect(committed).not.toBeNull();
    expect(events.some((e) => e.kind === "batch" && e.historyEntry?.id === committed?.id)).toBe(
      true,
    );
    unsub();
  });

  it("keeps uiStore selectedBubbleIds and viewport references stable for React 19 useSyncExternalStore", () => {
    const ui = createUiStore();
    let bubbleSelRefChanges = 0;
    let prevBubbleSel = ui.getState().selectedBubbleIds;
    let notifications = 0;

    const unsub = ui.subscribe((state) => {
      notifications++;
      if (state.selectedBubbleIds !== prevBubbleSel) {
        bubbleSelRefChanges++;
        prevBubbleSel = state.selectedBubbleIds;
      }
    });

    ui.getState().selectPanel("p1");
    ui.getState().selectPanel("p2");
    ui.getState().selectSticker("s1");
    ui.getState().clearSelection();
    const notifAfterFirstClear = notifications;
    ui.getState().clearSelection(); // redundant no-op
    expect(notifications).toBe(notifAfterFirstClear);
    ui.getState().setActivePageId("page1");
    ui.getState().setActivePageIndex(0);

    expect(bubbleSelRefChanges).toBe(0);

    const vpBefore = ui.getState().viewport;
    const notifBeforeVp = notifications;
    ui.getState().setZoom(1);
    ui.getState().setViewport({ zoom: 1, panX: 0, panY: 0 });
    expect(ui.getState().viewport).toBe(vpBefore);
    expect(notifications).toBe(notifBeforeVp);

    unsub();
  });
});

describe("history: comicStore jumpToHistory & HistoryListEntry timeline inspection", () => {
  it("builds accurate chronological HistoryListEntry items across past, current, and future redoable steps", () => {
    const store = createComicStore(createBlankDocument({ title: "Base" }));
    const initialList: HistoryListEntry[] = store.getState().historyEntries;
    expect(initialList).toHaveLength(1);
    expect(initialList[0]).toMatchObject({
      index: 0,
      label: "",
      isCurrent: true,
      isFuture: false,
    });

    const pageId = store.getState().document.pages[0].id;
    store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "Step 1" },
      meta: { label: "Rename to Step 1" },
    });
    store.getState().execute({
      type: "bubbles.add",
      payload: { pageId, bubble: { id: "b1", text: "Hello" } },
      meta: { label: "Add bubble" },
    });
    store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "Step 3" },
      meta: { label: "Rename to Step 3" },
    });

    // Undo twice -> at Step 1, with Step 2 ("Add bubble") and Step 3 ("Rename to Step 3") in future
    store.getState().undo();
    store.getState().undo();

    const list = store.getState().historyEntries;
    expect(list).toHaveLength(4);
    expect(list.map((e) => ({ index: e.index, label: e.label, isCurrent: e.isCurrent, isFuture: e.isFuture }))).toEqual([
      { index: 0, label: "", isCurrent: false, isFuture: false },
      { index: 1, label: "Rename to Step 1", isCurrent: true, isFuture: false },
      { index: 2, label: "Add bubble", isCurrent: false, isFuture: true },
      { index: 3, label: "Rename to Step 3", isCurrent: false, isFuture: true },
    ]);

    // Pure buildHistoryList matches store timeline and honors custom initialLabel
    const customList = buildHistoryList(
      store.getState().undoStack,
      store.getState().redoStack,
      { initialLabel: "Initial state", initialTimestamp: 1234 },
    );
    expect(customList[0]).toEqual({
      index: 0,
      label: "Initial state",
      timestamp: 1234,
      isCurrent: false,
      isFuture: false,
    });
    expect(store.getState().getHistoryList({ initialLabel: "Start" })[0].label).toBe("Start");
  });

  it("jumps forward, backward, to index 0, and clamps out-of-range indices in a single atomic store update", () => {
    const store = createComicStore(createBlankDocument({ title: "V0" }));
    const pageId = store.getState().document.pages[0].id;
    const snapshots: FumettoDocument[] = [cloneDocument(store.getState().document)];

    for (let i = 1; i <= 6; i++) {
      if (i % 2 === 1) {
        store.getState().execute({
          type: "comic.setTitle",
          payload: { title: `V${i}` },
          meta: { label: `Title V${i}` },
        });
      } else {
        store.getState().execute({
          type: "bubbles.add",
          payload: { pageId, bubble: { id: `b-${i}`, text: `Bubble ${i}` } },
          meta: { label: `Bubble ${i}` },
        });
      }
      snapshots.push(cloneDocument(store.getState().document));
    }

    let storeNotifications = 0;
    const unsubStore = store.subscribe(() => {
      storeNotifications++;
    });
    const jumpEvents: ComicCommandEvent[] = [];
    const unsubCmd = store.getState().subscribeCommand((ev) => {
      if (ev.kind === "jump") jumpEvents.push(ev);
    });

    // Backward multi-step jump: 6 -> 2 in ONE single store update
    storeNotifications = 0;
    expect(store.getState().jumpToHistory(2)).toBe(-4);
    expect(storeNotifications).toBe(1);
    expect(store.getState().document).toEqual(snapshots[2]);
    expect(store.getState().undoCount).toBe(2);
    expect(store.getState().redoCount).toBe(4);
    expect(store.getState().historyEntries.find((e) => e.isCurrent)?.index).toBe(2);

    // Forward multi-step jump: 2 -> 5 in ONE single store update
    storeNotifications = 0;
    expect(store.getState().jumpToHistory(5)).toBe(3);
    expect(storeNotifications).toBe(1);
    expect(store.getState().document).toEqual(snapshots[5]);
    expect(store.getState().undoCount).toBe(5);
    expect(store.getState().redoCount).toBe(1);
    expect(store.getState().historyEntries.find((e) => e.isCurrent)?.index).toBe(5);

    // Jump to index 0 (initial state) in ONE single store update
    storeNotifications = 0;
    expect(store.getState().jumpToHistory(0)).toBe(-5);
    expect(storeNotifications).toBe(1);
    expect(store.getState().document).toEqual(snapshots[0]);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().canRedo).toBe(true);
    expect(store.getState().historyEntries[0].isCurrent).toBe(true);
    expect(store.getState().historyEntries.slice(1).every((e) => e.isFuture)).toBe(true);

    // Out-of-range high clamping: 999 -> 6
    storeNotifications = 0;
    expect(store.getState().jumpToHistory(999)).toBe(6);
    expect(storeNotifications).toBe(1);
    expect(store.getState().document).toEqual(snapshots[6]);
    expect(store.getState().canRedo).toBe(false);

    // Out-of-range low clamping: -42 -> 0
    storeNotifications = 0;
    expect(store.getState().jumpToHistory(-42)).toBe(-6);
    expect(storeNotifications).toBe(1);
    expect(store.getState().document).toEqual(snapshots[0]);

    // No-op jumps (current index, NaN, Infinity) produce 0 notifications and keep stable historyEntries ref
    const stableEntriesRef = store.getState().historyEntries;
    storeNotifications = 0;
    expect(store.getState().jumpToHistory(0)).toBe(0);
    expect(store.getState().jumpToHistory(Number.NaN)).toBe(0);
    expect(store.getState().jumpToHistory(Number.POSITIVE_INFINITY)).toBe(0);
    expect(storeNotifications).toBe(0);
    expect(store.getState().historyEntries).toBe(stableEntriesRef);

    // Verify jump command events were emitted with signed steps
    expect(jumpEvents.map((e) => e.steps)).toEqual([-4, 3, -5, 6, -6]);

    unsubStore();
    unsubCmd();
  });
});
