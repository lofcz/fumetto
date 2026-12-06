import {
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import styles from "./InkColorPicker.module.scss";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HsvColor {
  h: number;
  s: number;
  v: number;
}

/** Curated educational comic Ink palette (2 balanced rows of 8 swatches). */
export const DEFAULT_INK_COLOR_PRESETS: readonly string[] = [
  "#18181b",
  "#3f3f46",
  "#71717a",
  "#d4d4d8",
  "#f4f4f5",
  "#faf6ee",
  "#fef9c3",
  "#ffffff",
  "#dc2626",
  "#ea580c",
  "#f59e0b",
  "#16a34a",
  "#0284c7",
  "#2563eb",
  "#7c3aed",
  "#db2777",
] as const;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function isTransparentColor(value: string | undefined | null): boolean {
  if (!value) return true;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "" || trimmed === "transparent" || trimmed === "none") {
    return true;
  }
  if (/^#[0-9a-f]{4}$/.test(trimmed) && trimmed[4] === "0") {
    return true;
  }
  if (/^#[0-9a-f]{8}$/.test(trimmed) && trimmed.slice(7) === "00") {
    return true;
  }
  const rgbaMatch = trimmed.match(
    /^rgba\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*([0-9.]+)\s*\)$/,
  );
  if (rgbaMatch && Number(rgbaMatch[1]) === 0) {
    return true;
  }
  return false;
}

export function parseHexColor(input: string): RgbColor | null {
  const clean = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: Number.parseInt(clean[0] + clean[0], 16),
      g: Number.parseInt(clean[1] + clean[1], 16),
      b: Number.parseInt(clean[2] + clean[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean) || /^[0-9a-fA-F]{8}$/.test(clean)) {
    return {
      r: Number.parseInt(clean.slice(0, 2), 16),
      g: Number.parseInt(clean.slice(2, 4), 16),
      b: Number.parseInt(clean.slice(4, 6), 16),
    };
  }
  return null;
}

export function parseColorToRgb(
  input: string | undefined | null,
): RgbColor | null {
  if (!input || isTransparentColor(input)) return null;
  const trimmed = input.trim();
  const hex = parseHexColor(trimmed);
  if (hex) return hex;
  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*[0-9.]+)?\s*\)$/i,
  );
  if (rgbMatch) {
    return {
      r: clamp(Math.round(Number(rgbMatch[1])), 0, 255),
      g: clamp(Math.round(Number(rgbMatch[2])), 0, 255),
      b: clamp(Math.round(Number(rgbMatch[3])), 0, 255),
    };
  }
  return null;
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toByte = (n: number) =>
    clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

export function rgbToHsv({ r, g, b }: RgbColor): HsvColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) {
      h = 60 * (((gn - bn) / d) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / d + 2);
    } else {
      h = 60 * ((rn - gn) / d + 4);
    }
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToRgb({ h, s, v }: HsvColor): RgbColor {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 1);
  const vn = clamp(v, 0, 1);
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) {
    r1 = c;
    g1 = x;
  } else if (hn < 120) {
    r1 = x;
    g1 = c;
  } else if (hn < 180) {
    g1 = c;
    b1 = x;
  } else if (hn < 240) {
    g1 = x;
    b1 = c;
  } else if (hn < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

export function hsvToHex(hsv: HsvColor): string {
  return rgbToHex(hsvToRgb(hsv));
}

export function normalizeHexColor(input: string): string | null {
  const rgb = parseHexColor(input);
  return rgb ? rgbToHex(rgb) : null;
}

export function isLightColor(input: string | undefined | null): boolean {
  const rgb = parseColorToRgb(input);
  if (!rgb) return false;
  return (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255 > 0.86;
}

function initialHsvFromValue(value: string): HsvColor {
  const rgb = parseColorToRgb(value);
  if (!rgb) return { h: 0, s: 0, v: 1 };
  return rgbToHsv(rgb);
}

export interface InkColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  /** Optional callback fired on discrete selection, hex commit, or pointer drag end. */
  onCommit?: (color: string) => void;
  presets?: readonly string[];
  allowTransparent?: boolean;
  transparentLabel?: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

export const InkColorPicker = memo((props: InkColorPickerProps) => {
  const {
    value,
    onChange,
    onCommit,
    presets = DEFAULT_INK_COLOR_PRESETS,
    allowTransparent = false,
    transparentLabel = "None",
    disabled = false,
    className,
    style,
  } = props;

  const isTransparent = isTransparentColor(value);
  const parsedRgb = useMemo(() => parseColorToRgb(value), [value]);
  const normalizedValueHex = useMemo(
    () => (parsedRgb ? rgbToHex(parsedRgb) : null),
    [parsedRgb],
  );

  const [hsv, setHsv] = useState<HsvColor>(() => initialHsvFromValue(value));
  const [hexDraft, setHexDraft] = useState<string>(() =>
    normalizedValueHex ? normalizedValueHex.slice(1).toUpperCase() : "",
  );
  const [hexFocused, setHexFocused] = useState(false);
  const [hexInvalid, setHexInvalid] = useState(false);

  const lastEmittedHexRef = useRef<string | null>(normalizedValueHex);
  const lastDragHexRef = useRef<string | null>(null);
  const hsvRef = useRef<HsvColor>(hsv);
  hsvRef.current = hsv;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const svRef = useRef<HTMLDivElement | null>(null);
  const hueRef = useRef<HTMLDivElement | null>(null);
  const draggingSvRef = useRef(false);
  const draggingHueRef = useRef(false);

  // Sync external prop changes while preserving hue on achromatic colors
  useEffect(() => {
    if (isTransparent) {
      lastEmittedHexRef.current = null;
      if (!hexFocused) {
        setHexDraft("");
        setHexInvalid(false);
      }
      return;
    }

    if (!normalizedValueHex) return;

    if (normalizedValueHex !== lastEmittedHexRef.current) {
      const rgb = parseColorToRgb(normalizedValueHex);
      if (rgb) {
        const next = rgbToHsv(rgb);
        setHsv((prev) => ({
          h: next.s === 0 || next.v === 0 ? prev.h : next.h,
          s: next.v === 0 ? prev.s : next.s,
          v: next.v,
        }));
      }
      lastEmittedHexRef.current = normalizedValueHex;
    }

    if (!hexFocused) {
      setHexDraft(normalizedValueHex.slice(1).toUpperCase());
      setHexInvalid(false);
    }
  }, [isTransparent, normalizedValueHex, hexFocused]);

  const emitHsv = useCallback((next: HsvColor, commit = false) => {
    const hex = hsvToHex(next);
    hsvRef.current = next;
    setHsv(next);
    lastEmittedHexRef.current = hex;
    lastDragHexRef.current = hex;
    setHexDraft(hex.slice(1).toUpperCase());
    setHexInvalid(false);
    onChangeRef.current(hex);
    if (commit) {
      onCommitRef.current?.(hex);
    }
  }, []);

  const updateSvFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const el = svRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const s = clamp((clientX - rect.left) / rect.width, 0, 1);
      const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
      emitHsv({ h: hsvRef.current.h, s, v }, false);
    },
    [emitHsv],
  );

  const handleSvPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (disabled || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      draggingSvRef.current = true;
      updateSvFromClientPoint(event.clientX, event.clientY);
    },
    [disabled, updateSvFromClientPoint],
  );

  const handleSvPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!draggingSvRef.current) return;
      updateSvFromClientPoint(event.clientX, event.clientY);
    },
    [updateSvFromClientPoint],
  );

  const handleSvPointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!draggingSvRef.current) return;
      draggingSvRef.current = false;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (lastDragHexRef.current) {
        onCommitRef.current?.(lastDragHexRef.current);
      }
    },
    [],
  );

  const handleSvKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const step = event.shiftKey ? 0.1 : 0.02;
      const cur = hsvRef.current;
      let next: HsvColor | null = null;
      if (event.key === "ArrowLeft") {
        next = { ...cur, s: clamp(cur.s - step, 0, 1) };
      } else if (event.key === "ArrowRight") {
        next = { ...cur, s: clamp(cur.s + step, 0, 1) };
      } else if (event.key === "ArrowUp") {
        next = { ...cur, v: clamp(cur.v + step, 0, 1) };
      } else if (event.key === "ArrowDown") {
        next = { ...cur, v: clamp(cur.v - step, 0, 1) };
      }
      if (next) {
        event.preventDefault();
        emitHsv(next, true);
      }
    },
    [disabled, emitHsv],
  );

  const updateHueFromClientX = useCallback(
    (clientX: number) => {
      const el = hueRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const h = ratio * 360;
      const cur = hsvRef.current;
      emitHsv({ h, s: cur.s, v: cur.v }, false);
    },
    [emitHsv],
  );

  const handleHuePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (disabled || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      draggingHueRef.current = true;
      updateHueFromClientX(event.clientX);
    },
    [disabled, updateHueFromClientX],
  );

  const handleHuePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!draggingHueRef.current) return;
      updateHueFromClientX(event.clientX);
    },
    [updateHueFromClientX],
  );

  const handleHuePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!draggingHueRef.current) return;
      draggingHueRef.current = false;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (lastDragHexRef.current) {
        onCommitRef.current?.(lastDragHexRef.current);
      }
    },
    [],
  );

  const handleHueKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const step = event.shiftKey ? 15 : 3;
      const cur = hsvRef.current;
      if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        event.preventDefault();
        emitHsv({ ...cur, h: clamp(cur.h - step, 0, 360) }, true);
      } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        event.preventDefault();
        emitHsv({ ...cur, h: clamp(cur.h + step, 0, 360) }, true);
      }
    },
    [disabled, emitHsv],
  );

  const commitHexDraft = useCallback(
    (raw: string) => {
      const trimmed = raw.trim();
      if (
        allowTransparent &&
        (trimmed === "" ||
          trimmed.toLowerCase() === "transparent" ||
          trimmed.toLowerCase() === "none")
      ) {
        lastEmittedHexRef.current = null;
        setHexDraft("");
        setHexInvalid(false);
        onChangeRef.current("transparent");
        onCommitRef.current?.("transparent");
        return;
      }

      const normalized = normalizeHexColor(trimmed);
      if (normalized) {
        const rgb = parseHexColor(normalized);
        if (rgb) {
          const next = rgbToHsv(rgb);
          setHsv((prev) => ({
            h: next.s === 0 || next.v === 0 ? prev.h : next.h,
            s: next.v === 0 ? prev.s : next.s,
            v: next.v,
          }));
        }
        lastEmittedHexRef.current = normalized;
        setHexDraft(normalized.slice(1).toUpperCase());
        setHexInvalid(false);
        onChangeRef.current(normalized);
        onCommitRef.current?.(normalized);
        return;
      }

      // Revert to last committed color
      setHexDraft(
        normalizedValueHex ? normalizedValueHex.slice(1).toUpperCase() : "",
      );
      setHexInvalid(false);
    },
    [allowTransparent, normalizedValueHex],
  );

  const handleHexChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const cleaned = event.target.value.replace(/^#/, "").slice(0, 11);
      setHexDraft(cleaned);

      const trimmed = cleaned.trim();
      if (trimmed === "") {
        setHexInvalid(false);
        return;
      }

      // Apply live preview when full 6-digit hex is typed
      if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
        const normalized = `#${trimmed.toLowerCase()}`;
        const rgb = parseHexColor(normalized);
        if (rgb) {
          const next = rgbToHsv(rgb);
          setHsv((prev) => ({
            h: next.s === 0 || next.v === 0 ? prev.h : next.h,
            s: next.v === 0 ? prev.s : next.s,
            v: next.v,
          }));
        }
        lastEmittedHexRef.current = normalized;
        setHexInvalid(false);
        onChangeRef.current(normalized);
        return;
      }

      const isPartialHex = /^[0-9a-fA-F]{0,6}$/.test(trimmed);
      const isTransparentPrefix =
        allowTransparent &&
        ("transparent".startsWith(trimmed.toLowerCase()) ||
          "none".startsWith(trimmed.toLowerCase()));
      setHexInvalid(!isPartialHex && !isTransparentPrefix);
    },
    [allowTransparent],
  );

  const handleHexKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commitHexDraft(hexDraft);
      } else if (event.key === "Escape") {
        setHexDraft(
          normalizedValueHex ? normalizedValueHex.slice(1).toUpperCase() : "",
        );
        setHexInvalid(false);
      }
    },
    [commitHexDraft, hexDraft, normalizedValueHex],
  );

  const handlePresetClick = useCallback((preset: string) => {
    if (isTransparentColor(preset)) {
      lastEmittedHexRef.current = null;
      setHexDraft("");
      setHexInvalid(false);
      onChangeRef.current("transparent");
      onCommitRef.current?.("transparent");
      return;
    }
    const rgb = parseColorToRgb(preset);
    if (!rgb) return;
    const hex = rgbToHex(rgb);
    const next = rgbToHsv(rgb);
    setHsv((prev) => ({
      h: next.s === 0 || next.v === 0 ? prev.h : next.h,
      s: next.v === 0 ? prev.s : next.s,
      v: next.v,
    }));
    lastEmittedHexRef.current = hex;
    setHexDraft(hex.slice(1).toUpperCase());
    setHexInvalid(false);
    onChangeRef.current(hex);
    onCommitRef.current?.(hex);
  }, []);

  const handleTransparentClick = useCallback(() => {
    lastEmittedHexRef.current = null;
    setHexDraft("");
    setHexInvalid(false);
    onChangeRef.current("transparent");
    onCommitRef.current?.("transparent");
  }, []);

  const pureHueColor = `hsl(${hsv.h}, 100%, 50%)`;
  const activeHex = useMemo(() => hsvToHex(hsv), [hsv]);
  const previewBg = isTransparent ? "transparent" : (normalizedValueHex ?? activeHex);

  const rootClasses = [
    styles.picker,
    disabled ? styles.disabled : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClasses} style={style}>
      <div
        ref={svRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Color saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        className={styles.saturationWrap}
        style={{ backgroundColor: pureHueColor }}
        onPointerDown={handleSvPointerDown}
        onPointerMove={handleSvPointerMove}
        onPointerUp={handleSvPointerUp}
        onPointerCancel={handleSvPointerUp}
        onKeyDown={handleSvKeyDown}
      >
        <div className={styles.saturationWhite} />
        <div className={styles.saturationBlack} />
        <div
          className={styles.saturationPointer}
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: activeHex,
          }}
        />
      </div>

      <div className={styles.controlsRow}>
        <div className={styles.previewWrap} aria-hidden="true">
          <div
            className={styles.previewFill}
            style={{ backgroundColor: previewBg }}
          />
          {isTransparent ? <span className={styles.transparentSlash} /> : null}
        </div>
        <div
          ref={hueRef}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          className={styles.hueWrap}
          onPointerDown={handleHuePointerDown}
          onPointerMove={handleHuePointerMove}
          onPointerUp={handleHuePointerUp}
          onPointerCancel={handleHuePointerUp}
          onKeyDown={handleHueKeyDown}
        >
          <div
            className={styles.hueThumb}
            style={{
              left: `${(hsv.h / 360) * 100}%`,
              backgroundColor: pureHueColor,
            }}
          />
        </div>
      </div>

      <div className={styles.fieldRow}>
        <div
          className={[styles.hexWrap, hexInvalid ? styles.hexInvalid : ""]
            .filter(Boolean)
            .join(" ")}
        >
          <span className={styles.hexPrefix} aria-hidden="true">
            #
          </span>
          <input
            type="text"
            className={styles.hexInput}
            aria-label="Hex color"
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
            placeholder={isTransparent ? transparentLabel : "000000"}
            value={hexDraft}
            onFocus={(e) => {
              setHexFocused(true);
              e.currentTarget.select();
            }}
            onBlur={() => {
              setHexFocused(false);
              commitHexDraft(hexDraft);
            }}
            onChange={handleHexChange}
            onKeyDown={handleHexKeyDown}
          />
        </div>
        {allowTransparent ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={transparentLabel}
            aria-pressed={isTransparent}
            data-tooltip={transparentLabel}
            data-tooltip-placement="top"
            className={[
              styles.transparentBtn,
              isTransparent ? styles.active : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleTransparentClick}
          >
            <span className={styles.transparentSlash} />
          </button>
        ) : null}
      </div>

      {presets.length > 0 ? (
        <div className={styles.presetsGrid}>
          {presets.map((preset) => {
            const presetIsTransparent = isTransparentColor(preset);
            const presetNormalized = presetIsTransparent
              ? "transparent"
              : (normalizeHexColor(preset) ?? preset.toLowerCase());
            const selected = presetIsTransparent
              ? isTransparent
              : !isTransparent && normalizedValueHex === presetNormalized;
            const light = !presetIsTransparent && isLightColor(preset);

            return (
              <button
                key={preset}
                type="button"
                disabled={disabled}
                aria-label={
                  presetIsTransparent
                    ? transparentLabel
                    : presetNormalized.toUpperCase()
                }
                aria-pressed={selected}
                data-tooltip={
                  presetIsTransparent
                    ? transparentLabel
                    : presetNormalized.toUpperCase()
                }
                data-tooltip-placement="top"
                className={[
                  styles.presetSwatch,
                  light ? styles.light : "",
                  presetIsTransparent ? styles.transparent : "",
                  selected ? styles.selected : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={
                  presetIsTransparent ? undefined : { backgroundColor: preset }
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handlePresetClick(preset)}
              >
                {presetIsTransparent ? (
                  <span className={styles.transparentSlash} />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
});

InkColorPicker.displayName = "InkColorPicker";

export default InkColorPicker;
