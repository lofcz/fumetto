import { PDFArray, PDFDocument, PDFName, PDFRawStream } from "@cantoo/pdf-lib";
import { describe, expect, it } from "@rstest/core";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ExportModal,
  rewriteFilenameForFormat,
} from "@/export/ExportModal";
import {
  buildExportFilename,
  ensureComicFontsLoaded,
  exportPagePng,
  exportPageSvg,
  loadCorsSafeImage,
  normalizeSvgDataUriForRaster,
  renderPageToCanvas,
  resolveEffectiveExportStyle,
} from "@/export/exportImage";
import {
  exportComicPdf,
  exportPagePdf,
  getPdfPageSizePt,
  PDF_PAGE_SIZES_PT,
} from "@/export/exportPdf";
import {
  exportWireframeBlob,
  exportWireframePng,
  exportWireframeSvg,
} from "@/export/exportWireframe";
import { createBubbleDefaults } from "@/geometry/bubbles";
import { getPageFormat, PAGE_FORMAT_IDS } from "@/model/pageFormats";
import { createStarterDocument } from "@/model/starterComics";
import type { BublaDocument, ComicSticker, PageFormatId } from "@/types/comic";

// ---------------------------------------------------------------------------
// Real PNG generator (valid CRC32 + IHDR/IDAT/IEND for @cantoo/pdf-lib)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** Pure Web/JS zlib-wrapped stored deflate (zero Node imports required). */
function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + blockCount * 5 + raw.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let offset = 0;
  for (let i = 0; i < blockCount; i++) {
    const len = Math.min(maxBlock, raw.length - offset);
    const isFinal = i === blockCount - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(offset, offset + len), pos);
    pos += len;
    offset += len;
  }
  const checksum = adler32(raw);
  out[pos++] = (checksum >>> 24) & 0xff;
  out[pos++] = (checksum >>> 16) & 0xff;
  out[pos++] = (checksum >>> 8) & 0xff;
  out[pos++] = checksum & 0xff;
  return out;
}

async function inflateZlibToLatin1(compressed: Uint8Array): Promise<string> {
  try {
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const stream = new Blob([copy])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    const buf = await new Response(stream).arrayBuffer();
    return bytesToLatin1(new Uint8Array(buf));
  } catch {
    return bytesToLatin1(compressed);
  }
}

function makeSolidPngBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = 1 + width * 3;
  const raw = new Uint8Array(rowStride * height);
  raw.fill(245);
  for (let y = 0; y < height; y++) {
    raw[y * rowStride] = 0; // filter type 0
  }
  const idatData = zlibStore(raw);

  const chunks = [
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idatData),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const png = new Uint8Array(new ArrayBuffer(totalLen));
  let offset = 0;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

// ---------------------------------------------------------------------------
// Realistic browser DOM / Canvas / CORS / FontFaceSet harness for Node rstest
// ---------------------------------------------------------------------------

interface MockDomHooks {
  onImageLoad?: (img: MockImage) => void;
  onFetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  disableObjectUrl?: boolean;
  enableImageBitmap?: boolean;
}

interface MockDrawRecord {
  op: string;
  args: unknown[];
}

class MockPath2D {
  readonly d: string;
  constructor(d = "") {
    this.d = d;
  }
}

class MockImage {
  crossOrigin: string | null = null;
  decoding = "auto";
  width = 0;
  height = 0;
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: ((err?: unknown) => void) | null = null;
  /** True if loaded from an external URL without CORS clearance (taints canvas). */
  __tainted = false;
  private _src = "";

  get src(): string {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    queueMicrotask(() => {
      const handler = MockImage.currentHandler;
      if (handler) {
        handler(this);
        return;
      }
      this.naturalWidth = 400;
      this.naturalHeight = 300;
      this.width = 400;
      this.height = 300;
      this.onload?.();
    });
  }

  static currentHandler: ((img: MockImage) => void) | null = null;
}

interface MockBrowserSession {
  fontLoadCalls: Array<{ font: string; text?: string; timestamp: number }>;
  fontReadyCount: number;
  drawCalls: MockDrawRecord[];
  createdObjectUrls: string[];
  revokedObjectUrls: string[];
  imageAttempts: Array<{ src: string; crossOrigin: string | null }>;
  fetchCalls: Array<{ url: string; init?: RequestInit }>;
  bitmapCloseCount: number;
  firstCanvasDrawOrder: number;
  lastFontLoadOrder: number;
  cleanup: () => void;
}

function installMockBrowserDom(hooks: MockDomHooks = {}): MockBrowserSession {
  const prevDocument = globalThis.document;
  const prevImage = globalThis.Image;
  const prevPath2D = globalThis.Path2D;
  const prevFetch = globalThis.fetch;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  const prevCreateImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;

  let seq = 0;
  const session: MockBrowserSession = {
    fontLoadCalls: [],
    fontReadyCount: 0,
    drawCalls: [],
    createdObjectUrls: [],
    revokedObjectUrls: [],
    imageAttempts: [],
    fetchCalls: [],
    bitmapCloseCount: 0,
    firstCanvasDrawOrder: -1,
    lastFontLoadOrder: -1,
    cleanup: () => {
      MockImage.currentHandler = null;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).Image = prevImage;
      (globalThis as Record<string, unknown>).Path2D = prevPath2D;
      (globalThis as Record<string, unknown>).fetch = prevFetch;
      URL.createObjectURL = prevCreateObjectURL;
      URL.revokeObjectURL = prevRevokeObjectURL;
      (globalThis as Record<string, unknown>).createImageBitmap = prevCreateImageBitmap;
    },
  };

  MockImage.currentHandler = (img) => {
    session.imageAttempts.push({ src: img.src, crossOrigin: img.crossOrigin });
    if (hooks.onImageLoad) {
      hooks.onImageLoad(img);
      return;
    }
    // Default realistic browser behavior:
    // data:/blob: URLs are same-origin (untainted); http(s): without crossOrigin taints.
    if (!img.src.startsWith("data:") && !img.src.startsWith("blob:") && img.crossOrigin !== "anonymous") {
      img.__tainted = true;
    }
    img.naturalWidth = 400;
    img.naturalHeight = 300;
    img.width = 400;
    img.height = 300;
    img.onload?.();
  };

  const mockFonts = {
    load: async (font: string, text?: string) => {
      seq += 1;
      session.lastFontLoadOrder = seq;
      session.fontLoadCalls.push({ font, text, timestamp: seq });
      return [];
    },
    get ready() {
      session.fontReadyCount += 1;
      return Promise.resolve(mockFonts);
    },
  };

  const createMockCanvas = () => {
    let tainted = false;
    const canvas = {
      width: 300,
      height: 150,
      getContext(type: string) {
        if (type !== "2d") return null;
        const record = (op: string, ...args: unknown[]) => {
          seq += 1;
          if (session.firstCanvasDrawOrder === -1) {
            session.firstCanvasDrawOrder = seq;
          }
          session.drawCalls.push({ op, args });
        };
        const ctx = {
          imageSmoothingEnabled: true,
          imageSmoothingQuality: "high",
          fillStyle: "#000000",
          strokeStyle: "#000000",
          lineWidth: 1,
          lineJoin: "miter",
          lineCap: "butt",
          font: "10px sans-serif",
          textAlign: "start",
          textBaseline: "alphabetic",
          globalAlpha: 1,
          filter: "none",
          save() {},
          restore() {},
          scale() {},
          translate() {},
          rotate() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          quadraticCurveTo() {},
          rect() {},
          clip() {},
          setLineDash(dash: number[]) {
            record("setLineDash", dash);
          },
          arc(...args: unknown[]) {
            record("arc", ...args);
          },
          ellipse(...args: unknown[]) {
            record("ellipse", ...args);
          },
          fillRect(...args: unknown[]) {
            record("fillRect", ...args);
          },
          strokeRect(...args: unknown[]) {
            record("strokeRect", ...args);
          },
          fill(...args: unknown[]) {
            record("fill", ...args);
          },
          stroke(...args: unknown[]) {
            record("stroke", ...args);
          },
          fillText(...args: unknown[]) {
            record("fillText", ...args);
          },
          strokeText(...args: unknown[]) {
            record("strokeText", ...args);
          },
          drawImage(source: unknown, ...rest: unknown[]) {
            if (source && typeof source === "object" && (source as MockImage).__tainted) {
              tainted = true;
            }
            record("drawImage", source, ...rest);
          },
          getImageData(_x: number, _y: number, w: number, h: number) {
            if (tainted) {
              throw new DOMException(
                "The canvas has been tainted by cross-origin data.",
                "SecurityError",
              );
            }
            return {
              width: w,
              height: h,
              data: new Uint8ClampedArray(w * h * 4).fill(200),
            };
          },
          putImageData() {},
        };
        return ctx;
      },
      toBlob(cb: (blob: Blob | null) => void, mimeType = "image/png") {
        if (tainted) {
          throw new DOMException(
            "Failed to execute 'toBlob' on 'HTMLCanvasElement': Tainted canvases may not be exported.",
            "SecurityError",
          );
        }
        const png = makeSolidPngBytes(Math.max(1, Math.min(canvas.width, 64)), Math.max(1, Math.min(canvas.height, 64)));
        const copy = new Uint8Array(png.byteLength);
        copy.set(png);
        cb(new Blob([copy], { type: mimeType }));
      },
      toDataURL(mimeType = "image/png") {
        if (tainted) {
          throw new DOMException(
            "Failed to execute 'toDataURL' on 'HTMLCanvasElement': Tainted canvases may not be exported.",
            "SecurityError",
          );
        }
        const png = makeSolidPngBytes(2, 2);
        return `data:${mimeType};base64,${bytesToBase64(png)}`;
      },
    };
    return canvas;
  };

  (globalThis as Record<string, unknown>).document = {
    fonts: mockFonts,
    createElement(tag: string) {
      if (tag === "canvas") return createMockCanvas();
      return {};
    },
  };
  (globalThis as Record<string, unknown>).Image = MockImage;
  (globalThis as Record<string, unknown>).Path2D = MockPath2D;

  if (hooks.onFetch) {
    const customFetch = hooks.onFetch;
    (globalThis as Record<string, unknown>).fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      session.fetchCalls.push({ url, init });
      return customFetch(input, init);
    };
  }

  let objectUrlSeq = 0;
  if (hooks.disableObjectUrl) {
    (URL as unknown as Record<string, unknown>).createObjectURL = undefined;
  } else {
    URL.createObjectURL = () => {
      objectUrlSeq += 1;
      const url = `blob:bubla-test/${objectUrlSeq}`;
      session.createdObjectUrls.push(url);
      return url;
    };
  }
  URL.revokeObjectURL = (url: string) => {
    session.revokedObjectUrls.push(url);
  };

  if (hooks.enableImageBitmap) {
    (globalThis as Record<string, unknown>).createImageBitmap = async () => ({
      width: 320,
      height: 240,
      close() {
        session.bitmapCloseCount += 1;
      },
    });
  }

  return session;
}

// Strict lightweight XML well-formedness check for Node (checks control chars, unescaped entities, tag balance)
function assertValidSvgXml(svg: string): void {
  // Reject illegal XML 1.0 control characters (U+0000-0008, 000B, 000C, 000E-001F, FFFE, FFFF)
  let hasIllegalControl = false;
  for (let i = 0; i < svg.length; i++) {
    const code = svg.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      hasIllegalControl = true;
      break;
    }
  }
  expect(hasIllegalControl).toBe(false);
  expect(svg).toContain("<svg ");
  expect(svg.endsWith("</svg>")).toBe(true);
  // No raw unescaped ampersands (every & must start a valid XML entity)
  const rawAmp = svg.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  expect(rawAmp).toBeNull();
  // No CDATA end marker left raw in text content
  expect(svg).not.toContain("]]>");
  // Balanced tag stack check
  const tagRegex = /<\/?([a-zA-Z][\w:-]*)(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?\s*\/?>/g;
  const withoutDecl = svg.replace(/^<\?xml[^?]*\?>\s*/, "");
  const stack: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(withoutDecl)) !== null) {
    const full = match[0];
    const tagName = match[1];
    const selfClosing = full.endsWith("/>");
    if (full.startsWith("</")) {
      const top = stack.pop();
      expect(top).toBe(tagName);
    } else if (!selfClosing) {
      stack.push(tagName);
    }
  }
  expect(stack).toEqual([]);
}

// ===========================================================================
// 1. P0-BLOCKER: Tainted Canvas SecurityError Protection
// ===========================================================================

describe("P0: Tainted Canvas SecurityError protection on external & cache-poisoned URLs", () => {
  it("fetches external S3/Supabase URLs via fetch(url, { mode: 'cors', cache: 'no-store' }) -> createObjectURL and revokes after render", async () => {
    const pngBytes = makeSolidPngBytes(120, 90);
    const session = installMockBrowserDom({
      onFetch: async () => new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } }),
      onImageLoad: (img) => {
        // Simulate cache-poisoned HTTP image: direct <img crossOrigin="anonymous"> fails on https URL,
        // while blob: object URL created from cache: "no-store" CORS fetch loads cleanly!
        if (img.src.startsWith("blob:")) {
          img.naturalWidth = 120;
          img.naturalHeight = 90;
          img.width = 120;
          img.height = 90;
          img.onload?.();
        } else {
          img.onerror?.(new Error("Cache-poisoned CORS error"));
        }
      },
    });

    try {
      const doc = createStarterDocument("illustrated-science", "cs");
      const page = doc.pages[0];
      const firstPanelId = Object.keys(page.panels)[0];
      page.panels[firstPanelId].imageUrl =
        "https://xyz.supabase.co/storage/v1/object/public/comics/panel1.png?token=signed123";

      const result = await exportPagePng(page, doc, { scale: 1 });
      expect(result.blob.size).toBeGreaterThan(0);
      expect(result.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
      expect(result.skippedImagePanelIds).toBeUndefined();

      // Verified fetch used mode: 'cors' and cache: 'no-store' without mutating signed query params
      const fetchCall = session.fetchCalls.find((c) => c.url.includes("supabase.co"));
      expect(fetchCall).toBeDefined();
      expect(fetchCall?.url).toBe(
        "https://xyz.supabase.co/storage/v1/object/public/comics/panel1.png?token=signed123",
      );
      expect(fetchCall?.init?.mode).toBe("cors");
      expect(fetchCall?.init?.cache).toBe("no-store");

      // Object URL was created AND cleanly revoked after rendering
      expect(session.createdObjectUrls.length).toBeGreaterThanOrEqual(1);
      expect(session.revokedObjectUrls).toEqual(session.createdObjectUrls);
    } finally {
      session.cleanup();
    }
  });

  it("NEVER falls back to non-CORS <img> when third-party server blocks CORS; skips cleanly without throwing SecurityError in PNG & all PDF modes", async () => {
    const session = installMockBrowserDom({
      onFetch: async () => {
        throw new TypeError("Failed to fetch (CORS blocked)");
      },
      onImageLoad: (img) => {
        if (img.src.startsWith("https://blocked-third-party.example")) {
          if (img.crossOrigin === "anonymous") {
            // Browser rejects CORS image load
            img.onerror?.(new Error("CORS header missing"));
          } else {
            // If buggy code ever attempted non-CORS load, it would taint the canvas!
            img.__tainted = true;
            img.naturalWidth = 200;
            img.naturalHeight = 200;
            img.onload?.();
          }
          return;
        }
        img.naturalWidth = 400;
        img.naturalHeight = 300;
        img.onload?.();
      },
    });

    try {
      const doc = createStarterDocument("illustrated-science", "cs");
      const page = doc.pages[0];
      const firstPanelId = Object.keys(page.panels)[0];
      page.panels[firstPanelId].imageUrl = "https://blocked-third-party.example/no-cors.png";

      // 1. Direct loader check
      const loaded = await loadCorsSafeImage("https://blocked-third-party.example/no-cors.png");
      expect(loaded.source).toBeNull();
      expect(loaded.corsBlocked).toBe(true);

      // 2. PNG export succeeds without SecurityError and surfaces skipped panel + warning
      const pngRes = await exportPagePng(page, doc, { scale: 1 });
      expect(pngRes.blob.size).toBeGreaterThan(0);
      expect(pngRes.skippedImagePanelIds).toEqual([firstPanelId]);
      expect(pngRes.warnings?.length).toBe(1);

      // 3. All 4 PDF modes succeed without SecurityError
      for (const mode of ["standard", "two-up", "coloring", "worksheet"] as const) {
        const pdfRes = await exportComicPdf(doc, { mode, scale: 1 });
        expect(pdfRes.bytes.length).toBeGreaterThan(100);
        expect(pdfRes.skippedImagePanelIds).toContain(firstPanelId);
        const parsed = await PDFDocument.load(pdfRes.bytes);
        expect(parsed.getPageCount()).toBe(1);
      }

      // 4. Verify NO non-CORS Image attempt was ever made for the external URL!
      const externalAttempts = session.imageAttempts.filter((a) =>
        a.src.startsWith("https://blocked-third-party.example"),
      );
      expect(externalAttempts.length).toBeGreaterThan(0);
      for (const attempt of externalAttempts) {
        expect(attempt.crossOrigin).toBe("anonymous");
      }
    } finally {
      session.cleanup();
    }
  });

  it("supports ImageBitmap fallback when URL.createObjectURL is unavailable and closes bitmap after render", async () => {
    const pngBytes = makeSolidPngBytes(64, 48);
    const session = installMockBrowserDom({
      disableObjectUrl: true,
      enableImageBitmap: true,
      onFetch: async () => new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } }),
    });

    try {
      const loaded = await loadCorsSafeImage("https://cdn.example.com/ok.png");
      expect(loaded.source).not.toBeNull();
      expect(loaded.naturalWidth).toBe(320);
      expect(loaded.naturalHeight).toBe(240);
      expect(loaded.corsBlocked).toBe(false);
      loaded.cleanup();
      expect(session.bitmapCloseCount).toBe(1);
    } finally {
      session.cleanup();
    }
  });
});

// ===========================================================================
// 2. P1: CS/SK/PL Font Loading Before Capture
// ===========================================================================

describe("P1: Explicit CS/SK/PL font loading before Canvas & Wireframe capture", () => {
  it("loads all page comic fonts with CS/SK/PL diacritics sample BEFORE drawing onto canvas", async () => {
    const session = installMockBrowserDom();
    try {
      const doc = createStarterDocument("illustrated-science", "cs");
      doc.styleOptions.defaultFontFamily = "Shantell Sans Variable";
      const page = doc.pages[0];
      page.bubbles.push(
        createBubbleDefaults("sfx", {
          id: "sfx-1",
          x: 100,
          y: 100,
          width: 140,
          height: 60,
          text: "BUM!",
        }),
      );

      await renderPageToCanvas(page, doc, { scale: 1 });

      expect(session.fontLoadCalls.length).toBeGreaterThan(0);
      expect(session.fontReadyCount).toBeGreaterThan(0);
      // Every font.load call must finish BEFORE the first canvas draw call
      expect(session.lastFontLoadOrder).toBeGreaterThan(0);
      expect(session.firstCanvasDrawOrder).toBeGreaterThan(session.lastFontLoadOrder);

      // Must include CS/SK/PL diacritics (ě, ř, ž, ĺ, ľ, ł, ą, ś, ź, ż) so latin-ext subsets download
      const allLoadedFonts = session.fontLoadCalls.map((c) => c.font).join(" | ");
      expect(allLoadedFonts).toContain("Shantell Sans Variable");
      expect(allLoadedFonts).toContain("Nunito Variable");
      expect(allLoadedFonts).toContain("Bangers");
      for (const call of session.fontLoadCalls) {
        expect(call.text).toContain("ř");
        expect(call.text).toContain("ľ");
        expect(call.text).toContain("ł");
      }
    } finally {
      session.cleanup();
    }
  });

  it("ensureComicFontsLoaded resolves variable font labels ('Shantell Sans' -> 'Shantell Sans Variable')", async () => {
    const session = installMockBrowserDom();
    try {
      await ensureComicFontsLoaded([
        { family: "Shantell Sans", weight: 700, text: "Příliš žluťoučký kůň" },
        { family: "Nunito", weight: 500, text: "Zażółć gęślą jaźń" },
      ]);
      const loadedStrings = session.fontLoadCalls.map((c) => c.font);
      expect(loadedStrings.some((s) => s.includes("Shantell Sans Variable"))).toBe(true);
      expect(loadedStrings.some((s) => s.includes("Nunito Variable"))).toBe(true);
    } finally {
      session.cleanup();
    }
  });

  it("exportWireframePng and exportWireframeBlob load fonts before capture when text overlays are enabled", async () => {
    const session = installMockBrowserDom();
    try {
      const doc = createStarterDocument("illustrated-science", "pl");
      const page = doc.pages[0];
      const firstPanel = Object.values(page.panels)[0];
      firstPanel.placeholderPrompt = "Słoneczna kuchnia liścia — ćwiczę";

      // Pure AI wireframe (zero text): should not trigger unnecessary font loads
      await exportWireframePng(page, doc.format);
      expect(session.fontLoadCalls.length).toBe(0);

      // With reading order & prompts: must load Nunito Variable with diacritics before drawing
      const blobRes = await exportWireframeBlob(page, doc.format, {
        showReadingOrder: true,
        showPrompts: true,
      });
      expect(blobRes.blob.size).toBeGreaterThan(0);
      expect(session.fontLoadCalls.length).toBeGreaterThanOrEqual(2);
      expect(session.fontLoadCalls.some((c) => c.font.includes("Nunito Variable"))).toBe(true);
      expect(session.fontLoadCalls.some((c) => c.text?.includes("Słoneczna"))).toBe(true);
    } finally {
      session.cleanup();
    }
  });
});

// ===========================================================================
// 3. P1: Worksheet Blank-Fill & Wordless Mode Fidelity
// ===========================================================================

describe("P1: Worksheet mode on wordless comics & blank-fill bubble rendering", () => {
  it("worksheet PDF mode overrides doc.styleOptions.wordlessMode=true to render ruled blank bubbles", async () => {
    const doc = createStarterDocument("wordless-first-aid", "cs");
    expect(doc.styleOptions.wordlessMode).toBe(true);
    expect(doc.pages[0].bubbles.length).toBeGreaterThanOrEqual(4);

    let capturedOverrides: Record<string, unknown> | undefined;
    const pdfRes = await exportComicPdf(doc, {
      mode: "worksheet",
      renderPagePngBytes: async (_page, _doc, overrides) => {
        capturedOverrides = overrides as unknown as Record<string, unknown>;
        return makeSolidPngBytes(794, 1123);
      },
    });

    expect(pdfRes.mode).toBe("worksheet");
    expect(capturedOverrides?.worksheetBlankBubbles).toBe(true);
    expect(capturedOverrides?.wordlessMode).toBe(false);

    // SVG export with worksheetBlankBubbles: true on wordless comic renders all dialogue bubbles as blank guide lines
    const wsSvg = await exportPageSvg(doc.pages[0], doc, { worksheetBlankBubbles: true });
    const bubbleCount = (wsSvg.svg.match(/data-bubble-id="/g) ?? []).length;
    const guideLineCount = (wsSvg.svg.match(/<line [^>]*stroke-dasharray=/g) ?? []).length;
    expect(bubbleCount).toBe(doc.pages[0].bubbles.length);
    expect(guideLineCount).toBeGreaterThanOrEqual(doc.pages[0].bubbles.length);
    assertValidSvgXml(wsSvg.svg);

    // Standard export on wordless comic still hides non-blank-fill dialogue bubbles
    const stdSvg = await exportPageSvg(doc.pages[0], doc);
    expect((stdSvg.svg.match(/data-bubble-id="/g) ?? []).length).toBe(0);
  });

  it("wordlessMode preserves explicit blank-fill bubbles (matching BubbleItem.tsx) in both SVG and Canvas", async () => {
    const doc = createStarterDocument("wordless-first-aid", "cs");
    const page = doc.pages[0];
    page.bubbles.push(
      createBubbleDefaults("blank-fill", {
        id: "bf-empty",
        x: 60,
        y: 60,
        width: 220,
        height: 90,
        text: "",
      }),
      createBubbleDefaults("blank-fill", {
        id: "bf-filled",
        x: 320,
        y: 60,
        width: 220,
        height: 90,
        text: "Včela sbírá pyl!",
      }),
    );

    const svgRes = await exportPageSvg(page, doc, { wordlessMode: true });
    expect(svgRes.svg).toContain('data-bubble-id="bf-empty"');
    expect(svgRes.svg).toContain('data-bubble-id="bf-filled"');
    // Filled blank-fill renders BOTH guide lines AND filled text when worksheetBlankBubbles=false
    expect(svgRes.svg).toContain("Včela sbírá pyl!");
    expect(svgRes.svg).toContain('stroke-dasharray="4 3"');
    // Regular speech bubbles from wordless-first-aid stay hidden
    const renderedIds = [...svgRes.svg.matchAll(/data-bubble-id="([^"]+)"/g)].map((m) => m[1]);
    expect(renderedIds).toEqual(["bf-empty", "bf-filled"]);

    // Canvas also renders both blank-fill bubbles in wordless mode
    const session = installMockBrowserDom();
    try {
      await renderPageToCanvas(page, doc, { wordlessMode: true, scale: 1 });
      const drawnTexts = session.drawCalls
        .filter((c) => c.op === "fillText")
        .map((c) => String(c.args[0]));
      expect(drawnTexts.join(" ")).toContain("Včela");
    } finally {
      session.cleanup();
    }
  });

  it("worksheetBlankBubbles blanks dialogue bubbles while preserving SFX text", async () => {
    const doc = createStarterDocument("illustrated-science", "cs");
    const page = doc.pages[0];
    page.bubbles.push(
      createBubbleDefaults("sfx", {
        id: "sfx-boom",
        x: 120,
        y: 120,
        width: 150,
        height: 60,
        text: "BUM!",
      }),
    );

    const svgRes = await exportPageSvg(page, doc, { worksheetBlankBubbles: true });
    expect(svgRes.svg).toContain("BUM!");
    // Dialogue text should be stripped while guide lines are drawn
    expect(svgRes.svg).not.toContain("Slunce");
    expect((svgRes.svg.match(/<line [^>]*stroke-dasharray="4 4"/g) ?? []).length).toBeGreaterThan(0);
    assertValidSvgXml(svgRes.svg);
  });
});

// ===========================================================================
// 4. P1: Starter SVG Data URI High-DPI Normalization
// ===========================================================================

describe("P1: SVG data URI high-DPI dimension normalization", () => {
  it("rewrites width='100%' height='100%' SVGs to explicit viewBox-scaled pixel dimensions", () => {
    const doc = createStarterDocument("coloring-fable", "cs");
    // Panel 2 of coloring-fable has viewBox="0 0 240 590" and width="100%" height="100%"
    const panels = Object.values(doc.pages[0].panels);
    const tallPanel = panels.find((p) => p.imageUrl?.includes("240%20590") || p.imageUrl?.includes("240 590"));
    expect(tallPanel?.imageUrl).toBeDefined();

    const normalized = normalizeSvgDataUriForRaster(tallPanel!.imageUrl!, 1800);
    const decoded = decodeURIComponent(normalized.slice(normalized.indexOf(",") + 1));
    expect(decoded).not.toContain('width="100%"');
    expect(decoded).not.toContain('height="100%"');

    const wMatch = decoded.match(/width="(\d+)"/);
    const hMatch = decoded.match(/height="(\d+)"/);
    expect(wMatch).not.toBeNull();
    expect(hMatch).not.toBeNull();

    const w = Number(wMatch![1]);
    const h = Number(hMatch![1]);
    expect(h).toBe(1800);
    // Exact 240 / 590 aspect ratio preserved (not clamped to 61x150!)
    expect(Math.abs(w / h - 240 / 590)).toBeLessThan(0.003);
  });

  it("handles UTF-8 base64 SVG data URIs without corrupting diacritics", () => {
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" width="100%" height="100%"><text>Příliš žluťoučký</text></svg>`;
    const base64Uri = `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(rawSvg))}`;
    const normalized = normalizeSvgDataUriForRaster(base64Uri, 1200);
    const decoded = decodeURIComponent(normalized.slice(normalized.indexOf(",") + 1));
    expect(decoded).toContain('width="1200" height="600"');
    expect(decoded).toContain("Příliš žluťoučký");
  });
});

// ===========================================================================
// 5. P1: RoughJS Border Fidelity (Bubbles & Panels)
// ===========================================================================

describe("P1: RoughJS border fidelity on rough themes", () => {
  it("exports bubbles created with createBubbleDefaults (rough: false) as roughjs curved paths on borderStyle: 'rough' themes", async () => {
    const doc = createStarterDocument("illustrated-science", "cs");
    doc.themeId = "warm-notebook";
    doc.styleOptions.borderStyle = "rough";
    doc.styleOptions.roughSeed = 42;

    const page = doc.pages[0];
    const defaultBubble = createBubbleDefaults("speech", {
      id: "b-default-rough-false",
      x: 80,
      y: 80,
      width: 240,
      height: 110,
      text: "Ahoj!",
    });
    expect(defaultBubble.rough).toBe(false);
    page.bubbles = [defaultBubble];

    const roughSvg = await exportPageSvg(page, doc);
    assertValidSvgXml(roughSvg.svg);

    // Extract bubble group
    const bubbleMatch = roughSvg.svg.match(
      /<g data-bubble-id="b-default-rough-false"[^>]*>([\s\S]*?)<\/g>/,
    );
    expect(bubbleMatch).not.toBeNull();
    const bubbleInner = bubbleMatch![1];
    // RoughJS emits separate fill path + curved stroke path (C commands)
    const pathMatches = [...bubbleInner.matchAll(/<path d="([^"]+)"/g)];
    expect(pathMatches.length).toBeGreaterThanOrEqual(2);
    expect(pathMatches.some((m) => /[CQ]/.test(m[1]))).toBe(true);

    // Clean theme produces single smooth path
    doc.styleOptions.borderStyle = "clean";
    const cleanSvg = await exportPageSvg(page, doc);
    const cleanMatch = cleanSvg.svg.match(
      /<g data-bubble-id="b-default-rough-false"[^>]*>([\s\S]*?)<\/g>/,
    );
    const cleanPaths = [...cleanMatch![1].matchAll(/<path d="([^"]+)"/g)];
    expect(cleanPaths.length).toBe(1);
  });

  it("exports rough panel borders with deterministic panelId hashSeed distinct from clean borders", async () => {
    const doc = createStarterDocument("illustrated-science", "cs");
    doc.themeId = "chalkboard";
    doc.styleOptions.borderStyle = "rough";
    doc.styleOptions.roughSeed = 7;

    const roughSvg = await exportPageSvg(doc.pages[0], doc);
    assertValidSvgXml(roughSvg.svg);
    expect(roughSvg.svg).toMatch(/stroke-linecap="round" stroke-linejoin="round"/);

    // Deterministic across runs
    const roughSvg2 = await exportPageSvg(doc.pages[0], doc);
    expect(roughSvg2.svg).toBe(roughSvg.svg);
  });
});

// ===========================================================================
// 6. P1: All 12 Educational Stickers Export Fidelity
// ===========================================================================

describe("P1: All 12 built-in educational stickers render custom artwork (never blank circles)", () => {
  const ALL_12_STICKERS = [
    "arrow-right",
    "arrow-left",
    "arrow-up",
    "arrow-down",
    "arrow-curved",
    "lightbulb",
    "checkmark",
    "question",
    "star",
    "exclamation",
    "microscope",
    "burst",
  ] as const;

  it("renders distinct catalog vector primitives for all 12 kinds and aliases in SVG & Canvas", async () => {
    const doc = createStarterDocument("illustrated-science", "cs");
    const page = doc.pages[0];
    page.stickers = [
      ...ALL_12_STICKERS.map(
        (kind, idx): ComicSticker => ({
          id: `st-${kind}`,
          kind,
          x: 20 + (idx % 4) * 100,
          y: 20 + Math.floor(idx / 4) * 100,
          width: 68,
          height: 68,
          rotation: 0,
          color: "#2563eb",
          zIndex: idx + 1,
        }),
      ),
      {
        id: "st-alias-bulb",
        kind: "bulb",
        x: 500,
        y: 20,
        width: 64,
        height: 64,
        rotation: 0,
        color: "#facc15",
        zIndex: 20,
      },
      {
        id: "st-alias-check",
        kind: "check",
        x: 580,
        y: 20,
        width: 64,
        height: 64,
        rotation: 0,
        color: "#16a34a",
        zIndex: 21,
      },
    ];

    const svgRes = await exportPageSvg(page, doc);
    assertValidSvgXml(svgRes.svg);

    for (const kind of ALL_12_STICKERS) {
      expect(svgRes.svg).toContain(`data-sticker-id="st-${kind}" data-sticker-kind="${kind}"`);
    }
    // Aliases normalize to canonical kinds
    expect(svgRes.svg).toContain('data-sticker-id="st-alias-bulb" data-sticker-kind="lightbulb"');
    expect(svgRes.svg).toContain('data-sticker-id="st-alias-check" data-sticker-kind="checkmark"');

    // Verify specific rich artwork primitives (not single blank circle fallback!)
    expect(svgRes.svg).toContain("M20 33 L28 41 L45 23"); // checkmark stroke
    expect(svgRes.svg).toContain("M12 48 C12 24"); // arrow-curved
    expect(svgRes.svg).toContain("M27 32 Q32 25 37 32"); // lightbulb filament
    expect(svgRes.svg).toContain("M36 24 C47 26"); // microscope C-arm
    expect(svgRes.svg).toContain("M32 4 L39 17 L54 10"); // burst starburst

    // Coloring mode converts all sticker fills to white and checkmark ink to #000000
    const coloringSvg = await exportPageSvg(page, doc, { coloringMode: true, embedImages: false });
    assertValidSvgXml(coloringSvg.svg);
    const checkGroup = coloringSvg.svg.match(/data-sticker-id="st-checkmark"[\s\S]*?<\/g><\/g>/);
    expect(checkGroup?.[0]).toContain('fill="#ffffff"');
    expect(checkGroup?.[0]).toContain('stroke="#000000"');

    // Canvas draw executes cleanly for all 12 stickers
    const session = installMockBrowserDom();
    try {
      const canvas = await renderPageToCanvas(page, doc, { scale: 1 });
      expect(canvas.width).toBeGreaterThan(0);
    } finally {
      session.cleanup();
    }
  });
});

// ===========================================================================
// 7. Exact PDF Page Sizes (A4, Letter, 16:9, 4:3, Square-Strip), Bleed & 2-Up
// ===========================================================================

describe("PDF Exporter: exact page points, bleed parity, and 2-up aspect preservation", () => {
  const EXPECTED_SIZES: Record<PageFormatId, { width: number; height: number }> = {
    "a4-portrait": { width: 595.28, height: 841.89 },
    "a4-landscape": { width: 841.89, height: 595.28 },
    "letter-portrait": { width: 612, height: 792 },
    "classroom-16x9": { width: 960, height: 540 },
    "classroom-4x3": { width: 768, height: 576 },
    "square-strip": { width: 595.28, height: 595.28 },
  };

  it("produces exact PDF point dimensions for all 6 formats and exact 6 mm bleed", async () => {
    const PRINT_BLEED_PT = 3 * (72 / 25.4);

    for (const formatId of PAGE_FORMAT_IDS) {
      const expected = EXPECTED_SIZES[formatId];
      expect(getPdfPageSizePt(formatId)).toEqual(expected);

      const doc = createStarterDocument("illustrated-science", "en");
      doc.format = formatId;
      const formatSpec = getPageFormat(formatId);

      // Standard PDF
      const stdPdf = await exportComicPdf(doc, {
        mode: "standard",
        renderPagePngBytes: async () => makeSolidPngBytes(formatSpec.width, formatSpec.height),
      });
      const parsedStd = await PDFDocument.load(stdPdf.bytes);
      const stdSize = parsedStd.getPage(0).getSize();
      expect(stdSize.width).toBeCloseTo(expected.width, 2);
      expect(stdSize.height).toBeCloseTo(expected.height, 2);

      // With 3mm bleed (6mm total per axis)
      const bleedPdf = await exportComicPdf(doc, {
        mode: "standard",
        includeBleed: true,
        renderPagePngBytes: async () => makeSolidPngBytes(formatSpec.width, formatSpec.height),
      });
      const parsedBleed = await PDFDocument.load(bleedPdf.bytes);
      const bleedSize = parsedBleed.getPage(0).getSize();
      expect(bleedSize.width).toBeCloseTo(expected.width + PRINT_BLEED_PT * 2, 2);
      expect(bleedSize.height).toBeCloseTo(expected.height + PRINT_BLEED_PT * 2, 2);

      // Proportional bleedPx parity in exportImage.ts (fixes square-strip 2.45mm -> 3.00mm!)
      const style = resolveEffectiveExportStyle(doc.pages[0], doc, { includeBleed: true });
      const pxRatio = style.bleedPx / formatSpec.width;
      const ptRatio = PRINT_BLEED_PT / expected.width;
      expect(Math.abs(pxRatio - ptRatio)).toBeLessThan(0.0005);
    }
  });

  it("2-up PDF packs 2 pages onto exact A4 Landscape preserving aspect ratio across all formats", async () => {
    for (const formatId of ["a4-portrait", "letter-portrait", "classroom-16x9", "square-strip"] as const) {
      const doc = createStarterDocument("illustrated-science", "en");
      doc.format = formatId;
      // Clone page so we have 2 pages -> 1 two-up sheet
      doc.pages.push({ ...doc.pages[0], id: "page-2" });
      const spec = getPageFormat(formatId);
      const pngAspect = spec.width / spec.height;

      const twoUpPdf = await exportComicPdf(doc, {
        mode: "two-up",
        renderPagePngBytes: async () => makeSolidPngBytes(spec.width, spec.height),
      });

      expect(twoUpPdf.pageCount).toBe(1);
      expect(twoUpPdf.filename.endsWith("-2up.pdf")).toBe(true);

      const parsed = await PDFDocument.load(twoUpPdf.bytes);
      const page = parsed.getPage(0);
      const size = page.getSize();
      expect(size.width).toBeCloseTo(PDF_PAGE_SIZES_PT["a4-landscape"].width, 2);
      expect(size.height).toBeCloseTo(PDF_PAGE_SIZES_PT["a4-landscape"].height, 2);

      // Inspect PDF content stream `cm` matrices for drawW / drawH aspect preservation
      const contentsObj = parsed.context.lookup(page.node.get(PDFName.of("Contents")));
      const streams: PDFRawStream[] = [];
      if (contentsObj instanceof PDFRawStream) {
        streams.push(contentsObj);
      } else if (contentsObj instanceof PDFArray) {
        for (let idx = 0; idx < contentsObj.size(); idx++) {
          const item = parsed.context.lookup(contentsObj.get(idx));
          if (item instanceof PDFRawStream) {
            streams.push(item);
          }
        }
      }
      expect(streams.length).toBeGreaterThan(0);
      const decodedParts = await Promise.all(
        streams.map((s) => inflateZlibToLatin1(s.contents)),
      );
      const decoded = decodedParts.join("\n");
      const scaleMatrices = [
        ...decoded.matchAll(
          /([\d.]+)\s+0\s+0\s+([\d.]+)\s+0\s+0\s+cm/g,
        ),
      ]
        .map((m) => ({
          drawW: Number.parseFloat(m[1]),
          drawH: Number.parseFloat(m[2]),
        }))
        .filter((m) => m.drawW > 10 && m.drawH > 10);
      expect(scaleMatrices.length).toBe(2);
      for (const { drawW, drawH } of scaleMatrices) {
        expect(drawW).toBeGreaterThan(100);
        expect(drawH).toBeGreaterThan(100);
        expect(Math.abs(drawW / drawH - pngAspect)).toBeLessThan(1e-4);
      }
    }
  });

  it("exportPagePdf exports a single selected page and fires progress callbacks", async () => {
    const doc = createStarterDocument("illustrated-science", "cs");
    doc.pages.push({ ...doc.pages[0], id: "page-second" });
    const phases: string[] = [];

    const res = await exportPagePdf(doc.pages[1], doc, {
      onProgress: (p) => phases.push(p.phase),
      renderPagePngBytes: async () => makeSolidPngBytes(200, 280),
    });

    expect(res.pageCount).toBe(1);
    expect(phases).toContain("rendering");
    expect(phases).toContain("assembling");
    expect(phases[phases.length - 1]).toBe("done");
  });
});

// ===========================================================================
// 8. P2: SVG XML Escaping, Unique clipPath IDs, blob: Embedding, Fonts & Thought Dots
// ===========================================================================

describe("P2: SVG XML escaping, clipPath uniqueness, blob: embedding, defaultFontFamily & thought dots", () => {
  it("strips XML 1.0 control characters and escapes hostile XML payloads in both exportPageSvg and exportWireframeSvg", async () => {
    const doc = createStarterDocument("illustrated-science", "cs");
    doc.title = 'Test <&> "Quotes" \x00\x0B\x0C\x1F\uFFFE ]]> <!-- CO₂ Příliš žluťoučký';
    const page = doc.pages[0];
    const firstPanel = Object.values(page.panels)[0];
    firstPanel.caption = "Caption \x00\x0B<script>&'\" ]]> CO₂";
    firstPanel.placeholderPrompt = "Prompt \x00\x1F <&> \"Słoneczna\" ]]> <!--";
    page.bubbles = [
      createBubbleDefaults("speech", {
        id: "b-hostile",
        x: 60,
        y: 60,
        width: 260,
        height: 120,
        text: "Hello\x00World\x0BTest\x1FEnd <&> \"' ]]> <!-- CO₂ Ľubozvučná Zażółć",
      }),
    ];

    const pageSvg = await exportPageSvg(page, doc, { embedImages: false });
    assertValidSvgXml(pageSvg.svg);
    expect(pageSvg.svg).toContain("HelloWorld");
    expect(pageSvg.svg).toContain("TestEnd");
    expect(pageSvg.svg).toContain("CO₂");
    expect(pageSvg.svg).toContain("Ľubozvučná");
    expect(pageSvg.svg).toContain("Zażółć");

    const wireSvg = exportWireframeSvg(page, doc.format, {
      showReadingOrder: true,
      showPrompts: true,
      showBleedGuides: true,
    });
    assertValidSvgXml(wireSvg);
    expect(wireSvg).toContain("Słoneczna");
  });

  it("generates unique <clipPath> IDs even when panel IDs sanitize to the same suffix ('panel:1' vs 'panel/1')", async () => {
    const doc = createStarterDocument("illustrated-science", "en");
    const page = doc.pages[0];
    // Assign colliding panel IDs in frameTree & panels
    page.frameTree = {
      kind: "split",
      id: "root",
      direction: "horizontal",
      ratio: 0.5,
      slant: 0,
      first: { kind: "leaf", id: "leaf-1", panelId: "panel:1" },
      second: { kind: "leaf", id: "leaf-2", panelId: "panel/1" },
    };
    page.panels = {
      "panel:1": {
        id: "panel:1",
        imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
        filter: "none",
      },
      "panel/1": {
        id: "panel/1",
        imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
        filter: "none",
      },
    };

    const svgRes = await exportPageSvg(page, doc, { embedImages: false });
    assertValidSvgXml(svgRes.svg);
    const clipIds = [...svgRes.svg.matchAll(/<clipPath id="([^"]+)">/g)].map((m) => m[1]);
    expect(clipIds.length).toBe(2);
    expect(new Set(clipIds).size).toBe(2);
  });

  it("embeds ephemeral blob: panel image URLs as base64 data URLs when embedImages is enabled", async () => {
    const pngBytes = makeSolidPngBytes(4, 4);
    const prevFetch = globalThis.fetch;
    (globalThis as Record<string, unknown>).fetch = async (url: string) => {
      if (url === "blob:https://app.bubla.test/ephemeral-upload-1") {
        return new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    try {
      const doc = createStarterDocument("illustrated-science", "en");
      const page = doc.pages[0];
      const firstPanelId = Object.keys(page.panels)[0];
      page.panels[firstPanelId].imageUrl = "blob:https://app.bubla.test/ephemeral-upload-1";

      const svgRes = await exportPageSvg(page, doc, { embedImages: true });
      assertValidSvgXml(svgRes.svg);
      expect(svgRes.svg).not.toContain("blob:https://app.bubla.test/ephemeral-upload-1");
      expect(svgRes.svg).toContain("data:image/png;base64,");
    } finally {
      (globalThis as Record<string, unknown>).fetch = prevFetch;
    }
  });

  it("honors doc.styleOptions.defaultFontFamily for dialogue bubbles while keeping variant font for SFX", async () => {
    const doc = createStarterDocument("illustrated-science", "en");
    doc.styleOptions.defaultFontFamily = "Patrick Hand";
    const page = doc.pages[0];
    const speech = createBubbleDefaults("speech", {
      id: "b-speech-doc-font",
      x: 40,
      y: 40,
      width: 220,
      height: 100,
      text: "Hello classroom!",
    });
    delete speech.fontFamily;
    const sfx = createBubbleDefaults("sfx", {
      id: "b-sfx-default",
      x: 300,
      y: 40,
      width: 150,
      height: 80,
      text: "ZAP!",
    });
    delete sfx.fontFamily;
    page.bubbles = [speech, sfx];

    const svgRes = await exportPageSvg(page, doc, { embedImages: false });
    const speechGroup = svgRes.svg.match(/data-bubble-id="b-speech-doc-font"[\s\S]*?<\/g>/);
    const sfxGroup = svgRes.svg.match(/data-bubble-id="b-sfx-default"[\s\S]*?<\/g>/);
    expect(speechGroup?.[0]).toContain("Patrick Hand");
    expect(sfxGroup?.[0]).toContain("Bangers");
  });

  it("renders thought bubble trailing dots as <ellipse> elements with rx/ry in SVG and ctx.ellipse on Canvas", async () => {
    const doc = createStarterDocument("illustrated-science", "en");
    const page = doc.pages[0];
    page.bubbles = [
      createBubbleDefaults("thought", {
        id: "b-thought-1",
        x: 120,
        y: 80,
        width: 220,
        height: 110,
        text: "Thinking...",
        tail: { enabled: true, tipX: 100, tipY: 260, bend: 0, style: "thought" },
      }),
    ];

    const svgRes = await exportPageSvg(page, doc, { embedImages: false });
    assertValidSvgXml(svgRes.svg);
    expect(svgRes.svg).toMatch(/<ellipse cx="[\d.]+" cy="[\d.]+" rx="[\d.]+" ry="[\d.]+"/);

    const session = installMockBrowserDom();
    try {
      await renderPageToCanvas(page, doc, { scale: 1 });
      expect(session.drawCalls.some((c) => c.op === "ellipse")).toBe(true);
    } finally {
      session.cleanup();
    }
  });
});

// ===========================================================================
// 9. P2 & P3: ExportModal State/Filename Rewrite & Polish ł Normalization
// ===========================================================================

describe("P2/P3: ExportModal format-switch extension rewrite, forceColoringMode & Polish ł filenames", () => {
  it("rewrites custom filename extensions cleanly when switching export formats", () => {
    expect(rewriteFilenameForFormat("custom-teacher-handout.pdf", "png")).toBe(
      "custom-teacher-handout.png",
    );
    expect(rewriteFilenameForFormat("custom-teacher-handout.png", "svg")).toBe(
      "custom-teacher-handout.svg",
    );
    expect(rewriteFilenameForFormat("custom-teacher-handout.svg", "json")).toBe(
      "custom-teacher-handout.bubla.json",
    );
    expect(rewriteFilenameForFormat("custom-teacher-handout.bubla.json", "pdf-two-up")).toBe(
      "custom-teacher-handout.pdf",
    );
    expect(rewriteFilenameForFormat("custom-teacher-handout.pdf", "wireframe")).toBe(
      "custom-teacher-handout.png",
    );
    expect(rewriteFilenameForFormat("handout-no-ext", "pdf-worksheet")).toBe(
      "handout-no-ext.pdf",
    );
  });

  it("initializes ExportModal coloring checkbox from theme.forceColoringMode and unchecks/disables wordless in pdf-worksheet", () => {
    const prevReact = (globalThis as Record<string, unknown>).React;
    (globalThis as Record<string, unknown>).React = React;
    try {
      // 1. Coloring-book theme forces coloring even if doc.styleOptions.coloringMode === false
      const coloringDoc: BublaDocument = {
        ...createStarterDocument("coloring-fable", "cs"),
        themeId: "coloring-book",
      };
      coloringDoc.styleOptions = { ...coloringDoc.styleOptions, coloringMode: false };

      const coloringHtml = renderToStaticMarkup(
        React.createElement(ExportModal, {
          open: true,
          onClose: () => {},
          document: coloringDoc,
          defaultFormat: "pdf-standard",
        }),
      );
      // First checkbox in style overrides is coloringOverride -> must be checked!
      const checkboxes = [...coloringHtml.matchAll(/<input type="checkbox"([^>]*)\/>/g)].map(
        (m) => m[1],
      );
      expect(checkboxes.length).toBeGreaterThanOrEqual(3);
      expect(checkboxes[0]).toContain("checked");

      // 2. Wordless comic opened in pdf-worksheet mode -> wordless checkbox must be unchecked & disabled!
      const wordlessDoc = createStarterDocument("wordless-first-aid", "cs");
      const wsHtml = renderToStaticMarkup(
        React.createElement(ExportModal, {
          open: true,
          onClose: () => {},
          document: wordlessDoc,
          defaultFormat: "pdf-worksheet",
        }),
      );
      const wsCheckboxes = [...wsHtml.matchAll(/<input type="checkbox"([^>]*)\/>/g)].map(
        (m) => m[1],
      );
      // Index 1 = wordlessOverride, Index 2 = worksheetOverride
      expect(wsCheckboxes[1]).not.toContain("checked");
      expect(wsCheckboxes[1]).toContain("disabled");
      expect(wsCheckboxes[2]).toContain("checked");
      expect(wsCheckboxes[2]).toContain("disabled");
    } finally {
      (globalThis as Record<string, unknown>).React = prevReact;
    }
  });

  it("normalizes Polish ł/Ł and European Latin characters cleanly in buildExportFilename", () => {
    expect(
      buildExportFilename("Fotosynteza: Słoneczna kuchnia liścia", "pdf"),
    ).toBe("fotosynteza-sloneczna-kuchnia-liscia.pdf");
    expect(
      buildExportFilename("Jak pszczoły pomagają kwiatom", "pdf", "worksheet"),
    ).toBe("jak-pszczoly-pomagaja-kwiatom-worksheet.pdf");
    expect(buildExportFilename("Łódź & Straße — Øresund", "png")).toBe(
      "lodz-strasse-oresund.png",
    );
  });
});
