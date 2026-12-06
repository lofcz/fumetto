/**
 * Rich comic bubble LaTeX math (MathLive) and Fill-in-the-Middle (FIM) blanks.
 *
 * - Lazy-loads `@lofcz/mathlive` (`mathlive` + `mathlive/static.css` + `mathlive/fonts.css`)
 *   so non-math comics and SSR/Node tests incur zero startup overhead.
 * - Pure parsing & formatting utilities have zero DOM dependencies and are fully
 *   unit-testable in Node / Rstest.
 * - Includes an async SVG `<foreignObject>` -> Image rasterizer (modeled on Fika's
 *   `mathSvgRaster.ts`) so PNG / PDF / Thumbnail Canvas2D exports paint crisp
 *   typeset LaTeX and FIM write-in boxes without tainting the canvas.
 */

export type ConvertLatexToMarkup = (
  latex: string,
  options?: {
    defaultMode?: "inline-math" | "math" | "text";
  },
) => string;

export interface MathLiveModule {
  convertLatexToMarkup: ConvertLatexToMarkup;
  convertLatexToMathMl?: (latex: string, options?: { generateID?: boolean }) => string;
  MathfieldElement?: {
    fontsDirectory: string | null;
    soundsDirectory: string | null;
    stylesheetScope: string | null;
  };
}

export type BubbleRichSegment =
  | { kind: "text"; value: string }
  | { kind: "fim-blank"; answer: string }
  | { kind: "math"; latex: string; display: boolean; hasBlanks: boolean };

export interface BubbleRichRenderOptions {
  worksheetMode: boolean;
  coloringMode?: boolean;
}

export interface FimSelectionResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface MathDelimiterRange {
  start: number;
  end: number;
  contentStart: number;
  contentEnd: number;
  display: boolean;
}

export interface NormalizedMathFimResult {
  latex: string;
  hasBlanks: boolean;
  blankCount: number;
}

export interface RasterizeRichBubbleOptions {
  text: string;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
  fontWeight?: number | string;
  textAlign?: "left" | "center" | "right";
  color?: string;
  lineHeight?: number;
  worksheetMode: boolean;
  coloringMode?: boolean;
  dpr?: number;
}

// ---------------------------------------------------------------------------
// Lazy MathLive Loader
// ---------------------------------------------------------------------------

let mathliveMod: MathLiveModule | null = null;
let mathliveLoadPromise: Promise<MathLiveModule> | null = null;
let mathliveVersion = 0;
const mathliveListeners = new Set<() => void>();

function notifyMathLiveListeners(): void {
  mathliveVersion += 1;
  for (const listener of Array.from(mathliveListeners)) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors so all listeners are notified.
    }
  }
}

export function isMathLiveLoaded(): boolean {
  return mathliveMod !== null;
}

export function getMathLiveVersion(): number {
  return mathliveVersion;
}

export function subscribeMathLiveLoaded(listener: () => void): () => void {
  mathliveListeners.add(listener);
  return () => {
    mathliveListeners.delete(listener);
  };
}

/**
 * Lazily load `@lofcz/mathlive` and (in browser environments) its static layout
 * and KaTeX font stylesheets. Safe to call repeatedly; concurrent calls share
 * the same promise.
 */
export function ensureMathLiveLoaded(): Promise<MathLiveModule> {
  if (mathliveMod) return Promise.resolve(mathliveMod);
  if (mathliveLoadPromise) return mathliveLoadPromise;

  const isBrowser = typeof document !== "undefined";
  const cssLoads: Array<Promise<unknown>> = isBrowser
    ? [
        import("mathlive/static.css").catch(() => undefined),
        import("mathlive/fonts.css").catch(() => undefined),
      ]
    : [];

  mathliveLoadPromise = Promise.all([import("mathlive"), ...cssLoads])
    .then(([mod]) => {
      const resolved = mod as unknown as MathLiveModule;
      if (isBrowser && resolved.MathfieldElement) {
        try {
          resolved.MathfieldElement.fontsDirectory = null;
          resolved.MathfieldElement.soundsDirectory = null;
          resolved.MathfieldElement.stylesheetScope =
            ":is(#fumetto-shell, .fumetto-root, .fumetto-embed-root, .fumetto-embed-portal)";
        } catch {
          // Ignore read-only module namespaces or test mocks.
        }
      }
      mathliveMod = resolved;
      resetMathSvgRasterCache();
      notifyMathLiveListeners();

      if (isBrowser && document.fonts) {
        try {
          for (const face of document.fonts as unknown as Iterable<FontFace>) {
            if (face.status === "unloaded" && /KaTeX/i.test(face.family)) {
              void face.load().catch(() => undefined);
            }
          }
          if (document.fonts.status === "loading") {
            void document.fonts.ready
              .then(() => {
                resetMathSvgRasterCache();
                notifyMathLiveListeners();
              })
              .catch(() => undefined);
          }
        } catch {
          // Ignore non-iterable document.fonts implementations.
        }
      }

      return resolved;
    })
    .catch((err) => {
      mathliveLoadPromise = null;
      throw err;
    });

  return mathliveLoadPromise;
}

/**
 * Synchronously render LaTeX to MathLive static `.ML__*` HTML markup once
 * `ensureMathLiveLoaded()` has resolved. Returns `null` if MathLive is not
 * loaded yet.
 */
export function renderLatexToMarkup(latex: string, displayMode = false): string | null {
  if (!mathliveMod) return null;
  try {
    return mathliveMod.convertLatexToMarkup(latex, {
      defaultMode: displayMode ? "math" : "inline-math",
    });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Pure Delimiter & FIM Parsers (Node-safe, zero DOM)
// ---------------------------------------------------------------------------

const MATH_BLANK_EMPTY_TEX =
  "\\mathord{\\htmlClass{fumetto-math-blank fumetto-math-blank--empty}{\\phantom{00}}}";

function isBlankPlaceholderOnly(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length === 0 || /^_+$/.test(trimmed);
}

function makeMathBlankTex(answer: string): string {
  const trimmed = answer.trim();
  if (isBlankPlaceholderOnly(trimmed)) {
    return MATH_BLANK_EMPTY_TEX;
  }
  return `\\mathord{\\htmlClass{fumetto-math-blank}{${trimmed}}}`;
}

/** Read a balanced `{...}` group starting at `openBraceIndex`. */
function readBraceGroup(
  input: string,
  openBraceIndex: number,
): { body: string; end: number } | null {
  if (input[openBraceIndex] !== "{") return null;
  let depth = 1;
  let pos = openBraceIndex + 1;
  while (pos < input.length && depth > 0) {
    const ch = input[pos];
    if (ch === "\\") {
      pos += 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    pos += 1;
  }
  if (depth !== 0) return null;
  return {
    body: input.slice(openBraceIndex + 1, pos - 1),
    end: pos,
  };
}

/**
 * Read one explicitly delimited math range (`$$...$$`, `$...$`, `\(...\)`,
 * `\[...\]`) starting at `start`. Avoids mistaking currency like `$5 and $10`
 * for an inline formula.
 */
export function readMathRangeAt(
  input: string,
  start: number,
  limit = input.length,
): MathDelimiterRange | undefined {
  let close: string;
  let display = false;

  if (input.startsWith("$$", start)) {
    close = "$$";
    display = true;
  } else if (input[start] === "$") {
    close = "$";
    display = false;
  } else if (input.startsWith("\\(", start)) {
    close = "\\)";
    display = false;
  } else if (input.startsWith("\\[", start)) {
    close = "\\]";
    display = true;
  } else {
    return undefined;
  }

  const contentStart = start + close.length;
  for (let pos = contentStart; pos + close.length <= limit; ) {
    // Reject paragraph breaks inside single-$ inline math.
    if (close === "$" && input[pos] === "\n" && input[pos + 1] === "\n") {
      return undefined;
    }

    if (input.startsWith(close, pos)) {
      if (close === "$") {
        // Avoid matching currency pairs like "$5 and $10" where the second '$'
        // is preceded by whitespace and immediately followed by a digit.
        const prevChar = pos > contentStart ? input[pos - 1] : "";
        const nextChar = pos + 1 < limit ? input[pos + 1] : "";
        if (/\s/.test(prevChar) && /[0-9]/.test(nextChar)) {
          pos += 1;
          continue;
        }
      }
      if (pos === contentStart) return undefined;
      return {
        start,
        end: pos + close.length,
        contentStart,
        contentEnd: pos,
        display,
      };
    }

    pos += input[pos] === "\\" ? 2 : 1;
  }

  return undefined;
}

/** Find all explicitly delimited math ranges in `input`. */
export function findMathRanges(input: string): MathDelimiterRange[] {
  const ranges: MathDelimiterRange[] = [];
  for (let pos = 0; pos < input.length; ) {
    if (input[pos] === "\\" && input[pos + 1] === "$") {
      pos += 2;
      continue;
    }
    const range = readMathRangeAt(input, pos);
    if (range) {
      ranges.push(range);
      pos = range.end;
      continue;
    }
    pos += input[pos] === "\\" ? 2 : 1;
  }
  return ranges;
}

/**
 * Normalize FIM blank tokens inside a math LaTeX string for MathLive
 * `convertLatexToMarkup`:
 * - Bare `\box` (not followed by ASCII letters like `\boxed` / `\boxplus`) -> empty write-in box
 * - `\blank{answer}` -> `.fumetto-math-blank` (or empty box if body empty/underscores)
 * - `\boxed{answer}` -> `.fumetto-math-blank` (or empty box if body empty/underscores)
 * - `[[answer]]` -> `.fumetto-math-blank` (or empty box if empty/underscores)
 * - `[blank]` -> empty write-in box
 * - `___` (3+ underscores) -> empty write-in box
 */
export function normalizeMathFimLatex(latex: string): NormalizedMathFimResult {
  let out = "";
  let blankCount = 0;

  for (let i = 0; i < latex.length; ) {
    const ch = latex[i];

    if (ch === "\\") {
      // Preserve explicit TeX line breaks `\\` so `\\box` is NOT treated as `\box`.
      if (latex[i + 1] === "\\") {
        out += "\\\\";
        i += 2;
        continue;
      }

      let j = i + 1;
      while (j < latex.length && /[A-Za-z]/.test(latex[j])) {
        j += 1;
      }

      if (j === i + 1) {
        // Control symbol like `\{`, `\}`, `\,`, `\$`
        out += latex.slice(i, Math.min(latex.length, i + 2));
        i += 2;
        continue;
      }

      const cmd = latex.slice(i + 1, j);

      if (cmd === "box") {
        out += MATH_BLANK_EMPTY_TEX;
        blankCount += 1;
        i = j;
        continue;
      }

      if (cmd === "blank" || cmd === "boxed") {
        let bracePos = j;
        while (bracePos < latex.length && /\s/.test(latex[bracePos])) {
          bracePos += 1;
        }
        const group = readBraceGroup(latex, bracePos);
        if (group) {
          out += makeMathBlankTex(group.body);
          blankCount += 1;
          i = group.end;
          continue;
        }
      }

      out += latex.slice(i, j);
      i = j;
      continue;
    }

    if (ch === "[" && latex[i + 1] === "[") {
      const closeIdx = latex.indexOf("]]", i + 2);
      if (closeIdx !== -1) {
        const inner = latex.slice(i + 2, closeIdx);
        out += makeMathBlankTex(inner);
        blankCount += 1;
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === "[" && latex.slice(i, i + 7).toLowerCase() === "[blank]") {
      out += MATH_BLANK_EMPTY_TEX;
      blankCount += 1;
      i += 7;
      continue;
    }

    if (ch === "_" && latex[i + 1] === "_" && latex[i + 2] === "_") {
      let end = i + 3;
      while (end < latex.length && latex[end] === "_") {
        end += 1;
      }
      out += MATH_BLANK_EMPTY_TEX;
      blankCount += 1;
      i = end;
      continue;
    }

    out += ch;
    i += 1;
  }

  return {
    latex: out,
    hasBlanks: blankCount > 0,
    blankCount,
  };
}

/**
 * Parse bubble text into ordered rich segments: plain prose text, prose FIM
 * blanks (`[[answer]]`, `[blank]`), and LaTeX math (`$...$`, `$$...$$`,
 * `\(...\)`, `\[...\]`).
 */
export function parseBubbleRichSegments(text: string): BubbleRichSegment[] {
  if (!text) return [];

  const segments: BubbleRichSegment[] = [];
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      segments.push({ kind: "text", value: text.slice(textStart, end) });
    }
  };

  for (let pos = 0; pos < text.length; ) {
    const ch = text[pos];

    // Escaped dollar or bracket in prose: skip past escape pair.
    if (ch === "\\" && (text[pos + 1] === "$" || text[pos + 1] === "[")) {
      if (text[pos + 1] === "[") {
        // Check if `\[...\]` is a valid display math range first!
        const mathRange = readMathRangeAt(text, pos);
        if (mathRange) {
          flushText(mathRange.start);
          const latex = text.slice(mathRange.contentStart, mathRange.contentEnd).trim();
          const { hasBlanks } = normalizeMathFimLatex(latex);
          segments.push({
            kind: "math",
            latex,
            display: mathRange.display,
            hasBlanks,
          });
          pos = mathRange.end;
          textStart = pos;
          continue;
        }
      }
      pos += 2;
      continue;
    }

    // Inline/display math delimiters: $...$, $$...$$, \(...\)
    if (ch === "$" || (ch === "\\" && text[pos + 1] === "(")) {
      const mathRange = readMathRangeAt(text, pos);
      if (mathRange) {
        flushText(mathRange.start);
        const latex = text.slice(mathRange.contentStart, mathRange.contentEnd).trim();
        const { hasBlanks } = normalizeMathFimLatex(latex);
        segments.push({
          kind: "math",
          latex,
          display: mathRange.display,
          hasBlanks,
        });
        pos = mathRange.end;
        textStart = pos;
        continue;
      }
    }

    // Prose FIM blanks: [[answer]]
    if (ch === "[" && text[pos + 1] === "[") {
      const closeIdx = text.indexOf("]]", pos + 2);
      if (closeIdx !== -1) {
        flushText(pos);
        const rawInner = text.slice(pos + 2, closeIdx);
        const trimmed = rawInner.trim();
        segments.push({
          kind: "fim-blank",
          answer: isBlankPlaceholderOnly(trimmed) ? "" : trimmed,
        });
        pos = closeIdx + 2;
        textStart = pos;
        continue;
      }
    }

    // Prose FIM blank: [blank] (case-insensitive)
    if (ch === "[" && text.slice(pos, pos + 7).toLowerCase() === "[blank]") {
      flushText(pos);
      segments.push({ kind: "fim-blank", answer: "" });
      pos += 7;
      textStart = pos;
      continue;
    }

    pos += 1;
  }

  flushText(text.length);
  return segments;
}

const QUICK_MATH_OR_FIM_HINT_RE = /[$\\[]/;

/** True when text contains LaTeX math or FIM blanks (`[[...]]`, `[blank]`). */
export function textContainsMathOrFim(text: string): boolean {
  if (!text || !QUICK_MATH_OR_FIM_HINT_RE.test(text)) return false;
  return parseBubbleRichSegments(text).some((seg) => seg.kind !== "text");
}

/**
 * True when text contains at least one partial Fill-in-the-Middle blank:
 * prose blanks (`[[answer]]`, `[blank]`) OR math blanks (`\box`, `\boxed{...}`,
 * `\blank{...}`, `[[...]]`, `[blank]`, `___` inside math delimiters).
 */
export function textHasPartialFimBlanks(text: string): boolean {
  if (!text || !QUICK_MATH_OR_FIM_HINT_RE.test(text)) return false;
  return parseBubbleRichSegments(text).some(
    (seg) => seg.kind === "fim-blank" || (seg.kind === "math" && seg.hasBlanks),
  );
}

// ---------------------------------------------------------------------------
// HTML Rendering
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderPendingMathFallbackHtml(latex: string, worksheetMode: boolean): string {
  const plain = formatMathLatexToPlain(latex, worksheetMode);
  return escapeHtml(plain);
}

/**
 * Render rich bubble text (prose + FIM blanks + MathLive LaTeX) into safe
 * XHTML-compliant HTML ready for DOM (`dangerouslySetInnerHTML`) or SVG
 * `<foreignObject>` rasterization.
 */
export function renderBubbleRichHtml(text: string, opts: BubbleRichRenderOptions): string {
  const rootClasses = [
    "fumetto-rich-bubble",
    opts.worksheetMode ? "fumetto-rich-bubble--worksheet" : "fumetto-rich-bubble--teacher",
    opts.coloringMode ? "fumetto-rich-bubble--coloring" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (!text) {
    return `<span class="${rootClasses}"></span>`;
  }

  const segments = parseBubbleRichSegments(text);
  const parts: string[] = [];

  for (const seg of segments) {
    if (seg.kind === "text") {
      parts.push(escapeHtml(seg.value).replace(/\r?\n/g, "<br/>"));
      continue;
    }

    if (seg.kind === "fim-blank") {
      if (!seg.answer) {
        parts.push(
          '<span class="fumetto-fim-blank fumetto-fim-blank--empty" aria-label="blank">&#8203;</span>',
        );
      } else {
        parts.push(
          `<span class="fumetto-fim-blank" data-fim-answer="${escapeHtmlAttr(seg.answer)}">${escapeHtml(seg.answer)}</span>`,
        );
      }
      continue;
    }

    // Math segment
    const normalized = normalizeMathFimLatex(seg.latex);
    const markup = renderLatexToMarkup(normalized.latex, seg.display);
    const mathClasses = [
      "fumetto-math",
      "ML__mathlive",
      seg.display ? "fumetto-math--display" : "",
      normalized.hasBlanks ? "fumetto-math--has-blanks" : "",
      markup === null ? "fumetto-math--pending" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const dataAttrs = `data-latex="${escapeHtmlAttr(seg.latex)}"${
      seg.display ? ' data-display="true"' : ""
    }${markup === null ? ' data-pending="true"' : ""}`;

    if (markup !== null) {
      parts.push(`<span class="${mathClasses}" ${dataAttrs}>${markup}</span>`);
    } else {
      parts.push(
        `<span class="${mathClasses}" ${dataAttrs}>${renderPendingMathFallbackHtml(
          seg.latex,
          opts.worksheetMode,
        )}</span>`,
      );
    }
  }

  return `<span class="${rootClasses}">${parts.join("")}</span>`;
}

// ---------------------------------------------------------------------------
// Editor Selection Helper
// ---------------------------------------------------------------------------

/**
 * Smartly wrap the current textarea selection as a Fill-in-the-Middle blank:
 * - Inside `$...$` / `$$...$$` / `\(...\)` / `\[...\]`:
 *   - Empty selection -> inserts `\box`
 *   - Non-empty selection -> wraps in `\blank{...}`
 * - In prose:
 *   - Empty (or whitespace-only) selection -> inserts `[[___]]` and selects `___`
 *   - Selecting an entire math expression like `$25$` -> turns into `$\blank{25}$`
 *   - Ordinary prose selection -> wraps core text in `[[...]]` (preserving outer spaces)
 */
export function wrapSelectionAsFimBlank(
  text: string,
  selStart: number,
  selEnd: number,
): FimSelectionResult {
  const len = text.length;
  const start = Math.max(0, Math.min(selStart, selEnd, len));
  const end = Math.max(start, Math.min(Math.max(selStart, selEnd), len));

  const mathRanges = findMathRanges(text);
  const enclosingMath = mathRanges.find(
    (range) => start >= range.contentStart && end <= range.contentEnd,
  );

  if (enclosingMath) {
    const selected = text.slice(start, end);
    if (selected.trim().length === 0) {
      const token = "\\box";
      const nextText = `${text.slice(0, start)}${token}${text.slice(end)}`;
      const caret = start + token.length;
      return { text: nextText, selectionStart: caret, selectionEnd: caret };
    }

    const leadingWs = selected.match(/^\s*/)?.[0] ?? "";
    const trailingWs = selected.match(/\s*$/)?.[0] ?? "";
    const core = selected.slice(leadingWs.length, selected.length - trailingWs.length);
    const wrapped = `${leadingWs}\\blank{${core}}${trailingWs}`;
    const nextText = `${text.slice(0, start)}${wrapped}${text.slice(end)}`;
    const innerStart = start + leadingWs.length + "\\blank{".length;
    return {
      text: nextText,
      selectionStart: innerStart,
      selectionEnd: innerStart + core.length,
    };
  }

  // Prose context
  const selected = text.slice(start, end);
  if (selected.trim().length === 0) {
    const token = "[[___]]";
    const nextText = `${text.slice(0, start)}${token}${text.slice(end)}`;
    return {
      text: nextText,
      selectionStart: start + 2,
      selectionEnd: start + 5,
    };
  }

  const leadingWs = selected.match(/^\s*/)?.[0] ?? "";
  const trailingWs = selected.match(/\s*$/)?.[0] ?? "";
  const core = selected.slice(leadingWs.length, selected.length - trailingWs.length);

  // If the user highlighted an entire math token including delimiters (e.g. `$25$`),
  // wrap its inner formula in `\blank{...}` so the math stays valid.
  const fullMath = readMathRangeAt(core, 0, core.length);
  if (fullMath && fullMath.start === 0 && fullMath.end === core.length) {
    const openDelim = core.slice(0, fullMath.contentStart);
    const closeDelim = core.slice(fullMath.contentEnd);
    const inner = core.slice(fullMath.contentStart, fullMath.contentEnd).trim();
    const wrapped = `${leadingWs}${openDelim}\\blank{${inner}}${closeDelim}${trailingWs}`;
    const nextText = `${text.slice(0, start)}${wrapped}${text.slice(end)}`;
    const innerStart = start + leadingWs.length + openDelim.length + "\\blank{".length;
    return {
      text: nextText,
      selectionStart: innerStart,
      selectionEnd: innerStart + inner.length,
    };
  }

  const wrapped = `${leadingWs}[[${core}]]${trailingWs}`;
  const nextText = `${text.slice(0, start)}${wrapped}${text.slice(end)}`;
  const innerStart = start + leadingWs.length + 2;
  return {
    text: nextText,
    selectionStart: innerStart,
    selectionEnd: innerStart + core.length,
  };
}

// ---------------------------------------------------------------------------
// Plain-text / Canvas2D Fallback Formatting
// ---------------------------------------------------------------------------

const PLAIN_BLANK_LINE = "________";

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  n: "ⁿ",
};

function formatMathLatexToPlain(latex: string, worksheetMode: boolean): string {
  // Step 1: resolve FIM blank tokens inside math first.
  let s = "";
  for (let i = 0; i < latex.length; ) {
    const ch = latex[i];
    if (ch === "\\") {
      if (latex[i + 1] === "\\") {
        s += "\n";
        i += 2;
        continue;
      }
      let j = i + 1;
      while (j < latex.length && /[A-Za-z]/.test(latex[j])) j += 1;
      const cmd = latex.slice(i + 1, j);

      if (cmd === "box") {
        s += PLAIN_BLANK_LINE;
        i = j;
        continue;
      }

      if (cmd === "blank" || cmd === "boxed") {
        let bracePos = j;
        while (bracePos < latex.length && /\s/.test(latex[bracePos])) bracePos += 1;
        const group = readBraceGroup(latex, bracePos);
        if (group) {
          const body = group.body.trim();
          if (worksheetMode || isBlankPlaceholderOnly(body)) {
            s += PLAIN_BLANK_LINE;
          } else {
            s += formatMathLatexToPlain(body, false);
          }
          i = group.end;
          continue;
        }
      }

      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
        let p1 = j;
        while (p1 < latex.length && /\s/.test(latex[p1])) p1 += 1;
        const num = readBraceGroup(latex, p1);
        if (num) {
          let p2 = num.end;
          while (p2 < latex.length && /\s/.test(latex[p2])) p2 += 1;
          const den = readBraceGroup(latex, p2);
          if (den) {
            const numTxt = formatMathLatexToPlain(num.body, worksheetMode);
            const denTxt = formatMathLatexToPlain(den.body, worksheetMode);
            const numFmt = /\s|[+-]/.test(numTxt) ? `(${numTxt})` : numTxt;
            const denFmt = /\s|[+-]/.test(denTxt) ? `(${denTxt})` : denTxt;
            s += `${numFmt}/${denFmt}`;
            i = den.end;
            continue;
          }
        }
      }

      if (cmd === "sqrt") {
        let p = j;
        while (p < latex.length && /\s/.test(latex[p])) p += 1;
        const group = readBraceGroup(latex, p);
        if (group) {
          const inner = formatMathLatexToPlain(group.body, worksheetMode);
          s += inner.length > 2 ? `√(${inner})` : `√${inner}`;
          i = group.end;
          continue;
        }
      }

      if (cmd === "text" || cmd === "mathrm" || cmd === "mathbf" || cmd === "operatorname") {
        let p = j;
        while (p < latex.length && /\s/.test(latex[p])) p += 1;
        const group = readBraceGroup(latex, p);
        if (group) {
          s += group.body;
          i = group.end;
          continue;
        }
      }

      s += latex.slice(i, j === i + 1 ? i + 2 : j);
      i = j === i + 1 ? i + 2 : j;
      continue;
    }

    if (ch === "[" && latex[i + 1] === "[") {
      const closeIdx = latex.indexOf("]]", i + 2);
      if (closeIdx !== -1) {
        const inner = latex.slice(i + 2, closeIdx).trim();
        s +=
          worksheetMode || isBlankPlaceholderOnly(inner)
            ? PLAIN_BLANK_LINE
            : formatMathLatexToPlain(inner, false);
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === "[" && latex.slice(i, i + 7).toLowerCase() === "[blank]") {
      s += PLAIN_BLANK_LINE;
      i += 7;
      continue;
    }

    if (ch === "_" && latex[i + 1] === "_" && latex[i + 2] === "_") {
      let end = i + 3;
      while (end < latex.length && latex[end] === "_") end += 1;
      s += PLAIN_BLANK_LINE;
      i = end;
      continue;
    }

    s += ch;
    i += 1;
  }

  // Step 2: readable Unicode cleanup for common math symbols & exponents.
  return s
    .replace(/\^\s*\\circ\b/g, "°")
    .replace(/\\degree\b/g, "°")
    .replace(/\\times\b/g, "×")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\div\b/g, "÷")
    .replace(/\\pm\b/g, "±")
    .replace(/\\neq\b|\\ne\b/g, "≠")
    .replace(/\\leq\b|\\le\b/g, "≤")
    .replace(/\\geq\b|\\ge\b/g, "≥")
    .replace(/\\approx\b/g, "≈")
    .replace(/\\rightarrow\b|\\to\b/g, "→")
    .replace(/\\leftarrow\b/g, "←")
    .replace(/\\pi\b/g, "π")
    .replace(/\\alpha\b/g, "α")
    .replace(/\\beta\b/g, "β")
    .replace(/\\gamma\b/g, "γ")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\Delta\b/g, "Δ")
    .replace(/\\left|\\right|\\displaystyle/g, "")
    .replace(/\^\{([0-9+-n]+)\}/g, (_, exp: string) =>
      exp
        .split("")
        .map((c) => SUPERSCRIPT_MAP[c] ?? c)
        .join(""),
    )
    .replace(/\^([0-9n])/g, (_, exp: string) => SUPERSCRIPT_MAP[exp] ?? `^${exp}`)
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Clean Canvas2D / plain-text fallback formatting. Replaces `[[answer]]`,
 * `[blank]`, `\box`, `\blank{...}`, `\boxed{...}` with `________` in worksheet
 * mode (or empty blanks in any mode), and readable text in normal mode.
 */
export function formatBubblePlainFallback(text: string, worksheetMode: boolean): string {
  if (!text) return "";
  const segments = parseBubbleRichSegments(text);
  return segments
    .map((seg) => {
      if (seg.kind === "text") return seg.value;
      if (seg.kind === "fim-blank") {
        if (worksheetMode || !seg.answer) return PLAIN_BLANK_LINE;
        return seg.answer;
      }
      return formatMathLatexToPlain(seg.latex, worksheetMode);
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Async SVG `<foreignObject>` -> Image Rasterizer (modeled on Fika mathSvgRaster)
// ---------------------------------------------------------------------------

const KATEX_CLASS_FAMILY_MAP: ReadonlyArray<readonly [needle: string, family: string]> = [
  ["ML__delim-size1", "katex_size1"],
  ["delim-size1", "katex_size1"],
  ["ML__small-op", "katex_size1"],
  ["ML__delim-size2", "katex_size2"],
  ["ML__large-op", "katex_size2"],
  ["ML__delim-size3", "katex_size3"],
  ["ML__delim-size4", "katex_size4"],
  ["delim-size4", "katex_size4"],
  ["ML__ams", "katex_ams"],
  ["ML__bb", "katex_ams"],
  ["ML__cal", "katex_caligraphic"],
  ["ML__frak", "katex_fraktur"],
  ["ML__tt", "katex_typewriter"],
  ["ML__script", "katex_script"],
  ["ML__sans", "katex_sansserif"],
];

/** Self-contained CSS embedded into SVG `<foreignObject>` snapshots. */
export const FUMETTO_MATH_FIM_RASTER_CSS = [
  ".fumetto-rich-bubble-host{display:flex;flex-direction:column;justify-content:center;width:100%;height:100%;box-sizing:border-box;overflow:hidden}",
  ".fumetto-rich-bubble{display:block;width:100%;line-height:1.32;word-wrap:break-word;overflow-wrap:break-word}",
  ".fumetto-rich-bubble .ML__base,.fumetto-rich-bubble .ML__mfrac,.fumetto-rich-bubble .ML__vlist,.fumetto-rich-bubble .ML__vlist-t{box-sizing:content-box}",
  ".fumetto-rich-bubble .ML__sqrt-line::before,.fumetto-rich-bubble .ML__sqrt-line::after,.fumetto-rich-bubble .ML__frac-line::after{box-sizing:content-box;border-style:none}",
  ".fumetto-math,.fumetto-rich-bubble .ML__mathlive{display:inline-block;vertical-align:baseline;line-height:normal;white-space:nowrap;--_text-font-family:inherit}",
  ".fumetto-math .ML__latex{line-height:1.2;white-space:nowrap}",
  ".fumetto-math--display{display:block;text-align:center;margin:0.2em auto}",
  ".fumetto-fim-blank{display:inline-block;padding:0 0.3em;margin:0 0.08em;border:1.5px dashed #64748b;border-radius:4px;background-color:rgba(241,245,249,0.92);vertical-align:baseline;line-height:1.24;box-sizing:border-box}",
  ".fumetto-rich-bubble--teacher .fumetto-fim-blank{border-color:#475569;background-color:rgba(226,232,240,0.58);color:inherit}",
  ".fumetto-fim-blank--empty,.fumetto-rich-bubble--teacher .fumetto-fim-blank--empty{min-width:3.2em;border-color:#52525b;background-color:rgba(255,255,255,0.88);color:transparent}",
  ".fumetto-rich-bubble--worksheet .fumetto-fim-blank{min-width:2.6em;border-color:#3f3f46;background-color:#ffffff;color:transparent}",
  ".fumetto-rich-bubble .fumetto-math-blank{display:inline-block;margin:0 0.12em;padding:0.04em 0.24em;border:1.5px dashed #64748b;border-radius:4px;background-color:rgba(241,245,249,0.92);vertical-align:baseline;box-sizing:border-box}",
  ".fumetto-rich-bubble--teacher .fumetto-math-blank{border-color:#475569;background-color:rgba(226,232,240,0.58);color:inherit}",
  ".fumetto-rich-bubble .fumetto-math-blank--empty,.fumetto-rich-bubble--teacher .fumetto-math-blank--empty{min-width:1.8em;border-color:#52525b;background-color:rgba(255,255,255,0.88);color:transparent}",
  ".fumetto-rich-bubble--worksheet .fumetto-math-blank{min-width:1.8em;border-color:#3f3f46;background-color:#ffffff;color:transparent!important}",
  ".fumetto-rich-bubble--worksheet .fumetto-math-blank *{color:transparent!important}",
  ".fumetto-rich-bubble--coloring .fumetto-fim-blank,.fumetto-rich-bubble--coloring .fumetto-math-blank{background-color:#ffffff;border-color:#18181b}",
].join("");

type FontFaceSource = {
  dedupKey: string;
  family: string;
  weight: string;
  style: string;
  url: string;
};

let stylesheetsIndexed = false;
let cachedEncodedStaticMathCss = "";
const fontFaceSourcesByFamily = new Map<string, FontFaceSource[]>();
const resolvedEncodedFontCssByFamily = new Map<string, Promise<string | null>>();
const dataUrlByFontUrl = new Map<string, Promise<string | null>>();

function normalizeFontFamilyKey(raw: string): string {
  return raw.replace(/^['"]+|['"]+$/g, "").trim().toLowerCase();
}

function extractFontUrl(srcValue: string, baseHref: string): string | null {
  const match = /url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec(srcValue);
  if (!match?.[1]) return null;
  const raw = match[1].trim();
  if (!raw) return null;
  if (raw.startsWith("data:")) return raw;
  try {
    return new URL(raw, baseHref).href;
  } catch {
    return raw;
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function fetchFontAsDataUrl(url: string): Promise<string | null> {
  if (url.startsWith("data:")) return Promise.resolve(url);
  let pending = dataUrlByFontUrl.get(url);
  if (!pending) {
    pending = fetch(url)
      .then(async (res) => {
        if (!res.ok) return null;
        const mime = res.headers.get("content-type")?.split(";")[0]?.trim() || "font/woff2";
        const buf = await res.arrayBuffer();
        return `data:${mime};base64,${arrayBufferToBase64(buf)}`;
      })
      .catch(() => null)
      .then((result) => {
        if (!result) dataUrlByFontUrl.delete(url);
        return result;
      });
    dataUrlByFontUrl.set(url, pending);
  }
  return pending;
}

function extractReferencedKatexFamilies(html: string): string[] {
  if (!html.includes("ML__")) return [];
  const families = new Set<string>(["katex_main", "katex_math"]);
  for (const [needle, family] of KATEX_CLASS_FAMILY_MAP) {
    if (html.includes(needle)) families.add(family);
  }
  return Array.from(families);
}

function ensureRasterCssIndexed(): boolean {
  if (stylesheetsIndexed && cachedEncodedStaticMathCss) return true;
  if (typeof document === "undefined") return false;

  const staticRules: string[] = [];
  const seenFontKeys = new Set<string>();
  for (const existing of fontFaceSourcesByFamily.values()) {
    for (const src of existing) seenFontKeys.add(src.dedupKey);
  }

  const docBase = document.baseURI || (typeof location !== "undefined" ? location.href : "");

  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | undefined;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    const sheetBase = sheet.href || docBase;

    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      if (typeof CSSFontFaceRule !== "undefined" && rule instanceof CSSFontFaceRule) {
        const familyRaw = rule.style.getPropertyValue("font-family");
        if (!familyRaw) continue;
        const family = normalizeFontFamilyKey(familyRaw);
        const weight = (rule.style.getPropertyValue("font-weight") || "400").trim();
        const style = (rule.style.getPropertyValue("font-style") || "normal").trim();
        const srcProp = rule.style.getPropertyValue("src") || rule.cssText;
        const url = extractFontUrl(srcProp, sheetBase);
        if (!url) continue;
        const dedupKey = `${family}|${weight}|${style}`;
        if (seenFontKeys.has(dedupKey)) continue;
        seenFontKeys.add(dedupKey);
        let bucket = fontFaceSourcesByFamily.get(family);
        if (!bucket) {
          bucket = [];
          fontFaceSourcesByFamily.set(family, bucket);
        }
        bucket.push({
          dedupKey,
          family: familyRaw.replace(/^['"]+|['"]+$/g, "").trim(),
          weight,
          style,
          url,
        });
        continue;
      }

      if (typeof CSSStyleRule !== "undefined" && rule instanceof CSSStyleRule) {
        const sel = rule.selectorText || "";
        if (sel.includes("ML__")) {
          const cssText = rule.cssText;
          if (cssText) staticRules.push(cssText);
        }
      }
    }
  }

  cachedEncodedStaticMathCss = encodeURIComponent(
    `${staticRules.join("")}${FUMETTO_MATH_FIM_RASTER_CSS}`,
  );
  stylesheetsIndexed = staticRules.length > 0;
  return true;
}

function getEncodedFontCssForFamily(family: string): Promise<string | null> {
  const existing = resolvedEncodedFontCssByFamily.get(family);
  if (existing) return existing;
  const sources = fontFaceSourcesByFamily.get(family);
  if (!sources?.length) return Promise.resolve(null);

  const promise = Promise.all(
    sources.map(async (src) => {
      const dataUrl = await fetchFontAsDataUrl(src.url);
      if (!dataUrl) return null;
      return `@font-face{font-family:"${src.family}";font-style:${src.style};font-weight:${src.weight};src:url("${dataUrl}") format("woff2")}`;
    }),
  ).then((parts) => {
    const valid = parts.filter((part): part is string => Boolean(part));
    if (valid.length === 0) {
      resolvedEncodedFontCssByFamily.delete(family);
      return null;
    }
    return encodeURIComponent(valid.join(""));
  });

  resolvedEncodedFontCssByFamily.set(family, promise);
  return promise;
}

const SVG_STYLE_OPEN_ENC = encodeURIComponent("<style><![CDATA[");
const SVG_STYLE_CLOSE_OPEN_FO_ENC = encodeURIComponent(']]></style><foreignObject x="0" y="0" ');
const SVG_TAIL_ENC = encodeURIComponent("</div></foreignObject></svg>");

/**
 * Rasterize a rich comic bubble (with typeset MathLive LaTeX and FIM blank
 * boxes) into a HiDPI `HTMLImageElement` via a self-contained `data:image/svg+xml`
 * `<foreignObject>`. Suitable for drawing directly onto Canvas2D in PNG / PDF /
 * Thumbnail exports without tainting the canvas. Returns `null` in SSR/Node or
 * if SVG decoding fails (callers should fall back to `formatBubblePlainFallback`).
 */
export async function rasterizeRichBubbleToImage(
  opts: RasterizeRichBubbleOptions,
): Promise<HTMLImageElement | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return null;
  }

  const width = Math.max(1, Math.ceil(opts.width));
  const height = Math.max(1, Math.ceil(opts.height));
  const dpr = Math.max(1, Math.min(4, opts.dpr ?? 2));

  try {
    await ensureMathLiveLoaded();
  } catch {
    return null;
  }

  ensureRasterCssIndexed();

  const html = renderBubbleRichHtml(opts.text, {
    worksheetMode: opts.worksheetMode,
    coloringMode: opts.coloringMode,
  });

  const katexFamilies = extractReferencedKatexFamilies(html);
  const katexCssParts = await Promise.all(katexFamilies.map(getEncodedFontCssForFamily));

  // Best-effort inline primary comic font from document stylesheets too.
  const primaryFontKey = normalizeFontFamilyKey(opts.fontFamily.split(",")[0] ?? "");
  const comicFontCss =
    primaryFontKey && !katexFamilies.includes(primaryFontKey)
      ? await getEncodedFontCssForFamily(primaryFontKey)
      : null;

  const fontCssEncoded = [...katexCssParts, comicFontCss].filter(Boolean).join("");
  const staticCssEncoded =
    cachedEncodedStaticMathCss || encodeURIComponent(FUMETTO_MATH_FIM_RASTER_CSS);

  const pixelW = Math.max(1, Math.ceil(width * dpr));
  const pixelH = Math.max(1, Math.ceil(height * dpr));

  const hostStyle = [
    `font-family:${opts.fontFamily}`,
    `font-size:${Math.max(6, opts.fontSize)}px`,
    `font-weight:${opts.fontWeight ?? 400}`,
    `line-height:${opts.lineHeight ?? 1.32}`,
    `text-align:${opts.textAlign ?? "center"}`,
    `color:${opts.color ?? "#18181b"}`,
    "margin:0",
    "padding:0",
    "background:transparent",
  ].join(";");

  const encodedHead = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelW}" height="${pixelH}" viewBox="0 0 ${width} ${height}">`,
  );
  const encodedFoDims = encodeURIComponent(`width="${width}" height="${height}"`);
  const encodedHostOpen = encodeURIComponent(
    `><div xmlns="http://www.w3.org/1999/xhtml" class="fumetto-rich-bubble-host" style="${escapeHtmlAttr(hostStyle)}">`,
  );

  const dataUri = `data:image/svg+xml;charset=utf-8,${encodedHead}${SVG_STYLE_OPEN_ENC}${fontCssEncoded}${staticCssEncoded}${SVG_STYLE_CLOSE_OPEN_FO_ENC}${encodedFoDims}${encodedHostOpen}${encodeURIComponent(html)}${SVG_TAIL_ENC}`;

  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Rich bubble SVG image decode failed"));
      img.src = dataUri;
    });
    return img;
  } catch {
    return null;
  }
}

export function resetMathSvgRasterCache(): void {
  stylesheetsIndexed = false;
  cachedEncodedStaticMathCss = "";
  fontFaceSourcesByFamily.clear();
  resolvedEncodedFontCssByFamily.clear();
  dataUrlByFontUrl.clear();
}
