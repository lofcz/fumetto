import type { Point2D, Rect2D } from "./comic";

export interface CubicBezierSegment {
  p0: Point2D;
  c1: Point2D;
  c2: Point2D;
  p3: Point2D;
  length: number;
}

export interface TracedStroke {
  id: string;
  panelId: string;
  segments: CubicBezierSegment[];
  widths: number[];
  totalLength: number;
  color: string;
  salience: number;
  isBorder?: boolean;
  /** Semantic object cluster id from Fu/Van Sommers grouping (used for inter-object breath pauses). */
  clusterId?: number;
  /** True when endpoints connect into a closed loop (suppresses entry/exit calligraphic taper). */
  isClosed?: boolean;
  /** True for rescued delicate focal micro-details (eyes, eyebrows, mouths). */
  isHeroDetail?: boolean;
}

export type ColorWashBrushKind =
  | "hake_broad"
  | "filbert_contour"
  | "sable_focal";

export interface ColorWashStroke {
  id: string;
  panelId: string;
  color: string;
  points: Point2D[];
  brushWidth: number;
  opacity: number;
  regionArea: number;
  pass?: 0 | 1 | 2 | 3;
  brushKind?: ColorWashBrushKind;
  regionGroupId?: number;
  tempoScale?: number;
}

export interface PanelPlaybackPlan {
  panelId: string;
  readingOrder: number;
  bounds: Rect2D;
  polygon: Point2D[];
  inkStrokes: TracedStroke[];
  colorStrokes: ColorWashStroke[];
  bubbleIds: string[];
  inkDurationMs: number;
  colorDurationMs: number;
  dialogueDurationMs: number;
}

export type PlaybackBeatKind =
  | "panel_ink"
  | "panel_color"
  | "pre_dialogue_pause"
  | "panel_dialogue";

export interface PlaybackBeat {
  id: string;
  panelId: string;
  panelIndex: number;
  kind: PlaybackBeatKind;
  startMs: number;
  endMs: number;
  bubbleId?: string;
}

export interface PlaybackTimeline {
  pageId: string;
  width: number;
  height: number;
  panels: PanelPlaybackPlan[];
  beats: PlaybackBeat[];
  totalDurationMs: number;
}

export interface PlaybackOptions {
  teacherDiscussionMode: boolean;
  spotlightZoom: boolean;
  speed: number;
  reducedMotion: boolean;
  showPenCursor: boolean;
}

export interface TraceWorkerRequest {
  requestId: string;
  panelId: string;
  readingOrder: number;
  bounds: Rect2D;
  polygon: Point2D[];
  width: number;
  height: number;
  rgba: ArrayBuffer;
  bubbleIds: string[];
  xdogSensitivity?: number;
}

export interface TraceWorkerResponse {
  requestId: string;
  panelId: string;
  plan?: PanelPlaybackPlan;
  error?: string;
}
