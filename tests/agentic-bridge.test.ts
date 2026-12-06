import { describe, expect, it } from "@rstest/core";
import { DEFAULT_COMIC_THEME_ID } from "@/configs/themes";
import { createDemoStarterDocument } from "@/demo/demoStarters";
import { createAgenticApi } from "@/embed/agentic/createAgenticApi";
import { COMIC_RECIPES, getLayoutRecipe } from "@/embed/agentic/recipes";
import { createFumettoController } from "@/embed/createController";
import { createBlankDocument } from "@/model/presets";
import { migrateFumettoDocument } from "@/model/serialization";
import type {
  FumettoBridgeEvent,
  FumettoCommandDescription,
  FumettoComicOperation,
  FumettoDesignGuide,
  FumettoDomainSummary,
} from "@/embed/agentic/types";
import { createComicStore } from "@/store/comicStore";
import { createUiStore } from "@/store/uiStore";

const SAMPLE_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6i8AAAAASUVORK5CYII=";
const CHARACTER_REF_DATA_URI =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

describe("Fumetto Agentic Bridge (createAgenticApi)", () => {
  describe("comic.get bounded summary & base64 data URI stripping", () => {
    it("strips base64 data URIs, preserves https URLs, enforces limit/textLimit, and keeps 1-based LTR refs", async () => {
      const api = createAgenticApi({ initialLocale: "cs" });

      const longCzechCaption =
        "Příliš žluťoučký kůň úpěl ďábelské ódy nad koloběhem vody v přírodě pro žáky páté třídy základní školy.";
      const longDialogue =
        "Podívej se pozorně na oblohu — pára stoupá vzhůru, chladne v mracích a vrací se zpět na zem jako déšť!";

      const setupRes = await api.comic.apply({
        operations: [
          {
            op: "character",
            id: "char-eva",
            name: "Eva",
            description: "Zvědavá žákyně páté třídy s lupou a modrým batohem.",
            referenceImageUrl: CHARACTER_REF_DATA_URI,
            palette: ["#2563eb", "#facc15"],
          },
          {
            op: "panelImage",
            pageRef: 1,
            panelRef: 1,
            imageUrl: SAMPLE_DATA_URI,
            altText: "Slunce zahřívá hladinu rybníka",
          },
          {
            op: "panelPatch",
            pageRef: 1,
            panelRef: 1,
            patch: {
              caption: longCzechCaption,
              captionPosition: "top",
            },
          },
          {
            op: "panelImage",
            pageRef: 1,
            panelRef: 2,
            imageUrl: "https://cdn.example.org/water-cycle-panel-2.png",
            altText: "Tvorba bílých mraků na obloze",
          },
          {
            op: "bubble",
            id: "b-long",
            pageRef: 1,
            panelRef: 1,
            variant: "speech",
            speaker: "Eva",
            text: longDialogue,
            anchor: "top-left",
          },
          {
            op: "bubble",
            id: "b-data-text",
            pageRef: 1,
            panelRef: 2,
            variant: "caption",
            text: SAMPLE_DATA_URI,
            anchor: "top-center",
          },
        ],
      });
      expect(setupRes.ok).toBe(true);

      const summaryRes = await api.comic.get({
        pageRef: 1,
        limit: 3,
        textLimit: 40,
      });

      expect(summaryRes.ok).toBe(true);
      expect(summaryRes.changed).toBe(false);
      const summary = summaryRes.data!;
      expect(summary.activePageIndex).toBe(1);
      expect(summary.pageCount).toBe(1);
      expect(summary.activePage).toBeDefined();

      // Bounded slice limit applied (default explainer-4 has 4 panels, limit: 3 returns 3)
      const panels = summary.activePage!.panels;
      expect(panels).toHaveLength(3);
      expect(panels.map((p) => p.index)).toEqual([1, 2, 3]);

      // Panel 1 had base64 data URI -> stripped completely from summary
      expect(panels[0].hasImage).toBe(true);
      expect(panels[0].imageKind).toBe("data");
      expect(panels[0].imageUrl).toBeUndefined();
      expect(panels[0].caption).toBeDefined();
      expect(panels[0].caption!.length).toBeLessThanOrEqual(40);
      expect(panels[0].caption!.endsWith("…")).toBe(true);

      // Panel 2 had https URL -> preserved
      expect(panels[1].hasImage).toBe(true);
      expect(panels[1].imageKind).toBe("url");
      expect(panels[1].imageUrl).toBe("https://cdn.example.org/water-cycle-panel-2.png");

      // Panel 3 has no image
      expect(panels[2].hasImage).toBe(false);
      expect(panels[2].imageKind).toBeUndefined();
      expect(panels[2].imageUrl).toBeUndefined();

      // Character reference data URI stripped; boolean flag kept
      expect(summary.characters).toHaveLength(1);
      expect(summary.characters[0].hasReferenceImage).toBe(true);
      expect("referenceImageUrl" in summary.characters[0]).toBe(false);

      // Long bubble text truncated to textLimit; raw data URI in text neutralized
      const longBubble = summary.activePage!.bubbles.find((b) => b.id === "b-long");
      expect(longBubble).toBeDefined();
      expect(longBubble!.panelIndex).toBe(1);
      expect(longBubble!.text.length).toBeLessThanOrEqual(40);
      expect(longBubble!.text.endsWith("…")).toBe(true);

      const dataTextBubble = summary.activePage!.bubbles.find((b) => b.id === "b-data-text");
      expect(dataTextBubble).toBeDefined();
      expect(dataTextBubble!.text).toBe("[data-image]");

      // Hard invariant: serialized summary never contains any data: URI or base64 payload
      const serialized = JSON.stringify(summary);
      expect(serialized).not.toContain("data:image/");
      expect(serialized).not.toContain("iVBORw0KGgo");
      expect(serialized).not.toContain("/9j/4AAQ");

      // Full document still retains the underlying data URIs and strict LTR reading direction
      const fullDocRes = await api.comic.getDocument();
      expect(fullDocRes.ok).toBe(true);
      expect(fullDocRes.data!.readingDirection).toBe("ltr");
      expect(fullDocRes.data!.characters[0].referenceImageUrl).toBe(CHARACTER_REF_DATA_URI);
      expect(Object.values(fullDocRes.data!.pages[0].panels).some((p) => p.imageUrl === SAMPLE_DATA_URI)).toBe(
        true,
      );

      // 1-based pageRef invariant: 0 is rejected with OUT_OF_RANGE
      const invalidPageRes = await api.comic.get({ pageRef: 0 });
      expect(invalidPageRes.ok).toBe(false);
      expect(invalidPageRes.errors?.[0]?.code).toBe("OUT_OF_RANGE");
    });
  });

  describe("comic.compose atomic educational 6-panel composition", () => {
    it("builds a Western LTR 6-panel educational comic from story-6 in 1 atomic transaction", async () => {
      const api = createAgenticApi({ initialLocale: "cs" });
      const initialDoc = (await api.comic.getDocument()).data!;
      const initialVersion = api.getState().documentVersion;

      const events: FumettoBridgeEvent[] = [];
      const unsubscribe = api.subscribe((event) => {
        events.push(event);
      });

      const composeRes = await api.comic.compose({
        recipeId: "story-6",
        title: "Koloběh vody v přírodě",
        description: "Šestipanelový vzdělávací komiks pro 5. ročník ZŠ.",
        subject: "Přírodověda",
        gradeLevel: "5. třída",
        locale: "cs",
        characters: [
          {
            id: "kapka",
            name: "Kapka Klára",
            description: "Přátelská modrá vodní kapka s brýlemi.",
            palette: ["#38bdf8", "#0369a1"],
          },
        ],
        panels: [
          {
            caption: "1. Výpar",
            captionPosition: "top",
            placeholderPrompt: "Slunečné odpoledne nad klidným českým rybníkem, bez textu",
            bubbles: [{ speaker: "Kapka Klára", text: "Slunce mě zahřívá, stoupám vzhůru!" }],
          },
          {
            caption: "2. Stoupání páry",
            captionPosition: "top",
            placeholderPrompt: "Průhledná vodní pára stoupá nad loukou k obloze, bez textu",
            bubbles: [{ speaker: "Kapka Klára", text: "Tady nahoře je příjemně chladno." }],
          },
          {
            caption: "3. Kondenzace",
            captionPosition: "top",
            placeholderPrompt: "Drobné kapičky se spojují do bílého mraku, bez textu",
            bubbles: [{ speaker: "Kapka Klára", text: "Spojily jsme se do velkého mraku!" }],
          },
          {
            caption: "4. Srážky",
            captionPosition: "top",
            placeholderPrompt: "Jemný letní déšť padá z mraku na zelený les, bez textu",
            bubbles: [{ speaker: "Kapka Klára", text: "Mrak je těžký — pršíme zpět na zem!" }],
          },
          {
            caption: "5. Potok a řeka",
            captionPosition: "top",
            placeholderPrompt: "Horský potok teče přes kameny do údolí, bez textu",
            bubbles: [{ speaker: "Kapka Klára", text: "Potůček mě nese zpátky do řeky." }],
          },
          {
            caption: "6. Návrat do rybníka",
            captionPosition: "top",
            placeholderPrompt: "Řeka vtéká zpět do klidného rybníka pod duhou, bez textu",
            bubbles: [{ speaker: "Kapka Klára", text: "A celý koloběh může začít znovu!" }],
          },
        ],
        runQa: true,
      });

      unsubscribe();

      expect(composeRes.ok).toBe(true);
      expect(composeRes.changed).toBe(true);
      expect(composeRes.documentVersion).toBe(initialVersion + 1);
      expect(composeRes.data!.panelIds).toHaveLength(6);
      expect(composeRes.data!.bubbleIds).toHaveLength(6);
      expect(composeRes.data!.qa.errorCount).toBe(0);
      expect(composeRes.data!.qa.ok).toBe(true);

      // Exactly 1 documentChanged event and 1 undo history step (atomic single transaction)
      const docEvents = events.filter((e) => e.type === "documentChanged");
      expect(docEvents).toHaveLength(1);

      const historyRes = await api.history.status();
      expect(historyRes.ok).toBe(true);
      expect(historyRes.data!.undoCount).toBe(1);
      expect(historyRes.data!.canUndo).toBe(true);
      expect(historyRes.data!.canRedo).toBe(false);

      // Verify Western LTR 2x3 geometry ordering (top-to-bottom rows, left-to-right columns)
      const summary = (await api.comic.get()).data!;
      expect(summary.title).toBe("Koloběh vody v přírodě");
      expect(summary.format).toBe("a4-portrait");
      expect(summary.themeId).toBe("dyslexia-contrast");
      expect(summary.activePage!.panels).toHaveLength(6);

      const p = summary.activePage!.panels;
      // Row 1: panel 1 left of panel 2
      expect(p[0].bounds.x).toBeLessThan(p[1].bounds.x);
      expect(p[0].bounds.y).toBe(p[1].bounds.y);
      // Row 2 below Row 1, panel 3 left of panel 4
      expect(p[2].bounds.y).toBeGreaterThan(p[0].bounds.y);
      expect(p[2].bounds.x).toBeLessThan(p[3].bounds.x);
      // Row 3 below Row 2, panel 5 left of panel 6
      expect(p[4].bounds.y).toBeGreaterThan(p[2].bounds.y);
      expect(p[4].bounds.x).toBeLessThan(p[5].bounds.x);

      const composedDoc = (await api.comic.getDocument()).data!;
      expect(composedDoc.readingDirection).toBe("ltr");
      expect(composedDoc.subject).toBe("Přírodověda");
      expect(composedDoc.gradeLevel).toBe("5. třída");

      // Single undo restores pre-compose document cleanly
      const undoRes = await api.history.undo();
      expect(undoRes.ok).toBe(true);
      expect(undoRes.data!.undone).toBe(1);
      expect(undoRes.data!.canUndo).toBe(false);
      expect(undoRes.data!.canRedo).toBe(true);

      const restoredDoc = (await api.comic.getDocument()).data!;
      expect(restoredDoc.title).toBe(initialDoc.title);
      expect(Object.keys(restoredDoc.pages[0].panels)).toHaveLength(
        Object.keys(initialDoc.pages[0].panels).length,
      );

      // Single redo brings back all 6 panels & bubbles
      const redoRes = await api.history.redo();
      expect(redoRes.ok).toBe(true);
      expect(redoRes.data!.redone).toBe(1);
      expect((await api.comic.get()).data!.activePage!.panels).toHaveLength(6);
      expect((await api.comic.get()).data!.activePage!.bubbles).toHaveLength(6);
    });

    it("rejects an unknown recipeId with NOT_FOUND without mutating state", async () => {
      const api = createAgenticApi();
      const beforeVersion = api.getState().documentVersion;
      const beforeTitle = api.getState().title;

      const res = await api.comic.compose({
        recipeId: "manga-rtl-99",
        title: "Should Not Apply",
      });

      expect(res.ok).toBe(false);
      expect(res.changed).toBe(false);
      expect(res.errors?.[0]?.code).toBe("NOT_FOUND");
      expect(api.getState().documentVersion).toBe(beforeVersion);
      expect(api.getState().title).toBe(beforeTitle);
      expect(api.getState().canUndo).toBe(false);
    });
  });

  describe("comic.apply batch op expander in 1 undo step", () => {
    it("creates and updates layout, panels, bubbles, characters, and stickers in a single undoable step", async () => {
      const api = createAgenticApi({ initialLocale: "sk" });
      const initialDoc = (await api.comic.getDocument()).data!;

      const operations: FumettoComicOperation[] = [
        {
          op: "meta",
          title: "Prvá pomoc na výlete",
          subject: "Biológia",
          gradeLevel: "6. ročník",
          locale: "sk",
          themeId: "classroom-clean",
        },
        {
          op: "style",
          patch: { borderStyle: "clean", defaultFontFamily: "Balsamiq Sans" },
        },
        {
          op: "character",
          id: "char-peter",
          name: "Peter",
          description: "Skaut s červenou lekárničkou.",
        },
        {
          op: "layout",
          pageRef: 1,
          recipeId: "grid-2x3",
        },
        {
          op: "panelPatch",
          pageRef: 1,
          panelRef: 1,
          patch: {
            caption: "Krok 1: Skontroluj bezpečnosť",
            captionPosition: "top",
            placeholderPrompt: "Lesná cestička, traja kamaráti na výlete, bez textu",
          },
        },
        {
          op: "panelImage",
          pageRef: 1,
          panelRef: 2,
          imageUrl: "https://cdn.example.org/first-aid-check.png",
          altText: "Kontrola vedomia zraneného",
        },
        {
          op: "bubble",
          id: "b-step-1",
          pageRef: 1,
          panelRef: 1,
          variant: "speech",
          speaker: "Peter",
          text: "Najprv skontrolujeme okolie!",
          anchor: "top-left",
        },
        {
          op: "bubblePatch",
          pageRef: 1,
          bubbleId: "b-step-1",
          patch: {
            text: "Najprv vždy overíme, či je miesto bezpečné!",
          },
        },
        {
          op: "bubble",
          id: "b-step-2",
          pageRef: 1,
          panelRef: 2,
          variant: "thought",
          speaker: "Peter",
          text: "Zavolám 112 a zistím, či dýcha.",
          anchor: "top-right",
        },
        {
          op: "sticker",
          id: "st-badge-1",
          pageRef: 1,
          panelRef: 1,
          kind: "star",
          label: "112",
        },
      ];

      const applyRes = await api.comic.apply({ operations, runQa: true });

      expect(applyRes.ok).toBe(true);
      expect(applyRes.changed).toBe(true);
      expect(applyRes.data!.applied).toBe(operations.length);
      expect(applyRes.data!.createdIds["char-peter"]).toBe("char-peter");
      expect(applyRes.data!.createdIds["b-step-1"]).toBe("b-step-1");
      expect(applyRes.data!.createdIds["b-step-2"]).toBe("b-step-2");
      expect(applyRes.data!.createdIds["st-badge-1"]).toBe("st-badge-1");
      expect(applyRes.data!.qa).toBeDefined();
      expect(applyRes.data!.qa!.errorCount).toBe(0);

      // Verify all mutations landed
      const summary = (await api.comic.get()).data!;
      expect(summary.title).toBe("Prvá pomoc na výlete");
      expect(summary.styleOptions.defaultFontFamily).toBe("Balsamiq Sans");
      expect(summary.characters.map((c) => c.id)).toEqual(["char-peter"]);
      expect(summary.activePage!.panels).toHaveLength(6);
      expect(summary.activePage!.panels[0].caption).toBe("Krok 1: Skontroluj bezpečnosť");
      expect(summary.activePage!.panels[1].imageUrl).toBe("https://cdn.example.org/first-aid-check.png");
      expect(summary.activePage!.bubbles).toHaveLength(2);
      expect(summary.activePage!.bubbles.find((b) => b.id === "b-step-1")?.text).toBe(
        "Najprv vždy overíme, či je miesto bezpečné!",
      );
      expect(summary.activePage!.stickers).toHaveLength(1);
      expect(summary.activePage!.stickers[0].id).toBe("st-badge-1");

      // Collapsed into strictly 1 undo step
      const statusBeforeUndo = (await api.history.status()).data!;
      expect(statusBeforeUndo.undoCount).toBe(1);
      expect(statusBeforeUndo.canUndo).toBe(true);

      // 1 undo reverses the entire comic.apply batch
      const undoRes = await api.history.undo({ steps: 1 });
      expect(undoRes.ok).toBe(true);
      expect(undoRes.data!.undone).toBe(1);
      expect(undoRes.data!.canUndo).toBe(false);

      const afterUndoDoc = (await api.comic.getDocument()).data!;
      expect(afterUndoDoc).toEqual(initialDoc);

      // 1 redo restores the entire comic.apply batch
      const redoRes = await api.history.redo({ steps: 1 });
      expect(redoRes.ok).toBe(true);
      expect(redoRes.data!.redone).toBe(1);

      const afterRedoSummary = (await api.comic.get()).data!;
      expect(afterRedoSummary.title).toBe("Prvá pomoc na výlete");
      expect(afterRedoSummary.activePage!.panels).toHaveLength(6);
      expect(afterRedoSummary.activePage!.bubbles).toHaveLength(2);
      expect(afterRedoSummary.activePage!.stickers).toHaveLength(1);
    });

    it("rolls back all prior operations in comic.apply when a later operation fails", async () => {
      const api = createAgenticApi();
      const beforeDoc = (await api.comic.getDocument()).data!;
      const beforeVersion = api.getState().documentVersion;

      const failedApply = await api.comic.apply({
        operations: [
          { op: "meta", title: "Partial Title That Must Roll Back" },
          { op: "bubble", panelRef: 1, text: "Must not survive rollback" },
          { op: "panelPatch", panelRef: 99, patch: { caption: "Out of range panel" } },
        ],
      });

      expect(failedApply.ok).toBe(false);
      expect(failedApply.changed).toBe(false);
      expect(failedApply.errors?.[0]?.code).toBe("OUT_OF_RANGE");
      expect(api.getState().documentVersion).toBe(beforeVersion);
      expect(api.getState().canUndo).toBe(false);
      expect((await api.comic.getDocument()).data!).toEqual(beforeDoc);
    });
  });

  describe("executeBatch({ atomic: true }) rollback semantics", () => {
    it("rolls back ALL earlier mutations and emits BATCH_ROLLED_BACK + BATCH_SKIPPED when a later command fails", async () => {
      const api = createAgenticApi({ initialLocale: "pl" });
      const beforeDoc = (await api.comic.getDocument()).data!;
      const beforeState = api.getState();

      const events: FumettoBridgeEvent[] = [];
      const unsubscribe = api.subscribe((event) => {
        events.push(event);
      });

      const results = await api.executeBatch(
        [
          {
            id: "cmd-1",
            type: "comic.setMeta",
            payload: { title: "Fotosynteza w lesie", locale: "pl" },
          },
          {
            id: "cmd-2",
            type: "bubbles.create",
            payload: {
              id: "b-rolled-back",
              panelRef: 1,
              text: "Liście zamieniają światło w energię!",
            },
          },
          {
            id: "cmd-3",
            type: "panels.update",
            payload: {
              panelRef: 99,
              patch: { caption: "Nieistniejący kadr" },
            },
          },
          {
            id: "cmd-4",
            type: "stickers.create",
            payload: {
              panelRef: 1,
              kind: "star",
              label: "Pominięty",
            },
          },
        ],
        { atomic: true, label: "atomic-rollback-test" },
      );

      unsubscribe();

      expect(results).toHaveLength(4);

      // Earlier commands marked BATCH_ROLLED_BACK
      expect(results[0]).toMatchObject({
        ok: false,
        commandId: "cmd-1",
        type: "comic.setMeta",
        changed: false,
        documentVersion: beforeState.documentVersion,
      });
      expect(results[0].errors?.[0]?.code).toBe("BATCH_ROLLED_BACK");

      expect(results[1]).toMatchObject({
        ok: false,
        commandId: "cmd-2",
        type: "bubbles.create",
        changed: false,
        documentVersion: beforeState.documentVersion,
      });
      expect(results[1].errors?.[0]?.code).toBe("BATCH_ROLLED_BACK");

      // Failing command preserves its concrete error code
      expect(results[2]).toMatchObject({
        ok: false,
        commandId: "cmd-3",
        type: "panels.update",
        changed: false,
        documentVersion: beforeState.documentVersion,
      });
      expect(results[2].errors?.[0]?.code).toBe("OUT_OF_RANGE");

      // Subsequent command marked BATCH_SKIPPED
      expect(results[3]).toMatchObject({
        ok: false,
        commandId: "cmd-4",
        type: "stickers.create",
        changed: false,
        documentVersion: beforeState.documentVersion,
      });
      expect(results[3].errors?.[0]?.code).toBe("BATCH_SKIPPED");

      // State, document, version, and history are completely untouched
      expect(api.getState().documentVersion).toBe(beforeState.documentVersion);
      expect(api.getState().title).toBe(beforeState.title);
      expect(api.getState().canUndo).toBe(false);
      expect((await api.comic.getDocument()).data!).toEqual(beforeDoc);

      // No documentChanged event; commandFailed emitted for the failing command
      expect(events.filter((e) => e.type === "documentChanged")).toHaveLength(0);
      const failedEvents = events.filter((e) => e.type === "commandFailed");
      expect(failedEvents).toHaveLength(1);
      expect(failedEvents[0].command?.id).toBe("cmd-3");
    });

    it("commits a succeeding atomic executeBatch as a single undoable checkpoint", async () => {
      const api = createAgenticApi();
      const beforeDoc = (await api.comic.getDocument()).data!;

      const results = await api.executeBatch(
        [
          { type: "comic.setMeta", payload: { title: "Solar System Tour" } },
          { type: "bubbles.create", payload: { id: "b-sun", panelRef: 1, text: "Hello Sun!" } },
          { type: "bubbles.create", payload: { id: "b-mars", panelRef: 2, text: "Red Planet!" } },
        ],
        { atomic: true, label: "solar-batch" },
      );

      expect(results.every((r) => r.ok)).toBe(true);
      expect((await api.history.status()).data!.undoCount).toBe(1);

      const undoRes = await api.history.undo();
      expect(undoRes.data!.undone).toBe(1);
      expect((await api.comic.getDocument()).data!).toEqual(beforeDoc);
    });
  });

  describe("dryRun: true non-mutating validation", () => {
    it("validates single commands and batches without mutating documentVersion, state, history, or emitting documentChanged", async () => {
      const api = createAgenticApi({ initialLocale: "en" });
      const beforeDoc = (await api.comic.getDocument()).data!;
      const beforeState = api.getState();

      const events: FumettoBridgeEvent[] = [];
      const unsubscribe = api.subscribe((event) => {
        events.push(event);
      });

      // 1. Single mutating commands with dryRun: true
      const metaDry = await api.comic.setMeta({ title: "Dry Run Title" }, { dryRun: true });
      expect(metaDry.ok).toBe(true);
      expect(metaDry.changed).toBe(true);
      expect(metaDry.documentVersion).toBe(beforeState.documentVersion);
      expect(metaDry.data!.title).toBe("Dry Run Title");

      const bubbleDry = await api.bubbles.create(
        { id: "b-ghost", panelRef: 1, text: "Simulated speech bubble" },
        { dryRun: true },
      );
      expect(bubbleDry.ok).toBe(true);
      expect(bubbleDry.changed).toBe(true);
      expect(bubbleDry.documentVersion).toBe(beforeState.documentVersion);
      expect(bubbleDry.data!.bubbleId).toBe("b-ghost");

      const composeDry = await api.comic.compose(
        { recipeId: "story-6", title: "Simulated 6-Panel Comic" },
        { dryRun: true },
      );
      expect(composeDry.ok).toBe(true);
      expect(composeDry.changed).toBe(true);
      expect(composeDry.documentVersion).toBe(beforeState.documentVersion);
      expect(composeDry.data!.panelIds).toHaveLength(6);

      // 2. Atomic batch with dryRun: true
      const batchDry = await api.executeBatch(
        [
          { type: "comic.setMeta", payload: { title: "Batch Dry Title" } },
          { type: "bubbles.create", payload: { panelRef: 1, text: "Batch dry bubble" } },
        ],
        { atomic: true, dryRun: true },
      );
      expect(batchDry).toHaveLength(2);
      expect(batchDry.every((r) => r.ok && r.documentVersion === beforeState.documentVersion)).toBe(
        true,
      );

      // 3. Invalid command under dryRun: true still reports validation/domain errors
      const invalidDry = await api.panels.update(
        { panelRef: 0, patch: { caption: "Invalid 0-based ref" } },
        { dryRun: true },
      );
      expect(invalidDry.ok).toBe(false);
      expect(invalidDry.errors?.[0]?.code).toBe("OUT_OF_RANGE");

      unsubscribe();

      // Verify zero mutations across document, state, version, history, and documentChanged events
      expect(api.getState().documentVersion).toBe(beforeState.documentVersion);
      expect(api.getState().title).toBe(beforeState.title);
      expect(api.getState().canUndo).toBe(false);
      expect((await api.history.status()).data!.undoCount).toBe(0);
      expect((await api.comic.getDocument()).data!).toEqual(beforeDoc);
      expect(events.filter((e) => e.type === "documentChanged")).toHaveLength(0);
    });
  });

  describe("history.undo / history.redo via bridge", () => {
    it("steps backward and forward across multiple edits, clears redo on new edit, and commits pending patches", async () => {
      const api = createAgenticApi();
      const initialTitle = api.getState().title;

      await api.comic.setMeta({ title: "Draft 1" });
      await api.bubbles.create({ id: "b-hist", panelRef: 1, text: "First draft" });
      await api.bubbles.setText({ bubbleId: "b-hist", text: "Second draft" });

      const status3 = (await api.history.status()).data!;
      expect(status3.canUndo).toBe(true);
      expect(status3.canRedo).toBe(false);
      expect(status3.undoCount).toBe(3);
      expect(status3.redoCount).toBe(0);

      // Undo 1 step -> bubble text returns to "First draft"
      const undo1 = await api.history.undo({ steps: 1 });
      expect(undo1.ok).toBe(true);
      expect(undo1.data).toEqual({ undone: 1, canUndo: true, canRedo: true });
      expect((await api.bubbles.get({ bubbleId: "b-hist" })).data!.text).toBe("First draft");

      // Undo 2 more steps -> bubble removed and title back to initialTitle
      const undo2 = await api.history.undo({ steps: 2 });
      expect(undo2.ok).toBe(true);
      expect(undo2.data).toEqual({ undone: 2, canUndo: false, canRedo: true });
      expect(api.getState().title).toBe(initialTitle);
      expect((await api.bubbles.list()).data!.bubbles).toHaveLength(0);

      // Redo 2 steps -> title is "Draft 1" and bubble text is "First draft"
      const redo2 = await api.history.redo({ steps: 2 });
      expect(redo2.ok).toBe(true);
      expect(redo2.data).toEqual({ redone: 2, canUndo: true, canRedo: true });
      expect(api.getState().title).toBe("Draft 1");
      expect((await api.bubbles.get({ bubbleId: "b-hist" })).data!.text).toBe("First draft");

      // Redo final step -> bubble text returns to "Second draft"
      const redo1 = await api.history.redo({ steps: 1 });
      expect(redo1.ok).toBe(true);
      expect(redo1.data).toEqual({ redone: 1, canUndo: true, canRedo: false });
      expect((await api.bubbles.get({ bubbleId: "b-hist" })).data!.text).toBe("Second draft");

      // Undo 1 step then perform a new mutation -> redo stack is cleared
      await api.history.undo({ steps: 1 });
      expect((await api.history.status()).data!.canRedo).toBe(true);
      await api.bubbles.setText({ bubbleId: "b-hist", text: "Branched revision" });
      expect((await api.history.status()).data!.canRedo).toBe(false);
      expect((await api.history.status()).data!.redoCount).toBe(0);

      // Uncommitted edits (commit: false) grouped into 1 history entry via history.commit
      const countBeforeUncommitted = (await api.history.status()).data!.undoCount;
      await api.comic.setMeta({ title: "Checkpoint A" }, { commit: false });
      await api.bubbles.setText({ bubbleId: "b-hist", text: "Checkpoint B" }, { commit: false });
      const commitRes = await api.history.commit({ label: "grouped-edits" });
      expect(commitRes.ok).toBe(true);
      expect(commitRes.data!.committed).toBe(true);
      expect(commitRes.data!.historyLength).toBe(countBeforeUncommitted + 1);

      await api.history.undo({ steps: 1 });
      expect(api.getState().title).toBe("Draft 1");
      expect((await api.bubbles.get({ bubbleId: "b-hist" })).data!.text).toBe("Branched revision");
    });
  });

  describe("docs(), domains(), describe(), and guides() 1:1 registry parity", () => {
    it("matches every registered command, domain, description, and guide 1:1", () => {
      const api = createAgenticApi();
      const registered = api.listCommands();
      const registeredSorted = [...registered].sort();

      expect(registered.length).toBeGreaterThan(0);

      // 1. docs() parity
      const docs = api.docs();
      expect(docs.version).toBe(1);
      expect(Object.keys(docs.commands).sort()).toEqual(registeredSorted);

      // Diacritic-safe font allowlist/blocklist encoded in designSystem docs
      expect(docs.designSystem.fonts.allowed).toEqual(
        expect.arrayContaining([
          "Comic Relief",
          "Balsamiq Sans",
          "Shantell Sans",
          "Patrick Hand",
          "Bangers",
          "Nunito",
        ]),
      );
      expect(docs.designSystem.fonts.forbidden).toEqual(
        expect.arrayContaining(["Comic Neue", "Fredoka"]),
      );

      // 2. domains() parity
      const domains = api.domains();
      expect(domains.length).toBe(Object.keys(docs.domains).length);
      expect(domains.map((d) => d.id).sort()).toEqual(Object.keys(docs.domains).sort());

      const commandsFromDomains: string[] = [];
      for (const domain of domains) {
        expect(domain.commandCount).toBe(domain.commands.length);
        expect(domain.title.length).toBeGreaterThan(0);
        expect(domain.summary.length).toBeGreaterThan(0);
        for (const cmd of domain.commands) {
          expect(cmd.startsWith(`${domain.id}.`)).toBe(true);
          commandsFromDomains.push(cmd);
        }
      }
      expect(commandsFromDomains.sort()).toEqual(registeredSorted);

      // 3. describe() parity — omitting argument returns all domains; passing command returns full metadata
      const describedDomains = api.describe() as FumettoDomainSummary[];
      expect(describedDomains).toEqual(domains);

      for (const cmd of registered) {
        const desc = api.describe(cmd) as FumettoCommandDescription | null;
        expect(desc).not.toBeNull();
        expect(desc!.name).toBe(cmd);
        expect(desc!.domain).toBe(cmd.split(".")[0]);
        expect(typeof desc!.mutates).toBe("boolean");
        expect(desc!.summary).toBe(docs.commands[cmd].summary);
        expect(desc!.summary.length).toBeGreaterThan(0);
      }
      expect(api.describe("unknown.command")).toBeNull();

      // 4. guides() parity
      const guides = api.guides() as FumettoDesignGuide[];
      expect(Array.isArray(guides)).toBe(true);
      expect(guides.length).toBeGreaterThan(0);
      expect(guides).toEqual(docs.guides);

      for (const guide of guides) {
        expect(guide.id.length).toBeGreaterThan(0);
        expect(guide.title.length).toBeGreaterThan(0);
        expect(guide.summary.length).toBeGreaterThan(0);
        expect(guide.body.length).toBeGreaterThan(0);
        expect(Array.isArray(guide.tags)).toBe(true);
        expect(api.guides(guide.id)).toEqual(guide);
      }
      expect(api.guides("nonexistent-guide-id")).toBeNull();
    });
  });

  describe("P0/P1/P2 bridge, unified history, recipes & QA regressions", () => {
    it("P0 #1: shares ONE unified undo/redo timeline between createFumettoController and comicStore across interleaved UI and AI edits", async () => {
      const comicStore = createComicStore();
      const uiStore = createUiStore();
      const onChangeDocs: string[] = [];

      const ctrl = createFumettoController({
        comicStore,
        uiStore,
        onChangeDebounceMs: 0,
        onChange: (doc) => onChangeDocs.push(doc.title),
      });

      const initialTitle = comicStore.getState().document.title;

      // 1. AI comic.compose immediately enables UI Undo on comicStore
      const composeRes = await ctrl.comic.compose({
        recipeId: "explainer-4",
        title: "AI Comic",
        panels: [
          { bubbles: [{ text: "B1" }] },
          { bubbles: [{ text: "B2" }] },
          { bubbles: [{ text: "B3" }] },
          { bubbles: [{ text: "B4" }] },
        ],
      });
      expect(composeRes.ok).toBe(true);
      expect(comicStore.getState().canUndo).toBe(true);
      expect(comicStore.getState().undoCount).toBe(1);
      expect((await ctrl.history.status()).data!.undoCount).toBe(1);
      expect(onChangeDocs).toEqual(["AI Comic"]);

      // UI Undo reverts the AI compose in 1 step
      comicStore.getState().undo();
      expect(comicStore.getState().document.title).toBe(initialTitle);
      expect(comicStore.getState().canUndo).toBe(false);
      expect((await ctrl.history.status()).data!.canUndo).toBe(false);
      expect((await ctrl.history.status()).data!.canRedo).toBe(true);

      // 2. Interleaved UI edit -> AI compose -> UI Undo restores exact post-UI state without deleting AI bubbles or corrupting doc
      const uiPageId = comicStore.getState().document.pages[0].id;
      const uiPanelId = Object.keys(comicStore.getState().document.pages[0].panels)[0];
      comicStore.getState().execute({
        type: "comic.setTitle",
        payload: { title: "Teacher Title" },
      });
      comicStore.getState().execute({
        type: "bubbles.add",
        payload: {
          pageId: uiPageId,
          bubble: {
            id: "teacher-b1",
            panelId: uiPanelId,
            variant: "speech",
            x: 40,
            y: 40,
            width: 140,
            height: 60,
            text: "Teacher Bubble",
            fontFamily: "Comic Relief",
            fontSize: 15,
            textAlign: "center",
            fill: "#ffffff",
            stroke: "#18181b",
            strokeWidth: 2,
            textColor: "#18181b",
            rough: false,
            seed: 1,
            zIndex: 1,
          },
        },
      });
      expect(comicStore.getState().undoCount).toBe(2);

      const compose2 = await ctrl.comic.compose({
        recipeId: "explainer-4",
        title: "AI Composed Comic",
        panels: [
          { bubbles: [{ text: "A1" }] },
          { bubbles: [{ text: "A2" }] },
          { bubbles: [{ text: "A3" }] },
          { bubbles: [{ text: "A4" }] },
        ],
      });
      expect(compose2.ok).toBe(true);
      expect(comicStore.getState().undoCount).toBe(3);

      // UI Undo pops AI compose -> restores Teacher Title + Teacher Bubble cleanly
      comicStore.getState().undo();
      expect(comicStore.getState().document.title).toBe("Teacher Title");
      expect(comicStore.getState().document.pages[0].bubbles.map((b) => b.text)).toEqual([
        "Teacher Bubble",
      ]);

      // UI Redo brings back all 4 AI bubbles intact
      comicStore.getState().redo();
      expect(comicStore.getState().document.title).toBe("AI Composed Comic");
      expect(comicStore.getState().document.pages[0].bubbles.map((b) => b.text)).toEqual([
        "A1",
        "A2",
        "A3",
        "A4",
      ]);

      // 3. Interleaved AI edit -> UI delete -> Bridge history.undo() undoes the UI delete cleanly (no index-shift no-op)
      await ctrl.bubbles.create({ panelRef: 1, text: "AI second edit" });
      const aiPage = comicStore.getState().document.pages[0];
      const firstBubbleId = aiPage.bubbles[0].id;
      comicStore.getState().execute({
        type: "bubbles.delete",
        payload: { pageId: aiPage.id, bubbleId: firstBubbleId },
      });
      expect(
        comicStore.getState().document.pages[0].bubbles.some((b) => b.id === firstBubbleId),
      ).toBe(false);

      const bridgeUndo1 = await ctrl.history.undo({ steps: 1 });
      expect(bridgeUndo1.ok).toBe(true);
      expect(bridgeUndo1.data!.undone).toBe(1);
      expect(
        comicStore.getState().document.pages[0].bubbles.some((b) => b.id === firstBubbleId),
      ).toBe(true);
      expect(
        comicStore.getState().document.pages[0].bubbles.some((b) => b.text === "AI second edit"),
      ).toBe(true);

      const bridgeUndo2 = await ctrl.history.undo({ steps: 1 });
      expect(bridgeUndo2.ok).toBe(true);
      expect(bridgeUndo2.data!.undone).toBe(1);
      expect(
        comicStore.getState().document.pages[0].bubbles.some((b) => b.text === "AI second edit"),
      ).toBe(false);

      // 4. Host setDocument(docB) clears history on BOTH store and bridge (no cross-document clobbering)
      const docB = {
        ...ctrl.getDocument(),
        id: "comic-B",
        title: "Brand New Comic B",
      };
      const changesBeforeSet = onChangeDocs.length;
      ctrl.setDocument(docB);
      expect(onChangeDocs.length).toBe(changesBeforeSet); // echo suppressed
      expect(comicStore.getState().canUndo).toBe(false);
      expect((await ctrl.history.status()).data!.canUndo).toBe(false);

      const undoAfterSet = await ctrl.history.undo();
      expect(undoAfterSet.ok).toBe(true);
      expect(undoAfterSet.data!.undone).toBe(0);
      expect(ctrl.getDocument().id).toBe("comic-B");
      expect(ctrl.getDocument().title).toBe("Brand New Comic B");

      // 5. dryRun and failed atomic batch never mutate comicStore or fire onChange
      const beforeDryVersion = comicStore.getState().documentVersion;
      const beforeDryChanges = onChangeDocs.length;
      const dryRes = await ctrl.comic.setMeta({ title: "Dry Should Not Land" }, { dryRun: true });
      expect(dryRes.ok).toBe(true);
      expect(comicStore.getState().document.title).toBe("Brand New Comic B");
      expect(comicStore.getState().documentVersion).toBe(beforeDryVersion);
      expect(onChangeDocs.length).toBe(beforeDryChanges);

      const failedBatch = await ctrl.executeBatch(
        [
          { type: "comic.setMeta", payload: { title: "Will Roll Back" } },
          { type: "panels.update", payload: { panelRef: 99, patch: { caption: "Nope" } } },
        ],
        { atomic: true },
      );
      expect(failedBatch[1].ok).toBe(false);
      expect(comicStore.getState().document.title).toBe("Brand New Comic B");
      expect(comicStore.getState().documentVersion).toBe(beforeDryVersion);
      expect(comicStore.getState().canUndo).toBe(false);
      expect(onChangeDocs.length).toBe(beforeDryChanges);

      ctrl.destroy();
    });

    it("P0 #2 & P1 #6/#7: supports comic recipe IDs, native 2-panel layouts, and layout aliases in pages.create, pages.applyRecipe, and comic.apply", async () => {
      const api = createAgenticApi({ initialLocale: "cs" });

      // pages.create with comic composition recipeId ("story-6") resolves to grid-2x3 (6 panels)
      const createFromRecipe = await api.pages.create({ recipeId: "story-6", title: "Strana 2" });
      expect(createFromRecipe.ok).toBe(true);
      expect(createFromRecipe.data!.panelIds).toHaveLength(6);

      // Native two-stack and two-side-by-side produce 2 panels (never 1)
      const twoStackRes = await api.pages.applyRecipe({
        pageRef: 1,
        recipeId: "two-stack",
        preservePanels: false,
      });
      expect(twoStackRes.ok).toBe(true);
      expect(twoStackRes.data!.panelIds).toHaveLength(2);

      const twoSideRes = await api.pages.applyRecipe({
        pageRef: 1,
        recipeId: "two-side-by-side",
        preservePanels: false,
      });
      expect(twoSideRes.ok).toBe(true);
      expect(twoSideRes.data!.panelIds).toHaveLength(2);

      // comic.apply { op: "layout" } & { op: "page" } accept catalog aliases ("six-grid", "four-grid")
      const applyRes = await api.comic.apply({
        operations: [
          { op: "layout", pageRef: 1, recipeId: "six-grid", preservePanels: false },
          { op: "page", title: "Strana 3", recipeId: "four-grid" },
        ],
      });
      expect(applyRes.ok).toBe(true);
      expect((await api.pages.get({ pageRef: 1 })).data!.panels).toHaveLength(6);
      expect((await api.pages.get({ pageRef: 3 })).data!.panels).toHaveLength(4);
    });

    it("P1 #8: uses canonical 1000x1000 square-strip dimensions so bottom-right bubbles pass comic.validate with zero outOfBounds warnings", async () => {
      const api = createAgenticApi({ initialLocale: "en" });
      const composed = await api.comic.compose({
        recipeId: "explainer-4",
        format: "square-strip",
        title: "Square Strip Test",
      });
      expect(composed.ok).toBe(true);

      const bubbleRes = await api.bubbles.create({
        panelRef: 4,
        anchor: "bottom-right",
        text: "Bottom right of 1000px page!",
      });
      expect(bubbleRes.ok).toBe(true);

      const qaRes = await api.comic.validate();
      expect(qaRes.ok).toBe(true);
      const outOfBoundsIssues = qaRes.data!.issues.filter((i) => i.code === "outOfBounds");
      expect(outOfBoundsIssues).toHaveLength(0);
    });

    it("P2 #16: comic.compose applies explicit themeId typography/borders and warns when excess panels[] are dropped", async () => {
      const api = createAgenticApi({ initialLocale: "cs" });
      const res = await api.comic.compose({
        recipeId: "explainer-4",
        title: "Chalkboard 6 panels",
        themeId: "chalkboard",
        panels: [
          { caption: "1" },
          { caption: "2" },
          { caption: "3" },
          { caption: "4" },
          { caption: "5" },
          { caption: "6" },
        ],
      });
      expect(res.ok).toBe(true);
      const doc = (await api.comic.getDocument()).data!;
      expect(doc.themeId).toBe("chalkboard");
      expect(doc.styleOptions.borderStyle).toBe("rough");
      expect(doc.styleOptions.defaultFontFamily).toBe("Patrick Hand");
      expect(doc.pages[0].backgroundColor).toBe("#1e293b");
      expect(res.data!.panelIds).toHaveLength(4);
      expect(res.warnings?.some((w) => w.path === "panels" && /2 extra panel/.test(w.message))).toBe(
        true,
      );
    });

    it("P3 #19: comic.setMeta({ locale }) invokes options.onLocaleChange", async () => {
      const observedLocales: string[] = [];
      const api = createAgenticApi({
        initialLocale: "en",
        onLocaleChange: (loc) => {
          observedLocales.push(loc);
        },
      });
      const res = await api.comic.setMeta({ locale: "pl" });
      expect(res.ok).toBe(true);
      expect(observedLocales).toEqual(["pl"]);
    });

    it("uses High Contrast (dyslexia-contrast) by default across blank docs, starters, migration, and recipes except coloring", () => {
      expect(DEFAULT_COMIC_THEME_ID).toBe("dyslexia-contrast");
      const blank = createBlankDocument();
      expect(blank.themeId).toBe("dyslexia-contrast");

      const migrated = migrateFumettoDocument({ version: 1, pages: [{}] });
      expect(migrated.ok).toBe(true);
      if (migrated.ok) {
        expect(migrated.document.themeId).toBe("dyslexia-contrast");
      }

      for (const starterId of [
        "photosynthesis",
        "velvet-revolution",
        "first-aid",
        "bees-worksheet",
        "pythagoras-math",
        "blank",
      ] as const) {
        expect(createDemoStarterDocument(starterId, "en").themeId).toBe("dyslexia-contrast");
      }
      expect(createDemoStarterDocument("coloring-fable", "en").themeId).toBe("coloring-book");

      for (const recipe of COMIC_RECIPES) {
        expect(recipe.defaultThemeId).toBe(
          recipe.id === "coloring-story-4" ? "coloring-book" : "dyslexia-contrast",
        );
      }
    });

    it("supports panel tone/effect in panels.update, comic.apply, and comic.compose, plus slanted graphic-novel layouts and all 16 bubble variants", async () => {
      const api = createAgenticApi({ initialLocale: "cs" });

      // 1. four-dynamic-slant is resolved directly as a real slanted layout (not downgraded to cinematic-16x9-4)
      const slantRecipe = getLayoutRecipe("four-dynamic-slant");
      expect(slantRecipe?.id).toBe("four-dynamic-slant");
      const composed = await api.comic.compose({
        recipeId: "four-dynamic-slant",
        title: "Dynamická akce",
        format: "a4-portrait",
        panels: [
          {
            caption: "Úvod",
            tone: "dots-light",
            toneOpacity: 0.25,
            effect: "vignette",
            effectOpacity: 0.4,
            bubbles: [{ text: "Rychle!", variant: "burst" }],
          },
          {
            caption: "Střet",
            tone: "hatch-diag",
            toneOpacity: 0.35,
            effect: "speed-lines",
            effectOpacity: 0.65,
            bubbles: [{ text: "PRÁSK!", variant: "focus-lines" }],
          },
          {
            tone: "gradient-dots",
            toneOpacity: 0.5,
            effect: "motion-h",
            effectOpacity: 0.55,
            bubbles: [{ text: "Poznámka", variant: "sticky-note" }],
          },
          {
            tone: "dots-dense",
            toneOpacity: 0.2,
            effect: "sparkle",
            effectOpacity: 0.7,
            bubbles: [{ text: "Vítězství", variant: "ribbon" }],
          },
        ],
      });
      expect(composed.ok).toBe(true);

      const docAfterCompose = (await api.comic.getDocument()).data!;
      expect(docAfterCompose.pages[0].layoutId).toBe("four-dynamic-slant");
      expect(docAfterCompose.pages[0].frameTree.kind).toBe("split");
      if (docAfterCompose.pages[0].frameTree.kind === "split") {
        expect(docAfterCompose.pages[0].frameTree.slant).toBe(0.05);
      }

      const [p1Id, p2Id, p3Id, p4Id] = composed.data!.panelIds;
      expect(docAfterCompose.pages[0].panels[p1Id].tone).toBe("dots-light");
      expect(docAfterCompose.pages[0].panels[p1Id].toneOpacity).toBe(0.25);
      expect(docAfterCompose.pages[0].panels[p1Id].effect).toBe("vignette");
      expect(docAfterCompose.pages[0].panels[p1Id].effectOpacity).toBe(0.4);
      expect(docAfterCompose.pages[0].panels[p2Id].tone).toBe("hatch-diag");
      expect(docAfterCompose.pages[0].panels[p2Id].effect).toBe("speed-lines");
      expect(docAfterCompose.pages[0].panels[p3Id].tone).toBe("gradient-dots");
      expect(docAfterCompose.pages[0].panels[p4Id].effect).toBe("sparkle");

      // 2. panels.update validates and applies tone/effect & rejects out-of-range opacities
      const updateOk = await api.panels.update({
        panelRef: 1,
        patch: {
          tone: "hatch-cross",
          toneOpacity: 0.6,
          effect: "speed-lines",
          effectOpacity: 0.85,
        },
      });
      expect(updateOk.ok).toBe(true);

      const p1Summary = (await api.panels.get({ panelRef: 1 })).data!;
      expect(p1Summary.tone).toBe("hatch-cross");
      expect(p1Summary.toneOpacity).toBe(0.6);
      expect(p1Summary.effect).toBe("speed-lines");
      expect(p1Summary.effectOpacity).toBe(0.85);

      const badToneOpacity = await api.panels.update({
        panelRef: 1,
        patch: { toneOpacity: 0.95 },
      });
      expect(badToneOpacity.ok).toBe(false);
      expect(badToneOpacity.errors?.[0]?.code).toBe("INVALID_PAYLOAD");

      const badEffectOpacity = await api.panels.update({
        panelRef: 1,
        patch: { effectOpacity: 0.02 },
      });
      expect(badEffectOpacity.ok).toBe(false);
      expect(badEffectOpacity.errors?.[0]?.code).toBe("INVALID_PAYLOAD");

      // 3. comic.apply panelPatch updates tone/effect cleanly
      const applyRes = await api.comic.apply({
        operations: [
          {
            op: "panelPatch",
            panelRef: 2,
            patch: {
              tone: "none",
              toneOpacity: 0.1,
              effect: "vignette",
              effectOpacity: 0.5,
            },
          },
        ],
      });
      expect(applyRes.ok).toBe(true);
      const docAfterApply = (await api.comic.getDocument()).data!;
      expect(docAfterApply.pages[0].panels[p2Id].tone).toBe("none");
      expect(docAfterApply.pages[0].panels[p2Id].effect).toBe("vignette");
      expect(docAfterApply.pages[0].panels[p2Id].effectOpacity).toBe(0.5);

      // 4. All 16 canonical BubbleVariant values validate in bubbles.create
      const allVariants = [
        "speech",
        "thought",
        "shout",
        "whisper",
        "caption",
        "narration",
        "sfx",
        "blank-fill",
        "round-rect",
        "radio",
        "wavy",
        "burst",
        "double-border",
        "ribbon",
        "sticky-note",
        "focus-lines",
      ] as const;

      for (const variant of allVariants) {
        const res = await api.bubbles.create(
          { panelRef: 1, variant, text: `Variant ${variant}` },
          { dryRun: true },
        );
        expect(res.ok).toBe(true);
      }
    });
  });
});
