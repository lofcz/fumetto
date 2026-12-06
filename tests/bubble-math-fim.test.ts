import { describe, expect, it } from "@rstest/core";
import {
  createDemoStarterDocument,
  DEMO_STARTER_IDS,
} from "@/demo/demoStarters";
import { exportPageSvg } from "@/export/exportImage";
import {
  buildBubbleSvg,
  createBubbleDefaults,
  shouldRenderBubbleGuideLines,
} from "@/geometry/bubbles";
import { createPythagorasMathStarter } from "@/model/starterComics";
import type { FumettoLocale } from "@/types/comic";
import {
  ensureMathLiveLoaded,
  formatBubblePlainFallback,
  getMathLiveVersion,
  isMathLiveLoaded,
  normalizeMathFimLatex,
  parseBubbleRichSegments,
  rasterizeRichBubbleToImage,
  renderBubbleRichHtml,
  renderLatexToMarkup,
  subscribeMathLiveLoaded,
  textContainsMathOrFim,
  textHasPartialFimBlanks,
  wrapSelectionAsFimBlank,
} from "@/utils/bubbleMathFim";

describe("bubbleMathFim — pure parsing & detection", () => {
  it("parses prose FIM blanks [[answer]] and [blank]", () => {
    expect(parseBubbleRichSegments("Plants use [[chloroplasts]] to make [blank]!")).toEqual([
      { kind: "text", value: "Plants use " },
      { kind: "fim-blank", answer: "chloroplasts" },
      { kind: "text", value: " to make " },
      { kind: "fim-blank", answer: "" },
      { kind: "text", value: "!" },
    ]);

    expect(parseBubbleRichSegments("Fill [[___]] and [BLANK]")).toEqual([
      { kind: "text", value: "Fill " },
      { kind: "fim-blank", answer: "" },
      { kind: "text", value: " and " },
      { kind: "fim-blank", answer: "" },
    ]);
  });

  it("parses inline $...$, display $$...$$, \\(...\\), and \\[...\\] math", () => {
    expect(parseBubbleRichSegments("Compute $a^2 + b^2 = c^2$ now.")).toEqual([
      { kind: "text", value: "Compute " },
      { kind: "math", latex: "a^2 + b^2 = c^2", display: false, hasBlanks: false },
      { kind: "text", value: " now." },
    ]);

    expect(parseBubbleRichSegments("Formula:\n$$\\frac{a}{b} = c$$")).toEqual([
      { kind: "text", value: "Formula:\n" },
      { kind: "math", latex: "\\frac{a}{b} = c", display: true, hasBlanks: false },
    ]);

    expect(parseBubbleRichSegments("Inline \\(x+1\\) and block \\[y^2 = 9\\]")).toEqual([
      { kind: "text", value: "Inline " },
      { kind: "math", latex: "x+1", display: false, hasBlanks: false },
      { kind: "text", value: " and block " },
      { kind: "math", latex: "y^2 = 9", display: true, hasBlanks: false },
    ]);
  });

  it("detects math blanks: \\box, \\boxed{5}, \\blank{x+1}, [[25]], [blank]", () => {
    const cases = [
      "$a^2 + b^2 = \\box$",
      "$3^2 + 4^2 = \\boxed{5}^2$",
      "$f(x) = \\blank{x+1}$",
      "$\\frac{\\blank{3}}{4} = 0.75$",
      "$3^2 + 4^2 = [[25]]$",
      "$c = [blank]$",
      "$$\\sqrt{3^2 + 4^2} = \\blank{5}$$",
    ];

    for (const sample of cases) {
      const segs = parseBubbleRichSegments(sample);
      expect(segs).toHaveLength(1);
      expect(segs[0].kind).toBe("math");
      if (segs[0].kind === "math") {
        expect(segs[0].hasBlanks).toBe(true);
      }
      expect(textHasPartialFimBlanks(sample)).toBe(true);
      expect(textContainsMathOrFim(sample)).toBe(true);
    }
  });

  it("handles mixed prose + math FIM cleanly", () => {
    const text = "In a [[right triangle]], $a^2 + b^2 = \\blank{c^2}$ and $3^2 + 4^2 = \\box$!";
    expect(parseBubbleRichSegments(text)).toEqual([
      { kind: "text", value: "In a " },
      { kind: "fim-blank", answer: "right triangle" },
      { kind: "text", value: ", " },
      { kind: "math", latex: "a^2 + b^2 = \\blank{c^2}", display: false, hasBlanks: true },
      { kind: "text", value: " and " },
      { kind: "math", latex: "3^2 + 4^2 = \\box", display: false, hasBlanks: true },
      { kind: "text", value: "!" },
    ]);
  });

  it("distinguishes bare \\box from \\boxplus / \\\\box and ignores currency like $5 and $10", () => {
    expect(normalizeMathFimLatex("a \\boxplus b").hasBlanks).toBe(false);
    expect(normalizeMathFimLatex("a \\\\box").hasBlanks).toBe(false);
    expect(normalizeMathFimLatex("a + \\box").hasBlanks).toBe(true);
    expect(normalizeMathFimLatex("a + \\box").latex).toContain("fumetto-math-blank--empty");

    expect(textContainsMathOrFim("Tickets cost $5 and $10 today.")).toBe(false);
    expect(textHasPartialFimBlanks("Tickets cost $5 and $10 today.")).toBe(false);
  });

  it("returns accurate textHasPartialFimBlanks true vs false", () => {
    expect(textHasPartialFimBlanks("")).toBe(false);
    expect(textHasPartialFimBlanks("Ordinary comic dialogue!")).toBe(false);
    expect(textHasPartialFimBlanks("Pure math $a^2 + b^2 = c^2$ with no blanks.")).toBe(false);
    expect(textContainsMathOrFim("Pure math $a^2 + b^2 = c^2$ with no blanks.")).toBe(true);

    expect(textHasPartialFimBlanks("Leaves contain [[chloroplasts]].")).toBe(true);
    expect(textHasPartialFimBlanks("Fill in [blank].")).toBe(true);
    expect(textHasPartialFimBlanks("Solve $3^2 + 4^2 = \\box$.")).toBe(true);
    expect(textHasPartialFimBlanks("Solve $3^2 + 4^2 = \\blank{25}$.")).toBe(true);
    expect(textHasPartialFimBlanks("Solve $c = \\boxed{5}$.")).toBe(true);
  });
});

describe("bubbleMathFim — wrapSelectionAsFimBlank", () => {
  it("wraps highlighted prose in [[...]] and preserves surrounding spaces", () => {
    const input = "Plants use chloroplasts for photosynthesis.";
    const start = input.indexOf("chloroplasts");
    const end = start + "chloroplasts".length;
    const res = wrapSelectionAsFimBlank(input, start, end);
    expect(res.text).toBe("Plants use [[chloroplasts]] for photosynthesis.");
    expect(res.text.slice(res.selectionStart, res.selectionEnd)).toBe("chloroplasts");

    // Trailing space stays outside [[...]]
    const resSpaced = wrapSelectionAsFimBlank(input, start, end + 1);
    expect(resSpaced.text).toBe("Plants use [[chloroplasts]] for photosynthesis.");
  });

  it("wraps highlighted text inside $...$ using \\blank{...}", () => {
    const input = "Check $3^2 + 4^2 = 25$!";
    const start = input.indexOf("25");
    const end = start + 2;
    const res = wrapSelectionAsFimBlank(input, start, end);
    expect(res.text).toBe("Check $3^2 + 4^2 = \\blank{25}$!");
    expect(res.text.slice(res.selectionStart, res.selectionEnd)).toBe("25");
  });

  it("inserts [[___]] on empty selection in prose and \\box inside math", () => {
    const prose = "The answer is .";
    const proseRes = wrapSelectionAsFimBlank(prose, 14, 14);
    expect(proseRes.text).toBe("The answer is [[___]].");
    expect(proseRes.text.slice(proseRes.selectionStart, proseRes.selectionEnd)).toBe("___");

    const math = "$a^2 + b^2 = $";
    const mathRes = wrapSelectionAsFimBlank(math, 13, 13);
    expect(mathRes.text).toBe("$a^2 + b^2 = \\box$");
    expect(mathRes.selectionStart).toBe(17);
    expect(mathRes.selectionEnd).toBe(17);
  });

  it("wraps a whole selected $...$ token into $\\blank{...}$ instead of invalid [[$...$]]", () => {
    const input = "Result: $25$ m.";
    const start = input.indexOf("$25$");
    const end = start + "$25$".length;
    const res = wrapSelectionAsFimBlank(input, start, end);
    expect(res.text).toBe("Result: $\\blank{25}$ m.");
    expect(res.text.slice(res.selectionStart, res.selectionEnd)).toBe("25");
  });
});

describe("bubbleMathFim — plain fallback formatting", () => {
  it("formats answers legibly in normal mode and blanks as ________ in worksheet mode", () => {
    const sample = "In [[Pythagoras]], $3^2 + 4^2 = \\blank{25}$ and $c = \\box$.";
    expect(formatBubblePlainFallback(sample, false)).toBe(
      "In Pythagoras, 3² + 4² = 25 and c = ________.",
    );
    expect(formatBubblePlainFallback(sample, true)).toBe(
      "In ________, 3² + 4² = ________ and c = ________.",
    );
  });

  it("formats fractions and square roots cleanly for Canvas2D fallback", () => {
    expect(formatBubblePlainFallback("$\\frac{a}{b} = \\sqrt{25}$", false)).toBe("a/b = √25");
    expect(formatBubblePlainFallback("$\\frac{\\blank{3}}{4}$", true)).toBe("________/4");
  });
});

describe("bubbleMathFim — live @lofcz/mathlive integration", () => {
  it("lazy-loads mathlive, notifies subscribers, and emits valid .ML__ markup", async () => {
    let notified = 0;
    const unsub = subscribeMathLiveLoaded(() => {
      notified += 1;
    });

    const initialVersion = getMathLiveVersion();
    const mod = await ensureMathLiveLoaded();
    unsub();

    expect(typeof mod.convertLatexToMarkup).toBe("function");
    expect(isMathLiveLoaded()).toBe(true);
    expect(getMathLiveVersion()).toBeGreaterThanOrEqual(initialVersion);
    if (initialVersion === 0) {
      expect(notified).toBeGreaterThanOrEqual(1);
    }

    const frac = renderLatexToMarkup("\\frac{a}{b}", false);
    expect(frac).not.toBeNull();
    expect(frac).toContain("ML__latex");
    expect(frac).toContain("ML__mfrac");
    expect(frac).not.toContain("ML__error");

    const boxNorm = normalizeMathFimLatex("a^2 + b^2 = \\box");
    const boxMarkup = renderLatexToMarkup(boxNorm.latex, false);
    expect(boxMarkup).not.toBeNull();
    expect(boxMarkup).toContain("ML__latex");
    expect(boxMarkup).toContain("fumetto-math-blank");
    expect(boxMarkup).toContain("fumetto-math-blank--empty");
    expect(boxMarkup).not.toContain("ML__error");

    const blankNorm = normalizeMathFimLatex("\\blank{25}");
    const blankMarkup = renderLatexToMarkup(blankNorm.latex, false);
    expect(blankMarkup).not.toBeNull();
    expect(blankMarkup).toContain("ML__latex");
    expect(blankMarkup).toContain("fumetto-math-blank");
    expect(blankMarkup).toContain("25");
    expect(blankMarkup).not.toContain("ML__error");
  });

  it("renders rich HTML with teacher vs worksheet & coloring classes and escapes unsafe HTML", async () => {
    await ensureMathLiveLoaded();

    const text = "Check <script>alert(1)</script> [[hypotenuse]]: $3^2 + 4^2 = \\blank{25}$";
    const teacherHtml = renderBubbleRichHtml(text, { worksheetMode: false });
    expect(teacherHtml).toContain("fumetto-rich-bubble--teacher");
    expect(teacherHtml).not.toContain("<script>");
    expect(teacherHtml).toContain("&lt;script&gt;");
    expect(teacherHtml).toContain('class="fumetto-fim-blank"');
    expect(teacherHtml).toContain("hypotenuse");
    expect(teacherHtml).toContain("ML__mathlive");
    expect(teacherHtml).toContain("ML__latex");
    expect(teacherHtml).toContain("fumetto-math-blank");

    const worksheetHtml = renderBubbleRichHtml(text, {
      worksheetMode: true,
      coloringMode: true,
    });
    expect(worksheetHtml).toContain("fumetto-rich-bubble--worksheet");
    expect(worksheetHtml).toContain("fumetto-rich-bubble--coloring");
    expect(worksheetHtml).toContain("fumetto-math-blank");
  });

  it("returns null safely from rasterizeRichBubbleToImage in Node without DOM", async () => {
    const img = await rasterizeRichBubbleToImage({
      text: "$3^2 + 4^2 = 5^2$",
      width: 240,
      height: 80,
      fontSize: 16,
      fontFamily: "sans-serif",
      worksheetMode: false,
    });
    expect(img).toBeNull();
  });
});

describe("bubbleMathFim — geometry, exporter & Pythagoras starter integration", () => {
  it("omits full-bubble guideLinesY for partial-FIM bubbles in worksheet mode while keeping full-bubble blanks", () => {
    const partialBubble = createBubbleDefaults("speech", {
      text: "Squares match the [[hypotenuse]]: $a^2 + \\blank{b^2} = c^2$.",
      width: 300,
      height: 100,
    });
    const plainBubble = createBubbleDefaults("speech", {
      text: "Hello from a normal speech bubble!",
      width: 300,
      height: 100,
    });

    const partialGeo = buildBubbleSvg(partialBubble, { worksheetBlankBubbles: true });
    expect(partialGeo.guideLinesY).toBeUndefined();
    expect(
      shouldRenderBubbleGuideLines({
        variant: partialBubble.variant,
        text: partialBubble.text,
        worksheetBlankBubbles: true,
        isEditing: false,
        guideLinesY: [20, 40],
      }),
    ).toBe(false);

    const plainGeo = buildBubbleSvg(plainBubble, { worksheetBlankBubbles: true });
    expect(plainGeo.guideLinesY?.length).toBeGreaterThan(0);
    expect(
      shouldRenderBubbleGuideLines({
        variant: plainBubble.variant,
        text: plainBubble.text,
        worksheetBlankBubbles: true,
        isEditing: false,
        guideLinesY: plainGeo.guideLinesY,
      }),
    ).toBe(true);
  });

  it("builds the Pythagoras Math & LaTeX FIM starter across all 4 locales and exports partial FIM cleanly", async () => {
    expect(DEMO_STARTER_IDS).toContain("pythagoras-math");
    const locales: readonly FumettoLocale[] = ["en", "cs", "sk", "pl"];
    for (const locale of locales) {
      const doc = createPythagorasMathStarter(locale);
      const viaDemo = createDemoStarterDocument("pythagoras-math", locale);
      expect(doc.format).toBe("classroom-16x9");
      expect(doc.themeId).toBe("dyslexia-contrast");
      expect(viaDemo.pages[0].bubbles).toHaveLength(4);
      const panels = Object.values(doc.pages[0].panels);
      expect(panels).toHaveLength(4);
      panels.forEach((p, idx) => {
        expect(p.imageUrl).toContain(`pythagoras-${idx + 1}.webp`);
      });
      for (const bubble of doc.pages[0].bubbles) {
        expect(textContainsMathOrFim(bubble.text)).toBe(true);
        expect(textHasPartialFimBlanks(bubble.text)).toBe(true);
      }
    }

    const enDoc = createPythagorasMathStarter("en");
    const svgRes = await exportPageSvg(enDoc.pages[0], enDoc, {
      worksheetBlankBubbles: true,
      embedImages: false,
    });
    expect(svgRes.svg).toContain("________");
    expect(svgRes.svg).not.toContain("[[right triangle]]");
    expect(svgRes.svg).not.toContain("\\blank{25}");
    expect(svgRes.svg).not.toContain("stroke-dasharray=\"4 4\"");
  });
});
