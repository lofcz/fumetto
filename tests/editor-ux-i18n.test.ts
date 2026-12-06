import { describe, expect, it } from "@rstest/core";
import type { EducationalStickerKind } from "@/components/Canvas/StickerLayer";
import {
  applyTopBarLocaleChange,
  computeFitZoom,
  getResponsiveSidebarDefaults,
  getStickerLabel,
  LEFT_OVERLAY_BREAKPOINT_PX,
  RIGHT_OVERLAY_BREAKPOINT_PX,
  STAGE_FIT_PADDING_PX,
  STICKER_I18N_KEY,
} from "@/components/Editor/editorHelpers";
import {
  createDemoStarterDocument,
  getDemoStarterMeta,
} from "@/demo/demoStarters";
import cs from "@/i18n/cs";
import en from "@/i18n/en";
import { getLL } from "@/i18n/getLL";
import { loadAllLocales } from "@/i18n/i18n-util.sync";
import pl from "@/i18n/pl";
import sk from "@/i18n/sk";
import { getPageFormat } from "@/model/pageFormats";
import { createComicStore } from "@/store/comicStore";
import { createUiStore, MIN_ZOOM } from "@/store/uiStore";
import type { FumettoLocale } from "@/types/comic";

loadAllLocales();

function collectTranslationStrings(obj: unknown, out: string[] = []): string[] {
  if (typeof obj === "string") {
    out.push(obj);
    return out;
  }
  if (obj && typeof obj === "object") {
    for (const value of Object.values(obj as Record<string, unknown>)) {
      collectTranslationStrings(value, out);
    }
  }
  return out;
}

describe("P1 #3: fit-to-view zoom calculation", () => {
  it("fits an A4 Portrait sheet cleanly inside a 1440x900 desktop stage without vertical clipping", () => {
    const a4 = getPageFormat("a4-portrait");
    const zoom = computeFitZoom(956, 784, a4.width, a4.height);

    expect(zoom).toBeLessThan(1);
    expect(zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
    expect(a4.height * zoom).toBeLessThanOrEqual(784 - STAGE_FIT_PADDING_PX);
    expect(a4.width * zoom).toBeLessThanOrEqual(956 - STAGE_FIT_PADDING_PX);
  });

  it("fits an A4 Portrait sheet inside a 768x1024 narrow stage without clipping", () => {
    const a4 = getPageFormat("a4-portrait");
    const zoom = computeFitZoom(752, 872, a4.width, a4.height);

    expect(zoom).toBeLessThan(1);
    expect(a4.height * zoom).toBeLessThanOrEqual(872 - STAGE_FIT_PADDING_PX);
    expect(a4.width * zoom).toBeLessThanOrEqual(752 - STAGE_FIT_PADDING_PX);
  });

  it("fits a 16:9 widescreen classroom sheet horizontally inside a desktop stage", () => {
    const wide = getPageFormat("classroom-16x9");
    const zoom = computeFitZoom(956, 784, wide.width, wide.height);

    expect(zoom).toBeLessThan(1);
    expect(wide.width * zoom).toBeLessThanOrEqual(956 - STAGE_FIT_PADDING_PX);
    expect(wide.height * zoom).toBeLessThanOrEqual(784 - STAGE_FIT_PADDING_PX);
  });

  it("caps fit zoom at 100%, clamps tiny viewports at MIN_ZOOM, and guards invalid sizes", () => {
    expect(computeFitZoom(2400, 2000, 794, 1123)).toBe(1);
    expect(computeFitZoom(120, 120, 794, 1123)).toBe(MIN_ZOOM);
    expect(computeFitZoom(0, 0, 794, 1123)).toBe(1);
    expect(computeFitZoom(Number.NaN, 800, 794, 1123)).toBe(1);
  });
});

describe("P1 #4: narrow-viewport overlay sidebar defaults", () => {
  it("keeps both sidebars open on desktop viewports", () => {
    expect(getResponsiveSidebarDefaults(1440)).toEqual({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
    });
    expect(getResponsiveSidebarDefaults(RIGHT_OVERLAY_BREAKPOINT_PX + 1)).toEqual({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
    });
  });

  it("collapses only the floating right inspector on medium/tablet widths", () => {
    expect(getResponsiveSidebarDefaults(RIGHT_OVERLAY_BREAKPOINT_PX)).toEqual({
      leftSidebarOpen: true,
      rightSidebarOpen: false,
    });
    expect(getResponsiveSidebarDefaults(1024)).toEqual({
      leftSidebarOpen: true,
      rightSidebarOpen: false,
    });
    expect(getResponsiveSidebarDefaults(LEFT_OVERLAY_BREAKPOINT_PX + 1)).toEqual({
      leftSidebarOpen: true,
      rightSidebarOpen: false,
    });
  });

  it("collapses both floating overlay sidebars at narrow 768x1024 widths", () => {
    expect(getResponsiveSidebarDefaults(LEFT_OVERLAY_BREAKPOINT_PX)).toEqual({
      leftSidebarOpen: false,
      rightSidebarOpen: false,
    });
    expect(getResponsiveSidebarDefaults(768)).toEqual({
      leftSidebarOpen: false,
      rightSidebarOpen: false,
    });
  });
});

describe("P1 #6: TopBar locale switch re-localizes unmodified starter comics", () => {
  it("notifies host before mutating document metadata so unmodified starters switch cleanly across repeated locale changes", () => {
    const initialDoc = createDemoStarterDocument("photosynthesis", "pl");
    const comicStore = createComicStore(initialDoc);
    const uiStore = createUiStore({ locale: "pl" });
    let starterVersion = comicStore.getState().documentVersion;

    const hostOnLocaleChange = (nextLocale: FumettoLocale) => {
      if (comicStore.getState().documentVersion === starterVersion) {
        const localized = createDemoStarterDocument("photosynthesis", nextLocale);
        comicStore.getState().resetDocument(localized);
        starterVersion = comicStore.getState().documentVersion;
      }
    };

    let dispatchedCommands = 0;
    const dispatchCommand = (
      cmd: Parameters<ReturnType<typeof comicStore.getState>["execute"]>[0],
    ) => {
      dispatchedCommands += 1;
      return comicStore.getState().execute(cmd);
    };

    applyTopBarLocaleChange({
      nextLocale: "cs",
      readOnly: false,
      comicStore,
      setStoreLocale: uiStore.getState().setLocale,
      onLocaleChange: hostOnLocaleChange,
      dispatchCommand,
    });

    expect(uiStore.getState().locale).toBe("cs");
    expect(comicStore.getState().document.locale).toBe("cs");
    expect(comicStore.getState().document.title).toContain("Fotosyntéza");
    expect(dispatchedCommands).toBe(0);
    expect(comicStore.getState().documentVersion).toBe(starterVersion);

    // Switching a second time via TopBar must still re-localize the unmodified starter
    applyTopBarLocaleChange({
      nextLocale: "sk",
      readOnly: false,
      comicStore,
      setStoreLocale: uiStore.getState().setLocale,
      onLocaleChange: hostOnLocaleChange,
      dispatchCommand,
    });

    expect(uiStore.getState().locale).toBe("sk");
    expect(comicStore.getState().document.locale).toBe("sk");
    expect(comicStore.getState().document.title).toContain("Slnečná kuchyňa");
    expect(dispatchedCommands).toBe(0);
  });

  it("updates document locale metadata without overwriting a user-edited comic", () => {
    const initialDoc = createDemoStarterDocument("photosynthesis", "en");
    const comicStore = createComicStore(initialDoc);
    const uiStore = createUiStore({ locale: "en" });
    const starterVersion = comicStore.getState().documentVersion;

    // Simulate a user edit that advances documentVersion
    comicStore.getState().execute({
      type: "comic.setTitle",
      payload: { title: "My Custom Lesson Comic" },
      meta: { source: "ui", commit: true },
    });

    const hostOnLocaleChange = (nextLocale: FumettoLocale) => {
      if (comicStore.getState().documentVersion === starterVersion) {
        const localized = createDemoStarterDocument("photosynthesis", nextLocale);
        comicStore.getState().resetDocument(localized);
      }
    };

    applyTopBarLocaleChange({
      nextLocale: "cs",
      readOnly: false,
      comicStore,
      setStoreLocale: uiStore.getState().setLocale,
      onLocaleChange: hostOnLocaleChange,
      dispatchCommand: (cmd) => comicStore.getState().execute(cmd),
    });

    expect(comicStore.getState().document.title).toBe("My Custom Lesson Comic");
    expect(comicStore.getState().document.locale).toBe("cs");
    expect(uiStore.getState().locale).toBe("cs");
  });
});

describe("P2 & P3: 4-locale i18n, plurals, terminology, and DemoGallery parity", () => {
  const locales: readonly FumettoLocale[] = ["en", "cs", "sk", "pl"];

  it("P2 #7: knife hints accurately describe click-to-split, Shift direction, and Alt angle in all 4 locales", () => {
    for (const locale of locales) {
      const LL = getLL(locale);
      const hint = LL.stage.knifeHint();
      const modHint = LL.stage.knifeShiftHint();

      expect(hint).not.toMatch(/Drag|Táhněte|Potiahnite|Przeciągnij/i);
      expect(modHint).toContain("Shift");
      expect(modHint).toContain("Alt");
    }
  });

  it("P2 #8: panel count pluralization handles 4 panels accurately across all 4 locales", () => {
    expect(getLL("en").pages.panelsCount({ count: 4 })).toBe("4 panels");
    expect(getLL("cs").pages.panelsCount({ count: 4 })).toBe("4 panely");
    expect(getLL("sk").pages.panelsCount({ count: 4 })).toBe("4 panely");
    expect(getLL("pl").pages.panelsCount({ count: 4 })).toBe("4 kadry");

    expect(getLL("cs").pages.panelsCount({ count: 6 })).toBe("6 panelů");
    expect(getLL("sk").pages.panelsCount({ count: 6 })).toBe("6 panelov");
    expect(getLL("pl").pages.panelsCount({ count: 6 })).toBe("6 kadrów");
  });

  it("P2 #9: DemoGallery First Aid metadata matches actual classroom-16x9 format in all 4 locales", () => {
    for (const locale of locales) {
      const doc = createDemoStarterDocument("first-aid", locale);
      const meta = getDemoStarterMeta("first-aid", locale);

      expect(doc.format).toBe("classroom-16x9");
      expect(meta.formatLabel).toContain("16:9");
      expect(meta.formatLabel).not.toContain("A4");
    }
  });

  it("P2 #10: all sticker labels and previously hardcoded UI labels are localized in cs/sk/pl", () => {
    for (const locale of ["cs", "sk", "pl"] as const) {
      const LL = getLL(locale);

      const stickerKinds = Object.keys(STICKER_I18N_KEY) as EducationalStickerKind[];
      expect(stickerKinds).toHaveLength(12);
      for (const kind of stickerKinds) {
        const label = getStickerLabel(kind, LL);
        expect(label.length).toBeGreaterThan(0);
        expect(label).not.toContain("-");
        expect(label.toLowerCase()).not.toBe(kind);
      }

      expect(LL.pages.reorderPage({ page: "Stránka 1" })).not.toContain("Reorder");
      expect(LL.characters.aliasesPlaceholder()).not.toContain("e.g.");
      expect(LL.inspector.imageUrl()).not.toBe("Image URL");
      expect(LL.inspector.splitVertical()).not.toBe("V-Split");
      expect(LL.inspector.splitHorizontal()).not.toBe("H-Split");
      expect(LL.inspector.alignLeft()).not.toBe("left");
      expect(LL.inspector.alignCenter()).not.toBe("center");
      expect(LL.inspector.alignRight()).not.toBe("right");
    }
  });

  it("P3 #11 & #12: enforces Slovak Omaľovanka spelling, consistent wordless terminology, and US English across all dictionaries", () => {
    const enStrings = collectTranslationStrings(en);
    const csStrings = collectTranslationStrings(cs);
    const skStrings = collectTranslationStrings(sk);
    const plStrings = collectTranslationStrings(pl);

    expect(enStrings.length).toBe(csStrings.length);
    expect(enStrings.length).toBe(skStrings.length);
    expect(enStrings.length).toBe(plStrings.length);

    for (const s of enStrings) {
      expect(s).not.toMatch(/\bcolour/i);
    }
    for (const s of csStrings) {
      expect(s).not.toMatch(/tichý komiks/i);
      expect(s).not.toMatch(/\bstudent/i);
    }
    for (const s of skStrings) {
      expect(s).not.toMatch(/omaľovánk/i);
      expect(s).not.toMatch(/tichý komiks/i);
      expect(s).not.toMatch(/\bštudent/i);
    }

    const skLL = getLL("sk");
    expect(skLL.topBar.coloringMode()).toBe("Omaľovanka");
    expect(skLL.export.coloringOverride()).toBe("Exportovať ako omaľovanku");
    expect(skLL.topBar.wordlessMode()).toBe("Nemý komiks");

    const csLL = getLL("cs");
    expect(csLL.topBar.wordlessMode()).toBe("Němý komiks");

    const plMeta = getDemoStarterMeta("first-aid", "pl");
    expect(plMeta.workflowLabel).toBe("Komiks bez słów");
    expect(plMeta.description).toContain("komiks bez słów");
  });
});
