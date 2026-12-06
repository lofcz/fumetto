import type React from "react";
import { memo, useCallback, useId, useRef } from "react";
import { InkSlider } from "@/components/ui";
import { useI18nContext } from "@/i18n/useI18n";
import type {
  FumettoLocale,
  PanelEffectKind,
  PanelToneKind,
} from "@/types/comic";
import {
  DEFAULT_PANEL_EFFECT_OPACITY,
  DEFAULT_PANEL_TONE_OPACITY,
} from "@/utils/panelEffects";
import styles from "./ToneEffectPickers.module.scss";

// ============================================================================
// Shared Radiogroup Keyboard Navigation Helper
// ============================================================================

function handleGridKeyDown<T extends string>(
  event: React.KeyboardEvent<HTMLButtonElement>,
  options: readonly T[],
  currentIndex: number,
  columns: number,
  disabled: boolean | undefined,
  onChange: (value: T) => void,
  buttonRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>,
): void {
  if (disabled || options.length === 0) return;

  let nextIndex: number | null = null;
  const count = options.length;

  switch (event.key) {
    case "ArrowRight":
      nextIndex = (currentIndex + 1) % count;
      break;
    case "ArrowLeft":
      nextIndex = (currentIndex - 1 + count) % count;
      break;
    case "ArrowDown":
      nextIndex = (currentIndex + columns) % count;
      break;
    case "ArrowUp":
      nextIndex = (currentIndex - columns + count) % count;
      break;
    case "Home":
      nextIndex = 0;
      break;
    case "End":
      nextIndex = count - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  const nextValue = options[nextIndex];
  if (nextValue !== undefined) {
    onChange(nextValue);
    buttonRefs.current[nextIndex]?.focus();
  }
}

// ============================================================================
// 4-Locale Labels
// ============================================================================

interface ToneEffectCopy {
  toneAriaLabel: string;
  effectAriaLabel: string;
  toneOpacity: string;
  effectOpacity: string;
  tones: Readonly<Record<PanelToneKind, string>>;
  effects: Readonly<Record<PanelEffectKind, string>>;
}

const TONE_EFFECT_COPY: Readonly<Record<FumettoLocale, ToneEffectCopy>> = {
  en: {
    toneAriaLabel: "Comic screentone",
    effectAriaLabel: "Panel action effect",
    toneOpacity: "Tone strength",
    effectOpacity: "Effect strength",
    tones: {
      none: "None",
      "dots-light": "Light Dots",
      "dots-dense": "Bold Halftone",
      "hatch-diag": "Diagonal Hatch",
      "hatch-cross": "Crosshatch",
      "gradient-dots": "Dot Fade",
    },
    effects: {
      none: "None",
      "speed-lines": "Speed Lines",
      "motion-h": "Motion Lines",
      sparkle: "Sparkles",
      vignette: "Vignette",
    },
  },
  cs: {
    toneAriaLabel: "Komiksový rastr",
    effectAriaLabel: "Akční efekt panelu",
    toneOpacity: "Intenzita rastru",
    effectOpacity: "Intenzita efektu",
    tones: {
      none: "Žádný",
      "dots-light": "Jemné tečky",
      "dots-dense": "Silný rastr",
      "hatch-diag": "Šrafování",
      "hatch-cross": "Křížový šraf",
      "gradient-dots": "Přechod teček",
    },
    effects: {
      none: "Žádný",
      "speed-lines": "Rychlostní čáry",
      "motion-h": "Pohybové čáry",
      sparkle: "Jiskry",
      vignette: "Viněta",
    },
  },
  sk: {
    toneAriaLabel: "Komiksový raster",
    effectAriaLabel: "Akčný efekt panela",
    toneOpacity: "Intenzita rastra",
    effectOpacity: "Intenzita efektu",
    tones: {
      none: "Žiadny",
      "dots-light": "Jemné bodky",
      "dots-dense": "Silný raster",
      "hatch-diag": "Šrafovanie",
      "hatch-cross": "Krížový šraf",
      "gradient-dots": "Prechod bodiek",
    },
    effects: {
      none: "Žiadny",
      "speed-lines": "Rýchlostné čiary",
      "motion-h": "Pohybové čiary",
      sparkle: "Iskry",
      vignette: "Vinetácia",
    },
  },
  pl: {
    toneAriaLabel: "Raster komiksowy",
    effectAriaLabel: "Efekt akcji kadru",
    toneOpacity: "Siła rastra",
    effectOpacity: "Siła efektu",
    tones: {
      none: "Brak",
      "dots-light": "Lekkie kropki",
      "dots-dense": "Gęsty raster",
      "hatch-diag": "Kreskowanie",
      "hatch-cross": "Kratkowanie",
      "gradient-dots": "Gradient kropek",
    },
    effects: {
      none: "Brak",
      "speed-lines": "Linie prędkości",
      "motion-h": "Linie ruchu",
      sparkle: "Błyski",
      vignette: "Winieta",
    },
  },
};

// ============================================================================
// 1. PanelTonePicker — 6 Bespoke Visual SVG Screentone Swatch Cards
// ============================================================================

const TONE_OPTIONS: readonly PanelToneKind[] = [
  "none",
  "dots-light",
  "dots-dense",
  "hatch-diag",
  "hatch-cross",
  "gradient-dots",
];

function renderToneSwatchArt(
  tone: PanelToneKind,
  uid: string,
): React.ReactNode {
  const patId = `${uid}-tone-${tone}`;

  return (
    <svg viewBox="0 0 64 40" className={styles.swatchArt} aria-hidden="true">
      <defs>
        {tone === "dots-light" ? (
          <pattern
            id={patId}
            patternUnits="userSpaceOnUse"
            width="9"
            height="9"
          >
            <circle cx="2.25" cy="2.25" r="1.05" fill="#18181b" />
            <circle cx="6.75" cy="6.75" r="1.05" fill="#18181b" />
          </pattern>
        ) : tone === "dots-dense" ? (
          <pattern
            id={patId}
            patternUnits="userSpaceOnUse"
            width="6.5"
            height="6.5"
          >
            <circle cx="1.65" cy="1.65" r="1.45" fill="#18181b" />
            <circle cx="4.9" cy="4.9" r="1.45" fill="#18181b" />
          </pattern>
        ) : tone === "hatch-diag" ? (
          <pattern
            id={patId}
            patternUnits="userSpaceOnUse"
            width="6.5"
            height="6.5"
          >
            <path
              d="M-1.5,8 L8,-1.5 M-1.5,1.5 L1.5,-1.5 M5,8 L8,5"
              stroke="#18181b"
              strokeWidth="1.05"
              fill="none"
            />
          </pattern>
        ) : tone === "hatch-cross" ? (
          <pattern
            id={patId}
            patternUnits="userSpaceOnUse"
            width="7.5"
            height="7.5"
          >
            <path
              d="M-1.5,9 L9,-1.5 M-1.5,1.5 L1.5,-1.5 M6,9 L9,6 M-1.5,-1.5 L9,9 M6,-1.5 L9,1.5 M-1.5,6 L1.5,9"
              stroke="#18181b"
              strokeWidth="0.9"
              fill="none"
            />
          </pattern>
        ) : null}
      </defs>

      <rect
        x="1"
        y="1"
        width="62"
        height="38"
        rx="5"
        fill="#ffffff"
        stroke="#d4d4d8"
        strokeWidth="1.2"
      />

      {tone === "none" ? (
        <line
          x1="12"
          y1="30"
          x2="52"
          y2="10"
          stroke="#a1a1aa"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ) : tone === "gradient-dots" ? (
        <g fill="#18181b" opacity="0.82">
          {[8, 16, 24, 32, 40, 48, 56].map((x) => (
            <g key={x}>
              <circle cx={x} cy={9} r={0.55} />
              <circle cx={x - 4} cy={16} r={0.95} />
              <circle cx={x} cy={23} r={1.45} />
              <circle cx={x - 4} cy={31} r={2.05} />
            </g>
          ))}
        </g>
      ) : (
        <rect
          x="2"
          y="2"
          width="60"
          height="36"
          rx="4"
          fill={`url(#${patId})`}
          opacity="0.72"
        />
      )}
    </svg>
  );
}

export interface PanelTonePickerProps {
  value: PanelToneKind;
  onChange: (tone: PanelToneKind) => void;
  opacity?: number;
  onChangeOpacity?: (opacity: number) => void;
  locale?: FumettoLocale;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const PanelTonePicker: React.FC<PanelTonePickerProps> = memo(
  ({
    value,
    onChange,
    opacity = DEFAULT_PANEL_TONE_OPACITY,
    onChangeOpacity,
    locale: localeProp,
    disabled = false,
    ariaLabel,
    className,
  }) => {
    const uid = useId().replace(/:/g, "");
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const copy = TONE_EFFECT_COPY[effectiveLocale] ?? TONE_EFFECT_COPY.en;
    const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const handleKey = useCallback(
      (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
        handleGridKeyDown(e, TONE_OPTIONS, idx, 3, disabled, onChange, buttonRefs);
      },
      [disabled, onChange],
    );

    const opacityPct = Math.min(
      80,
      Math.max(5, Math.round(opacity * 100)),
    );

    return (
      <div className={[styles.pickerRoot, className].filter(Boolean).join(" ")}>
        <div
          className={styles.swatchGrid}
          role="radiogroup"
          aria-label={ariaLabel ?? copy.toneAriaLabel}
        >
          {TONE_OPTIONS.map((tone, idx) => {
            const selected = value === tone;
            const label = copy.tones[tone];
            return (
              <button
                key={tone}
                ref={(node) => {
                  buttonRefs.current[idx] = node;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={label}
                tabIndex={selected ? 0 : -1}
                disabled={disabled}
                data-panel-tone-option={tone}
                className={[
                  styles.swatchCard,
                  selected ? styles.swatchCardSelected : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => onChange(tone)}
                onKeyDown={(e) => handleKey(e, idx)}
              >
                {renderToneSwatchArt(tone, uid)}
                <span className={styles.swatchLabel}>{label}</span>
              </button>
            );
          })}
        </div>

        {onChangeOpacity && value !== "none" ? (
          <div className={styles.intensityRow}>
            <span className={styles.intensityLabel}>{copy.toneOpacity}</span>
            <InkSlider
              value={opacityPct}
              min={5}
              max={80}
              step={5}
              suffix="%"
              ariaLabel={copy.toneOpacity}
              disabled={disabled}
              onChange={(pct) => onChangeOpacity(Math.round(pct) / 100)}
            />
          </div>
        ) : null}
      </div>
    );
  },
);

PanelTonePicker.displayName = "PanelTonePicker";

// ============================================================================
// 2. PanelEffectPicker — 5 Bespoke Visual SVG Action Effect Preview Cards
// ============================================================================

const EFFECT_OPTIONS: readonly PanelEffectKind[] = [
  "none",
  "speed-lines",
  "motion-h",
  "sparkle",
  "vignette",
];

function renderEffectPreviewArt(
  effect: PanelEffectKind,
  uid: string,
): React.ReactNode {
  const vigId = `${uid}-effect-vignette`;

  return (
    <svg viewBox="0 0 64 40" className={styles.swatchArt} aria-hidden="true">
      <defs>
        {effect === "vignette" ? (
          <radialGradient id={vigId} cx="50%" cy="50%" r="65%">
            <stop offset="32%" stopColor="#18181b" stopOpacity="0" />
            <stop offset="72%" stopColor="#18181b" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#18181b" stopOpacity="0.82" />
          </radialGradient>
        ) : null}
      </defs>

      <rect
        x="1"
        y="1"
        width="62"
        height="38"
        rx="5"
        fill="#ffffff"
        stroke="#d4d4d8"
        strokeWidth="1.2"
      />

      {effect === "none" ? (
        <line
          x1="12"
          y1="30"
          x2="52"
          y2="10"
          stroke="#a1a1aa"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ) : effect === "speed-lines" ? (
        <g fill="#18181b" opacity="0.82">
          <polygon points="22,15 2,4 2,10" />
          <polygon points="28,11 14,2 21,2" />
          <polygon points="36,11 43,2 50,2" />
          <polygon points="42,15 62,4 62,10" />
          <polygon points="45,20 62,17 62,23" />
          <polygon points="42,25 62,30 62,36" />
          <polygon points="36,29 50,38 43,38" />
          <polygon points="28,29 21,38 14,38" />
          <polygon points="22,25 2,36 2,30" />
          <polygon points="19,20 2,23 2,17" />
        </g>
      ) : effect === "motion-h" ? (
        <g fill="#18181b" opacity="0.8">
          <polygon points="2,7 44,8.5 2,10" />
          <polygon points="62,12 24,13.5 62,15" />
          <polygon points="2,18 32,19 2,20" />
          <polygon points="62,22 30,23.2 62,24.4" />
          <polygon points="2,27 48,28.5 2,30" />
          <polygon points="62,32 18,33.5 62,35" />
        </g>
      ) : effect === "sparkle" ? (
        <g>
          <path
            d="M16 7 Q17.2 12.8 23 14 Q17.2 15.2 16 21 Q14.8 15.2 9 14 Q14.8 12.8 16 7 Z"
            fill="#fef08a"
            stroke="#18181b"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M47 11 Q48.4 17.6 55 19 Q48.4 20.4 47 27 Q45.6 20.4 39 19 Q45.6 17.6 47 11 Z"
            fill="#fef08a"
            stroke="#18181b"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M28 24 Q28.8 27.2 32 28 Q28.8 28.8 28 32 Q27.2 28.8 24 28 Q27.2 27.2 28 24 Z"
            fill="#ffffff"
            stroke="#18181b"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <circle cx="34" cy="11" r="1.6" fill="#18181b" opacity="0.65" />
          <circle cx="52" cy="31" r="1.5" fill="none" stroke="#18181b" strokeWidth="1.1" />
          <circle cx="14" cy="30" r="1.3" fill="#18181b" opacity="0.55" />
        </g>
      ) : (
        <rect
          x="2"
          y="2"
          width="60"
          height="36"
          rx="4"
          fill={`url(#${vigId})`}
        />
      )}
    </svg>
  );
}

export interface PanelEffectPickerProps {
  value: PanelEffectKind;
  onChange: (effect: PanelEffectKind) => void;
  opacity?: number;
  onChangeOpacity?: (opacity: number) => void;
  locale?: FumettoLocale;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const PanelEffectPicker: React.FC<PanelEffectPickerProps> = memo(
  ({
    value,
    onChange,
    opacity = DEFAULT_PANEL_EFFECT_OPACITY,
    onChangeOpacity,
    locale: localeProp,
    disabled = false,
    ariaLabel,
    className,
  }) => {
    const uid = useId().replace(/:/g, "");
    const i18nCtx = useI18nContext();
    const effectiveLocale: FumettoLocale =
      localeProp ?? (i18nCtx?.locale as FumettoLocale | undefined) ?? "en";
    const copy = TONE_EFFECT_COPY[effectiveLocale] ?? TONE_EFFECT_COPY.en;
    const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const handleKey = useCallback(
      (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
        handleGridKeyDown(
          e,
          EFFECT_OPTIONS,
          idx,
          3,
          disabled,
          onChange,
          buttonRefs,
        );
      },
      [disabled, onChange],
    );

    const opacityPct = Math.min(
      90,
      Math.max(10, Math.round(opacity * 100)),
    );

    return (
      <div className={[styles.pickerRoot, className].filter(Boolean).join(" ")}>
        <div
          className={styles.swatchGrid}
          role="radiogroup"
          aria-label={ariaLabel ?? copy.effectAriaLabel}
        >
          {EFFECT_OPTIONS.map((effect, idx) => {
            const selected = value === effect;
            const label = copy.effects[effect];
            return (
              <button
                key={effect}
                ref={(node) => {
                  buttonRefs.current[idx] = node;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={label}
                tabIndex={selected ? 0 : -1}
                disabled={disabled}
                data-panel-effect-option={effect}
                className={[
                  styles.swatchCard,
                  selected ? styles.swatchCardSelected : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => onChange(effect)}
                onKeyDown={(e) => handleKey(e, idx)}
              >
                {renderEffectPreviewArt(effect, uid)}
                <span className={styles.swatchLabel}>{label}</span>
              </button>
            );
          })}
        </div>

        {onChangeOpacity && value !== "none" ? (
          <div className={styles.intensityRow}>
            <span className={styles.intensityLabel}>{copy.effectOpacity}</span>
            <InkSlider
              value={opacityPct}
              min={10}
              max={90}
              step={5}
              suffix="%"
              ariaLabel={copy.effectOpacity}
              disabled={disabled}
              onChange={(pct) => onChangeOpacity(Math.round(pct) / 100)}
            />
          </div>
        ) : null}
      </div>
    );
  },
);

PanelEffectPicker.displayName = "PanelEffectPicker";
