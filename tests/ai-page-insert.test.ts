import { afterEach, describe, expect, it } from "@rstest/core";
import {
  buildPageGapAnchor,
  emitFumettoAiPageInsertCancel,
  emitFumettoAiPageInsertRequest,
  getFumettoAiPageInsert,
  isFumettoAiPageInsertEnabled,
  resolvePageGapInsertIndex,
  setFumettoAiPageInsert,
  useAiPageInsert,
  type FumettoAiPageInsertAnchor,
  type FumettoAiPageInsertCancelDetail,
} from "@/configs/aiPageInsert";
import { createFumettoController } from "@/embed/createController";
import { createBlankDocument } from "@/model/presets";
import { createComicStore } from "@/store";

afterEach(() => {
  setFumettoAiPageInsert(null);
});

describe("aiPageInsert: config, anchors, and gap resolution", () => {
  it("defaults to null (OFF in standalone demo) and respects enabled flag", () => {
    expect(getFumettoAiPageInsert()).toBeNull();
    expect(useAiPageInsert.getState().config).toBeNull();
    expect(isFumettoAiPageInsertEnabled(getFumettoAiPageInsert())).toBe(false);
    expect(isFumettoAiPageInsertEnabled(null)).toBe(false);
    expect(isFumettoAiPageInsertEnabled({ enabled: false })).toBe(false);
    expect(isFumettoAiPageInsertEnabled({})).toBe(true);
    expect(isFumettoAiPageInsertEnabled({ enabled: true })).toBe(true);

    setFumettoAiPageInsert({ enabled: true });
    expect(isFumettoAiPageInsertEnabled(getFumettoAiPageInsert())).toBe(true);
    setFumettoAiPageInsert(null);
    expect(isFumettoAiPageInsertEnabled(getFumettoAiPageInsert())).toBe(false);
  });

  it("builds stable gap anchors for before-first, between, after-last, and empty comics", () => {
    const pages = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];

    const beforeFirst = buildPageGapAnchor(pages, 0, "p1", "req-first");
    expect(beforeFirst).toEqual({
      requestId: "req-first",
      position: "before-first",
      afterPageId: null,
      beforePageId: "p1",
      insertIndex: 1,
      pageCount: 3,
      currentPageId: "p1",
    });

    const between = buildPageGapAnchor(pages, 1, "p2", "req-mid");
    expect(between).toEqual({
      requestId: "req-mid",
      position: "between",
      afterPageId: "p1",
      beforePageId: "p2",
      insertIndex: 2,
      pageCount: 3,
      currentPageId: "p2",
    });

    const afterLast = buildPageGapAnchor(pages, 3, "p3", "req-last");
    expect(afterLast).toEqual({
      requestId: "req-last",
      position: "after-last",
      afterPageId: "p3",
      beforePageId: null,
      insertIndex: 4,
      pageCount: 3,
      currentPageId: "p3",
    });

    // Clamps out-of-range splice indices and generates a requestId by default
    const clamped = buildPageGapAnchor(pages, 99, null);
    expect(clamped.position).toBe("after-last");
    expect(clamped.insertIndex).toBe(4);
    expect(clamped.requestId).toMatch(/^ai_gap_/);

    // Empty comic produces before-first with null neighbors
    const empty = buildPageGapAnchor([], 0, null, "req-empty");
    expect(empty).toEqual({
      requestId: "req-empty",
      position: "before-first",
      afterPageId: null,
      beforePageId: null,
      insertIndex: 1,
      pageCount: 0,
      currentPageId: null,
    });
  });

  it("resolves 1-based insertion indices robustly across edits, reorders, and deletions", () => {
    const original = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
    const midAnchor = buildPageGapAnchor(original, 1, "p1", "req-1");
    expect(resolvePageGapInsertIndex(original, midAnchor)).toBe(2);

    // Inserted a new page before p1 -> still inserts right after p1
    const afterInsertBefore = [
      { id: "p0" },
      { id: "p1" },
      { id: "p2" },
      { id: "p3" },
    ];
    expect(resolvePageGapInsertIndex(afterInsertBefore, midAnchor)).toBe(3);

    // afterPageId deleted -> falls back to beforePageId (inserts right before p2)
    const afterDeletePrev = [{ id: "p0" }, { id: "p2" }, { id: "p3" }];
    expect(resolvePageGapInsertIndex(afterDeletePrev, midAnchor)).toBe(2);

    // Both neighbors deleted -> respects position / fallbackIndex
    const unrelated = [{ id: "x1" }, { id: "x2" }];
    expect(
      resolvePageGapInsertIndex(unrelated, {
        position: "before-first",
        afterPageId: "missing-a",
        beforePageId: "missing-b",
      }),
    ).toBe(1);
    expect(
      resolvePageGapInsertIndex(unrelated, {
        position: "after-last",
        afterPageId: "missing-a",
        beforePageId: "missing-b",
      }),
    ).toBe(3);
    expect(
      resolvePageGapInsertIndex(unrelated, {
        position: "between",
        afterPageId: "missing-a",
        beforePageId: "missing-b",
        fallbackIndex: 2,
      }),
    ).toBe(2);

    // Empty page list always resolves to 1
    expect(resolvePageGapInsertIndex([], midAnchor)).toBe(1);
  });
});

describe("pages.add with atIndex: middle insertion + undo/redo", () => {
  it("inserts a page at a middle index atomically and supports clean undo/redo", () => {
    const store = createComicStore(
      createBlankDocument({
        id: "doc-gap-insert",
        title: "Gap Insert Test",
        locale: "en",
        layoutId: "four-grid",
      }),
    );

    const firstId = store.getState().document.pages[0].id;
    const addSecond = store.getState().execute({
      type: "pages.add",
      payload: { id: "page-2", layoutId: "two-side-by-side" },
    });
    expect(addSecond.ok).toBe(true);
    const addThird = store.getState().execute({
      type: "pages.add",
      payload: { id: "page-3", layoutId: "three-strip" },
    });
    expect(addThird.ok).toBe(true);
    expect(store.getState().document.pages.map((p) => p.id)).toEqual([
      firstId,
      "page-2",
      "page-3",
    ]);

    // Insert in the middle using `atIndex: 1`
    const midRes = store.getState().execute({
      type: "pages.add",
      payload: { id: "page-mid", layoutId: "single-splash", atIndex: 1 },
      meta: { source: "ui", label: "Insert page at gap", commit: true },
    });
    expect(midRes.ok).toBe(true);
    expect(midRes.data?.pageId).toBe("page-mid");
    expect(midRes.data?.pageIndex).toBe(1);
    expect(store.getState().document.pages.map((p) => p.id)).toEqual([
      firstId,
      "page-mid",
      "page-2",
      "page-3",
    ]);

    // Insert before first using `atIndex: 0`
    const firstRes = store.getState().execute({
      type: "pages.add",
      payload: { id: "page-zero", layoutId: "four-grid", atIndex: 0 },
      meta: { source: "ui", label: "Insert before first", commit: true },
    });
    expect(firstRes.ok).toBe(true);
    expect(firstRes.data?.pageIndex).toBe(0);
    expect(store.getState().document.pages.map((p) => p.id)).toEqual([
      "page-zero",
      firstId,
      "page-mid",
      "page-2",
      "page-3",
    ]);

    // Undo removes page-zero, then removes page-mid cleanly
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages.map((p) => p.id)).toEqual([
      firstId,
      "page-mid",
      "page-2",
      "page-3",
    ]);

    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages.map((p) => p.id)).toEqual([
      firstId,
      "page-2",
      "page-3",
    ]);

    // Redo restores page-mid at exact index 1
    expect(store.getState().redo()).not.toBeNull();
    expect(store.getState().document.pages.map((p) => p.id)).toEqual([
      firstId,
      "page-mid",
      "page-2",
      "page-3",
    ]);
  });
});

describe("embed controller: setAiPageInsert & event bus", () => {
  it("forwards aiPageInsertRequested and aiPageInsertCancelled via on() and cleans up on destroy()", () => {
    const requestedFromCallback: FumettoAiPageInsertAnchor[] = [];
    const requestedFromBus: FumettoAiPageInsertAnchor[] = [];
    const cancelledFromCallback: FumettoAiPageInsertCancelDetail[] = [];
    const cancelledFromBus: FumettoAiPageInsertCancelDetail[] = [];

    const controller = createFumettoController({
      initialAiPageInsert: {
        enabled: true,
        onRequest: (anchor) => requestedFromCallback.push(anchor),
        onCancel: (detail) => cancelledFromCallback.push(detail),
      },
    });

    const unsubReq = controller.on("aiPageInsertRequested", (event) => {
      requestedFromBus.push(event.data);
    });
    const unsubCancel = controller.on("aiPageInsertCancelled", (event) => {
      cancelledFromBus.push(event.data);
    });

    const anchor = buildPageGapAnchor(
      controller.getDocument().pages,
      0,
      controller.getDocument().pages[0]?.id ?? null,
      "req-bus-1",
    );
    emitFumettoAiPageInsertRequest(anchor);

    expect(requestedFromCallback).toEqual([anchor]);
    expect(requestedFromBus).toEqual([anchor]);

    emitFumettoAiPageInsertCancel({ requestId: "req-bus-1", pageId: "p-pending" });
    expect(cancelledFromCallback).toEqual([
      { requestId: "req-bus-1", pageId: "p-pending" },
    ]);
    expect(cancelledFromBus).toEqual([
      { requestId: "req-bus-1", pageId: "p-pending" },
    ]);

    // Disabled config suppresses request emission
    controller.setAiPageInsert({
      enabled: true,
      disabled: true,
      onRequest: (a) => requestedFromCallback.push(a),
    });
    emitFumettoAiPageInsertRequest(anchor);
    expect(requestedFromCallback).toHaveLength(1);
    expect(requestedFromBus).toHaveLength(1);

    unsubReq();
    unsubCancel();
    controller.destroy();

    expect(getFumettoAiPageInsert()).toBeNull();
  });
});
