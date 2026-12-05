import type { PageFormatId, PageFormatSpec, Rect2D } from "../types/comic";

export const PAGE_DPI = 96;

export const PAGE_FORMATS: Readonly<Record<PageFormatId, PageFormatSpec>> = Object.freeze({
  "a4-portrait": Object.freeze({
    id: "a4-portrait",
    width: 794,
    height: 1123,
    printWidthMm: 210,
    printHeightMm: 297,
    aspectRatio: 794 / 1123,
  }),
  "a4-landscape": Object.freeze({
    id: "a4-landscape",
    width: 1123,
    height: 794,
    printWidthMm: 297,
    printHeightMm: 210,
    aspectRatio: 1123 / 794,
  }),
  "letter-portrait": Object.freeze({
    id: "letter-portrait",
    width: 816,
    height: 1056,
    printWidthMm: 215.9,
    printHeightMm: 279.4,
    aspectRatio: 816 / 1056,
  }),
  "classroom-16x9": Object.freeze({
    id: "classroom-16x9",
    width: 1280,
    height: 720,
    printWidthMm: 338.7,
    printHeightMm: 190.5,
    aspectRatio: 1280 / 720,
  }),
  "classroom-4x3": Object.freeze({
    id: "classroom-4x3",
    width: 1024,
    height: 768,
    printWidthMm: 270.9,
    printHeightMm: 203.2,
    aspectRatio: 1024 / 768,
  }),
  "square-strip": Object.freeze({
    id: "square-strip",
    width: 1000,
    height: 1000,
    printWidthMm: 210,
    printHeightMm: 210,
    aspectRatio: 1,
  }),
});

export const PAGE_FORMAT_IDS: readonly PageFormatId[] = Object.freeze([
  "a4-portrait",
  "a4-landscape",
  "letter-portrait",
  "classroom-16x9",
  "classroom-4x3",
  "square-strip",
]);

export function getPageFormat(id: PageFormatId): PageFormatSpec {
  return PAGE_FORMATS[id] ?? PAGE_FORMATS["a4-portrait"];
}

export function getPageRect(id: PageFormatId): Rect2D {
  const format = getPageFormat(id);
  return {
    x: 0,
    y: 0,
    width: format.width,
    height: format.height,
  };
}

export function getContentRect(id: PageFormatId, margin: number): Rect2D {
  const format = getPageFormat(id);
  const maxMargin = Math.max(0, Math.min(format.width, format.height) / 2 - 1);
  const clampedMargin = Math.max(0, Math.min(margin, maxMargin));
  return {
    x: clampedMargin,
    y: clampedMargin,
    width: Math.max(1, format.width - clampedMargin * 2),
    height: Math.max(1, format.height - clampedMargin * 2),
  };
}

export function mmToPx(mm: number, dpi: number = PAGE_DPI): number {
  return (mm / 25.4) * dpi;
}

export function pxToMm(px: number, dpi: number = PAGE_DPI): number {
  return (px / dpi) * 25.4;
}
