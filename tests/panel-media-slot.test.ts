import { afterEach, describe, expect, it } from "@rstest/core";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PanelMediaSlot } from "@/components/Canvas/PanelMediaSlot";
import panelMediaSlotStyles from "@/components/Canvas/PanelMediaSlot.module.scss";
import { PanelView } from "@/components/Canvas/PanelView";
import { exportPageSvg, renderPageToCanvas } from "@/export/exportImage";
import { getLL } from "@/i18n/getLL";
import { createBlankDocument } from "@/model/presets";
import {
  deserializeDocument,
  migrateFumettoDocument,
  serializeDocument,
  validateDocument,
} from "@/model/serialization";
import { executeComicCommand } from "@/store/commands";
import type {
  ComicPanel,
  FumettoLocale,
  ResolvedPanelGeometry,
} from "@/types/comic";

const SAMPLE_GEOMETRY: ResolvedPanelGeometry = {
  panelId: "panel-1",
  leafId: "leaf-1",
  polygon: [
    { x: 20, y: 20 },
    { x: 320, y: 20 },
    { x: 320, y: 260 },
    { x: 20, y: 260 },
  ],
  bounds: { x: 20, y: 20, width: 300, height: 240 },
  readingOrder: 0,
};

function makePanel(overrides?: Partial<ComicPanel>): ComicPanel {
  return {
    id: "panel-1",
    imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
    ...overrides,
  };
}

describe("PanelMediaSlot component", () => {
  it("renders Fika-parity pending shimmer skeleton with accessible status attributes and zero icon/emblem/visible text", () => {
    const html = renderToStaticMarkup(
      React.createElement(PanelMediaSlot, {
        status: "pending",
        label: "Generating illustration…",
      }),
    );

    expect(html).toContain('data-fumetto-panel-media-status="pending"');
    expect(html).toContain('data-fumetto-ui-chrome="true"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-label="Generating illustration…"');
    expect(html).toContain(panelMediaSlotStyles.skeleton);
    expect(html).not.toContain(panelMediaSlotStyles.static);
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("emblem");
    expect(html).not.toContain("<span");
    expect(html).toMatch(/>\s*<\/div>$/);
  });

  it("renders Fika-parity loading shimmer skeleton with zero icon/emblem/visible text", () => {
    const html = renderToStaticMarkup(
      React.createElement(PanelMediaSlot, {
        status: "loading",
        label: "Loading image…",
      }),
    );

    expect(html).toContain('data-fumetto-panel-media-status="loading"');
    expect(html).toContain('data-fumetto-ui-chrome="true"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-label="Loading image…"');
    expect(html).toContain(panelMediaSlotStyles.skeleton);
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("emblem");
    expect(html).not.toContain("<span");
    expect(html).toMatch(/>\s*<\/div>$/);
  });

  it("renders error state with error styling, caption, hint, role=img, and no svg icon", () => {
    const html = renderToStaticMarkup(
      React.createElement(PanelMediaSlot, {
        status: "error",
        label: "Could not load image",
        hint: "Retry generation",
      }),
    );

    expect(html).toContain('data-fumetto-panel-media-status="error"');
    expect(html).toContain('data-fumetto-ui-chrome="true"');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Could not load image"');
    expect(html).toContain(panelMediaSlotStyles.error);
    expect(html).not.toContain(panelMediaSlotStyles.skeleton);
    expect(html).not.toContain("aria-busy");
    expect(html).not.toContain("aria-live");
    expect(html).toContain(">Could not load image</span>");
    expect(html).toContain(">Retry generation</span>");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("emblem");
  });

  it("applies the static class with zero animation when staticSurface is true", () => {
    const shimmerHtml = renderToStaticMarkup(
      React.createElement(PanelMediaSlot, {
        status: "pending",
        label: "Generating",
      }),
    );
    const staticHtml = renderToStaticMarkup(
      React.createElement(PanelMediaSlot, {
        status: "pending",
        label: "Generating",
        staticSurface: true,
      }),
    );

    expect(shimmerHtml).toContain(panelMediaSlotStyles.skeleton);
    expect(shimmerHtml).not.toContain(panelMediaSlotStyles.static);
    expect(staticHtml).toContain(panelMediaSlotStyles.skeleton);
    expect(staticHtml).toContain(panelMediaSlotStyles.static);
    expect(staticHtml).not.toContain("<svg");
    expect(staticHtml).not.toContain("<span");
  });
});

describe("PanelView mediaState & loading integration", () => {
  const doc = createBlankDocument({ title: "Media Slot Test" });

  it("renders PanelMediaSlot and suppresses empty drop/upload chrome when panel.mediaState is set", () => {
    const panel = makePanel({
      caption: "Narrator caption stays on top",
      mediaState: { status: "pending" },
    });

    const html = renderToStaticMarkup(
      React.createElement(PanelView, {
        geometry: SAMPLE_GEOMETRY,
        panel,
        styleOptions: doc.styleOptions,
        themeId: doc.themeId,
        locale: "en",
      }),
    );

    expect(html).toContain('data-fumetto-panel-media-status="pending"');
    expect(html).toContain('aria-label="Generating illustration…"');
    expect(html).not.toContain(">Generating illustration…</span>");
    expect(html).toContain("Narrator caption stays on top");
    expect(html).not.toContain("Drop an image here");
    expect(html).not.toContain("data-fumetto-panel-upload");
    // Caption strip appears after PanelMediaSlot in DOM order so it sits on top
    expect(html.indexOf('data-fumetto-panel-media-status="pending"')).toBeLessThan(
      html.indexOf("Narrator caption stays on top"),
    );
  });

  it("uses localized fallback labels across en, cs, sk, pl and respects custom label overrides", () => {
    const expectations: Record<
      FumettoLocale,
      { pending: string; loading: string; error: string }
    > = {
      en: {
        pending: "Generating illustration…",
        loading: "Loading image…",
        error: "Could not load image",
      },
      cs: {
        pending: "Vytváříme ilustraci…",
        loading: "Načítáme obrázek…",
        error: "Obrázek se nepodařilo načíst",
      },
      sk: {
        pending: "Vytvárame ilustráciu…",
        loading: "Načítame obrázok…",
        error: "Obrázok sa nepodarilo načítať",
      },
      pl: {
        pending: "Tworzymy ilustrację…",
        loading: "Ładujemy obraz…",
        error: "Nie udało się załadować obrazu",
      },
    };

    for (const locale of ["en", "cs", "sk", "pl"] as const) {
      const LL = getLL(locale);
      expect(LL.stage.imagePending()).toBe(expectations[locale].pending);
      expect(LL.stage.imageLoading()).toBe(expectations[locale].loading);
      expect(LL.stage.imageError()).toBe(expectations[locale].error);

      const pendingHtml = renderToStaticMarkup(
        React.createElement(PanelView, {
          geometry: SAMPLE_GEOMETRY,
          panel: makePanel({ mediaState: { status: "pending" } }),
          styleOptions: doc.styleOptions,
          themeId: doc.themeId,
          locale,
        }),
      );
      expect(pendingHtml).toContain(`aria-label="${expectations[locale].pending}"`);
      expect(pendingHtml).not.toContain(`>${expectations[locale].pending}</span>`);

      const errorHtml = renderToStaticMarkup(
        React.createElement(PanelView, {
          geometry: SAMPLE_GEOMETRY,
          panel: makePanel({
            mediaState: { status: "error", hint: "Try again" },
          }),
          styleOptions: doc.styleOptions,
          themeId: doc.themeId,
          locale,
        }),
      );
      expect(errorHtml).toContain(`>${expectations[locale].error}</span>`);
      expect(errorHtml).toContain(">Try again</span>");
    }

    const customHtml = renderToStaticMarkup(
      React.createElement(PanelView, {
        geometry: SAMPLE_GEOMETRY,
        panel: makePanel({
          mediaState: { status: "pending", label: "Drawing frame 1…" },
        }),
        styleOptions: doc.styleOptions,
        themeId: doc.themeId,
        locale: "en",
      }),
    );
    expect(customHtml).toContain('aria-label="Drawing frame 1…"');
    expect(customHtml).not.toContain("Generating illustration…");
  });

  it("shows empty drop/upload affordance when panel has neither imageUrl nor mediaState", () => {
    const html = renderToStaticMarkup(
      React.createElement(PanelView, {
        geometry: SAMPLE_GEOMETRY,
        panel: makePanel(),
        styleOptions: doc.styleOptions,
        themeId: doc.themeId,
        locale: "en",
      }),
    );

    expect(html).toContain("Drop an image here");
    expect(html).toContain('data-fumetto-panel-upload="panel-1"');
    expect(html).not.toContain("data-fumetto-panel-media-status");
  });

  it("uses PanelMediaSlot loading state when imageUrl is not yet decoded", () => {
    const html = renderToStaticMarkup(
      React.createElement(PanelView, {
        geometry: SAMPLE_GEOMETRY,
        panel: makePanel({
          imageUrl: "https://example.invalid/uncached-comic-frame.png",
        }),
        styleOptions: doc.styleOptions,
        themeId: doc.themeId,
        locale: "cs",
      }),
    );

    expect(html).toContain('data-fumetto-panel-media-status="loading"');
    expect(html).toContain('aria-label="Načítáme obrázek…"');
    expect(html).not.toContain(">Načítáme obrázek…</span>");
    expect(html).not.toContain("data-ink-skeleton");
  });
});

describe("ComicPanel.mediaState serialization and commands", () => {
  it("round-trips mediaState through serializeDocument / deserializeDocument and rejects invalid statuses", () => {
    const doc = createBlankDocument({
      title: "Serialization Test",
      layoutId: "four-grid",
    });
    const panelIds = Object.keys(doc.pages[0].panels);
    doc.pages[0].panels[panelIds[0]].mediaState = {
      status: "pending",
      label: "Generating illustration…",
    };
    doc.pages[0].panels[panelIds[1]].mediaState = {
      status: "error",
      label: "Failed",
      hint: "Timeout",
    };

    const json = serializeDocument(doc);
    const parsed = deserializeDocument(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.document.pages[0].panels[panelIds[0]].mediaState).toEqual({
        status: "pending",
        label: "Generating illustration…",
      });
      expect(parsed.document.pages[0].panels[panelIds[1]].mediaState).toEqual({
        status: "error",
        label: "Failed",
        hint: "Timeout",
      });
    }

    const broken = structuredClone(doc) as unknown as {
      pages: Array<{ panels: Record<string, { mediaState?: unknown }> }>;
    };
    broken.pages[0].panels[panelIds[0]].mediaState = { status: "bogus" };
    expect(validateDocument(broken).ok).toBe(false);

    // migrateFumettoDocument preserves valid mediaState and drops invalid mediaState
    const migrated = migrateFumettoDocument(broken);
    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.document.pages[0].panels[panelIds[0]].mediaState).toBeUndefined();
      expect(migrated.document.pages[0].panels[panelIds[1]].mediaState).toEqual({
        status: "error",
        label: "Failed",
        hint: "Timeout",
      });
    }
  });

  it("updates mediaState via panels.update and clears it via panels.setImage", () => {
    const doc = createBlankDocument({ title: "Command Test" });
    const pageId = doc.pages[0].id;
    const panelId = Object.keys(doc.pages[0].panels)[0];

    const updated = executeComicCommand(doc, {
      type: "panels.update",
      payload: {
        pageId,
        panelId,
        patch: {
          mediaState: { status: "pending", label: "Generating…" },
        },
      },
    });
    expect(updated.document.pages[0].panels[panelId].mediaState).toEqual({
      status: "pending",
      label: "Generating…",
    });

    const withImage = executeComicCommand(updated.document, {
      type: "panels.setImage",
      payload: {
        pageId,
        panelId,
        imageUrl: "data:image/png;base64,iVBORw0KGgo=",
      },
    });
    expect(withImage.document.pages[0].panels[panelId].imageUrl).toBe(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(withImage.document.pages[0].panels[panelId].mediaState).toBeUndefined();
  });
});

describe("renderPageToCanvas panel media skeleton thumbnails", () => {
  const prevDocument = globalThis.document;
  const prevPath2D = globalThis.Path2D;

  afterEach(() => {
    (globalThis as unknown as Record<string, unknown>).document = prevDocument;
    (globalThis as unknown as Record<string, unknown>).Path2D = prevPath2D;
  });

  function installMockCanvasDom() {
    const fills: Array<{ op: string; fillStyle: string }> = [];
    const strokes: Array<{ op: string; strokeStyle: string }> = [];

    class MockPath2D {
      readonly d: string;
      constructor(d = "") {
        this.d = d;
      }
    }

    const createContext = () => {
      let currentFill = "#000000";
      let currentStroke = "#000000";
      return {
        get fillStyle() {
          return currentFill;
        },
        set fillStyle(val: string) {
          currentFill = val;
        },
        get strokeStyle() {
          return currentStroke;
        },
        set strokeStyle(val: string) {
          currentStroke = val;
        },
        lineWidth: 1,
        lineJoin: "miter",
        lineCap: "butt",
        font: "",
        textAlign: "left",
        textBaseline: "alphabetic",
        filter: "none",
        globalAlpha: 1,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        save() {},
        restore() {},
        scale() {},
        translate() {},
        rotate() {},
        setTransform() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        arc() {},
        ellipse() {},
        rect() {},
        clip() {},
        setLineDash() {},
        fillRect() {
          fills.push({ op: "fillRect", fillStyle: currentFill });
        },
        strokeRect() {
          strokes.push({ op: "strokeRect", strokeStyle: currentStroke });
        },
        fill() {
          fills.push({ op: "fill", fillStyle: currentFill });
        },
        stroke() {
          strokes.push({ op: "stroke", strokeStyle: currentStroke });
        },
        fillText() {},
        strokeText() {},
        measureText(text: string) {
          return { width: text.length * 7 };
        },
        drawImage() {},
      };
    };

    const mockDoc = {
      fonts: {
        load: async () => [],
        ready: Promise.resolve(),
      },
      createElement(tag: string) {
        if (tag === "canvas") {
          const ctx = createContext();
          return {
            width: 0,
            height: 0,
            getContext: () => ctx,
          };
        }
        return {};
      },
    };

    (globalThis as unknown as Record<string, unknown>).Path2D = MockPath2D;
    (globalThis as unknown as Record<string, unknown>).document = mockDoc;

    return { fills, strokes };
  }

  it("paints pure Fika-parity slate & rose skeletons with zero white emblem squares for pending/error panels", async () => {
    const { fills, strokes } = installMockCanvasDom();
    const doc = createBlankDocument({
      title: "Thumbnail Skeleton Test",
      layoutId: "four-grid",
    });
    const page = doc.pages[0];
    const panelIds = Object.keys(page.panels);
    page.panels[panelIds[0]].mediaState = { status: "pending" };
    page.panels[panelIds[1]].mediaState = { status: "error" };

    await renderPageToCanvas(page, doc, {
      scale: 0.3,
      preferThumbnails: true,
      preferSnapdom: false,
    });

    // Pending panel pure Fika skeleton fill
    expect(
      fills.some(
        (entry) =>
          entry.op === "fillRect" &&
          entry.fillStyle === "rgba(30, 41, 59, 0.09)",
      ),
    ).toBe(true);
    // Error panel rose skeleton fill + 1px stroke
    expect(
      fills.some(
        (entry) =>
          entry.op === "fillRect" &&
          entry.fillStyle === "rgba(225, 29, 72, 0.08)",
      ),
    ).toBe(true);
    expect(
      strokes.some(
        (entry) =>
          entry.op === "strokeRect" &&
          entry.strokeStyle === "rgba(225, 29, 72, 0.24)",
      ),
    ).toBe(true);
    // ZERO white emblem squares and ZERO legacy slate-148 fills/strokes
    expect(
      fills.some((entry) => entry.fillStyle === "rgba(255, 255, 255, 0.65)"),
    ).toBe(false);
    expect(
      fills.some((entry) => entry.fillStyle === "rgba(148, 163, 184, 0.16)"),
    ).toBe(false);
    expect(
      strokes.some(
        (entry) => entry.strokeStyle === "rgba(148, 163, 184, 0.28)",
      ),
    ).toBe(false);
  });

  it("omits media skeletons when showPlaceholders is false", async () => {
    const { fills } = installMockCanvasDom();
    const doc = createBlankDocument({ title: "Clean Export Test" });
    const page = doc.pages[0];
    const panelId = Object.keys(page.panels)[0];
    page.panels[panelId].mediaState = { status: "pending" };

    await renderPageToCanvas(page, doc, {
      scale: 0.3,
      preferThumbnails: true,
      preferSnapdom: false,
      showPlaceholders: false,
    });

    expect(
      fills.some((entry) => entry.fillStyle === "rgba(30, 41, 59, 0.09)"),
    ).toBe(false);
    expect(
      fills.some((entry) => entry.fillStyle === "rgba(255, 255, 255, 0.65)"),
    ).toBe(false);
  });

  it("emits Fika-parity skeleton rects in SVG exports when showPlaceholders is enabled", async () => {
    const doc = createBlankDocument({
      title: "SVG Skeleton Test",
      layoutId: "four-grid",
    });
    const page = doc.pages[0];
    const panelIds = Object.keys(page.panels);
    page.panels[panelIds[0]].mediaState = { status: "pending" };
    page.panels[panelIds[1]].mediaState = { status: "error" };

    const { svg } = await exportPageSvg(page, doc, { embedImages: false });

    expect(svg).toContain(
      `data-panel-media-skeleton="${panelIds[0]}" data-media-status="pending"`,
    );
    expect(svg).toContain('fill="rgba(30, 41, 59, 0.09)"');
    expect(svg).toContain(
      `data-panel-media-skeleton="${panelIds[1]}" data-media-status="error"`,
    );
    expect(svg).toContain(
      'fill="rgba(225, 29, 72, 0.08)" stroke="rgba(225, 29, 72, 0.24)" stroke-width="1"',
    );

    const hidden = await exportPageSvg(page, doc, {
      embedImages: false,
      showPlaceholders: false,
    });
    expect(hidden.svg).not.toContain("data-panel-media-skeleton");
  });
});
