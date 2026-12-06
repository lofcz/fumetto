import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileDown,
  Focus,
  Loader2,
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  PenTool,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Video,
} from "lucide-react";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPanelStartTimes } from "@/playback/timeline";
import type { FumettoLocale } from "@/types/comic";
import type { PlaybackOptions, PlaybackTimeline } from "@/types/playback";
import styles from "./PlaybackModal.module.scss";

export const PLAYBACK_SPEEDS = [0.5, 1, 1.5, 2, 4] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
export type PlaybackSurfaceTheme = "dark" | "light";

export interface TransportBarProps {
  timeline: PlaybackTimeline | null;
  timeMs: number;
  isPlaying: boolean;
  isComplete: boolean;
  options: PlaybackOptions;
  isFullscreen: boolean;
  /** Fraction [0..1] of panels analyzed by the trace worker so far. */
  analyzedRatio?: number;
  /** Surface tone of the floating frosted transport bar. Default: "dark". */
  surfaceTheme?: PlaybackSurfaceTheme;
  /** Active locale fallback when rendered outside FumettoI18nProvider. */
  locale?: FumettoLocale;
  /** Export WebM busy state & normalized progress [0..1]. */
  isExportingWebm?: boolean;
  webmExportProgress?: number;
  webmSupported?: boolean;
  /** Export Progressive Slides PDF busy state & normalized progress [0..1]. */
  isExportingSlidesPdf?: boolean;
  slidesPdfExportProgress?: number;
  onTogglePlay: () => void;
  onSeek: (timeMs: number) => void;
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
  onStepPrevBeat: () => void;
  onStepNextBeat: () => void;
  onStepPrevPanel: () => void;
  onStepNextPanel: () => void;
  onReplay: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onToggleTeacherMode: () => void;
  onToggleSpotlightZoom: () => void;
  onTogglePenCursor?: () => void;
  onToggleFullscreen: () => void;
  onExportWebm: () => void;
  onExportSlidesPdf: () => void;
}

interface TransportMicroCopy {
  replay: string;
  fullscreen: string;
  exitFullscreen: string;
  prevPanel: string;
  nextPanel: string;
  scrubLabel: string;
  teacherShort: string;
  spotlightShort: string;
  webmShort: string;
  slidesPdfShort: string;
  webmUnsupported: string;
}

const TRANSPORT_MICRO_COPY: Readonly<Record<FumettoLocale, TransportMicroCopy>> = {
  en: {
    replay: "Replay",
    fullscreen: "Fullscreen",
    exitFullscreen: "Exit fullscreen",
    prevPanel: "Previous panel",
    nextPanel: "Next panel",
    scrubLabel: "Playback timeline",
    teacherShort: "Discussion",
    spotlightShort: "Spotlight",
    webmShort: "Video",
    slidesPdfShort: "Slides PDF",
    webmUnsupported: "Video recording is not supported in this browser",
  },
  cs: {
    replay: "Přehrát znovu",
    fullscreen: "Celá obrazovka",
    exitFullscreen: "Ukončit celou obrazovku",
    prevPanel: "Předchozí panel",
    nextPanel: "Další panel",
    scrubLabel: "Časová osa přehrávání",
    teacherShort: "Diskuse",
    spotlightShort: "Zvýraznit",
    webmShort: "Video",
    slidesPdfShort: "Slidy PDF",
    webmUnsupported: "Tento prohlížeč nepodporuje záznam videa",
  },
  sk: {
    replay: "Prehrať znova",
    fullscreen: "Celá obrazovka",
    exitFullscreen: "Ukončiť celú obrazovku",
    prevPanel: "Predchádzajúci panel",
    nextPanel: "Ďalší panel",
    scrubLabel: "Časová os prehrávania",
    teacherShort: "Diskusia",
    spotlightShort: "Zvýrazniť",
    webmShort: "Video",
    slidesPdfShort: "Slidy PDF",
    webmUnsupported: "Tento prehliadač nepodporuje záznam videa",
  },
  pl: {
    replay: "Odtwórz ponownie",
    fullscreen: "Pełny ekran",
    exitFullscreen: "Zamknij pełny ekran",
    prevPanel: "Poprzedni kadr",
    nextPanel: "Następny kadr",
    scrubLabel: "Oś czasu odtwarzania",
    teacherShort: "Dyskusja",
    spotlightShort: "Zbliżenie",
    webmShort: "Wideo",
    slidesPdfShort: "Slajdy PDF",
    webmUnsupported: "Ta przeglądarka nie obsługuje nagrywania wideo",
  },
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

/** Formats milliseconds into `m:ss` (e.g., `0:04`, `1:12`). */
export function formatPlaybackTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
}

function useSafeLL(locale: FumettoLocale) {
  const ctx = useI18nContext();
  if (ctx?.LL?.playback) {
    return {
      LL: ctx.LL,
      resolvedLocale: (ctx.locale as FumettoLocale) ?? locale,
    };
  }
  return {
    LL: getLL(locale),
    resolvedLocale: locale,
  };
}

export const TransportBar: React.FC<TransportBarProps> = ({
  timeline,
  timeMs,
  isPlaying,
  isComplete,
  options,
  isFullscreen,
  analyzedRatio = 1,
  surfaceTheme = "dark",
  locale = "en",
  isExportingWebm = false,
  webmExportProgress = 0,
  webmSupported = true,
  isExportingSlidesPdf = false,
  slidesPdfExportProgress = 0,
  onTogglePlay,
  onSeek,
  onScrubStart,
  onScrubEnd,
  onStepPrevBeat,
  onStepNextBeat,
  onStepPrevPanel,
  onStepNextPanel,
  onReplay,
  onChangeSpeed,
  onToggleTeacherMode,
  onToggleSpotlightZoom,
  onTogglePenCursor,
  onToggleFullscreen,
  onExportWebm,
  onExportSlidesPdf,
}) => {
  const { LL, resolvedLocale } = useSafeLL(locale);
  const micro = TRANSPORT_MICRO_COPY[resolvedLocale] ?? TRANSPORT_MICRO_COPY.en;

  const scrubRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverPct, setHoverPct] = useState<number | null>(null);

  const totalDurationMs = Math.max(0, timeline?.totalDurationMs ?? 0);
  const clampedTimeMs = clamp(timeMs, 0, totalDurationMs);
  const progressPct =
    totalDurationMs > 0 ? clamp((clampedTimeMs / totalDurationMs) * 100, 0, 100) : 0;
  const bufferedPct = clamp(analyzedRatio * 100, 0, 100);

  const markers = useMemo(() => {
    if (!timeline || timeline.totalDurationMs <= 0) {
      return {
        panelDividers: [] as Array<{ id: string; pct: number }>,
        bubbleMarkers: [] as Array<{ id: string; pct: number }>,
        pauseMarkers: [] as Array<{ id: string; pct: number }>,
      };
    }

    const dur = timeline.totalDurationMs;
    const panelSpans = getPanelStartTimes(timeline);
    const panelDividers = panelSpans
      .filter((span) => span.startMs > 0 && span.startMs < dur)
      .map((span) => ({
        id: `panel-${span.panelIndex}-${span.panelId}`,
        pct: clamp((span.startMs / dur) * 100, 0, 100),
      }));

    const bubbleMarkers: Array<{ id: string; pct: number }> = [];
    const pauseMarkers: Array<{ id: string; pct: number }> = [];

    for (let i = 0; i < timeline.beats.length; i++) {
      const beat = timeline.beats[i];
      const pct = clamp((beat.startMs / dur) * 100, 0, 100);
      if (beat.kind === "panel_dialogue") {
        bubbleMarkers.push({ id: beat.id, pct });
      } else if (beat.kind === "pre_dialogue_pause") {
        pauseMarkers.push({ id: beat.id, pct });
      }
    }

    return { panelDividers, bubbleMarkers, pauseMarkers };
  }, [timeline]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = scrubRef.current;
      if (!el || totalDurationMs <= 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      onSeek(ratio * totalDurationMs);
    },
    [totalDurationMs, onSeek],
  );

  const handleScrubPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || totalDurationMs <= 0) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in environments without pointer capture
      }
      setIsDragging(true);
      onScrubStart?.();
      seekFromClientX(event.clientX);
    },
    [totalDurationMs, onScrubStart, seekFromClientX],
  );

  const handleScrubPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const el = scrubRef.current;
      if (el && totalDurationMs > 0) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0) {
          const pct = clamp(((event.clientX - rect.left) / rect.width) * 100, 0, 100);
          setHoverPct(pct);
        }
      }
      if (!isDragging) return;
      event.preventDefault();
      seekFromClientX(event.clientX);
    },
    [isDragging, totalDurationMs, seekFromClientX],
  );

  const handleScrubPointerLeave = useCallback(() => {
    setHoverPct(null);
  }, []);

  const handleScrubPointerEnd = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore
      }
      setIsDragging(false);
      onScrubEnd?.();
    },
    [isDragging, onScrubEnd],
  );

  const handleScrubKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (totalDurationMs <= 0) return;
      if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        onSeek(0);
      } else if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        onSeek(totalDurationMs);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
          onStepPrevPanel();
        } else {
          onStepPrevBeat();
        }
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
          onStepNextPanel();
        } else {
          onStepNextBeat();
        }
      }
    },
    [
      totalDurationMs,
      onSeek,
      onStepPrevPanel,
      onStepPrevBeat,
      onStepNextPanel,
      onStepNextBeat,
    ],
  );

  const controlsDisabled = !timeline || totalDurationMs <= 0;
  const exportBusy = isExportingWebm || isExportingSlidesPdf;
  const hoverTimeMs =
    hoverPct !== null && totalDurationMs > 0
      ? (hoverPct / 100) * totalDurationMs
      : null;

  return (
    <div
      className={styles.transportBar}
      data-surface={surfaceTheme}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Interactive Beat-Marker Timeline Track */}
      <div className={styles.timelineRow}>
        <span className={styles.timecode} aria-live="off">
          {formatPlaybackTime(clampedTimeMs)}
        </span>

        <div
          ref={scrubRef}
          className={styles.scrubContainer}
          role="slider"
          tabIndex={controlsDisabled ? -1 : 0}
          aria-label={micro.scrubLabel}
          aria-disabled={controlsDisabled}
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDurationMs)}
          aria-valuenow={Math.round(clampedTimeMs)}
          aria-valuetext={`${formatPlaybackTime(clampedTimeMs)} / ${formatPlaybackTime(totalDurationMs)}`}
          data-dragging={isDragging ? "true" : "false"}
          data-disabled={controlsDisabled ? "true" : "false"}
          onPointerDown={handleScrubPointerDown}
          onPointerMove={handleScrubPointerMove}
          onPointerUp={handleScrubPointerEnd}
          onPointerCancel={handleScrubPointerEnd}
          onPointerLeave={handleScrubPointerLeave}
          onKeyDown={handleScrubKeyDown}
        >
          {hoverPct !== null && hoverTimeMs !== null && !controlsDisabled && (
            <span
              className={styles.scrubHoverTooltip}
              style={{ left: `${hoverPct}%` }}
              aria-hidden="true"
            >
              {formatPlaybackTime(hoverTimeMs)}
            </span>
          )}
          <div className={styles.scrubTrack}>
            <div
              className={styles.scrubBuffered}
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className={styles.scrubProgress}
              style={{ width: `${progressPct}%` }}
            />

            {hoverPct !== null && !controlsDisabled && (
              <span
                className={styles.scrubHoverLine}
                style={{ left: `${hoverPct}%` }}
                aria-hidden="true"
              />
            )}

            {markers.panelDividers.map((tick) => (
              <span
                key={tick.id}
                className={styles.panelDividerTick}
                style={{ left: `${tick.pct}%` }}
                aria-hidden="true"
              />
            ))}

            {markers.bubbleMarkers.map((dot) => (
              <span
                key={dot.id}
                className={styles.bubbleMarker}
                style={{ left: `${dot.pct}%` }}
                aria-hidden="true"
              />
            ))}

            {markers.pauseMarkers.map((diamond) => (
              <span
                key={diamond.id}
                className={styles.pauseMarker}
                style={{ left: `${diamond.pct}%` }}
                aria-hidden="true"
              />
            ))}

            <span
              className={styles.scrubThumb}
              style={{ left: `${progressPct}%` }}
              aria-hidden="true"
            />
          </div>
        </div>

        <span className={styles.timecode} data-align="end" aria-live="off">
          {formatPlaybackTime(totalDurationMs)}
        </span>
      </div>

      {/* Controls Row */}
      <div className={styles.controlsRow}>
        {/* Left: Playback Transport + Step Beat / Step Panel */}
        <div className={styles.controlGroup}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onStepPrevPanel}
            disabled={controlsDisabled}
            data-tooltip={`${micro.prevPanel} (Shift+←)`}
            data-tooltip-placement="top"
            aria-label={`${micro.prevPanel} (Shift+←)`}
          >
            <SkipBack size={15} />
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={onStepPrevBeat}
            disabled={controlsDisabled}
            data-tooltip={`${LL.playback.stepPrev()} (←)`}
            data-tooltip-placement="top"
            aria-label={`${LL.playback.stepPrev()} (←)`}
          >
            <ChevronLeft size={16} />
          </button>

          <button
            type="button"
            className={styles.playButton}
            onClick={isComplete && !isPlaying ? onReplay : onTogglePlay}
            disabled={controlsDisabled}
            data-tooltip={
              isPlaying
                ? `${LL.playback.pause()} (Space)`
                : isComplete
                  ? `${micro.replay} (Space / R)`
                  : `${LL.playback.play()} (Space)`
            }
            data-tooltip-placement="top"
            aria-label={
              isPlaying
                ? LL.playback.pause()
                : isComplete
                  ? micro.replay
                  : LL.playback.play()
            }
          >
            {isPlaying ? (
              <Pause size={16} />
            ) : isComplete ? (
              <RotateCcw size={16} />
            ) : (
              <Play size={16} />
            )}
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={onStepNextBeat}
            disabled={controlsDisabled}
            data-tooltip={`${LL.playback.stepNext()} (→)`}
            data-tooltip-placement="top"
            aria-label={`${LL.playback.stepNext()} (→)`}
          >
            <ChevronRight size={16} />
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={onStepNextPanel}
            disabled={controlsDisabled}
            data-tooltip={`${micro.nextPanel} (Shift+→)`}
            data-tooltip-placement="top"
            aria-label={`${micro.nextPanel} (Shift+→)`}
          >
            <SkipForward size={15} />
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={onReplay}
            disabled={controlsDisabled}
            data-tooltip={`${micro.replay} (R)`}
            data-tooltip-placement="top"
            aria-label={`${micro.replay} (R)`}
          >
            <RotateCcw size={14} />
          </button>

          <span className={styles.divider} aria-hidden="true" />

          {/* Speed Selector */}
          <div
            className={styles.speedGroup}
            role="group"
            aria-label={LL.playback.speed()}
          >
            {PLAYBACK_SPEEDS.map((spd) => {
              const active = Math.abs(options.speed - spd) < 0.01;
              return (
                <button
                  key={spd}
                  type="button"
                  className={styles.speedButton}
                  aria-pressed={active}
                  data-active={active ? "true" : "false"}
                  onClick={() => onChangeSpeed(spd)}
                  data-tooltip={`${LL.playback.speed()}: ${spd}×`}
                  data-tooltip-placement="top"
                >
                  {spd}×
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Classroom Toggles + Export + Fullscreen */}
        <div className={styles.controlGroup}>
          <button
            type="button"
            className={styles.toggleChip}
            aria-pressed={options.teacherDiscussionMode}
            data-active={options.teacherDiscussionMode ? "true" : "false"}
            onClick={onToggleTeacherMode}
            data-tooltip={`${LL.playback.teacherMode()} (D)`}
            data-tooltip-placement="top"
          >
            <MessageSquare size={14} />
            <span className={styles.chipLabel}>{micro.teacherShort}</span>
          </button>

          <button
            type="button"
            className={styles.toggleChip}
            aria-pressed={options.spotlightZoom}
            data-active={options.spotlightZoom ? "true" : "false"}
            onClick={onToggleSpotlightZoom}
            data-tooltip={`${LL.playback.spotlightZoom()} (Z)`}
            data-tooltip-placement="top"
          >
            <Focus size={14} />
            <span className={styles.chipLabel}>{micro.spotlightShort}</span>
          </button>

          {onTogglePenCursor && !options.reducedMotion && (
            <button
              type="button"
              className={styles.iconBtn}
              aria-pressed={options.showPenCursor}
              data-active={options.showPenCursor ? "true" : "false"}
              onClick={onTogglePenCursor}
              data-tooltip={LL.playback.penCursor()}
              data-tooltip-placement="top"
              aria-label={LL.playback.penCursor()}
            >
              <PenTool size={14} />
            </button>
          )}

          <span className={styles.divider} aria-hidden="true" />

          <button
            type="button"
            className={styles.exportBtn}
            onClick={onExportWebm}
            disabled={controlsDisabled || exportBusy || !webmSupported}
            data-tooltip={
              webmSupported
                ? LL.playback.exportWebm()
                : micro.webmUnsupported
            }
            data-tooltip-placement="top"
            aria-label={LL.playback.exportWebm()}
          >
            {isExportingWebm ? (
              <>
                <Loader2 size={14} className={styles.spinner} />
                <span className={styles.exportProgress}>
                  {Math.round(clamp(webmExportProgress, 0, 1) * 100)}%
                </span>
              </>
            ) : (
              <>
                <Video size={14} />
                <span className={styles.chipLabel}>{micro.webmShort}</span>
              </>
            )}
          </button>

          <button
            type="button"
            className={styles.exportBtn}
            onClick={onExportSlidesPdf}
            disabled={controlsDisabled || exportBusy}
            data-tooltip={LL.playback.exportSlidesPdf()}
            data-tooltip-placement="top"
            aria-label={LL.playback.exportSlidesPdf()}
          >
            {isExportingSlidesPdf ? (
              <>
                <Loader2 size={14} className={styles.spinner} />
                <span className={styles.exportProgress}>
                  {Math.round(clamp(slidesPdfExportProgress, 0, 1) * 100)}%
                </span>
              </>
            ) : (
              <>
                <FileDown size={14} />
                <span className={styles.chipLabel}>{micro.slidesPdfShort}</span>
              </>
            )}
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={onToggleFullscreen}
            data-tooltip={
              isFullscreen
                ? `${micro.exitFullscreen} (F)`
                : `${micro.fullscreen} (F)`
            }
            data-tooltip-placement="top"
            aria-label={isFullscreen ? micro.exitFullscreen : micro.fullscreen}
            aria-pressed={isFullscreen}
          >
            {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
};
