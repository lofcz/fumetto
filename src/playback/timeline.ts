import { getPageFormat } from "@/model/pageFormats";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicPanel,
  Rect2D,
} from "@/types/comic";
import type {
  PanelPlaybackPlan,
  PlaybackBeat,
  PlaybackOptions,
  PlaybackTimeline,
} from "@/types/playback";

export const DEFAULT_PLAYBACK_OPTIONS: Readonly<PlaybackOptions> = Object.freeze({
  teacherDiscussionMode: false,
  spotlightZoom: false,
  speed: 1,
  reducedMotion: false,
  showPenCursor: true,
});

/** Duration (ms) of the bubble spring pop-in animation at the start of each dialogue beat. */
export const BUBBLE_POP_DURATION_MS = 380;

/** Duration (ms) of a teacher discussion checkpoint beat before dialogue reveals. */
export const PRE_DIALOGUE_PAUSE_MS = 1600;

const NAVIGATION_EPSILON_MS = 1;
const PREV_RESTART_THRESHOLD_MS = 250;
const ROW_BAND_THRESHOLD_PX = 28;
const BUBBLE_ROW_BAND_PX = 36;

export interface PanelTimelineState {
  panelId: string;
  panelIndex: number;
  /** True once this panel has started appearing on screen. */
  started: boolean;
  /** True once every beat belonging to this panel has completed. */
  completed: boolean;
  /** Normalized progress [0..1] of ink centerline drawing for this panel. */
  inkProgress: number;
  /** Normalized progress [0..1] of color wash composited under ink for this panel. */
  colorProgress: number;
  /** True if this panel includes a color wash beat (false in coloring-page mode or blank panels). */
  hasColorBeat: boolean;
  /** True when playback is currently parked inside this panel's pre_dialogue_pause checkpoint. */
  isWaitingForDiscussion: boolean;
  /** Ordered IDs of bubbles inside this panel whose pop-in has started (progress > 0). */
  visibleBubbleIds: string[];
  /** Per-bubble pop-in progress in [0..1], keyed by bubble ID. */
  bubblePopProgress: Record<string, number>;
}

export interface TimelineEvaluation {
  timeMs: number;
  totalDurationMs: number;
  /** Overall timeline progress in [0..1]. */
  progress: number;
  /** Currently active beat at `timeMs`, or null if the timeline has no beats. */
  activeBeat: PlaybackBeat | null;
  /** Index into `timeline.beats`, or -1 if none. */
  activeBeatIndex: number;
  /** Progress [0..1] within `activeBeat`. */
  beatProgress: number;
  /** Active panel index into `timeline.panels` for Spotlight Camera, or -1 if none. */
  activePanelIndex: number;
  /** Active panel ID for Spotlight Camera, or null if none. */
  activePanelId: string | null;
  /** True while inside a `pre_dialogue_pause` checkpoint beat. */
  isDiscussionPause: boolean;
  /** True when `timeMs >= totalDurationMs`. */
  isComplete: boolean;
  /** Per-panel state in strict LTR reading order. */
  panels: PanelTimelineState[];
  /** Lookup map of per-panel state by `panelId`. */
  panelStates: Record<string, PanelTimelineState>;
  /** Flat ordered list of all currently visible bubble IDs across the page. */
  visibleBubbleIds: string[];
  /** Flat map of bubbleId -> [0..1] pop-in progress across the page. */
  bubblePopProgress: Record<string, number>;
}

export interface PanelTimeSpan {
  panelId: string;
  panelIndex: number;
  startMs: number;
  endMs: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function comparePanelsLTR(a: PanelPlaybackPlan, b: PanelPlaybackPlan): number {
  const aOrder = Number.isFinite(a.readingOrder) ? a.readingOrder : Number.MAX_SAFE_INTEGER;
  const bOrder = Number.isFinite(b.readingOrder) ? b.readingOrder : Number.MAX_SAFE_INTEGER;
  if (aOrder !== bOrder) {
    return aOrder - bOrder;
  }

  if (Math.abs(a.bounds.y - b.bounds.y) > ROW_BAND_THRESHOLD_PX) {
    return a.bounds.y - b.bounds.y;
  }
  if (Math.abs(a.bounds.x - b.bounds.x) > 1) {
    return a.bounds.x - b.bounds.x;
  }
  return a.panelId.localeCompare(b.panelId);
}

function compareBubblesLTR(a: ComicBubble, b: ComicBubble): number {
  const ay = a.y + a.height * 0.5;
  const by = b.y + b.height * 0.5;
  if (Math.abs(ay - by) > BUBBLE_ROW_BAND_PX) {
    return ay - by;
  }
  const ax = a.x + a.width * 0.5;
  const bx = b.x + b.width * 0.5;
  if (Math.abs(ax - bx) > 1) {
    return ax - bx;
  }
  if (a.zIndex !== b.zIndex) {
    return a.zIndex - b.zIndex;
  }
  return a.id.localeCompare(b.id);
}

function rectContainsPoint(rect: Rect2D, px: number, py: number): boolean {
  return (
    px >= rect.x &&
    px <= rect.x + rect.width &&
    py >= rect.y &&
    py <= rect.y + rect.height
  );
}

function rectCenterDistSq(rect: Rect2D, px: number, py: number): number {
  const cx = rect.x + rect.width * 0.5;
  const cy = rect.y + rect.height * 0.5;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function assignBubblesToPanels(
  page: ComicPage,
  sortedPlans: PanelPlaybackPlan[],
  wordlessMode: boolean,
): Map<string, ComicBubble[]> {
  const result = new Map<string, ComicBubble[]>();
  for (let i = 0; i < sortedPlans.length; i++) {
    result.set(sortedPlans[i].panelId, []);
  }

  if (wordlessMode || sortedPlans.length === 0 || page.bubbles.length === 0) {
    return result;
  }

  const bubbleById = new Map<string, ComicBubble>();
  for (let i = 0; i < page.bubbles.length; i++) {
    bubbleById.set(page.bubbles[i].id, page.bubbles[i]);
  }

  const assignedBubbleIds = new Set<string>();

  // 1. Honor explicit bubble.panelId first
  for (let i = 0; i < page.bubbles.length; i++) {
    const bubble = page.bubbles[i];
    if (bubble.panelId && result.has(bubble.panelId)) {
      result.get(bubble.panelId)!.push(bubble);
      assignedBubbleIds.add(bubble.id);
    }
  }

  // 2. Honor any additional plan.bubbleIds not yet assigned
  for (let i = 0; i < sortedPlans.length; i++) {
    const plan = sortedPlans[i];
    const list = result.get(plan.panelId)!;
    for (let j = 0; j < plan.bubbleIds.length; j++) {
      const id = plan.bubbleIds[j];
      if (assignedBubbleIds.has(id)) continue;
      const bubble = bubbleById.get(id);
      if (bubble) {
        list.push(bubble);
        assignedBubbleIds.add(id);
      }
    }
  }

  // 3. Spatially assign remaining page bubbles by center containment, falling back to nearest panel
  for (let i = 0; i < page.bubbles.length; i++) {
    const bubble = page.bubbles[i];
    if (assignedBubbleIds.has(bubble.id)) continue;

    const cx = bubble.x + bubble.width * 0.5;
    const cy = bubble.y + bubble.height * 0.5;

    let targetPanelId: string | null = null;
    for (let p = 0; p < sortedPlans.length; p++) {
      if (rectContainsPoint(sortedPlans[p].bounds, cx, cy)) {
        targetPanelId = sortedPlans[p].panelId;
        break;
      }
    }

    if (!targetPanelId) {
      let bestDistSq = Infinity;
      for (let p = 0; p < sortedPlans.length; p++) {
        const dSq = rectCenterDistSq(sortedPlans[p].bounds, cx, cy);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          targetPanelId = sortedPlans[p].panelId;
        }
      }
    }

    if (targetPanelId && result.has(targetPanelId)) {
      result.get(targetPanelId)!.push(bubble);
      assignedBubbleIds.add(bubble.id);
    }
  }

  // Sort every panel's bubbles in natural Western/European LTR reading order
  for (const [, bubbles] of result) {
    bubbles.sort(compareBubblesLTR);
  }

  return result;
}

function computeInkDurationMs(
  plan: PanelPlaybackPlan,
  panel: ComicPanel | undefined,
  reducedMotion: boolean,
): number {
  const strokeCount = plan.inkStrokes.length;
  if (reducedMotion) {
    return strokeCount > 0 || panel?.imageUrl || panel?.placeholderPrompt || panel?.caption
      ? 520
      : 320;
  }

  if (strokeCount === 0) {
    return 450;
  }

  if (Number.isFinite(plan.inkDurationMs) && plan.inkDurationMs > 0) {
    return clamp(Math.round(plan.inkDurationMs), 800, 3600);
  }

  let totalLength = 0;
  for (let i = 0; i < strokeCount; i++) {
    totalLength += plan.inkStrokes[i].totalLength;
  }

  return clamp(Math.round(650 + totalLength * 0.85 + strokeCount * 10), 900, 3400);
}

function computeColorDurationMs(
  plan: PanelPlaybackPlan,
  panel: ComicPanel | undefined,
  isColoringMode: boolean,
  reducedMotion: boolean,
): number {
  if (isColoringMode) {
    return 0;
  }

  const colorCount = plan.colorStrokes.length;
  if (reducedMotion) {
    return colorCount > 0 || Boolean(panel?.imageUrl) ? 450 : 0;
  }

  if (colorCount > 0) {
    if (Number.isFinite(plan.colorDurationMs) && plan.colorDurationMs > 0) {
      return clamp(Math.round(plan.colorDurationMs), 500, 2200);
    }
    return clamp(Math.round(420 + colorCount * 42), 600, 1800);
  }

  if (panel?.imageUrl) {
    return 500;
  }

  return 0;
}

function computeBubbleBeatDurationMs(
  bubble: ComicBubble,
  worksheetBlankBubbles: boolean,
  reducedMotion: boolean,
): number {
  if (worksheetBlankBubbles || bubble.variant === "blank-fill") {
    return reducedMotion ? 650 : 900;
  }

  const charCount = bubble.text.trim().length;
  if (reducedMotion) {
    return clamp(Math.round(520 + charCount * 12), 600, 1300);
  }
  return clamp(Math.round(720 + charCount * 22), 850, 2200);
}

/**
 * Builds a deterministic panel-by-panel Western/European LTR playback timeline:
 * `panel_ink` -> `panel_color` (skipped in coloring mode) -> optional `pre_dialogue_pause`
 * checkpoint when `teacherDiscussionMode: true` -> staggered `panel_dialogue` beats per bubble.
 */
export function buildPlaybackTimeline(
  page: ComicPage,
  doc: FumettoDocument,
  panelPlans: PanelPlaybackPlan[],
  opts?: Partial<PlaybackOptions>,
): PlaybackTimeline {
  const options: PlaybackOptions = {
    ...DEFAULT_PLAYBACK_OPTIONS,
    ...opts,
  };

  const format = getPageFormat(doc.format);
  const sortedPlans = panelPlans.slice().sort(comparePanelsLTR);
  const wordlessMode = Boolean(doc.styleOptions.wordlessMode);
  const docColoringMode = Boolean(doc.styleOptions.coloringMode);
  const worksheetBlankBubbles = Boolean(doc.styleOptions.worksheetBlankBubbles);

  const bubblesByPanel = assignBubblesToPanels(page, sortedPlans, wordlessMode);

  const normalizedPanels: PanelPlaybackPlan[] = [];
  const beats: PlaybackBeat[] = [];
  let cursorMs = 0;

  for (let panelIndex = 0; panelIndex < sortedPlans.length; panelIndex++) {
    const plan = sortedPlans[panelIndex];
    const panel = page.panels[plan.panelId];
    const isColoringPanel = docColoringMode || panel?.filter === "coloring";

    const inkDurationMs = computeInkDurationMs(plan, panel, options.reducedMotion);
    const colorDurationMs = computeColorDurationMs(
      plan,
      panel,
      isColoringPanel,
      options.reducedMotion,
    );

    // 1. Panel Ink beat
    if (inkDurationMs > 0) {
      beats.push({
        id: `${plan.panelId}:ink`,
        panelId: plan.panelId,
        panelIndex,
        kind: "panel_ink",
        startMs: cursorMs,
        endMs: cursorMs + inkDurationMs,
      });
      cursorMs += inkDurationMs;
    }

    // 2. Panel Color Wash beat (composited underneath ink)
    if (colorDurationMs > 0) {
      beats.push({
        id: `${plan.panelId}:color`,
        panelId: plan.panelId,
        panelIndex,
        kind: "panel_color",
        startMs: cursorMs,
        endMs: cursorMs + colorDurationMs,
      });
      cursorMs += colorDurationMs;
    }

    // 3. Optional Teacher Discussion Mode checkpoint right before dialogue appears
    const panelBubbles = bubblesByPanel.get(plan.panelId) ?? [];
    if (options.teacherDiscussionMode && panelBubbles.length > 0) {
      beats.push({
        id: `${plan.panelId}:discussion_pause`,
        panelId: plan.panelId,
        panelIndex,
        kind: "pre_dialogue_pause",
        startMs: cursorMs,
        endMs: cursorMs + PRE_DIALOGUE_PAUSE_MS,
      });
      cursorMs += PRE_DIALOGUE_PAUSE_MS;
    }

    // 4. Staggered per-bubble dialogue pop-in beats
    let dialogueDurationMs = 0;
    const orderedBubbleIds: string[] = [];
    for (let bIdx = 0; bIdx < panelBubbles.length; bIdx++) {
      const bubble = panelBubbles[bIdx];
      const dur = computeBubbleBeatDurationMs(
        bubble,
        worksheetBlankBubbles,
        options.reducedMotion,
      );
      orderedBubbleIds.push(bubble.id);
      beats.push({
        id: `${plan.panelId}:dialogue:${bIdx}:${bubble.id}`,
        panelId: plan.panelId,
        panelIndex,
        kind: "panel_dialogue",
        startMs: cursorMs,
        endMs: cursorMs + dur,
        bubbleId: bubble.id,
      });
      cursorMs += dur;
      dialogueDurationMs += dur;
    }

    normalizedPanels.push({
      ...plan,
      readingOrder: panelIndex,
      bounds: { ...plan.bounds },
      polygon: plan.polygon.map((p) => ({ x: p.x, y: p.y })),
      bubbleIds: orderedBubbleIds,
      inkDurationMs,
      colorDurationMs,
      dialogueDurationMs,
    });
  }

  return {
    pageId: page.id,
    width: format.width,
    height: format.height,
    panels: normalizedPanels,
    beats,
    totalDurationMs: cursorMs,
  };
}

/**
 * Evaluates a `PlaybackTimeline` at an arbitrary timestamp `timeMs`, returning the
 * active beat, active panel index for Spotlight Camera, and per-panel ink/color/bubble state.
 */
export function evaluateTimelineAt(
  timeline: PlaybackTimeline,
  timeMs: number,
): TimelineEvaluation {
  const totalDurationMs = Math.max(0, timeline.totalDurationMs);
  const t = clamp(timeMs, 0, totalDurationMs);

  const panels: PanelTimelineState[] = new Array(timeline.panels.length);
  const panelStates: Record<string, PanelTimelineState> = {};
  const panelLastBeatEnd = new Float64Array(timeline.panels.length);
  panelLastBeatEnd.fill(-1);

  for (let i = 0; i < timeline.panels.length; i++) {
    const plan = timeline.panels[i];
    const state: PanelTimelineState = {
      panelId: plan.panelId,
      panelIndex: i,
      started: false,
      completed: false,
      inkProgress: 0,
      colorProgress: 0,
      hasColorBeat: false,
      isWaitingForDiscussion: false,
      visibleBubbleIds: [],
      bubblePopProgress: {},
    };
    panels[i] = state;
    panelStates[plan.panelId] = state;
  }

  const visibleBubbleIds: string[] = [];
  const bubblePopProgress: Record<string, number> = {};

  let activeBeat: PlaybackBeat | null = null;
  let activeBeatIndex = -1;
  let beatProgress = 0;

  for (let i = 0; i < timeline.beats.length; i++) {
    const beat = timeline.beats[i];
    const state = panels[beat.panelIndex] ?? panelStates[beat.panelId];
    if (state) {
      if (beat.kind === "panel_color") {
        state.hasColorBeat = true;
      }
      if (beat.endMs > panelLastBeatEnd[state.panelIndex]) {
        panelLastBeatEnd[state.panelIndex] = beat.endMs;
      }
    }

    if (t >= beat.endMs) {
      if (state) {
        state.started = true;
        if (beat.kind === "panel_ink") {
          state.inkProgress = 1;
        } else if (beat.kind === "panel_color") {
          state.colorProgress = 1;
        } else if (beat.kind === "panel_dialogue" && beat.bubbleId) {
          state.bubblePopProgress[beat.bubbleId] = 1;
          state.visibleBubbleIds.push(beat.bubbleId);
          bubblePopProgress[beat.bubbleId] = 1;
          visibleBubbleIds.push(beat.bubbleId);
        }
      }

      if (i === timeline.beats.length - 1 && t >= totalDurationMs) {
        activeBeat = beat;
        activeBeatIndex = i;
        beatProgress = 1;
      }
    } else if (t >= beat.startMs && t < beat.endMs) {
      const dur = Math.max(1, beat.endMs - beat.startMs);
      const localProgress = clamp((t - beat.startMs) / dur, 0, 1);

      activeBeat = beat;
      activeBeatIndex = i;
      beatProgress = localProgress;

      if (state) {
        state.started = true;
        if (beat.kind === "panel_ink") {
          state.inkProgress = localProgress;
        } else if (beat.kind === "panel_color") {
          state.colorProgress = localProgress;
        } else if (beat.kind === "pre_dialogue_pause") {
          state.isWaitingForDiscussion = true;
        } else if (beat.kind === "panel_dialogue" && beat.bubbleId) {
          const popDur = Math.min(BUBBLE_POP_DURATION_MS, dur);
          const popP = popDur > 0 ? clamp((t - beat.startMs) / popDur, 0, 1) : 1;
          state.bubblePopProgress[beat.bubbleId] = popP;
          bubblePopProgress[beat.bubbleId] = popP;
          if (popP > 0) {
            state.visibleBubbleIds.push(beat.bubbleId);
            visibleBubbleIds.push(beat.bubbleId);
          }
        }
      }
    }
  }

  for (let i = 0; i < panels.length; i++) {
    const lastEnd = panelLastBeatEnd[i];
    panels[i].completed =
      lastEnd >= 0 ? t >= lastEnd : totalDurationMs === 0 || t >= totalDurationMs;
  }

  const isComplete =
    totalDurationMs > 0 ? t >= totalDurationMs : timeline.beats.length === 0;
  const activePanelIndex = activeBeat
    ? activeBeat.panelIndex
    : timeline.panels.length > 0
      ? 0
      : -1;
  const activePanelId =
    activePanelIndex >= 0 ? timeline.panels[activePanelIndex]?.panelId ?? null : null;
  const isDiscussionPause =
    !isComplete && activeBeat?.kind === "pre_dialogue_pause";

  return {
    timeMs: t,
    totalDurationMs,
    progress: totalDurationMs > 0 ? clamp(t / totalDurationMs, 0, 1) : 1,
    activeBeat,
    activeBeatIndex,
    beatProgress,
    activePanelIndex,
    activePanelId,
    isDiscussionPause,
    isComplete,
    panels,
    panelStates,
    visibleBubbleIds,
    bubblePopProgress,
  };
}

/**
 * Returns the unique sorted beat boundary timestamps (`0`, each `beat.endMs`).
 */
export function getBeatBoundaryTimes(timeline: PlaybackTimeline): number[] {
  const boundaries: number[] = [0];
  for (let i = 0; i < timeline.beats.length; i++) {
    const endMs = timeline.beats[i].endMs;
    if (endMs > boundaries[boundaries.length - 1]) {
      boundaries.push(endMs);
    }
  }
  return boundaries;
}

/**
 * Computes `[startMs, endMs]` time spans for every panel that owns at least one beat.
 */
export function getPanelStartTimes(timeline: PlaybackTimeline): PanelTimeSpan[] {
  const spans: PanelTimeSpan[] = [];
  const byPanel = new Map<number, PanelTimeSpan>();

  for (let i = 0; i < timeline.beats.length; i++) {
    const beat = timeline.beats[i];
    const existing = byPanel.get(beat.panelIndex);
    if (!existing) {
      const span: PanelTimeSpan = {
        panelId: beat.panelId,
        panelIndex: beat.panelIndex,
        startMs: beat.startMs,
        endMs: beat.endMs,
      };
      byPanel.set(beat.panelIndex, span);
      spans.push(span);
    } else {
      if (beat.startMs < existing.startMs) {
        existing.startMs = beat.startMs;
      }
      if (beat.endMs > existing.endMs) {
        existing.endMs = beat.endMs;
      }
    }
  }

  spans.sort((a, b) => a.startMs - b.startMs);
  return spans;
}

/**
 * Returns all `pre_dialogue_pause` checkpoint beats for teacher discussion UI markers.
 */
export function getDiscussionCheckpoints(
  timeline: PlaybackTimeline,
): PlaybackBeat[] {
  return timeline.beats.filter((beat) => beat.kind === "pre_dialogue_pause");
}

/**
 * Jumps forward to the start of the next beat (or `totalDurationMs` if on the final beat).
 */
export function nextBeatTime(
  timeline: PlaybackTimeline,
  currentMs: number,
): number {
  const total = Math.max(0, timeline.totalDurationMs);
  if (timeline.beats.length === 0 || total === 0) {
    return 0;
  }
  const t = clamp(currentMs, 0, total);
  for (let i = 0; i < timeline.beats.length; i++) {
    if (timeline.beats[i].startMs > t + NAVIGATION_EPSILON_MS) {
      return timeline.beats[i].startMs;
    }
  }
  return total;
}

/**
 * Jumps backward to the start of the previous beat (or restarts the current beat if
 * more than 250ms into it).
 */
export function prevBeatTime(
  timeline: PlaybackTimeline,
  currentMs: number,
): number {
  const total = Math.max(0, timeline.totalDurationMs);
  if (timeline.beats.length === 0 || total === 0) {
    return 0;
  }
  const t = clamp(currentMs, 0, total);
  if (t <= NAVIGATION_EPSILON_MS) {
    return 0;
  }

  if (t >= total - NAVIGATION_EPSILON_MS) {
    return timeline.beats[timeline.beats.length - 1].startMs;
  }

  for (let i = timeline.beats.length - 1; i >= 0; i--) {
    const beat = timeline.beats[i];
    if (t >= beat.startMs - NAVIGATION_EPSILON_MS) {
      if (t - beat.startMs > PREV_RESTART_THRESHOLD_MS) {
        return beat.startMs;
      }
      return i > 0 ? timeline.beats[i - 1].startMs : 0;
    }
  }

  return 0;
}

/**
 * Jumps forward to the start of the next panel in LTR reading order (or `totalDurationMs`
 * if already on the final panel).
 */
export function nextPanelTime(
  timeline: PlaybackTimeline,
  currentMs: number,
): number {
  const total = Math.max(0, timeline.totalDurationMs);
  const spans = getPanelStartTimes(timeline);
  if (spans.length === 0 || total === 0) {
    return 0;
  }

  const t = clamp(currentMs, 0, total);
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].startMs > t + NAVIGATION_EPSILON_MS) {
      return spans[i].startMs;
    }
  }
  return total;
}

/**
 * Jumps backward to the start of the previous panel in LTR reading order (or restarts the
 * current panel if more than 250ms into it).
 */
export function prevPanelTime(
  timeline: PlaybackTimeline,
  currentMs: number,
): number {
  const total = Math.max(0, timeline.totalDurationMs);
  const spans = getPanelStartTimes(timeline);
  if (spans.length === 0 || total === 0) {
    return 0;
  }

  const t = clamp(currentMs, 0, total);
  if (t <= NAVIGATION_EPSILON_MS) {
    return 0;
  }

  if (t >= total - NAVIGATION_EPSILON_MS) {
    return spans[spans.length - 1].startMs;
  }

  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i];
    if (t >= span.startMs - NAVIGATION_EPSILON_MS) {
      if (t - span.startMs > PREV_RESTART_THRESHOLD_MS) {
        return span.startMs;
      }
      return i > 0 ? spans[i - 1].startMs : 0;
    }
  }

  return 0;
}

/**
 * Computes the initial playback timestamp for `prefers-reduced-motion` mode (used both
 * on initial mount and on Replay `R`). When `teacherDiscussionMode` is active and Panel 1
 * has a `pre_dialogue_pause` checkpoint, parks inside that pause before revealing bubbles.
 */
export function computeReducedMotionInitialMs(
  timeline: PlaybackTimeline,
  teacherDiscussionMode: boolean,
): number {
  const spans = getPanelStartTimes(timeline);
  const firstSpan = spans[0];
  if (teacherDiscussionMode) {
    const pauseBeat = timeline.beats.find(
      (b) => b.panelIndex === 0 && b.kind === "pre_dialogue_pause",
    );
    if (pauseBeat) {
      return Math.min(pauseBeat.endMs - 1, pauseBeat.startMs + 1);
    }
  }
  return firstSpan ? firstSpan.endMs : 0;
}

/**
 * Re-arms any previously dismissed `pre_dialogue_pause` checkpoints when seeking before
 * or inside them (`seekMs < beat.endMs`) so stepping backward (`←`) onto a pause beat
 * or scrubbing into it re-displays the Teacher Discussion Mode checkpoint.
 */
export function rearmDiscussionPausesForSeek(
  timeline: PlaybackTimeline,
  dismissedPauseIds: Set<string>,
  seekMs: number,
): void {
  for (let i = 0; i < timeline.beats.length; i++) {
    const beat = timeline.beats[i];
    if (beat.kind === "pre_dialogue_pause" && seekMs < beat.endMs) {
      dismissedPauseIds.delete(beat.id);
    }
  }
}

/**
 * Computes the interactive Step Forward (`→`) target timestamp for classroom playback.
 *
 * When stepping forward from a panel's final `panel_dialogue` beat (whose `endMs` is
 * the start of the next panel's `panel_ink` beat), parks 2ms before `endMs` first so
 * the just-revealed speech bubble stays visible and Spotlight Camera stays focused on
 * the current panel instead of panning away onto a blank next panel. Pressing `→` a
 * second time advances cleanly into the next panel.
 */
export function computeStepNextBeatTarget(
  timeline: PlaybackTimeline,
  currentMs: number,
): number {
  const total = Math.max(0, timeline.totalDurationMs);
  if (timeline.beats.length === 0 || total === 0) {
    return 0;
  }

  const t = clamp(currentMs, 0, total);
  const evaluation = evaluateTimelineAt(timeline, t);
  const activeBeat = evaluation.activeBeat;
  const activeIdx = evaluation.activeBeatIndex;

  if (
    activeBeat &&
    activeBeat.kind === "panel_dialogue" &&
    activeIdx >= 0 &&
    activeIdx + 1 < timeline.beats.length
  ) {
    const followingBeat = timeline.beats[activeIdx + 1];
    if (followingBeat.panelIndex !== activeBeat.panelIndex) {
      const holdMs = Math.max(activeBeat.startMs + 1, activeBeat.endMs - 2);
      if (t < holdMs - 0.5) {
        return holdMs;
      }
    }
  }

  const nextMs = nextBeatTime(timeline, t);
  const landedPause = timeline.beats.find(
    (b) =>
      b.kind === "pre_dialogue_pause" && Math.abs(b.startMs - nextMs) <= 1,
  );
  if (landedPause) {
    return Math.min(landedPause.endMs - 1, landedPause.startMs + 1);
  }
  return nextMs;
}
