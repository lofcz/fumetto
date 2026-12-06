import { describe, expect, it } from "@rstest/core";
import { createBlankDocument } from "@/model/presets";
import {
  FumettoDocumentSchema,
  cloneDocument,
  deserializeDocument,
  isBannedFontFamily,
  migrateFumettoDocument,
  parseFumettoDocument,
  serializeDocument,
  stripBase64Images,
  validateDocument,
} from "@/model/serialization";
import { createStarterDocument, STARTER_COMICS } from "@/model/starterComics";
import {
  COMIC_COMMAND_TYPES,
  computeDocumentFingerprint,
  createComicStore,
  executeComicBatch,
  executeComicCommand,
  importFumettoDocumentFromFile,
  isComicCommandType,
  isQuotaExceededError,
  listDocumentDrafts,
  loadDocumentDraft,
  loadDraftFromIndexedDb,
  loadHistorySnapshot,
  saveDocumentDraft,
  saveDocumentDraftSafe,
  saveHistorySnapshot,
  type FumettoDatabase,
  type ComicCommandEnvelope,
  type ComicCommandEvent,
  type StoredDraftPayloadRecord,
  type StoredDraftRecord,
  type StoredHistoryRecord,
} from "@/store";
import type { FumettoLocale } from "@/types/comic";

describe("commands: typed command envelopes across domains", () => {
  it("executes command envelopes, emits events, preserves LTR, and guards banned fonts & unknown types", () => {
    const store = createComicStore(
      createBlankDocument({
        id: "doc-cmd-test",
        title: "Original",
        locale: "cs",
        format: "a4-portrait",
        layoutId: "four-grid",
      }),
    );

    const events: ComicCommandEvent[] = [];
    const unsubscribe = store.getState().subscribeCommand((ev) => events.push(ev));

    const pageId = store.getState().document.pages[0].id;
    const panelIds = Object.keys(store.getState().document.pages[0].panels);
    const firstPanelId = panelIds[0];

    expect(COMIC_COMMAND_TYPES.length).toBeGreaterThanOrEqual(40);
    expect(isComicCommandType("comic.setTitle")).toBe(true);
    expect(isComicCommandType("comic.nonexistent")).toBe(false);

    // comic.setTitle with explicit envelope id
    const titleRes = store.getState().execute({
      id: "env-title-1",
      type: "comic.setTitle",
      payload: { title: "Fotosyntéza v 5. třídě" },
      meta: { source: "agent", label: "Set localized title" },
    });
    expect(titleRes.ok).toBe(true);
    expect(titleRes.commandId).toBe("env-title-1");
    expect(titleRes.committed).toBe(true);
    expect(titleRes.dryRun).toBe(false);
    expect(titleRes.data?.title).toBe("Fotosyntéza v 5. třídě");
    expect(titleRes.patches.length).toBeGreaterThan(0);
    expect(titleRes.inversePatches.length).toBeGreaterThan(0);

    // panels.split + bubbles.add + stickers.add + characters.add + ink.addStroke
    const splitRes = store.getState().execute({
      type: "panels.split",
      payload: {
        pageId,
        panelId: firstPanelId,
        direction: "vertical",
        ratio: 0.45,
        slant: 0.08,
        newPanelId: "panel-split-child",
      },
    });
    expect(splitRes.ok).toBe(true);
    expect(splitRes.data?.newPanelId).toBe("panel-split-child");
    expect(store.getState().document.pages[0].panels["panel-split-child"]).toBeDefined();

    const bubbleRes = store.getState().execute({
      type: "bubbles.add",
      payload: {
        pageId,
        bubble: {
          id: "bub-1",
          panelId: firstPanelId,
          variant: "speech",
          x: 60,
          y: 60,
          width: 190,
          height: 92,
          text: "Příliš žluťoučký kůň úpěl ďábelské ódy!",
          speaker: "Paní učitelka",
        },
      },
    });
    expect(bubbleRes.ok).toBe(true);
    expect(bubbleRes.data?.bubbleId).toBe("bub-1");

    const charRes = store.getState().execute({
      type: "characters.add",
      payload: {
        id: "char-teacher",
        name: "Paní učitelka",
        description: "Friendly science teacher with round glasses",
      },
    });
    expect(charRes.ok).toBe(true);

    const stickerRes = store.getState().execute({
      type: "stickers.add",
      payload: {
        pageId,
        sticker: {
          id: "stk-1",
          panelId: firstPanelId,
          kind: "lightbulb",
          x: 120,
          y: 120,
          width: 48,
          height: 48,
          label: "Nápad!",
        },
      },
    });
    expect(stickerRes.ok).toBe(true);

    const inkRes = store.getState().execute({
      type: "ink.addStroke",
      payload: {
        pageId,
        stroke: {
          id: "ink-1",
          panelId: firstPanelId,
          points: [
            [10, 10, 0.5],
            [40, 25, 0.8],
          ],
          color: "#18181b",
          size: 3,
        },
      },
    });
    expect(inkRes.ok).toBe(true);

    // Banned fonts (Comic Neue, Fredoka) must be rejected without mutating state
    const versionBeforeBanned = store.getState().documentVersion;
    const bannedFontRes = store.getState().execute({
      type: "comic.setStyleOptions",
      payload: { defaultFontFamily: "Comic Neue" },
    });
    expect(bannedFontRes.ok).toBe(false);
    expect(bannedFontRes.error).toMatch(/forbidden|diacritics/i);
    expect(store.getState().documentVersion).toBe(versionBeforeBanned);

    const bannedBubbleFontRes = store.getState().execute({
      type: "bubbles.update",
      payload: {
        pageId,
        bubbleId: "bub-1",
        patch: { fontFamily: "Fredoka" },
      },
    });
    expect(bannedBubbleFontRes.ok).toBe(false);
    expect(store.getState().documentVersion).toBe(versionBeforeBanned);

    // Unknown command returns ok: false and leaves document untouched
    const unknownRes = executeComicCommand(store.getState().document, {
      type: "comic.notARealCommand" as unknown as ComicCommandEnvelope["type"],
    });
    expect(unknownRes.ok).toBe(false);
    expect(unknownRes.document).toBe(store.getState().document);

    // meta.commit: false applies mutation without pushing an undo entry
    const undoBeforeUncommitted = store.getState().undoCount;
    const uncommitted = store.getState().execute({
      type: "comic.toggleColoringMode",
      payload: { enabled: true },
      meta: { commit: false },
    });
    expect(uncommitted.ok).toBe(true);
    expect(uncommitted.committed).toBe(false);
    expect(store.getState().document.styleOptions.coloringMode).toBe(true);
    expect(store.getState().undoCount).toBe(undoBeforeUncommitted);

    expect(store.getState().document.readingDirection).toBe("ltr");
    expect(events.length).toBeGreaterThanOrEqual(7);
    unsubscribe();
  });
});

describe("commands: atomic executeBatch rollback on error", () => {
  it("rolls back all prior steps when a later command in an atomic batch fails", () => {
    const store = createComicStore(
      createBlankDocument({ id: "doc-atomic", title: "Safe Baseline", locale: "en" }),
    );
    const baselineDoc = cloneDocument(store.getState().document);
    const baselineVersion = store.getState().documentVersion;
    const baselineUndoCount = store.getState().undoCount;
    const pageId = baselineDoc.pages[0].id;

    const events: ComicCommandEvent[] = [];
    const unsubscribe = store.getState().subscribeCommand((ev) => events.push(ev));

    const batchCommands: ComicCommandEnvelope[] = [
      {
        type: "comic.setTitle",
        payload: { title: "Mutated Title Before Failure" },
      },
      {
        type: "bubbles.add",
        payload: {
          pageId,
          bubble: { id: "temp-bubble", text: "Should be rolled back" },
        },
      },
      {
        // Step 2 fails: non-existent bubbleId
        type: "bubbles.move",
        payload: { pageId, bubbleId: "does-not-exist", dx: 50, dy: 50 },
      },
      {
        // Step 3 must never execute after atomic failure
        type: "comic.toggleWordlessMode",
        payload: { enabled: true },
      },
    ];

    const result = store.getState().executeBatch(batchCommands, { atomic: true });

    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.failedIndex).toBe(2);
    expect(result.error).toContain("does-not-exist");
    expect(result.committed).toBe(false);
    expect(result.patches).toEqual([]);
    expect(result.inversePatches).toEqual([]);
    expect(result.results).toHaveLength(3);
    expect(result.results[0].ok).toBe(true);
    expect(result.results[1].ok).toBe(true);
    expect(result.results[2].ok).toBe(false);

    // Live store state, documentVersion, undo stack, and listeners remain 100% untouched
    expect(store.getState().document).toEqual(baselineDoc);
    expect(store.getState().documentVersion).toBe(baselineVersion);
    expect(store.getState().undoCount).toBe(baselineUndoCount);
    expect(events).toHaveLength(0);

    unsubscribe();
  });

  it("commits a succeeding atomic batch as one single undoable step and supports non-atomic partial batches", () => {
    const store = createComicStore(createBlankDocument({ title: "Before Atomic OK" }));
    const initial = cloneDocument(store.getState().document);
    const pageId = initial.pages[0].id;

    const okBatch = store.getState().executeBatch(
      [
        { type: "comic.setTitle", payload: { title: "Atomic Batch OK" } },
        {
          type: "bubbles.add",
          payload: { pageId, bubble: { id: "b-ok-1", text: "First" } },
        },
        {
          type: "bubbles.move",
          payload: { pageId, bubbleId: "b-ok-1", x: 140, y: 120 },
        },
      ],
      { atomic: true, label: "create-and-position-bubble" },
    );

    expect(okBatch.ok).toBe(true);
    expect(okBatch.rolledBack).toBe(false);
    expect(okBatch.committed).toBe(true);
    expect(store.getState().undoCount).toBe(1);
    expect(store.getState().document.title).toBe("Atomic Batch OK");
    expect(store.getState().document.pages[0].bubbles[0].x).toBe(140);

    // One undo reverts the whole batch
    store.getState().undo();
    expect(store.getState().document).toEqual(initial);

    // Non-atomic batch continues past errors and applies valid steps
    const nonAtomic = executeComicBatch(
      initial,
      [
        { type: "comic.setTitle", payload: { title: "Partial Title" } },
        { type: "pages.delete", payload: { pageId } }, // fails: cannot delete sole page
        { type: "comic.toggleColoringMode", payload: { enabled: true } },
      ],
      { atomic: false },
    );
    expect(nonAtomic.ok).toBe(false);
    expect(nonAtomic.rolledBack).toBe(false);
    expect(nonAtomic.failedIndex).toBe(1);
    expect(nonAtomic.document.title).toBe("Partial Title");
    expect(nonAtomic.document.styleOptions.coloringMode).toBe(true);
  });
});

describe("commands: dryRun leaving state untouched", () => {
  it("computes previewDocument and patches for single commands and chained batches without mutating store or history", () => {
    const store = createComicStore(createBlankDocument({ title: "Untouched Title" }));
    const snapshotBefore = cloneDocument(store.getState().document);
    const versionBefore = store.getState().documentVersion;
    const events: ComicCommandEvent[] = [];
    const unsubscribe = store.getState().subscribeCommand((ev) => events.push(ev));

    // Single command dryRun
    const singleDry = store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "Dry Run Preview Title" },
      meta: { dryRun: true },
    });

    expect(singleDry.ok).toBe(true);
    expect(singleDry.dryRun).toBe(true);
    expect(singleDry.committed).toBe(false);
    expect(singleDry.document).toEqual(snapshotBefore);
    expect(singleDry.previewDocument?.title).toBe("Dry Run Preview Title");
    expect(singleDry.patches.length).toBeGreaterThan(0);

    expect(store.getState().document).toEqual(snapshotBefore);
    expect(store.getState().documentVersion).toBe(versionBefore);
    expect(store.getState().undoCount).toBe(0);
    expect(events).toHaveLength(0);

    // Chained batch dryRun: add page 2, then add bubble on that newly added page!
    const batchDry = store.getState().executeBatch(
      [
        {
          type: "pages.add",
          payload: { id: "page-preview-2", title: "Preview Page 2", layoutId: "three-strip" },
        },
        {
          type: "bubbles.add",
          payload: {
            pageId: "page-preview-2",
            bubble: {
              id: "bub-preview-2",
              variant: "caption",
              text: "Ľubozvučná slovenčina",
            },
          },
        },
      ],
      { dryRun: true },
    );

    expect(batchDry.ok).toBe(true);
    expect(batchDry.dryRun).toBe(true);
    expect(batchDry.committed).toBe(false);
    expect(batchDry.rolledBack).toBe(false);
    expect(batchDry.document).toEqual(snapshotBefore);
    expect(batchDry.previewDocument?.pages).toHaveLength(2);
    expect(batchDry.previewDocument?.pages[1].id).toBe("page-preview-2");
    expect(batchDry.previewDocument?.pages[1].bubbles[0].text).toBe(
      "Ľubozvučná slovenčina",
    );

    // Live store state remains completely unchanged
    expect(store.getState().document).toEqual(snapshotBefore);
    expect(store.getState().document.pages).toHaveLength(1);
    expect(store.getState().documentVersion).toBe(versionBefore);
    expect(store.getState().undoCount).toBe(0);
    expect(events).toHaveLength(0);

    unsubscribe();
  });
});

describe("commands: Zod serialization round-trip, validation & migration", () => {
  it("round-trips richly edited documents and all 4 starter comics across en/cs/sk/pl through Zod losslessly", () => {
    const store = createComicStore(
      createBlankDocument({
        id: "doc-roundtrip",
        title: "Příliš žluťoučký kůň — Zażółć gęślą jaźń",
        locale: "cs",
        format: "classroom-16x9",
        themeId: "franco-belgian",
        layoutId: "four-dynamic-slant",
      }),
    );

    const pageId = store.getState().document.pages[0].id;
    const panelId = Object.keys(store.getState().document.pages[0].panels)[0];

    store.getState().executeBatch([
      {
        type: "panels.setImage",
        payload: {
          pageId,
          panelId,
          imageUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          imagePrompt: "Text-free classroom illustration",
          altText: "Třída s tabulí",
        },
      },
      {
        type: "bubbles.add",
        payload: {
          pageId,
          bubble: {
            id: "rt-speech",
            panelId,
            variant: "speech",
            x: 50,
            y: 45,
            width: 210,
            height: 95,
            text: "Ľubozvučná slovenčina",
            tail: { enabled: true, tipX: 140, tipY: 185, bend: 20, style: "curved" },
          },
        },
      },
      {
        type: "characters.add",
        payload: {
          id: "rt-char",
          name: "Žák Matěj",
          description: "Curious 6th grader",
          referenceImageUrl: "data:image/png;base64,AAAA",
          palette: ["#2563eb", "#fef3c7"],
        },
      },
      {
        type: "stickers.add",
        payload: {
          pageId,
          sticker: {
            id: "rt-sticker",
            kind: "star",
            x: 300,
            y: 80,
            width: 54,
            height: 54,
            label: "1*",
          },
        },
      },
      {
        type: "ink.addStroke",
        payload: {
          pageId,
          stroke: {
            id: "rt-ink",
            points: [
              [12, 18, 0.4],
              [48, 32, 0.9],
            ],
            color: "#18181b",
            size: 3.5,
            opacity: 0.9,
          },
        },
      },
    ]);

    const doc = store.getState().document;
    const json = serializeDocument(doc, { pretty: true });
    const parsed = deserializeDocument(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.document).toEqual(doc);
    }

    expect(parseFumettoDocument(json)).toEqual(doc);
    expect(FumettoDocumentSchema.parse(JSON.parse(json))).toEqual(doc);

    // stripBase64Images redacts data:image URLs without mutating the source document
    const stripped = stripBase64Images(doc);
    expect(stripped.pages[0].panels[panelId].imageUrl).toMatch(/^\[base64-omitted:\d+\]$/);
    expect(stripped.characters[0].referenceImageUrl).toMatch(/^\[base64-omitted:\d+\]$/);
    expect(doc.pages[0].panels[panelId].imageUrl).toMatch(/^data:image\/png;base64,/);

    // Every starter comic across all 4 locales round-trips cleanly through Zod
    const locales: readonly FumettoLocale[] = ["en", "cs", "sk", "pl"];
    for (const starter of STARTER_COMICS) {
      for (const locale of locales) {
        const starterDoc = createStarterDocument(starter.id, locale);
        expect(starterDoc.readingDirection).toBe("ltr");
        const roundTripped = parseFumettoDocument(serializeDocument(starterDoc));
        expect(roundTripped).toEqual(starterDoc);
      }
    }
  });

  it("rejects invalid payloads (RTL, wrong version, empty pages, malformed JSON) and migrates legacy payloads safely", () => {
    const valid = createBlankDocument({ locale: "cs" });

    // Malformed JSON
    const badJson = deserializeDocument("{not valid json");
    expect(badJson.ok).toBe(false);

    // RTL reading direction must be rejected by strict schema
    const rtlDoc = { ...cloneDocument(valid), readingDirection: "rtl" };
    const rtlResult = validateDocument(rtlDoc);
    expect(rtlResult.ok).toBe(false);
    if (!rtlResult.ok) {
      expect(rtlResult.issues.some((i) => i.path === "readingDirection")).toBe(true);
    }

    // Wrong schema version
    const wrongVersion = validateDocument({ ...cloneDocument(valid), version: 2 });
    expect(wrongVersion.ok).toBe(false);

    // Empty pages array
    const emptyPages = validateDocument({ ...cloneDocument(valid), pages: [] });
    expect(emptyPages.ok).toBe(false);

    // Legacy migration normalizes partial payload, enforces LTR, and replaces banned fonts
    const migrated = migrateFumettoDocument({
      title: "Legacy Teacher Comic",
      readingDirection: "rtl",
      styleOptions: {
        defaultFontFamily: "Comic Neue",
      },
      pages: [
        {
          bubbles: [
            {
              text: "Příliš žluťoučký kůň",
              fontFamily: "Fredoka",
            },
          ],
        },
      ],
    });

    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.document.version).toBe(1);
      expect(migrated.document.readingDirection).toBe("ltr");
      expect(migrated.document.styleOptions.defaultFontFamily).toBe("Comic Relief");
      expect(migrated.document.pages[0].bubbles[0].fontFamily).toBe("Comic Relief");
      expect(migrated.document.pages[0].bubbles[0].text).toBe("Příliš žluťoučký kůň");
    }
  });
});

describe("commands & serialization regressions: validation, patches, non-atomic batch, no-ops, persistence", () => {
  it("rejects NaN/Infinity/negative constraints and unknown layoutIds without mutating the document", () => {
    const store = createComicStore(createBlankDocument({ title: "Strict Validation" }));
    const pageId = store.getState().document.pages[0].id;
    const panelId = Object.keys(store.getState().document.pages[0].panels)[0];

    store.getState().execute({
      type: "bubbles.add",
      payload: { pageId, bubble: { id: "b-val", text: "Hello" } },
    });

    const invalidCommands: ComicCommandEnvelope[] = [
      {
        type: "panels.setImage",
        payload: {
          pageId,
          panelId,
          imageUrl: "https://example.com/a.png",
          imageTransform: { scale: Number.NaN },
        },
      },
      {
        type: "panels.update",
        payload: {
          pageId,
          panelId,
          patch: { imageTransform: { x: Number.POSITIVE_INFINITY, y: 0, scale: 1, rotation: 0 } },
        },
      },
      {
        type: "panels.setImageTransform",
        payload: { pageId, panelId, scale: -1 },
      },
      {
        type: "bubbles.move",
        payload: { pageId, bubbleId: "b-val", dx: Number.NaN, dy: 0 },
      },
      {
        type: "bubbles.setTail",
        payload: { pageId, bubbleId: "b-val", tail: { tipX: Number.NaN, baseWidth: -5 } },
      },
      {
        type: "bubbles.update",
        payload: { pageId, bubbleId: "b-val", patch: { fontWeight: -100 } },
      },
      {
        type: "bubbles.duplicate",
        payload: { pageId, bubbleId: "b-val", offsetX: Number.NaN },
      },
      {
        type: "stickers.add",
        payload: {
          pageId,
          sticker: {
            kind: "star",
            x: 10,
            y: 10,
            width: 30,
            height: 30,
            rotation: Number.NaN,
          },
        },
      },
      {
        type: "pages.applyLayout",
        payload: {
          pageId,
          layoutId: "nonexistent-layout-999" as never,
        },
      },
    ];

    const versionBefore = store.getState().documentVersion;
    for (const cmd of invalidCommands) {
      const res = store.getState().execute(cmd);
      expect(res.ok).toBe(false);
    }
    expect(store.getState().documentVersion).toBe(versionBefore);
    expect(validateDocument(store.getState().document).ok).toBe(true);
  });

  it("handles non-atomic partial batch committed/historyEntry, no-op execute(), malformed batch items, and splice-based deletes", () => {
    const store = createComicStore(createBlankDocument({ title: "Batch & No-op" }));
    const pageId = store.getState().document.pages[0].id;

    // Seed 10 bubbles so we can verify bubbles.delete uses splice patches instead of full-array replace
    for (let i = 0; i < 10; i++) {
      store.getState().execute({
        type: "bubbles.add",
        payload: { pageId, bubble: { id: `b-${i}`, text: `Bubble ${i}` } },
      });
    }
    const delRes = store.getState().execute({
      type: "bubbles.delete",
      payload: { pageId, bubbleId: "b-9" },
    });
    expect(delRes.ok).toBe(true);
    expect(
      delRes.patches.some(
        (p) => p.op === "replace" && p.path.length === 3 && p.path[2] === "bubbles",
      ),
    ).toBe(false);
    expect(store.getState().undo()).not.toBeNull();
    expect(store.getState().document.pages[0].bubbles).toHaveLength(10);

    // No-op execute() emits 0 events and 0 Zustand notifications
    const events: ComicCommandEvent[] = [];
    const unsubEvents = store.getState().subscribeCommand((ev) => events.push(ev));
    let subCalls = 0;
    const unsubStore = store.subscribe(() => {
      subCalls++;
    });

    const noopRes = store.getState().execute({
      type: "comic.setTitle",
      payload: { title: "Batch & No-op" },
    });
    expect(noopRes.ok).toBe(true);
    expect(noopRes.patches).toHaveLength(0);
    expect(noopRes.committed).toBe(false);
    expect(events).toHaveLength(0);
    expect(subCalls).toBe(0);

    // Non-atomic batch partial failure reports committed: true and emits non-null historyEntry
    const partialRes = store.getState().executeBatch(
      [
        { type: "comic.setTitle", payload: { title: "Partial OK" } },
        { type: "pages.delete", payload: { pageId } }, // fails: sole page
      ],
      { atomic: false },
    );
    expect(partialRes.ok).toBe(false);
    expect(partialRes.committed).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0].historyEntry).not.toBeNull();

    // Malformed batch item fails cleanly and honors atomic rollback without throwing TypeError
    const malformedRes = store
      .getState()
      .executeBatch([null as unknown as ComicCommandEnvelope], { atomic: true });
    expect(malformedRes.ok).toBe(false);
    expect(malformedRes.rolledBack).toBe(true);
    expect(malformedRes.failedIndex).toBe(0);

    unsubEvents();
    unsubStore();
  });

  it("enforces banned fonts, frameTree<->panels integrity, circular meta safety, and rejects arbitrary non-comic JSON", async () => {
    const valid = createBlankDocument({ title: "Font & Tree Check" });

    // Canonical banned font detection (quoted stacks, Fredoka One)
    expect(isBannedFontFamily("Comic Neue")).toBe(true);
    expect(isBannedFontFamily("'Comic Neue', sans-serif")).toBe(true);
    expect(isBannedFontFamily("Fredoka One")).toBe(true);
    expect(isBannedFontFamily("Comic Relief")).toBe(false);

    // validateDocument rejects banned fonts in styleOptions and bubbles
    const badStyleFont = cloneDocument(valid);
    badStyleFont.styleOptions.defaultFontFamily = "'Comic Neue', sans-serif";
    expect(validateDocument(badStyleFont).ok).toBe(false);

    const badBubbleFont = cloneDocument(valid);
    badBubbleFont.pages[0].bubbles.push({
      id: "b-bad-font",
      variant: "speech",
      x: 10,
      y: 10,
      width: 100,
      height: 50,
      text: "Hi",
      fontFamily: "Fredoka One",
      zIndex: 1,
    });
    expect(validateDocument(badBubbleFont).ok).toBe(false);

    // validateDocument rejects dangling frameTree leaf panelId; migrateFumettoDocument repairs it
    const dangling = cloneDocument(valid);
    dangling.pages[0].panels = {};
    expect(validateDocument(dangling).ok).toBe(false);
    const repaired = migrateFumettoDocument(dangling);
    expect(repaired.ok).toBe(true);
    if (repaired.ok) {
      expect(Object.keys(repaired.document.pages[0].panels).length).toBeGreaterThan(0);
    }

    // cloneDocument and stripBase64Images survive circular meta without RangeError
    const circularDoc = cloneDocument(valid);
    const circularMeta: Record<string, unknown> = { ok: true };
    circularMeta.self = circularMeta;
    circularDoc.meta = circularMeta;
    expect(() => cloneDocument(circularDoc)).not.toThrow();
    expect(() => stripBase64Images(circularDoc)).not.toThrow();

    // Arbitrary non-comic JSON is rejected by migrateFumettoDocument and importFumettoDocumentFromFile
    expect(migrateFumettoDocument({}).ok).toBe(false);
    expect(migrateFumettoDocument({ error: 500, message: "boom" }).ok).toBe(false);
    expect(
      migrateFumettoDocument({
        name: "fumetto",
        version: "0.1.0",
        scripts: { build: "rsbuild build" },
      }).ok,
    ).toBe(false);
    expect(
      migrateFumettoDocument({ pages: [{ url: "https://example.com" }] }).ok,
    ).toBe(false);

    const fakePkgFile = new File(
      [JSON.stringify({ name: "fumetto", version: "0.1.0", dependencies: {} })],
      "package.json",
      { type: "application/json" },
    );
    const imported = await importFumettoDocumentFromFile(fakePkgFile);
    expect(imported.ok).toBe(false);
  });

  it("recovers older valid IndexedDB draft when latest is corrupt, separates payloads, checks fingerprints & classifies QuotaExceededError", async () => {
    const draftsMap = new Map<string, StoredDraftRecord>();
    const payloadsMap = new Map<string, StoredDraftPayloadRecord>();
    const historyMap = new Map<string, StoredHistoryRecord>();

    const mockDb = {
      drafts: {
        put: async (rec: StoredDraftRecord) => {
          draftsMap.set(rec.id, rec);
          return rec.id;
        },
        get: async (id: string) => draftsMap.get(id),
        delete: async (id: string) => {
          draftsMap.delete(id);
        },
        clear: async () => {
          draftsMap.clear();
        },
        orderBy: () => ({
          reverse: () => ({
            toArray: async () =>
              Array.from(draftsMap.values()).sort((a, b) => b.updatedAt - a.updatedAt),
          }),
        }),
      },
      draftPayloads: {
        put: async (rec: StoredDraftPayloadRecord) => {
          payloadsMap.set(rec.id, rec);
          return rec.id;
        },
        get: async (id: string) => payloadsMap.get(id),
        delete: async (id: string) => {
          payloadsMap.delete(id);
        },
        clear: async () => {
          payloadsMap.clear();
        },
      },
      history: {
        put: async (rec: StoredHistoryRecord) => {
          historyMap.set(rec.docId, rec);
          return rec.docId;
        },
        get: async (id: string) => historyMap.get(id),
        delete: async (id: string) => {
          historyMap.delete(id);
        },
        clear: async () => {
          historyMap.clear();
        },
      },
      transaction: async (_mode: string, _t1: unknown, _t2: unknown, fn: () => Promise<void>) => {
        await fn();
      },
    } as unknown as FumettoDatabase;

    const preciousDoc = createBlankDocument({
      id: "doc-precious",
      title: "My Precious Comic",
    });
    await saveDocumentDraft(preciousDoc, mockDb);

    // Payload stored separately from metadata row
    expect(draftsMap.get("doc-precious")?.documentJson).toBe("");
    expect(payloadsMap.get("doc-precious")?.documentJson.length).toBeGreaterThan(20);
    expect((await listDocumentDrafts(mockDb))[0]?.title).toBe("My Precious Comic");
    expect((await loadDocumentDraft("doc-precious", mockDb))?.title).toBe(
      "My Precious Comic",
    );

    // Inject newer corrupt draft & empty-object draft; loadDraftFromIndexedDb falls back to older valid draft
    draftsMap.set("doc-corrupt", {
      id: "doc-corrupt",
      title: "Corrupt",
      updatedAt: Date.now() + 10_000,
      documentJson: "{truncated json",
      pageCount: 1,
    });
    draftsMap.set("doc-empty-obj", {
      id: "doc-empty-obj",
      title: "Empty Obj",
      updatedAt: Date.now() + 5_000,
      documentJson: "{}",
      pageCount: 1,
    });

    const recovered = await loadDraftFromIndexedDb(undefined, mockDb);
    expect(recovered?.id).toBe("doc-precious");
    expect(recovered?.title).toBe("My Precious Comic");

    // Direct load of "{}" draft returns null (never fabricates a comic)
    expect(await loadDocumentDraft("doc-empty-obj", mockDb)).toBeNull();

    // History fingerprint mismatch returns null
    const fp = computeDocumentFingerprint(preciousDoc);
    await saveHistorySnapshot("doc-precious", [], [], mockDb, {
      documentFingerprint: fp,
    });
    expect(
      await loadHistorySnapshot("doc-precious", mockDb, { expectedFingerprint: fp }),
    ).not.toBeNull();
    expect(
      await loadHistorySnapshot("doc-precious", mockDb, {
        expectedFingerprint: "different-fingerprint",
      }),
    ).toBeNull();

    // QuotaExceededError classification & safe wrapper
    const quotaErr = Object.assign(new Error("Storage quota exceeded"), {
      name: "QuotaExceededError",
    });
    expect(isQuotaExceededError(quotaErr)).toBe(true);
    const quotaDb = {
      ...mockDb,
      transaction: async () => {
        throw quotaErr;
      },
    } as unknown as FumettoDatabase;
    const safeRes = await saveDocumentDraftSafe(preciousDoc, quotaDb);
    expect(safeRes.ok).toBe(false);
    if (!safeRes.ok) {
      expect(safeRes.kind).toBe("quota");
    }
    await expect(saveDocumentDraft(preciousDoc, quotaDb)).rejects.toThrow(/quota/i);
  });
});
