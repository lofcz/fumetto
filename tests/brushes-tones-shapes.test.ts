import { describe, expect, it } from "@rstest/core";
import {
  createStickerDefaults,
  EDUCATIONAL_STICKERS,
  normalizeStickerKind,
} from "@/components/Canvas/StickerLayer";
import { getStickerLabel } from "@/components/Editor/editorHelpers";
import { exportPageSvg } from "@/export/exportImage";
import { getLL } from "@/i18n/getLL";
import { loadAllLocales } from "@/i18n/i18n-util.sync";
import { createBlankDocument } from "@/model/presets";
import {
  cloneDocument,
  deserializeDocument,
  migrateFumettoDocument,
  serializeDocument,
} from "@/model/serialization";
import { createComicStore } from "@/store/comicStore";
import type {
  InkBrushKind,
  InkStroke,
  PanelEffectKind,
  PanelToneKind,
} from "@/types/comic";
import {
  buildInkStrokeRenderSpec,
  buildInkStrokeSvgMarkup,
  hitTestInkStroke,
} from "@/utils/inkBrushes";
import {
  buildPanelEffectSvgExport,
  buildPanelToneSvgExport,
} from "@/utils/panelEffects";
import {
  computeImageTextLayout,
  drawExtendedStickerOnCanvas,
  GEOMETRIC_SHAPE_KINDS,
  getDefaultImageTextLabel,
  IMAGE_TEXT_KINDS,
  IMAGE_TEXT_PRESET_SPECS,
  isImageTextKind,
} from "@/utils/stickerArtwork";

loadAllLocales();

describe("Rich Comic Pen & Brush System", () => {
  const samplePoints: Array<[number, number, number?]> = [
    [40, 60, 0.4],
    [70, 68, 0.6],
    [110, 74, 0.8],
    [160, 62, 0.5],
  ];

  it("produces distinct render specs for g-pen, marker, highlighter, and crayon", () => {
    const brushes: InkBrushKind[] = ["g-pen", "marker", "highlighter", "crayon"];
    const specs = Object.fromEntries(
      brushes.map((brush) => [
        brush,
        buildInkStrokeRenderSpec({
          id: `stroke-${brush}`,
          points: samplePoints,
          color: "#18181b",
          size: 6,
          opacity: 1,
          brush,
        }),
      ]),
    );

    expect(specs["g-pen"]?.d.length).toBeGreaterThan(20);
    expect(specs.marker?.d).not.toBe(specs["g-pen"]?.d);
    expect(specs.highlighter?.mixBlendMode).toBe("multiply");
    expect(specs.highlighter?.fillOpacity).toBeCloseTo(0.35, 2);
    expect(specs.crayon?.crayonEdge).toBeDefined();
    expect(specs.crayon?.crayonEdge?.dashArray.length).toBe(2);
    expect(specs["g-pen"]?.crayonEdge).toBeUndefined();

    const highlighterSvg = buildInkStrokeSvgMarkup({
      id: "hl-1",
      points: samplePoints,
      color: "#fde047",
      size: 8,
      opacity: 1,
      brush: "highlighter",
    });
    expect(highlighterSvg).toContain('data-ink-brush="highlighter"');
    expect(highlighterSvg).toContain("mix-blend-mode:multiply");
  });

  it("supports brush field through ink.addStroke, ink.deleteStroke undo/redo, and serialization", () => {
    const doc = createBlankDocument({ locale: "en", layoutId: "four-grid" });
    const store = createComicStore(doc);
    const pageId = doc.pages[0].id;

    const addResult = store.getState().execute({
      type: "ink.addStroke",
      payload: {
        pageId,
        stroke: {
          id: "stroke-crayon-1",
          points: samplePoints,
          color: "#2563eb",
          size: 7,
          opacity: 0.9,
          brush: "crayon",
        },
      },
      meta: { source: "ui", label: "Draw crayon stroke", commit: true },
    });

    expect(addResult.ok).toBe(true);
    expect(store.getState().document.pages[0].inkStrokes).toHaveLength(1);
    expect(store.getState().document.pages[0].inkStrokes[0].brush).toBe("crayon");

    // Serialization round-trip preserves brush
    const json = serializeDocument(store.getState().document);
    const parsed = deserializeDocument(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.document.pages[0].inkStrokes[0].brush).toBe("crayon");
    }

    // Eraser deletes stroke cleanly with full undo/redo
    const delResult = store.getState().execute({
      type: "ink.deleteStroke",
      payload: { pageId, strokeId: "stroke-crayon-1" },
      meta: { source: "ui", label: "Erase ink stroke", commit: true },
    });
    expect(delResult.ok).toBe(true);
    expect(store.getState().document.pages[0].inkStrokes).toHaveLength(0);

    store.getState().undo();
    expect(store.getState().document.pages[0].inkStrokes).toHaveLength(1);
    expect(store.getState().document.pages[0].inkStrokes[0].brush).toBe("crayon");

    store.getState().redo();
    expect(store.getState().document.pages[0].inkStrokes).toHaveLength(0);
  });

  it("hit-tests ink strokes accurately for eraser mode", () => {
    const stroke: InkStroke = {
      id: "hit-test-1",
      points: [
        [100, 100],
        [200, 100],
      ],
      color: "#18181b",
      size: 6,
      brush: "g-pen",
    };

    expect(hitTestInkStroke({ x: 150, y: 102 }, stroke, 10)).toBe(true);
    expect(hitTestInkStroke({ x: 150, y: 160 }, stroke, 10)).toBe(false);
    expect(hitTestInkStroke({ x: 50, y: 100 }, stroke, 10)).toBe(false);
  });
});

describe("Comic Screentone & Action Effects on Panels", () => {
  const tones: PanelToneKind[] = [
    "dots-light",
    "dots-dense",
    "hatch-diag",
    "hatch-cross",
    "gradient-dots",
  ];
  const effects: PanelEffectKind[] = [
    "speed-lines",
    "motion-h",
    "sparkle",
    "vignette",
  ];

  it("persists tone, toneOpacity, effect, effectOpacity across commands, undo/redo, clone, migration, and serialization", async () => {
    const doc = createBlankDocument({ locale: "en", layoutId: "four-grid" });
    const store = createComicStore(doc);
    const page = doc.pages[0];
    const panelId = Object.keys(page.panels)[0];

    const res = store.getState().execute({
      type: "panels.update",
      payload: {
        pageId: page.id,
        panelId,
        patch: {
          tone: "gradient-dots",
          toneOpacity: 0.42,
          effect: "speed-lines",
          effectOpacity: 0.65,
        },
      },
      meta: { source: "ui", label: "Apply tone & effect", commit: true },
    });

    expect(res.ok).toBe(true);
    const updatedPanel = store.getState().document.pages[0].panels[panelId];
    expect(updatedPanel.tone).toBe("gradient-dots");
    expect(updatedPanel.toneOpacity).toBe(0.42);
    expect(updatedPanel.effect).toBe("speed-lines");
    expect(updatedPanel.effectOpacity).toBe(0.65);

    // Clone, serialize, deserialize, migrate all preserve the fields
    const cloned = cloneDocument(store.getState().document);
    expect(cloned.pages[0].panels[panelId].tone).toBe("gradient-dots");
    expect(cloned.pages[0].panels[panelId].effect).toBe("speed-lines");

    const parsed = deserializeDocument(serializeDocument(cloned));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.document.pages[0].panels[panelId].toneOpacity).toBe(0.42);
      expect(parsed.document.pages[0].panels[panelId].effectOpacity).toBe(0.65);
    }

    const migrated = migrateFumettoDocument(JSON.parse(serializeDocument(cloned)));
    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.document.pages[0].panels[panelId].tone).toBe(
        "gradient-dots",
      );
      expect(migrated.document.pages[0].panels[panelId].effect).toBe(
        "speed-lines",
      );
    }

    // SVG export contains both tone pattern and speed-lines markup inside panel clip
    const svgResult = await exportPageSvg(
      store.getState().document.pages[0],
      store.getState().document,
    );
    expect(svgResult.svg).toContain('data-panel-tone="gradient-dots"');
    expect(svgResult.svg).toContain('data-panel-effect="speed-lines"');

    // Undo restores cleanly
    store.getState().undo();
    expect(store.getState().document.pages[0].panels[panelId].tone).toBeUndefined();
    expect(store.getState().document.pages[0].panels[panelId].effect).toBeUndefined();
  });

  it("generates crisp SVG defs & markup for every tone and effect variant", () => {
    const bounds = { x: 20, y: 20, width: 320, height: 240 };

    for (const tone of tones) {
      const out = buildPanelToneSvgExport(
        {
          id: "p1",
          imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
          tone,
          toneOpacity: 0.3,
        },
        bounds,
        "clip-1",
      );
      expect(out).not.toBeNull();
      expect(out?.defs.length).toBeGreaterThan(0);
      expect(out?.markup).toContain(`data-panel-tone="${tone}"`);
    }

    for (const effect of effects) {
      const out = buildPanelEffectSvgExport(
        {
          id: "p1",
          imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
          effect,
          effectOpacity: 0.5,
        },
        bounds,
        "clip-1",
      );
      expect(out).not.toBeNull();
      expect(out?.markup).toContain(`data-panel-effect="${effect}"`);
    }
  });
});

describe("Shapes + 14 Comic Display & Lettering Image-Text Presets", () => {
  it("registers all 7 geometric shapes and all 14 image-text presets with localized labels and samples", () => {
    expect(IMAGE_TEXT_KINDS).toHaveLength(14);
    expect(IMAGE_TEXT_PRESET_SPECS).toHaveLength(14);

    const catalogKinds = new Set(EDUCATIONAL_STICKERS.map((item) => item.kind));

    for (const kind of GEOMETRIC_SHAPE_KINDS) {
      expect(catalogKinds.has(kind)).toBe(true);
      expect(normalizeStickerKind(kind)).toBe(kind);
      expect(isImageTextKind(kind)).toBe(false);
    }

    for (const kind of IMAGE_TEXT_KINDS) {
      expect(catalogKinds.has(kind)).toBe(true);
      expect(normalizeStickerKind(kind)).toBe(kind);
      expect(isImageTextKind(kind)).toBe(true);
      const defaults = createStickerDefaults(kind);
      expect(defaults.label && defaults.label.length > 0).toBe(true);
    }

    expect(isImageTextKind("star")).toBe(false);

    for (const locale of ["en", "cs", "sk", "pl"] as const) {
      const LL = getLL(locale);
      for (const kind of [...GEOMETRIC_SHAPE_KINDS, ...IMAGE_TEXT_KINDS]) {
        const label = getStickerLabel(kind, LL, locale);
        expect(label.length).toBeGreaterThan(0);
        expect(label).not.toBe(kind);
      }
      for (const kind of IMAGE_TEXT_KINDS) {
        const sample = getDefaultImageTextLabel(kind, locale);
        expect(sample.length).toBeGreaterThan(0);
        const localized = createStickerDefaults(kind, undefined, locale);
        expect(localized.label).toBe(sample);
      }
    }
  });

  it("computes rich layout specs and exports all 7 shapes and all 14 image-text presets to SVG and Canvas2D", async () => {
    const impact = computeImageTextLayout(
      "image-text-impact",
      220,
      76,
      "#ef4444",
      "KAPOW!",
    );
    expect(impact.lines).toEqual(["KAPOW!"]);
    expect(impact.outerHaloColor).toBe("#ffffff");
    expect(impact.innerStrokeColor).toBe("#18181b");
    expect(impact.dropShadow).toBeDefined();

    const whoosh = computeImageTextLayout("image-text-whoosh", 240, 72);
    expect(whoosh.skewXDeg).toBeLessThan(0);
    expect(whoosh.speedStreaks?.length).toBeGreaterThanOrEqual(3);

    const pop3d = computeImageTextLayout("image-text-pop3d", 232, 78);
    expect(pop3d.extrusion?.steps).toBeGreaterThanOrEqual(4);

    const halftone = computeImageTextLayout("image-text-halftone", 232, 78);
    expect(halftone.halftone?.dots.length).toBeGreaterThan(10);

    const burst = computeImageTextLayout("image-text-burst", 236, 112);
    expect(burst.burst?.outerPoints.length).toBeGreaterThanOrEqual(16);

    const chapter = computeImageTextLayout("image-text-chapter", 228, 62);
    expect(chapter.chapterFrame?.cornerDots).toHaveLength(4);

    const arched = computeImageTextLayout("image-text-arched", 248, 88);
    expect(arched.arched?.pathD).toContain("Q ");

    const typewriter = computeImageTextLayout("image-text-typewriter", 224, 52);
    expect(typewriter.typewriterCard).toBeDefined();

    const chalk = computeImageTextLayout("image-text-chalk", 224, 66);
    expect(chalk.chalkCard).toBeDefined();
    expect(chalk.fillColor).toBe("#f8fafc");

    const stamp = computeImageTextLayout(
      "image-text-stamp",
      190,
      64,
      "#dc2626",
      "APPROVED",
    );
    expect(stamp.stampFrame).toBeDefined();

    const marker = computeImageTextLayout("image-text-marker", 196, 54);
    expect(marker.markerSweep?.polygonPoints).toHaveLength(4);

    const ribbon = computeImageTextLayout("image-text-ribbon", 224, 60);
    expect(ribbon.ribbonBanner?.leftTailPoints).toHaveLength(5);
    expect(ribbon.ribbonBanner?.rightTailPoints).toHaveLength(5);

    const quiz = computeImageTextLayout("image-text-quiz", 184, 50);
    expect(quiz.quizPill?.dotR).toBeGreaterThan(0);

    const doc = createBlankDocument({ locale: "en", layoutId: "single-splash" });
    const page = doc.pages[0];
    const shapeStickers = GEOMETRIC_SHAPE_KINDS.map((kind, idx) =>
      createStickerDefaults(kind, {
        id: `s-${idx}-${kind}`,
        x: 30 + (idx % 4) * 140,
        y: 30 + Math.floor(idx / 4) * 110,
      }),
    );
    const textStickers = IMAGE_TEXT_KINDS.map((kind, idx) =>
      createStickerDefaults(kind, {
        id: `t-${idx}-${kind}`,
        x: 30 + (idx % 3) * 230,
        y: 260 + Math.floor(idx / 3) * 90,
        label:
          kind === "image-text-impact"
            ? "ZAP!"
            : kind === "image-text-hand"
              ? "Later that day..."
              : kind === "image-text-stamp"
                ? "VERIFIED"
                : getDefaultImageTextLabel(kind, "en"),
      }),
    );

    page.stickers = [...shapeStickers, ...textStickers];

    // 1. Standalone SVG export verifies all 7 shapes + all 14 image-text presets
    const svgResult = await exportPageSvg(page, doc);
    for (const kind of GEOMETRIC_SHAPE_KINDS) {
      expect(svgResult.svg).toContain(`data-sticker-kind="${kind}"`);
    }
    for (const kind of IMAGE_TEXT_KINDS) {
      expect(svgResult.svg).toContain(`data-sticker-kind="${kind}"`);
    }
    expect(svgResult.svg).toContain("ZAP!");
    expect(svgResult.svg).toContain('paint-order="stroke fill"');
    expect(svgResult.svg).toContain("Later that day...");
    expect(svgResult.svg).toContain("VERIFIED");
    expect(svgResult.svg).toContain("<textPath");

    // 2. Canvas2D export draws all 14 image-text presets cleanly (normal + coloring mode)
    const noop = () => {};
    let fillTextCalls = 0;
    let strokeTextCalls = 0;
    const mockCtx = {
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      transform: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      quadraticCurveTo: noop,
      arc: noop,
      ellipse: noop,
      fill: noop,
      stroke: noop,
      setLineDash: noop,
      measureText: (txt: string) => ({ width: txt.length * 10 }),
      fillText: () => {
        fillTextCalls += 1;
      },
      strokeText: () => {
        strokeTextCalls += 1;
      },
      fillStyle: "#000000",
      strokeStyle: "#000000",
      lineWidth: 1,
      lineJoin: "round",
      lineCap: "round",
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      font: "",
      textAlign: "center",
      textBaseline: "middle",
    } as unknown as CanvasRenderingContext2D;

    for (const sticker of textStickers) {
      const handledNormal = drawExtendedStickerOnCanvas(
        mockCtx,
        sticker,
        sticker.kind,
        sticker.color ?? "#18181b",
        "#18181b",
        false,
      );
      expect(handledNormal).toBe(true);

      const handledColoring = drawExtendedStickerOnCanvas(
        mockCtx,
        sticker,
        sticker.kind,
        "#ffffff",
        "#000000",
        true,
      );
      expect(handledColoring).toBe(true);
    }

    expect(fillTextCalls).toBeGreaterThanOrEqual(IMAGE_TEXT_KINDS.length * 2);
    expect(strokeTextCalls).toBeGreaterThan(0);
  });
});
