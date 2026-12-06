import { describe, expect, it } from "@rstest/core";
import {
  buildBubbleSvg,
  buildSpeechTailPolygon,
  buildThoughtTailDots,
  clampTailTipPoint,
  computeBubbleRimAnchor,
  computeGuideLineXRange,
  computeResizedBoxRect,
  computeTailGeometry,
  createBubbleDefaults,
  fitBubbleText,
  fitTextInBubble,
  formatCssFont,
  getDefaultBubbleStyle,
  getDefaultTailForBubble,
  isBubbleHiddenByWordlessMode,
  measureTextLines,
  resolveBentTailStyle,
  resolveInlineEditorKeyAction,
  shouldCommitInlineEditOnUnmount,
  shouldRenderBubbleGuideLines,
} from "@/geometry";
import { toolToBubbleVariant } from "@/components/Canvas/BubbleLayer";
import { BubbleVariantSchema } from "@/model/serialization";
import { createUiStore } from "@/store/uiStore";
import { COMIC_FONTS, COMIC_THEMES } from "@/model/presets";
import type { BubbleVariant, ComicBubble, ComicThemeId } from "@/types/comic";

const ALL_BUBBLE_VARIANTS: readonly BubbleVariant[] = [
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
];

const TAIL_SUPPORTED_VARIANTS: readonly BubbleVariant[] = [
  "speech",
  "thought",
  "shout",
  "whisper",
  "round-rect",
  "radio",
  "wavy",
  "burst",
  "double-border",
];

const NO_TAIL_VARIANTS: readonly BubbleVariant[] = [
  "caption",
  "narration",
  "sfx",
  "blank-fill",
  "ribbon",
  "sticky-note",
  "focus-lines",
];

const ALL_THEMES = Object.keys(COMIC_THEMES) as ComicThemeId[];

const CZ_PANGRAM = "Příliš žluťoučký kůň úpěl ďábelské ódy";
const SK_PHRASE = "Ľubozvučná slovenčina";
const SK_EXTENDED = "Kŕdeľ ďatľov učí koňa žrať kôru";
const PL_PANGRAM = "Zażółć gęślą jaźń";

describe("bubbles: all 16 variants & theme styling", () => {
  it("builds valid SVG geometry, textBox, and paint defaults for all 16 variants", () => {
    for (const variant of ALL_BUBBLE_VARIANTS) {
      const bubble = createBubbleDefaults(variant, {
        id: `bubble-${variant}`,
        x: 100,
        y: 80,
        width: 220,
        height: 110,
        text: `Sample ${variant}`,
        seed: 12345,
      });

      const svg = buildBubbleSvg(bubble);

      expect(svg.bodyPath.startsWith("M ")).toBe(true);
      expect(svg.bodyPath.endsWith("Z")).toBe(true);
      expect(svg.combinedPath.startsWith("M ")).toBe(true);
      expect(svg.combinedPath.endsWith("Z")).toBe(true);

      // Inner textBox must lie strictly inside bubble bounds
      expect(svg.textBox.x).toBeGreaterThan(bubble.x);
      expect(svg.textBox.y).toBeGreaterThan(bubble.y);
      expect(svg.textBox.x + svg.textBox.width).toBeLessThan(bubble.x + bubble.width);
      expect(svg.textBox.y + svg.textBox.height).toBeLessThan(bubble.y + bubble.height);
      expect(svg.textBox.width).toBeGreaterThan(0);
      expect(svg.textBox.height).toBeGreaterThan(0);

      if (TAIL_SUPPORTED_VARIANTS.includes(variant)) {
        expect(bubble.tail?.enabled).toBe(true);
        expect(svg.tail).not.toBeNull();
      } else {
        expect(bubble.tail).toBeUndefined();
        expect(svg.tail).toBeNull();
      }
    }
  });

  it("applies variant-specific dash patterns, worksheet guide lines, and theme palettes", () => {
    const whisper = buildBubbleSvg(createBubbleDefaults("whisper", { id: "w1" }));
    expect(whisper.strokeDasharray).toBe("6 5");

    const blankFill = buildBubbleSvg(
      createBubbleDefaults("blank-fill", { id: "bf1", width: 220, height: 120 }),
    );
    expect(blankFill.strokeDasharray).toBe("7 5");
    expect(blankFill.guideLinesY).toBeDefined();
    expect(blankFill.guideLinesY!.length).toBeGreaterThanOrEqual(2);
    for (const lineY of blankFill.guideLinesY!) {
      expect(lineY).toBeGreaterThan(blankFill.textBox.y);
      expect(lineY).toBeLessThan(blankFill.textBox.y + blankFill.textBox.height);
    }

    // Worksheet blank-bubbles mode adds guide lines to dialogue bubbles, but never to SFX
    const worksheetSpeech = buildBubbleSvg(
      createBubbleDefaults("speech", { id: "ws1", width: 200, height: 100 }),
      { worksheetBlankBubbles: true },
    );
    expect(worksheetSpeech.guideLinesY?.length).toBeGreaterThanOrEqual(1);

    const worksheetSfx = buildBubbleSvg(
      createBubbleDefaults("sfx", { id: "sfx1", width: 180, height: 80 }),
      { worksheetBlankBubbles: true },
    );
    expect(worksheetSfx.fill).toBe("none");
    expect(worksheetSfx.stroke).toBe("none");
    expect(worksheetSfx.guideLinesY).toBeUndefined();

    // Every theme returns CS/SK/PL-safe fonts (never Comic Neue or Fredoka)
    for (const themeId of ALL_THEMES) {
      for (const variant of ALL_BUBBLE_VARIANTS) {
        const style = getDefaultBubbleStyle(variant, themeId);
        expect(style.fontFamily.toLowerCase()).not.toContain("comic neue");
        expect(style.fontFamily.toLowerCase()).not.toContain("fredoka");
      }
    }
  });

  it("ignores tails on non-tail variants even if a tail object is present", () => {
    for (const variant of NO_TAIL_VARIANTS) {
      const bubble = createBubbleDefaults(variant, {
        id: `no-tail-${variant}`,
        x: 50,
        y: 50,
        width: 200,
        height: 80,
        tail: { enabled: true, tipX: 120, tipY: 180, bend: 20, style: "curved" },
      });
      const svg = buildBubbleSvg(bubble);
      expect(svg.tail).toBeNull();
      expect(svg.combinedPath).toBe(svg.bodyPath);
      expect(svg.thoughtDots).toEqual([]);
    }
  });
});

describe("bubbles: curved, straight, and thought tails + @velipso/polybool union", () => {
  const baseBubble: ComicBubble = createBubbleDefaults("speech", {
    id: "tail-test",
    x: 100,
    y: 100,
    width: 200,
    height: 100,
    seed: 77,
  });

  it("computes elliptical rim anchors and supports curved, straight, and thought tail styles", () => {
    const anchor = computeBubbleRimAnchor(baseBubble, 180, 260, 22);
    expect(anchor.center).toEqual({ x: 200, y: 150 });
    expect(anchor.baseCenter.y).toBeGreaterThan(anchor.center.y);
    // baseCenter lies strictly on the bubble ellipse: ((x-cx)/rx)^2 + ((y-cy)/ry)^2 === 1
    const ellipseEq =
      Math.pow((anchor.baseCenter.x - anchor.center.x) / anchor.rx, 2) +
      Math.pow((anchor.baseCenter.y - anchor.center.y) / anchor.ry, 2);
    expect(ellipseEq).toBeCloseTo(1, 5);

    // Curved tail uses quadratic Bezier segments and shifts control points with bend
    const curvedPos = computeTailGeometry(baseBubble, {
      enabled: true,
      tipX: 170,
      tipY: 255,
      bend: 35,
      style: "curved",
    })!;
    const curvedNeg = computeTailGeometry(baseBubble, {
      enabled: true,
      tipX: 170,
      tipY: 255,
      bend: -35,
      style: "curved",
    })!;
    expect(curvedPos.style).toBe("curved");
    expect(curvedPos.pathD).toContain(" Q ");
    expect(curvedPos.thoughtDots).toEqual([]);
    expect(curvedPos.ctrlLeft.x).not.toBeCloseTo(curvedNeg.ctrlLeft.x, 1);

    // Straight tail uses straight line segments
    const straight = computeTailGeometry(baseBubble, {
      enabled: true,
      tipX: 240,
      tipY: 250,
      bend: 40,
      style: "straight",
    })!;
    expect(straight.style).toBe("straight");
    expect(straight.pathD).toContain(" L ");
    expect(straight.pathD).not.toContain(" Q ");

    // Thought tail generates 3–4 graduated ellipses shrinking toward the tip
    const shortDots = buildThoughtTailDots(baseBubble, {
      enabled: true,
      tipX: 180,
      tipY: 240,
      bend: 10,
      style: "thought",
    });
    expect(shortDots.length).toBe(3);

    const longDots = buildThoughtTailDots(baseBubble, {
      enabled: true,
      tipX: 160,
      tipY: 320,
      bend: 25,
      style: "thought",
    });
    expect(longDots.length).toBe(4);
    for (let i = 1; i < longDots.length; i++) {
      expect(longDots[i].r).toBeLessThan(longDots[i - 1].r);
      expect(longDots[i].rx).toBeGreaterThan(longDots[i].ry);
    }

    const thoughtTail = computeTailGeometry(
      { ...baseBubble, variant: "thought" },
      { enabled: true, tipX: 160, tipY: 310, bend: 15, style: "thought" },
    )!;
    expect(thoughtTail.style).toBe("thought");
    expect(thoughtTail.pathD).toBe("");
    expect(thoughtTail.thoughtDots.length).toBeGreaterThanOrEqual(3);

    // Disabled tail yields null
    expect(
      computeTailGeometry(baseBubble, {
        enabled: false,
        tipX: 180,
        tipY: 250,
        bend: 0,
      }),
    ).toBeNull();
  });

  it("merges speech, shout, and whisper bodies with their tails via @velipso/polybool into a single union path", () => {
    for (const variant of ["speech", "shout", "whisper"] as const) {
      for (const style of ["curved", "straight"] as const) {
        const bubble = createBubbleDefaults(variant, {
          id: `union-${variant}-${style}`,
          x: 120,
          y: 90,
          width: 210,
          height: 105,
          seed: 42,
          tail: {
            enabled: true,
            tipX: 195,
            tipY: 260,
            bend: style === "curved" ? 28 : 0,
            baseWidth: 24,
            style,
          },
        });

        const tailPoly = buildSpeechTailPolygon(bubble, bubble.tail!);
        expect(tailPoly.length).toBeGreaterThanOrEqual(5);

        const svg = buildBubbleSvg(bubble);
        expect(svg.combinedPath).not.toBe(svg.bodyPath);

        // polybool union merges the overlapping body and tail into ONE closed subpath (one M ... Z)
        const subpathStarts = svg.combinedPath.match(/\bM\b/g) ?? [];
        const subpathCloses = svg.combinedPath.match(/\bZ\b/g) ?? [];
        expect(subpathStarts.length).toBe(1);
        expect(subpathCloses.length).toBe(1);

        // Union outline extends down to the tail tip coordinate (y = 260)
        expect(svg.combinedPath).toContain("260");
      }
    }

    // Thought bubbles keep combinedPath === bodyPath and expose graduated dots separately
    const thought = createBubbleDefaults("thought", {
      id: "thought-union-check",
      x: 120,
      y: 90,
      width: 210,
      height: 110,
      seed: 42,
      tail: getDefaultTailForBubble({
        x: 120,
        y: 90,
        width: 210,
        height: 110,
        variant: "thought",
      }),
    });
    const thoughtSvg = buildBubbleSvg(thought);
    expect(thoughtSvg.combinedPath).toBe(thoughtSvg.bodyPath);
    expect(thoughtSvg.thoughtDots.length).toBeGreaterThanOrEqual(3);
  });
});

describe("bubbles: roughjs seeded output", () => {
  it("produces deterministic seeded roughjs paths and varies output when seed changes", () => {
    const bubbleSeedA = createBubbleDefaults("speech", {
      id: "rough-a",
      x: 80,
      y: 60,
      width: 200,
      height: 100,
      rough: true,
      seed: 2026,
    });
    const bubbleSeedASame = createBubbleDefaults("speech", {
      id: "rough-a-clone",
      x: 80,
      y: 60,
      width: 200,
      height: 100,
      rough: true,
      seed: 2026,
    });
    const bubbleSeedB = createBubbleDefaults("speech", {
      id: "rough-b",
      x: 80,
      y: 60,
      width: 200,
      height: 100,
      rough: true,
      seed: 9999,
    });

    const svgA1 = buildBubbleSvg(bubbleSeedA);
    const svgA2 = buildBubbleSvg(bubbleSeedASame);
    const svgB = buildBubbleSvg(bubbleSeedB);

    expect(svgA1.roughPaths).toBeDefined();
    expect(svgA1.roughPaths!.strokePath.length).toBeGreaterThan(20);
    expect(svgA1.roughPaths!.fillPath).toBeDefined();

    // Identical seed -> exact identical roughjs paths
    expect(svgA1.roughPaths).toEqual(svgA2.roughPaths);
    expect(svgA1.combinedPath).toEqual(svgA2.combinedPath);

    // Different seed -> different roughjs sketch path
    expect(svgA1.roughPaths!.strokePath).not.toBe(svgB.roughPaths!.strokePath);

    // roughOverride can force rough off or on independently of bubble.rough
    const cleanOverride = buildBubbleSvg(bubbleSeedA, { roughOverride: false });
    expect(cleanOverride.roughPaths).toBeUndefined();

    const roughOverride = buildBubbleSvg(
      createBubbleDefaults("caption", { id: "cap-clean", rough: false, seed: 55 }),
      { roughOverride: true },
    );
    expect(roughOverride.roughPaths?.strokePath.length).toBeGreaterThan(10);
  });
});

describe("bubbles: Czech, Slovak & Polish diacritics text fitting", () => {
  it("keeps all CS/SK/PL diacritics intact across all verified OFL comic fonts", () => {
    const bannedFonts = new Set(["comic neue", "fredoka", "fredoka one"]);
    expect(COMIC_FONTS.length).toBeGreaterThanOrEqual(6);
    for (const font of COMIC_FONTS) {
      expect(bannedFonts.has(font.family.toLowerCase())).toBe(false);
      expect(font.supportsDiacritics).toEqual(["en", "cs", "sk", "pl"]);
    }

    const diacriticSamples = [CZ_PANGRAM, SK_PHRASE, SK_EXTENDED, PL_PANGRAM];

    for (const font of COMIC_FONTS) {
      for (const sample of diacriticSamples) {
        const measured = measureTextLines(sample, 160, {
          family: font.family,
          size: 15,
        });
        expect(measured.lines.length).toBeGreaterThanOrEqual(1);
        expect(measured.width).toBeGreaterThan(0);
        expect(measured.height).toBeGreaterThan(0);

        // Rejoining wrapped lines must preserve every diacritic glyph losslessly
        const rejoined = measured.lines.join(" ");
        expect(rejoined).toBe(sample.normalize("NFC"));
      }
    }
  });

  it("fits Czech, Slovak, and Polish pangrams inside bubble textBoxes and shrinks font size cleanly", () => {
    const speech = createBubbleDefaults("speech", {
      id: "cz-bubble",
      x: 40,
      y: 40,
      width: 240,
      height: 120,
      text: CZ_PANGRAM,
    });
    const { textBox } = buildBubbleSvg(speech);

    const czFit = fitTextInBubble(CZ_PANGRAM, textBox, {
      fontFamily: "Comic Relief",
      preferredFontSize: 18,
      minFontSize: 9,
      maxFontSize: 24,
    });
    expect(czFit.overflow).toBe(false);
    expect(czFit.fontSize).toBeGreaterThanOrEqual(9);
    expect(czFit.fontSize).toBeLessThanOrEqual(18);
    expect(czFit.measuredWidth).toBeLessThanOrEqual(textBox.width + 0.5);
    expect(czFit.measuredHeight).toBeLessThanOrEqual(textBox.height + 0.5);
    expect(czFit.lines.join(" ")).toBe(CZ_PANGRAM);

    const skFit = fitBubbleText(SK_PHRASE, 200, 96, "Balsamiq Sans", 16, "speech");
    expect(skFit.overflow).toBe(false);
    expect(skFit.lines.join(" ")).toBe(SK_PHRASE);

    const plFit = fitBubbleText(PL_PANGRAM, 200, 96, "Shantell Sans", 16, "thought");
    expect(plFit.overflow).toBe(false);
    expect(plFit.lines.join(" ")).toBe(PL_PANGRAM);

    // NFD-decomposed Czech input measures & wraps cleanly without splitting combining marks across lines
    const nfdCzech = CZ_PANGRAM.normalize("NFD");
    const nfdFit = fitBubbleText(nfdCzech, 240, 120, "Nunito", 16, "caption");
    expect(nfdFit.overflow).toBe(false);
    expect(nfdFit.lines.join(" ").normalize("NFC")).toBe(CZ_PANGRAM.normalize("NFC"));
    for (const line of nfdFit.lines) {
      expect(/^\p{M}/u.test(line)).toBe(false);
    }

    // Tiny bubble detects overflow cleanly at minFontSize instead of throwing
    const tinyOverflow = fitTextInBubble(
      `${CZ_PANGRAM} ${SK_PHRASE} ${PL_PANGRAM}`,
      { x: 0, y: 0, width: 45, height: 24 },
      { fontFamily: "Comic Relief", preferredFontSize: 16, minFontSize: 9 },
    );
    expect(tinyOverflow.overflow).toBe(true);
    expect(tinyOverflow.fontSize).toBe(9);
  });
});

async function readRepoFile(relativeFromTests: string): Promise<string> {
  const fsModuleName = "node:fs/promises";
  const fs = (await import(fsModuleName)) as {
    readFile: (fileUrl: URL, encoding: "utf8") => Promise<string>;
  };
  return fs.readFile(new URL(relativeFromTests, import.meta.url), "utf8");
}

// Helper: parse linear M/L SVG subpaths into point rings
function parseSvgSubpaths(d: string): Array<Array<[number, number]>> {
  const subs: Array<Array<[number, number]>> = [];
  for (const part of d.split(/(?=M\s)/)) {
    const trimmed = part.trim();
    if (!trimmed.startsWith("M")) continue;
    const pts: Array<[number, number]> = [];
    for (const m of trimmed.matchAll(/[ML]\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)) {
      pts.push([Number(m[1]), Number(m[2])]);
    }
    if (pts.length > 0) subs.push(pts);
  }
  return subs;
}

function orient2d(
  a: [number, number],
  b: [number, number],
  c: [number, number],
): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsProperlyCross(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number],
): boolean {
  const eps = 1e-6;
  const o1 = orient2d(a, b, c);
  const o2 = orient2d(a, b, d);
  const o3 = orient2d(c, d, a);
  const o4 = orient2d(c, d, b);
  return (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  );
}

function countPolygonSelfIntersections(pts: Array<[number, number]>): number {
  const n = pts.length;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = pts[j];
      const d = pts[(j + 1) % n];
      if (segmentsProperlyCross(a, b, c, d)) count++;
    }
  }
  return count;
}

describe("regression P0 #1 & P2 #8: inline editor unmount flush, Escape cancel, and IME composition", () => {
  it("flushes modified draft text on unmount when not already finalized (prevents data loss on backdrop/panel click)", () => {
    // Uncommitted change -> MUST commit on unmount
    expect(
      shouldCommitInlineEditOnUnmount({
        alreadyFinalized: false,
        initialText: "Original text",
        draftText: "EDITED_CLICK_BACKDROP",
      }),
    ).toBe(true);

    // Unchanged text -> no-op on unmount (also keeps React StrictMode safe)
    expect(
      shouldCommitInlineEditOnUnmount({
        alreadyFinalized: false,
        initialText: "Original text",
        draftText: "Original text",
      }),
    ).toBe(false);

    // Already committed (Ctrl+Enter / blur) or canceled (Escape) -> do NOT commit on unmount
    expect(
      shouldCommitInlineEditOnUnmount({
        alreadyFinalized: true,
        initialText: "Original text",
        draftText: "EDITED_CLICK_BACKDROP",
      }),
    ).toBe(false);
  });

  it("cancels on Escape, commits on Ctrl/Cmd+Enter, and ignores keys during IME composition", () => {
    expect(
      resolveInlineEditorKeyAction({
        key: "Escape",
        metaKey: false,
        ctrlKey: false,
        isComposing: false,
      }),
    ).toBe("cancel");

    expect(
      resolveInlineEditorKeyAction({
        key: "Enter",
        metaKey: false,
        ctrlKey: true,
        isComposing: false,
      }),
    ).toBe("commit");

    expect(
      resolveInlineEditorKeyAction({
        key: "Enter",
        metaKey: true,
        ctrlKey: false,
        isComposing: false,
      }),
    ).toBe("commit");

    // IME composition (CS/SK/PL dead keys / multi-step IME) must keep editor open
    expect(
      resolveInlineEditorKeyAction({
        key: "Escape",
        metaKey: false,
        ctrlKey: false,
        isComposing: true,
      }),
    ).toBe("ignore");

    expect(
      resolveInlineEditorKeyAction({
        key: "Escape",
        metaKey: false,
        ctrlKey: false,
        isComposing: false,
        keyCode: 229,
      }),
    ).toBe("ignore");
  });

  it("uses scrollable textarea overflow and adaptive currentColor caret for chalkboard contrast", async () => {
    const scss = await readRepoFile(
      "../src/components/Canvas/BubbleLayer.module.scss",
    );
    const textareaBlock = scss.slice(scss.indexOf(".inlineEditorTextarea"));
    expect(textareaBlock).toContain("overflow-y: auto;");
    expect(textareaBlock).toContain("caret-color: currentColor;");
    expect(textareaBlock).not.toContain("caret-color: $ink;");
  });
});

describe("regression P1 #2: curved tail non-self-intersection & single-region polybool union", () => {
  it("produces zero bowtie self-intersections and single subpath M=1 across extreme bends, sizes, and angles", () => {
    const variants = ["speech", "shout", "whisper"] as const;
    const sizes: Array<[number, number]> = [
      [200, 100],
      [120, 64],
      [56, 36],
      [40, 24],
      [360, 40],
    ];
    const bends = [-120, -90, -60, 45, 60, 90, 120];
    const rMults = [1.1, 1.4, 1.8];
    const anglesDeg = [0, 30, 60, 90, 135, 210, 300];

    let tailSelfX = 0;
    let multiSubpath = 0;
    let combinedSelfX = 0;

    for (const variant of variants) {
      for (const [w, h] of sizes) {
        for (const bend of bends) {
          for (const rMult of rMults) {
            for (const deg of anglesDeg) {
              const rad = (deg * Math.PI) / 180;
              const cx = 100 + w / 2;
              const cy = 100 + h / 2;
              const tipX = cx + Math.cos(rad) * (w / 2) * rMult;
              const tipY = cy + Math.sin(rad) * (h / 2) * rMult;
              const bubble = createBubbleDefaults(variant, {
                id: `fuzz-${variant}-${w}x${h}-${bend}-${deg}`,
                x: 100,
                y: 100,
                width: w,
                height: h,
                seed: 138,
                tail: { enabled: true, tipX, tipY, bend, style: "curved" },
              });

              const tailPoly = buildSpeechTailPolygon(bubble, bubble.tail!);
              if (tailPoly.length >= 3) {
                if (
                  countPolygonSelfIntersections(tailPoly.map((p) => [p.x, p.y])) > 0
                ) {
                  tailSelfX++;
                }
              }

              const svg = buildBubbleSvg(bubble);
              const subs = parseSvgSubpaths(svg.combinedPath);
              if (subs.length !== 1) multiSubpath++;
              if (subs[0] && countPolygonSelfIntersections(subs[0]) > 0) {
                combinedSelfX++;
              }
            }
          }
        }
      }
    }

    expect(tailSelfX).toBe(0);
    expect(multiSubpath).toBe(0);
    expect(combinedSelfX).toBe(0);

    // Exact repros from QA report:
    const speechRepro = buildBubbleSvg(
      createBubbleDefaults("speech", {
        id: "repro-speech-120",
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        tail: {
          enabled: true,
          tipX: 200 + Math.cos(Math.PI / 6) * 100 * 1.4,
          tipY: 150 + Math.sin(Math.PI / 6) * 50 * 1.4,
          bend: 120,
          style: "curved",
        },
      }),
    );
    expect(parseSvgSubpaths(speechRepro.combinedPath).length).toBe(1);
    expect(speechRepro.combinedPath).toContain("321.24");

    const shoutRepro = buildBubbleSvg(
      createBubbleDefaults("shout", {
        id: "repro-shout-45",
        x: 100,
        y: 100,
        width: 56,
        height: 36,
        seed: 138,
        tail: {
          enabled: true,
          tipX: 136.1,
          tipY: 99.8,
          bend: 45,
          style: "curved",
        },
      }),
    );
    const shoutSubs = parseSvgSubpaths(shoutRepro.combinedPath);
    expect(shoutSubs.length).toBe(1);
    expect(countPolygonSelfIntersections(shoutSubs[0])).toBe(0);
  });
});

describe("regression P1 #3: placementSurface renders above existing bubbles & stickers", () => {
  it("renders placementSurface AFTER sortedBubbles in BubbleLayer SVG DOM order", async () => {
    const src = await readRepoFile("../src/components/Canvas/BubbleLayer.tsx");
    const layerStart = src.indexOf('data-fumetto-layer="bubbles"');
    const layerSlice = src.slice(layerStart);
    const bubblesIdx = layerSlice.indexOf("sortedBubbles.map");
    const placementIdx = layerSlice.indexOf("data-bubble-placement-tool");
    expect(bubblesIdx).toBeGreaterThan(-1);
    expect(placementIdx).toBeGreaterThan(bubblesIdx);

    // P3 #13: Enter shortcut respects wordlessMode for hidden dialogue bubbles
    expect(src).toContain("styleOptions.wordlessMode");
  });

  it("renders placementSurface AFTER sortedStickers in StickerLayer SVG DOM order", async () => {
    const src = await readRepoFile("../src/components/Canvas/StickerLayer.tsx");
    const layerStart = src.indexOf('data-fumetto-layer="stickers"');
    const layerSlice = src.slice(layerStart);
    const stickersIdx = layerSlice.indexOf("sortedStickers.map");
    const placementIdx = layerSlice.indexOf("data-sticker-placement-kind");
    expect(stickersIdx).toBeGreaterThan(-1);
    expect(placementIdx).toBeGreaterThan(stickersIdx);
  });
});

describe("regression P1 #4: variable font alias resolution & fontWeight in fitBubbleText", () => {
  it("normalizes Shantell Sans and Nunito to their registered @fontsource-variable names", () => {
    expect(formatCssFont("Shantell Sans", 15, 700)).toContain("Shantell Sans Variable");
    expect(formatCssFont("Shantell Sans", 15, 700).startsWith("700 15px ")).toBe(true);
    expect(formatCssFont("Nunito", 15, 600)).toContain("Nunito Variable");
    expect(formatCssFont("Nunito", 15, 600).startsWith("600 15px ")).toBe(true);
    expect(formatCssFont('"Shantell Sans", sans-serif', 14, 400)).toBe(
      '400 14px "Shantell Sans Variable", sans-serif',
    );
    // Does not double-append Variable
    expect(formatCssFont('"Nunito Variable", sans-serif', 14, 400)).toBe(
      '400 14px "Nunito Variable", sans-serif',
    );

    // All theme palettes use registered variable font names
    for (const themeId of ALL_THEMES) {
      for (const variant of ALL_BUBBLE_VARIANTS) {
        const style = getDefaultBubbleStyle(variant, themeId);
        expect(style.fontFamily).not.toBe("Shantell Sans");
        expect(style.fontFamily).not.toBe("Nunito");
      }
    }
  });

  it("propagates fontWeight through fitBubbleText to match fitTextInBubble", () => {
    const sample = "Příliš žluťoučký kůň";
    const boldFit = fitBubbleText(sample, 150, 70, "Comic Relief", 16, "shout", 700);
    const regularFit = fitBubbleText(sample, 150, 70, "Comic Relief", 16, "shout", 400);
    expect(boldFit.fontSize).toBeLessThanOrEqual(regularFit.fontSize);

    // Exact match against fitTextInBubble with same shout insets & weight 700
    const insetX = 150 * 0.23;
    const insetY = 70 * 0.24;
    const directBold = fitTextInBubble(
      sample,
      { x: insetX, y: insetY, width: 150 - insetX * 2, height: 70 - insetY * 2 },
      {
        fontFamily: "Comic Relief",
        fontWeight: 700,
        preferredFontSize: 16,
        maxFontSize: 24,
        minFontSize: 9,
      },
    );
    expect(boldFit).toEqual(directBold);
  });
});

describe("regression P1 #5: thought tail bend preserves thought style & never produces invisible tail", () => {
  it("preserves thought tail style when bending a thought bubble with undefined tail.style", () => {
    expect(resolveBentTailStyle("thought", undefined, 25)).toBe("thought");
    expect(resolveBentTailStyle("thought", "thought", -45)).toBe("thought");
    expect(resolveBentTailStyle("thought", undefined, 0)).toBe("thought");
    expect(resolveBentTailStyle("speech", undefined, 25)).toBe("curved");
    expect(resolveBentTailStyle("shout", "straight", 0)).toBe("straight");
  });

  it("unions curved tail visibly if a thought bubble explicitly sets style: 'curved'", () => {
    const bubble = createBubbleDefaults("thought", {
      id: "thought-curved-explicit",
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      tail: { enabled: true, tipX: 180, tipY: 250, bend: 20, style: "curved" },
    });
    const svg = buildBubbleSvg(bubble);
    expect(svg.combinedPath).not.toBe(svg.bodyPath);
    expect(parseSvgSubpaths(svg.combinedPath).length).toBe(1);
    expect(svg.combinedPath).toContain("250");
  });
});

describe("regression P2 #6: inside-bounds tail tips never fold or draw dots over text", () => {
  it("suppresses thought dots and speech/shout tail polygons when tip lies inside the bubble rim", () => {
    const thoughtInterior = buildThoughtTailDots(
      { x: 100, y: 100, width: 200, height: 100 },
      { enabled: true, tipX: 202, tipY: 152, bend: 0, style: "thought" },
    );
    expect(thoughtInterior).toEqual([]);

    const shoutInterior = buildBubbleSvg(
      createBubbleDefaults("shout", {
        id: "shout-interior",
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        tail: { enabled: true, tipX: 200, tipY: 195, bend: 30, style: "curved" },
      }),
    );
    expect(shoutInterior.combinedPath).toBe(shoutInterior.bodyPath);
    expect(parseSvgSubpaths(shoutInterior.combinedPath).length).toBe(1);

    const speechInterior = buildBubbleSvg(
      createBubbleDefaults("speech", {
        id: "speech-interior",
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        tail: { enabled: true, tipX: 280, tipY: 180, bend: 120, style: "curved" },
      }),
    );
    expect(speechInterior.combinedPath).toBe(speechInterior.bodyPath);
    expect(speechInterior.tail?.pathD).toBe("");
  });

  it("clamps interactive tail tip dragging outside the elliptical rim", () => {
    const clamped = clampTailTipPoint({
      bubble: { x: 100, y: 100, width: 200, height: 100 },
      rawX: 210,
      rawY: 155,
      pageWidth: 800,
      pageHeight: 1000,
      shiftKey: false,
      snapToGuides: false,
      zoom: 1,
    });
    const rimNorm = Math.hypot((clamped.x - 200) / 100, (clamped.y - 150) / 50);
    expect(rimNorm).toBeGreaterThanOrEqual(1.13);
  });
});

describe("regression P2 #7: resize clamping on tiny items, rotation, and Shift aspect lock", () => {
  it("never produces negative or off-page coordinates when resizing tiny bubbles near edges", () => {
    const nwTiny = computeResizedBoxRect({
      corner: "nw",
      startX: 10,
      startY: 8,
      startWidth: 40,
      startHeight: 24,
      minWidth: 56,
      minHeight: 36,
      rawDx: 20,
      rawDy: 15,
      pageWidth: 800,
      pageHeight: 1000,
    });
    expect(nwTiny.x).toBeGreaterThanOrEqual(0);
    expect(nwTiny.y).toBeGreaterThanOrEqual(0);
    expect(nwTiny.x + nwTiny.width).toBeLessThanOrEqual(800);
    expect(nwTiny.y + nwTiny.height).toBeLessThanOrEqual(1000);

    const seEdgeTiny = computeResizedBoxRect({
      corner: "se",
      startX: 770,
      startY: 980,
      startWidth: 25,
      startHeight: 18,
      minWidth: 56,
      minHeight: 36,
      rawDx: -5,
      rawDy: -5,
      pageWidth: 800,
      pageHeight: 1000,
    });
    expect(seEdgeTiny.x).toBeGreaterThanOrEqual(0);
    expect(seEdgeTiny.y).toBeGreaterThanOrEqual(0);
    expect(seEdgeTiny.x + seEdgeTiny.width).toBeLessThanOrEqual(800);
    expect(seEdgeTiny.y + seEdgeTiny.height).toBeLessThanOrEqual(1000);
  });

  it("projects resize deltas into rotated item space for 90° and 180° rotations", () => {
    // At 90° clockwise rotation, dragging straight down (+Y) extends local width (+X)
    const rot90 = computeResizedBoxRect({
      corner: "se",
      startX: 200,
      startY: 200,
      startWidth: 120,
      startHeight: 60,
      minWidth: 56,
      minHeight: 36,
      rotationDeg: 90,
      rawDx: 0,
      rawDy: 30,
      pageWidth: 800,
      pageHeight: 1000,
    });
    expect(rot90.width).toBeCloseTo(150, 1);
    expect(rot90.height).toBeCloseTo(60, 1);

    // At 180° rotation, dragging up-left (-20, -10) increases SE width & height
    const rot180 = computeResizedBoxRect({
      corner: "se",
      startX: 200,
      startY: 200,
      startWidth: 120,
      startHeight: 60,
      minWidth: 56,
      minHeight: 36,
      rotationDeg: 180,
      rawDx: -20,
      rawDy: -10,
      pageWidth: 800,
      pageHeight: 1000,
    });
    expect(rot180.width).toBeCloseTo(140, 1);
    expect(rot180.height).toBeCloseTo(70, 1);
  });

  it("preserves sticker Shift aspect ratio cleanly when clamped at top/bottom page boundaries", () => {
    const resized = computeResizedBoxRect({
      corner: "ne",
      startX: 200,
      startY: 10,
      startWidth: 100,
      startHeight: 50,
      minWidth: 28,
      minHeight: 28,
      rawDx: 150,
      rawDy: -80,
      pageWidth: 800,
      pageHeight: 600,
      preserveAspect: true,
    });
    expect(resized.y).toBe(0);
    expect(resized.height).toBe(60);
    expect(resized.width).toBeCloseTo(120, 1);
    expect(resized.width / resized.height).toBeCloseTo(2, 3);
    expect(resized.x + resized.width).toBeLessThanOrEqual(800);

    // Tiny sticker near left edge never goes negative
    const tinySticker = computeResizedBoxRect({
      corner: "nw",
      startX: 5,
      startY: 5,
      startWidth: 16,
      startHeight: 16,
      minWidth: 28,
      minHeight: 28,
      rawDx: 10,
      rawDy: 10,
      pageWidth: 800,
      pageHeight: 600,
      preserveAspect: false,
    });
    expect(tinySticker.x).toBeGreaterThanOrEqual(0);
    expect(tinySticker.y).toBeGreaterThanOrEqual(0);
    expect(tinySticker.x + tinySticker.width).toBeLessThanOrEqual(800);
    expect(tinySticker.y + tinySticker.height).toBeLessThanOrEqual(600);
  });
});

describe("regression P2 #9, P2 #10, P2 #11 & P3 #13: blank-fill guides, tail no-op undo, min-dim sync, NaN guard, wordless & ZWJ emoji", () => {
  it("suppresses dashed guide lines when a blank-fill bubble contains text (and keeps them in worksheet mode)", () => {
    const filledBlank = createBubbleDefaults("blank-fill", {
      id: "bf-filled",
      x: 50,
      y: 50,
      width: 210,
      height: 92,
      text: "Příliš žluťoučký kůň",
    });

    const svgFilled = buildBubbleSvg(filledBlank, { worksheetBlankBubbles: false });
    expect(svgFilled.guideLinesY).toBeUndefined();
    expect(
      shouldRenderBubbleGuideLines({
        variant: "blank-fill",
        text: filledBlank.text,
        worksheetBlankBubbles: false,
        isEditing: false,
        guideLinesY: [60, 80],
      }),
    ).toBe(false);

    const svgWorksheet = buildBubbleSvg(filledBlank, { worksheetBlankBubbles: true });
    expect(svgWorksheet.guideLinesY?.length).toBeGreaterThanOrEqual(2);
    expect(
      shouldRenderBubbleGuideLines({
        variant: "blank-fill",
        text: filledBlank.text,
        worksheetBlankBubbles: true,
        isEditing: false,
        guideLinesY: svgWorksheet.guideLinesY,
      }),
    ).toBe(true);

    // Empty blank-fill bubble still renders guide lines
    const emptyBlank = createBubbleDefaults("blank-fill", {
      id: "bf-empty",
      x: 50,
      y: 50,
      width: 210,
      height: 92,
      text: "",
    });
    const svgEmpty = buildBubbleSvg(emptyBlank, { worksheetBlankBubbles: false });
    expect(svgEmpty.guideLinesY?.length).toBeGreaterThanOrEqual(2);
    expect(
      shouldRenderBubbleGuideLines({
        variant: "blank-fill",
        text: "",
        worksheetBlankBubbles: false,
        isEditing: false,
        guideLinesY: svgEmpty.guideLinesY,
      }),
    ).toBe(true);

    // Narrow empty blank-fill guide lines never invert x1 > x2
    const narrowRange = computeGuideLineXRange({ x: 10, width: 4 });
    expect(narrowRange.x1).toBeLessThanOrEqual(narrowRange.x2);
    const zeroRange = computeGuideLineXRange({ x: 10, width: 0 });
    expect(zeroRange.x1).toBe(zeroRange.x2);
  });

  it("guards TailHandle finishDrag with hasMoved so no-op clicks never push undo entries", async () => {
    const src = await readRepoFile("../src/components/Canvas/TailHandle.tsx");
    expect(src).toContain("hasMoved: boolean");
    expect(src).toContain("if (drag.hasMoved)");
  });

  it("keeps body and tail connected on sub-12px bubbles and guards NaN dimensions in fitBubbleText", () => {
    const tinyBubble = createBubbleDefaults("speech", {
      id: "tiny-8x8",
      x: 100,
      y: 100,
      width: 8,
      height: 8,
      tail: { enabled: true, tipX: 106, tipY: 140, bend: 15, style: "curved" },
    });
    const svg = buildBubbleSvg(tinyBubble);
    expect(parseSvgSubpaths(svg.combinedPath).length).toBe(1);

    const nanFit = fitBubbleText(
      "Hello",
      Number.NaN,
      Number.NaN,
      "Comic Relief",
      15,
      "speech",
    );
    expect(nanFit.lines).toEqual(["Hello"]);
    expect(nanFit.overflow).toBe(false);
    expect(Number.isFinite(nanFit.fontSize)).toBe(true);
    expect(Number.isFinite(nanFit.measuredWidth)).toBe(true);
  });

  it("hides dialogue bubbles in wordlessMode while keeping blank-fill boxes and preserves ZWJ emoji clusters", () => {
    expect(isBubbleHiddenByWordlessMode("speech", true)).toBe(true);
    expect(isBubbleHiddenByWordlessMode("thought", true)).toBe(true);
    expect(isBubbleHiddenByWordlessMode("caption", true)).toBe(true);
    expect(isBubbleHiddenByWordlessMode("blank-fill", true)).toBe(false);
    expect(isBubbleHiddenByWordlessMode("speech", false)).toBe(false);

    // ZWJ family emoji must never be torn apart mid-sequence across wrapped lines
    const family = "👨‍👩‍👧‍👦";
    const emojiFit = fitBubbleText(
      family.repeat(8),
      40,
      24,
      "Comic Relief",
      15,
      "speech",
    );
    expect(emojiFit.lines.length).toBeGreaterThanOrEqual(1);
    for (const line of emojiFit.lines) {
      expect(line.startsWith("\u200D")).toBe(false);
      expect(line.endsWith("\u200D")).toBe(false);
      // Every line consists solely of intact family emoji clusters
      expect(line.replaceAll(family, "")).toBe("");
    }
    expect(emojiFit.lines.join("")).toBe(family.repeat(8));
  });
});

describe("16-variant bubble library: accentPaths, polybool tails, UiStore pendingBubbleVariant & schema", () => {
  it("generates accentPaths for double-border, ribbon, sticky-note, and focus-lines", () => {
    const doubleBorder = buildBubbleSvg(
      createBubbleDefaults("double-border", { id: "db1", width: 200, height: 100 }),
    );
    expect(doubleBorder.accentPaths?.length).toBe(1);
    expect(doubleBorder.accentPaths![0].startsWith("M ")).toBe(true);
    expect(doubleBorder.accentPaths![0].endsWith("Z")).toBe(true);

    const ribbon = buildBubbleSvg(
      createBubbleDefaults("ribbon", { id: "rb1", width: 240, height: 60 }),
    );
    expect(ribbon.accentPaths?.length).toBe(2);

    const sticky = buildBubbleSvg(
      createBubbleDefaults("sticky-note", { id: "sn1", width: 180, height: 130 }),
    );
    expect(sticky.accentPaths?.length).toBe(1);
    expect(sticky.accentPaths![0].startsWith("M ")).toBe(true);

    const focus = buildBubbleSvg(
      createBubbleDefaults("focus-lines", { id: "fl1", width: 210, height: 118, seed: 99 }),
    );
    expect(focus.accentPaths).toBeDefined();
    expect(focus.accentPaths!.length).toBeGreaterThanOrEqual(18);
  });

  it("unions new tail-bearing variants cleanly with tails into a single subpath", () => {
    for (const variant of [
      "round-rect",
      "radio",
      "wavy",
      "burst",
      "double-border",
    ] as const) {
      const bubble = createBubbleDefaults(variant, {
        id: `new-tail-${variant}`,
        x: 100,
        y: 80,
        width: 210,
        height: 110,
        seed: 55,
        tail: {
          enabled: true,
          tipX: 180,
          tipY: 250,
          bend: variant === "radio" || variant === "burst" ? 0 : 22,
          style: variant === "radio" || variant === "burst" ? "straight" : "curved",
        },
      });
      const svg = buildBubbleSvg(bubble);
      const subpaths = parseSvgSubpaths(svg.combinedPath);
      expect(subpaths.length).toBe(1);
      expect(svg.combinedPath).not.toBe(svg.bodyPath);
      expect(svg.combinedPath).toContain("250");
    }
  });

  it("tracks pendingBubbleVariant in UiStore, resolves bubble placement tool, and validates all 16 variants", () => {
    const uiStore = createUiStore();
    expect(uiStore.getState().pendingBubbleVariant).toBe("speech");

    for (const variant of ALL_BUBBLE_VARIANTS) {
      expect(BubbleVariantSchema.safeParse(variant).success).toBe(true);
      uiStore.getState().setPendingBubbleVariant(variant);
      expect(uiStore.getState().pendingBubbleVariant).toBe(variant);
      expect(toolToBubbleVariant("bubble", uiStore.getState().pendingBubbleVariant)).toBe(
        variant,
      );
    }

    // Legacy tool IDs continue mapping cleanly regardless of pendingBubbleVariant
    expect(toolToBubbleVariant("thought", "ribbon")).toBe("thought");
    expect(toolToBubbleVariant("shout", "ribbon")).toBe("shout");
    expect(toolToBubbleVariant("caption", "ribbon")).toBe("caption");
    expect(toolToBubbleVariant("sfx", "ribbon")).toBe("sfx");
    expect(toolToBubbleVariant("blank-fill", "ribbon")).toBe("blank-fill");
  });
});
