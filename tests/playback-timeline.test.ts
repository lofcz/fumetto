import { describe, expect, it } from "@rstest/core";
import { SpotlightCamera } from "@/components/Playback/SpotlightCamera";
import {
  computeCalligraphicTaper,
  computeInkOverlayAlpha,
  computeSpotlightTransform,
  PlaybackRenderer,
} from "@/playback/renderer";
import {
  BUBBLE_POP_DURATION_MS,
  PRE_DIALOGUE_PAUSE_MS,
  buildPlaybackTimeline,
  computeReducedMotionInitialMs,
  computeStepNextBeatTarget,
  evaluateTimelineAt,
  getDiscussionCheckpoints,
  nextBeatTime,
  prevBeatTime,
  rearmDiscussionPausesForSeek,
} from "@/playback/timeline";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicPanel,
  Rect2D,
} from "@/types/comic";
import type { PanelPlaybackPlan, TracedStroke } from "@/types/playback";

function makeRectPolygon(bounds: Rect2D) {
  return [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ];
}

function makeDummyStroke(panelId: string, bounds: Rect2D): TracedStroke {
  const x0 = bounds.x + 12;
  const y0 = bounds.y + 12;
  const x3 = bounds.x + bounds.width - 12;
  const y3 = bounds.y + 12;
  const length = Math.hypot(x3 - x0, y3 - y0);
  return {
    id: `${panelId}:ink:0`,
    panelId,
    segments: [
      {
        p0: { x: x0, y: y0 },
        c1: { x: x0 + (x3 - x0) / 3, y: y0 },
        c2: { x: x0 + ((x3 - x0) * 2) / 3, y: y0 },
        p3: { x: x3, y: y3 },
        length,
      },
    ],
    widths: [2.5, 2.5],
    totalLength: length,
    color: "#18181b",
    salience: length,
  };
}

function makePanelPlan(
  panelId: string,
  readingOrder: number,
  bounds: Rect2D,
  bubbleIds: string[],
  hasColor = true,
): PanelPlaybackPlan {
  return {
    panelId,
    readingOrder,
    bounds,
    polygon: makeRectPolygon(bounds),
    inkStrokes: [makeDummyStroke(panelId, bounds)],
    colorStrokes: hasColor
      ? [
          {
            id: `${panelId}:color:0`,
            panelId,
            color: "#60a5fa",
            points: [
              { x: bounds.x + 20, y: bounds.y + 40 },
              { x: bounds.x + bounds.width - 20, y: bounds.y + 40 },
            ],
            brushWidth: 24,
            opacity: 0.75,
            regionArea: 4800,
          },
        ]
      : [],
    bubbleIds,
    inkDurationMs: 1000,
    colorDurationMs: hasColor ? 700 : 0,
    dialogueDurationMs: 0,
  };
}

function makeEducationalFixture(styleOverrides?: Partial<FumettoDocument["styleOptions"]>) {
  // 2x2 Western/European LTR classroom 16:9 layout (1280x720)
  const boundsTL: Rect2D = { x: 40, y: 40, width: 580, height: 300 };
  const boundsTR: Rect2D = { x: 660, y: 40, width: 580, height: 300 };
  const boundsBL: Rect2D = { x: 40, y: 380, width: 580, height: 300 };
  const boundsBR: Rect2D = { x: 660, y: 380, width: 580, height: 300 };

  const panels: Record<string, ComicPanel> = {
    "panel-tl": {
      id: "panel-tl",
      imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
    },
    "panel-tr": {
      id: "panel-tr",
      imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
    },
    "panel-bl": {
      id: "panel-bl",
      imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
    },
    "panel-br": {
      id: "panel-br",
      imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
    },
  };

  // Deliberately list bubbles out of LTR order inside panel-tl to verify LTR sorting
  const bubbles: ComicBubble[] = [
    {
      id: "b-tl-2",
      panelId: "panel-tl",
      variant: "speech",
      x: 340,
      y: 120,
      width: 220,
      height: 70,
      text: "Voda se při zahřívání vypařuje!",
      zIndex: 2,
    },
    {
      id: "b-tl-1",
      panelId: "panel-tl",
      variant: "speech",
      x: 60,
      y: 60,
      width: 210,
      height: 65,
      text: "Podívej se na tu konvici.",
      zIndex: 1,
    },
    {
      id: "b-tr-1",
      panelId: "panel-tr",
      variant: "thought",
      x: 700,
      y: 70,
      width: 230,
      height: 72,
      text: "Pára stoupá vzhůru k obloze.",
      zIndex: 3,
    },
    // panel-bl intentionally has no bubbles (silent observation beat)
    {
      id: "b-br-1",
      panelId: "panel-br",
      variant: "caption",
      x: 700,
      y: 410,
      width: 260,
      height: 70,
      text: "A tak vzniká déšť v koloběhu vody.",
      zIndex: 4,
    },
  ];

  const page: ComicPage = {
    id: "page-1",
    title: "Koloběh vody",
    backgroundColor: "#ffffff",
    margin: 40,
    gutter: 40,
    frameTree: {
      kind: "split",
      id: "root-split",
      direction: "horizontal",
      ratio: 0.5,
      first: {
        kind: "split",
        id: "top-row",
        direction: "vertical",
        ratio: 0.5,
        first: { kind: "leaf", id: "leaf-tl", panelId: "panel-tl" },
        second: { kind: "leaf", id: "leaf-tr", panelId: "panel-tr" },
      },
      second: {
        kind: "split",
        id: "bottom-row",
        direction: "vertical",
        ratio: 0.5,
        first: { kind: "leaf", id: "leaf-bl", panelId: "panel-bl" },
        second: { kind: "leaf", id: "leaf-br", panelId: "panel-br" },
      },
    },
    panels,
    bubbles,
    stickers: [],
    inkStrokes: [],
  };

  const doc: FumettoDocument = {
    version: 1,
    id: "doc-water-cycle",
    title: "Koloběh vody",
    locale: "cs",
    format: "classroom-16x9",
    themeId: "classroom-clean",
    readingDirection: "ltr",
    styleOptions: {
      coloringMode: false,
      wordlessMode: false,
      worksheetBlankBubbles: false,
      borderStyle: "clean",
      borderWidth: 2,
      borderColor: "#18181b",
      roughSeed: 42,
      defaultFontFamily: "Comic Relief",
      defaultFontSize: 16,
      ...styleOverrides,
    },
    characters: [],
    pages: [page],
  };

  // Deliberately pass panelPlans in scrambled (non-LTR) order
  const scrambledPlans: PanelPlaybackPlan[] = [
    makePanelPlan("panel-br", 3, boundsBR, ["b-br-1"]),
    makePanelPlan("panel-tr", 1, boundsTR, ["b-tr-1"]),
    makePanelPlan("panel-bl", 2, boundsBL, []),
    makePanelPlan("panel-tl", 0, boundsTL, ["b-tl-2", "b-tl-1"]),
  ];

  return { doc, page, scrambledPlans, bounds: { boundsTL, boundsTR, boundsBL, boundsBR } };
}

describe("playback-timeline: LTR ordering, discussion mode, bubble-last invariant & beat navigation", () => {
  it("orders panels and bubbles strictly in Western/European LTR reading order", () => {
    const { doc, page, scrambledPlans, bounds } = makeEducationalFixture();

    const timeline = buildPlaybackTimeline(page, doc, scrambledPlans);

    expect(timeline.pageId).toBe("page-1");
    expect(timeline.width).toBe(1280);
    expect(timeline.height).toBe(720);
    expect(timeline.panels.map((p) => p.panelId)).toEqual([
      "panel-tl",
      "panel-tr",
      "panel-bl",
      "panel-br",
    ]);
    expect(timeline.panels.map((p) => p.readingOrder)).toEqual([0, 1, 2, 3]);

    // Bubbles inside panel-tl must be sorted top-to-bottom, left-to-right
    expect(timeline.panels[0].bubbleIds).toEqual(["b-tl-1", "b-tl-2"]);

    // Beats must progress monotonically in panelIndex (LTR panel-by-panel) and time
    let prevPanelIndex = -1;
    let prevEndMs = 0;
    for (const beat of timeline.beats) {
      expect(beat.panelIndex).toBeGreaterThanOrEqual(prevPanelIndex);
      expect(beat.startMs).toBe(prevEndMs);
      expect(beat.endMs).toBeGreaterThan(beat.startMs);
      prevPanelIndex = beat.panelIndex;
      prevEndMs = beat.endMs;
    }
    expect(prevEndMs).toBe(timeline.totalDurationMs);

    // Geometric LTR tie-breaker when readingOrder is unset/tied (never RTL)
    const tiedPlans: PanelPlaybackPlan[] = [
      makePanelPlan("panel-br", 0, bounds.boundsBR, []),
      makePanelPlan("panel-tr", 0, bounds.boundsTR, []),
      makePanelPlan("panel-bl", 0, bounds.boundsBL, []),
      makePanelPlan("panel-tl", 0, bounds.boundsTL, []),
    ];
    const geoTimeline = buildPlaybackTimeline(page, doc, tiedPlans);
    expect(geoTimeline.panels.map((p) => p.panelId)).toEqual([
      "panel-tl",
      "panel-tr",
      "panel-bl",
      "panel-br",
    ]);
  });

  it("inserts pre_dialogue_pause checkpoints in Teacher Discussion Mode and omits them when disabled", () => {
    const { doc, page, scrambledPlans } = makeEducationalFixture();

    const standardTimeline = buildPlaybackTimeline(page, doc, scrambledPlans, {
      teacherDiscussionMode: false,
    });
    expect(getDiscussionCheckpoints(standardTimeline)).toEqual([]);
    expect(
      standardTimeline.beats.some((b) => b.kind === "pre_dialogue_pause"),
    ).toBe(false);

    const discussionTimeline = buildPlaybackTimeline(page, doc, scrambledPlans, {
      teacherDiscussionMode: true,
    });
    const checkpoints = getDiscussionCheckpoints(discussionTimeline);

    // 3 panels have dialogue (panel-tl, panel-tr, panel-br); silent panel-bl has none
    expect(checkpoints.map((c) => c.panelId)).toEqual([
      "panel-tl",
      "panel-tr",
      "panel-br",
    ]);
    for (const cp of checkpoints) {
      expect(cp.endMs - cp.startMs).toBe(PRE_DIALOGUE_PAUSE_MS);
    }

    // Total duration increases by exactly 3 * PRE_DIALOGUE_PAUSE_MS
    expect(discussionTimeline.totalDurationMs).toBe(
      standardTimeline.totalDurationMs + checkpoints.length * PRE_DIALOGUE_PAUSE_MS,
    );

    // Each checkpoint sits strictly after panel_color and immediately before first panel_dialogue
    for (const cp of checkpoints) {
      const idx = discussionTimeline.beats.findIndex((b) => b.id === cp.id);
      expect(idx).toBeGreaterThan(0);
      expect(idx).toBeLessThan(discussionTimeline.beats.length - 1);
      expect(discussionTimeline.beats[idx - 1].panelId).toBe(cp.panelId);
      expect(discussionTimeline.beats[idx - 1].kind).toBe("panel_color");
      expect(discussionTimeline.beats[idx + 1].panelId).toBe(cp.panelId);
      expect(discussionTimeline.beats[idx + 1].kind).toBe("panel_dialogue");

      // Midpoint evaluation during checkpoint: ink & color complete, discussion flag on, bubbles still hidden
      const midT = cp.startMs + PRE_DIALOGUE_PAUSE_MS * 0.5;
      const state = evaluateTimelineAt(discussionTimeline, midT);
      const panelState = state.panelStates[cp.panelId];

      expect(state.isDiscussionPause).toBe(true);
      expect(state.activeBeat?.id).toBe(cp.id);
      expect(panelState.isWaitingForDiscussion).toBe(true);
      expect(panelState.inkProgress).toBe(1);
      expect(panelState.colorProgress).toBe(1);
      expect(panelState.visibleBubbleIds).toEqual([]);
    }
  });

  it("enforces the bubble-last reveal invariant in evaluateTimelineAt (bubbles stay hidden until ink + color complete)", () => {
    const { doc, page, scrambledPlans } = makeEducationalFixture();

    for (const teacherDiscussionMode of [false, true]) {
      const timeline = buildPlaybackTimeline(page, doc, scrambledPlans, {
        teacherDiscussionMode,
      });

      // Verify invariant across every beat of every panel
      for (const panelPlan of timeline.panels) {
        const panelBeats = timeline.beats.filter(
          (b) => b.panelId === panelPlan.panelId,
        );
        const inkBeat = panelBeats.find((b) => b.kind === "panel_ink");
        const colorBeat = panelBeats.find((b) => b.kind === "panel_color");
        const pauseBeat = panelBeats.find(
          (b) => b.kind === "pre_dialogue_pause",
        );
        const dialogueBeats = panelBeats.filter(
          (b) => b.kind === "panel_dialogue",
        );

        expect(inkBeat).toBeDefined();
        expect(colorBeat).toBeDefined();

        // During panel_ink: ink < 1, color === 0, zero bubbles for this panel visible
        const duringInkSamples = [
          inkBeat!.startMs + 1,
          (inkBeat!.startMs + inkBeat!.endMs) * 0.5,
          inkBeat!.endMs - 1,
        ];
        for (const t of duringInkSamples) {
          const ev = evaluateTimelineAt(timeline, t);
          const ps = ev.panelStates[panelPlan.panelId];
          expect(ps.inkProgress).toBeGreaterThan(0);
          expect(ps.inkProgress).toBeLessThan(1);
          expect(ps.colorProgress).toBe(0);
          expect(ps.visibleBubbleIds).toEqual([]);
          for (const bId of panelPlan.bubbleIds) {
            expect(ev.visibleBubbleIds).not.toContain(bId);
            expect(ev.bubblePopProgress[bId]).toBeUndefined();
          }
        }

        // During panel_color: ink === 1, color < 1, STILL zero bubbles for this panel visible
        const duringColorSamples = [
          colorBeat!.startMs + 1,
          (colorBeat!.startMs + colorBeat!.endMs) * 0.5,
          colorBeat!.endMs - 1,
        ];
        for (const t of duringColorSamples) {
          const ev = evaluateTimelineAt(timeline, t);
          const ps = ev.panelStates[panelPlan.panelId];
          expect(ps.inkProgress).toBe(1);
          expect(ps.colorProgress).toBeGreaterThan(0);
          expect(ps.colorProgress).toBeLessThan(1);
          expect(ps.visibleBubbleIds).toEqual([]);
          for (const bId of panelPlan.bubbleIds) {
            expect(ev.visibleBubbleIds).not.toContain(bId);
            expect(ev.bubblePopProgress[bId]).toBeUndefined();
          }
        }

        // During pre_dialogue_pause (if present): ink === 1, color === 1, STILL zero bubbles visible
        if (pauseBeat) {
          const ev = evaluateTimelineAt(timeline, pauseBeat.endMs - 1);
          const ps = ev.panelStates[panelPlan.panelId];
          expect(ps.inkProgress).toBe(1);
          expect(ps.colorProgress).toBe(1);
          expect(ps.visibleBubbleIds).toEqual([]);
        }

        // During each panel_dialogue beat: ink === 1 & color === 1, current bubble pops in sequentially
        for (let i = 0; i < dialogueBeats.length; i++) {
          const dBeat = dialogueBeats[i];
          const bubbleId = dBeat.bubbleId!;

          // Right at beat start (popP === 0), bubble has not popped in yet
          const atStart = evaluateTimelineAt(timeline, dBeat.startMs);
          expect(atStart.panelStates[panelPlan.panelId].inkProgress).toBe(1);
          expect(atStart.panelStates[panelPlan.panelId].colorProgress).toBe(1);
          expect(atStart.visibleBubbleIds).not.toContain(bubbleId);

          // Mid-pop-in: 0 < progress < 1 and visible
          const midPop = evaluateTimelineAt(
            timeline,
            dBeat.startMs + Math.min(BUBBLE_POP_DURATION_MS * 0.5, 100),
          );
          expect(midPop.bubblePopProgress[bubbleId]).toBeGreaterThan(0);
          expect(midPop.bubblePopProgress[bubbleId]).toBeLessThan(1);
          expect(midPop.panelStates[panelPlan.panelId].visibleBubbleIds).toContain(
            bubbleId,
          );

          // Later bubbles in the same panel remain hidden until their own beat
          for (let j = i + 1; j < dialogueBeats.length; j++) {
            expect(midPop.visibleBubbleIds).not.toContain(
              dialogueBeats[j].bubbleId!,
            );
          }

          // After pop duration finishes: popProgress === 1
          const settled = evaluateTimelineAt(
            timeline,
            Math.min(dBeat.startMs + BUBBLE_POP_DURATION_MS + 10, dBeat.endMs),
          );
          expect(settled.bubblePopProgress[bubbleId]).toBe(1);
        }
      }

      // At completion: every panel is completed and every bubble on the page is fully visible
      const endEval = evaluateTimelineAt(timeline, timeline.totalDurationMs);
      expect(endEval.isComplete).toBe(true);
      expect(endEval.isDiscussionPause).toBe(false);
      expect(endEval.visibleBubbleIds).toEqual([
        "b-tl-1",
        "b-tl-2",
        "b-tr-1",
        "b-br-1",
      ]);
      for (const ps of endEval.panels) {
        expect(ps.completed).toBe(true);
        expect(ps.inkProgress).toBe(1);
        expect(ps.colorProgress).toBe(1);
      }
    }

    // Coloring mode skips panel_color beats while still keeping bubbles hidden until panel_ink finishes
    const coloringFixture = makeEducationalFixture({ coloringMode: true });
    const coloringTimeline = buildPlaybackTimeline(
      coloringFixture.page,
      coloringFixture.doc,
      coloringFixture.scrambledPlans,
    );
    expect(coloringTimeline.beats.some((b) => b.kind === "panel_color")).toBe(
      false,
    );
    const firstInk = coloringTimeline.beats[0];
    expect(firstInk.kind).toBe("panel_ink");
    const midFirstInk = evaluateTimelineAt(coloringTimeline, firstInk.endMs - 10);
    expect(midFirstInk.visibleBubbleIds).toEqual([]);

    // Wordless mode omits dialogue and discussion pause beats entirely
    const wordlessFixture = makeEducationalFixture({ wordlessMode: true });
    const wordlessTimeline = buildPlaybackTimeline(
      wordlessFixture.page,
      wordlessFixture.doc,
      wordlessFixture.scrambledPlans,
      { teacherDiscussionMode: true },
    );
    expect(
      wordlessTimeline.beats.some(
        (b) => b.kind === "panel_dialogue" || b.kind === "pre_dialogue_pause",
      ),
    ).toBe(false);
  });

  it("navigates cleanly across beats with nextBeatTime and prevBeatTime", () => {
    const { doc, page, scrambledPlans } = makeEducationalFixture();
    const timeline = buildPlaybackTimeline(page, doc, scrambledPlans, {
      teacherDiscussionMode: true,
    });
    expect(timeline.beats.length).toBeGreaterThanOrEqual(8);

    // Stepping forward from 0 visits every beat start in order, then lands on totalDurationMs
    const visitedForward: number[] = [0];
    let cursor = 0;
    for (let guard = 0; guard < timeline.beats.length + 5; guard++) {
      const next = nextBeatTime(timeline, cursor);
      if (next === cursor) break;
      visitedForward.push(next);
      cursor = next;
    }
    const expectedForward = [
      ...timeline.beats.map((b) => b.startMs),
      timeline.totalDurationMs,
    ];
    expect(visitedForward).toEqual(expectedForward);

    // Calling nextBeatTime at or beyond totalDurationMs clamps to totalDurationMs
    expect(nextBeatTime(timeline, timeline.totalDurationMs)).toBe(
      timeline.totalDurationMs,
    );
    expect(nextBeatTime(timeline, timeline.totalDurationMs + 500)).toBe(
      timeline.totalDurationMs,
    );

    // Mid-beat nextBeatTime jumps to the start of the following beat
    const midBeat2 =
      (timeline.beats[2].startMs + timeline.beats[2].endMs) * 0.5;
    expect(nextBeatTime(timeline, midBeat2)).toBe(timeline.beats[3].startMs);

    // prevBeatTime at 0 stays at 0
    expect(prevBeatTime(timeline, 0)).toBe(0);

    // prevBeatTime at totalDurationMs jumps to the start of the final beat
    const lastBeat = timeline.beats[timeline.beats.length - 1];
    expect(prevBeatTime(timeline, timeline.totalDurationMs)).toBe(
      lastBeat.startMs,
    );

    // prevBeatTime deep into a beat (> 250ms) restarts the current beat
    const beat3 = timeline.beats[3];
    expect(beat3.endMs - beat3.startMs).toBeGreaterThan(400);
    expect(prevBeatTime(timeline, beat3.startMs + 350)).toBe(beat3.startMs);

    // prevBeatTime near the start of a beat (<= 250ms) steps back to the previous beat
    expect(prevBeatTime(timeline, beat3.startMs + 50)).toBe(
      timeline.beats[2].startMs,
    );
    expect(prevBeatTime(timeline, beat3.startMs)).toBe(
      timeline.beats[2].startMs,
    );

    // Stepping backward from totalDurationMs visits every beat start in reverse down to 0
    const visitedBackward: number[] = [];
    let backCursor = timeline.totalDurationMs;
    for (let guard = 0; guard < timeline.beats.length + 5; guard++) {
      const prev = prevBeatTime(timeline, backCursor);
      visitedBackward.push(prev);
      if (prev === 0) break;
      backCursor = prev;
    }
    expect(visitedBackward).toEqual(
      timeline.beats
        .map((b) => b.startMs)
        .slice()
        .reverse(),
    );

    // Empty timeline edge case
    const emptyTimeline = buildPlaybackTimeline(page, doc, []);
    expect(emptyTimeline.beats).toEqual([]);
    expect(nextBeatTime(emptyTimeline, 0)).toBe(0);
    expect(prevBeatTime(emptyTimeline, 0)).toBe(0);
  });

  it("[P2/P3] re-arms dismissed Discussion pauses on backward step, preserves Panel 1 pause on reduced-motion Replay, keeps Spotlight on just-revealed final bubble, and eases out Spotlight at end", () => {
    const { doc, page, scrambledPlans } = makeEducationalFixture();
    const timeline = buildPlaybackTimeline(page, doc, scrambledPlans, {
      teacherDiscussionMode: true,
    });
    const checkpoints = getDiscussionCheckpoints(timeline);
    const firstPause = checkpoints[0];
    expect(firstPause).toBeDefined();

    // 1. [P2 #7] Stepping backward onto dismissed pause.startMs (or mid-pause) re-arms it
    const dismissed = new Set<string>([firstPause.id]);
    // Seeking to endMs keeps it dismissed
    rearmDiscussionPausesForSeek(timeline, dismissed, firstPause.endMs);
    expect(dismissed.has(firstPause.id)).toBe(true);
    // Stepping backward to exact startMs re-arms it
    rearmDiscussionPausesForSeek(timeline, dismissed, firstPause.startMs);
    expect(dismissed.has(firstPause.id)).toBe(false);
    // Scrubbing into the middle of the pause also re-arms it
    dismissed.add(firstPause.id);
    rearmDiscussionPausesForSeek(
      timeline,
      dismissed,
      firstPause.startMs + PRE_DIALOGUE_PAUSE_MS * 0.5,
    );
    expect(dismissed.has(firstPause.id)).toBe(false);

    // 2. [P2 #8] Reduced-motion initial/Replay position respects Teacher Discussion Mode
    const rmDiscussionMs = computeReducedMotionInitialMs(timeline, true);
    const rmDiscussionEval = evaluateTimelineAt(timeline, rmDiscussionMs);
    expect(rmDiscussionEval.isDiscussionPause).toBe(true);
    expect(rmDiscussionEval.activeBeat?.id).toBe(firstPause.id);
    expect(rmDiscussionEval.visibleBubbleIds).toEqual([]);

    const standardTimeline = buildPlaybackTimeline(page, doc, scrambledPlans, {
      teacherDiscussionMode: false,
    });
    const rmStandardMs = computeReducedMotionInitialMs(standardTimeline, false);
    const rmStandardEval = evaluateTimelineAt(standardTimeline, rmStandardMs);
    expect(rmStandardEval.panelStates["panel-tl"].completed).toBe(true);

    // 3. [P2 #9] Stepping forward on Panel 1's final dialogue beat keeps Spotlight on Panel 1
    const panel1FinalBubbleBeat = standardTimeline.beats.find(
      (b) => b.panelId === "panel-tl" && b.bubbleId === "b-tl-2",
    )!;
    expect(panel1FinalBubbleBeat).toBeDefined();

    const step1Ms = computeStepNextBeatTarget(
      standardTimeline,
      panel1FinalBubbleBeat.startMs,
    );
    const step1Eval = evaluateTimelineAt(standardTimeline, step1Ms);
    expect(step1Eval.visibleBubbleIds).toContain("b-tl-2");
    expect(step1Eval.bubblePopProgress["b-tl-2"]).toBe(1);
    expect(step1Eval.activePanelId).toBe("panel-tl");
    expect(step1Eval.panelStates["panel-tr"].inkProgress).toBe(0);

    // SpotlightCamera stays centered on Panel 1 (left half), NOT Panel 2 (right half)
    const camera = new SpotlightCamera({
      pageWidth: standardTimeline.width,
      pageHeight: standardTimeline.height,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    camera.setTargetFromEvaluation(standardTimeline, step1Eval, true, { snap: true });
    const camAtHold = camera.getTransform();
    expect(camAtHold.focusRect.x + camAtHold.focusRect.width * 0.5).toBeLessThan(
      standardTimeline.width * 0.5,
    );

    // Pressing -> a second time advances cleanly to Panel 2
    const step2Ms = computeStepNextBeatTarget(standardTimeline, step1Ms);
    const step2Eval = evaluateTimelineAt(standardTimeline, step2Ms);
    expect(step2Eval.activePanelId).toBe("panel-tr");

    // 4. [P3 #2] computeSpotlightTransform eases out smoothly to full page (no hard cut at end)
    const nearEndEval = evaluateTimelineAt(
      standardTimeline,
      standardTimeline.totalDurationMs - 1,
    );
    const endEval = evaluateTimelineAt(
      standardTimeline,
      standardTimeline.totalDurationMs,
    );
    const tfNearEnd = computeSpotlightTransform(
      standardTimeline,
      nearEndEval,
      1280,
      720,
      true,
      false,
    );
    const tfEnd = computeSpotlightTransform(
      standardTimeline,
      endEval,
      1280,
      720,
      true,
      false,
    );
    expect(Math.abs(tfNearEnd.scale - tfEnd.scale)).toBeLessThan(0.05);
    expect(Math.abs(tfNearEnd.translateX - tfEnd.translateX)).toBeLessThan(8);
  });

  it("[P1] PlaybackRenderer preserves overhanging bubble Z-order, crops panelInkCache to panel bounds, bounds keyframe memory, cleans up all ImageBitmaps, and renders non-CORS Coloring fallback + panel filters", async () => {
    const { doc, page, scrambledPlans } = makeEducationalFixture();
    // Place Panel 1 bubble overhanging onto Panel 2
    page.bubbles[0].x = 520;
    page.bubbles[0].width = 240;
    page.panels["panel-tl"].filter = "sepia";

    const timeline = buildPlaybackTimeline(page, doc, scrambledPlans);

    const origOffscreenCanvas = (globalThis as Record<string, unknown>).OffscreenCanvas;
    const origCreateImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;

    interface MockSurfaceRecord {
      width: number;
      height: number;
      initialWidth: number;
      initialHeight: number;
      ops: string[];
    }
    const createdSurfaces: MockSurfaceRecord[] = [];
    let bitmapsCreated = 0;
    let bitmapsClosed = 0;

    function createMockCtx(ops: string[], filtersUsed: string[]) {
      let currentFilter = "none";
      return {
        canvas: { width: 1280, height: 720 },
        fillStyle: "#ffffff",
        strokeStyle: "#000000",
        lineWidth: 1,
        lineCap: "round",
        lineJoin: "round",
        globalAlpha: 1,
        font: "16px sans-serif",
        textAlign: "left",
        textBaseline: "middle",
        get filter() {
          return currentFilter;
        },
        set filter(val: string) {
          currentFilter = val;
          if (val && val !== "none") {
            filtersUsed.push(val);
          }
        },
        save: () => {},
        restore: () => {
          currentFilter = "none";
        },
        translate: () => {},
        scale: () => {},
        rotate: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        bezierCurveTo: () => {},
        quadraticCurveTo: () => {},
        arc: () => {},
        rect: (x: number, y: number, w: number, h: number) => {
          ops.push(`rect:${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}`);
        },
        clip: () => {},
        fill: () => {
          ops.push("fill");
        },
        stroke: () => {},
        setLineDash: () => {},
        fillRect: (x: number, y: number, w: number, h: number) => {
          ops.push(`fillRect:${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}`);
        },
        strokeRect: () => {},
        fillText: (text: string) => {
          ops.push(`text:${text}`);
        },
        strokeText: () => {},
        drawImage: (_img: unknown, x: number, y: number, w: number, h: number) => {
          ops.push(`drawImage:${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}`);
        },
        createLinearGradient: () => ({ addColorStop: () => {} }),
        measureText: (t: string) => ({ width: t.length * 8 }),
      };
    }

    class MockOffscreenCanvas {
      private _width: number;
      private _height: number;
      private readonly rec: MockSurfaceRecord;
      private readonly ctx: ReturnType<typeof createMockCtx>;
      constructor(w: number, h: number) {
        this._width = w;
        this._height = h;
        this.rec = { width: w, height: h, initialWidth: w, initialHeight: h, ops: [] };
        this.ctx = createMockCtx(this.rec.ops, []);
        createdSurfaces.push(this.rec);
      }
      get width() {
        return this._width;
      }
      set width(v: number) {
        this._width = v;
        this.rec.width = v;
      }
      get height() {
        return this._height;
      }
      set height(v: number) {
        this._height = v;
        this.rec.height = v;
      }
      getContext() {
        return this.ctx;
      }
    }

    try {
      (globalThis as Record<string, unknown>).OffscreenCanvas = MockOffscreenCanvas;
      (globalThis as Record<string, unknown>).createImageBitmap = async (
        src: MockOffscreenCanvas,
      ) => {
        bitmapsCreated++;
        return {
          width: src.width,
          height: src.height,
          close: () => {
            bitmapsClosed++;
          },
        };
      };

      const fakePanelImage = {
        width: 400,
        height: 300,
        naturalWidth: 400,
        naturalHeight: 300,
      } as unknown as HTMLImageElement;

      const renderer = new PlaybackRenderer({
        doc,
        page,
        timeline,
        panelImages: new Map([["panel-tl", fakePanelImage]]),
        pixelRatio: 2,
      });

      await renderer.warmKeyframes();

      // Panel-level keyframes only (5 slots for 4 panels, NOT beats.length + 1)
      const stats = renderer.getCacheStats();
      expect(stats.totalKeyframes).toBe(timeline.panels.length + 1);
      expect(stats.cachedKeyframes).toBe(timeline.panels.length + 1);
      expect(stats.bitmapCount).toBe(timeline.panels.length + 1);

      // panelInkCache surfaces must be strictly panel-bounds sized (580*2 x 300*2), NOT full-page (1280*2 x 720*2)
      const inkSurfaces = createdSurfaces.filter(
        (s) => s.initialWidth === 580 * 2 && s.initialHeight === 300 * 2,
      );
      expect(inkSurfaces.length).toBeGreaterThanOrEqual(4);

      // Backing OffscreenCanvas surfaces must have been released (0x0) after ImageBitmap promotion
      const allKeyframesReleased = createdSurfaces
        .filter((s) => s.initialWidth === 1280 * 2 && s.initialHeight === 720 * 2)
        .every((s) => s.width === 0 && s.height === 0);
      expect(allKeyframesReleased).toBe(true);

      // Z-order check: render mid-Panel 2 -> Panel 2 background is drawn BEFORE Panel 1's overhanging bubbles!
      const panel2InkBeat = timeline.beats.find(
        (b) => b.panelId === "panel-tr" && b.kind === "panel_ink",
      )!;
      const frameOps: string[] = [];
      const filtersUsed: string[] = [];
      const frameCtx = createMockCtx(frameOps, filtersUsed);
      renderer.renderAt(
        frameCtx as unknown as CanvasRenderingContext2D,
        panel2InkBeat.startMs + 200,
      );

      const panel2BgIdx = frameOps.findIndex((op) => op.startsWith("fillRect:658,38,584,304"));
      const bubble1TextIdx = frameOps.findIndex((op) => op.includes("Podívej") || op.includes("konvici"));
      const bubble2TextIdx = frameOps.findIndex((op) => op.includes("Voda") || op.includes("vypařuje"));
      expect(panel2BgIdx).toBeGreaterThanOrEqual(0);
      expect(bubble1TextIdx).toBeGreaterThan(panel2BgIdx);
      expect(bubble2TextIdx).toBeGreaterThan(panel2BgIdx);

      // Panel sepia filter check during panel-tl color beat
      const panel1ColorBeat = timeline.beats.find(
        (b) => b.panelId === "panel-tl" && b.kind === "panel_color",
      )!;
      const sepiaOps: string[] = [];
      const sepiaFilters: string[] = [];
      renderer.renderAt(
        createMockCtx(sepiaOps, sepiaFilters) as unknown as CanvasRenderingContext2D,
        panel1ColorBeat.endMs - 20,
      );
      expect(sepiaFilters).toContain("sepia(0.85)");

      // Dispose closes every single ImageBitmap with zero leaks
      renderer.dispose();
      expect(bitmapsCreated).toBeGreaterThan(0);
      expect(bitmapsClosed).toBe(bitmapsCreated);

      // [P1 #6] Non-CORS Coloring Mode fallback: panel with empty inkStrokes + panelImage
      // draws image with high-contrast grayscale CSS filter instead of blank white!
      const coloringFixture = makeEducationalFixture({ coloringMode: true });
      const emptyInkPlan = {
        ...coloringFixture.scrambledPlans[3],
        inkStrokes: [],
        colorStrokes: [],
      };
      const coloringTimeline = buildPlaybackTimeline(
        coloringFixture.page,
        coloringFixture.doc,
        [emptyInkPlan],
      );
      const coloringRenderer = new PlaybackRenderer({
        doc: coloringFixture.doc,
        page: coloringFixture.page,
        timeline: coloringTimeline,
        panelImages: new Map([[emptyInkPlan.panelId, fakePanelImage]]),
      });
      const coloringOps: string[] = [];
      const coloringFilters: string[] = [];
      coloringRenderer.renderAt(
        createMockCtx(coloringOps, coloringFilters) as unknown as CanvasRenderingContext2D,
        coloringTimeline.beats[0].startMs + 200,
      );
      expect(
        coloringFilters.some((f) => f.includes("grayscale(1)") && f.includes("contrast")),
      ).toBe(true);
      coloringRenderer.dispose();
      // Flush microtask so any in-flight createImageBitmap started before dispose() closes cleanly
      await Promise.resolve();
      expect(bitmapsClosed).toBe(bitmapsCreated);
    } finally {
      (globalThis as Record<string, unknown>).OffscreenCanvas = origOffscreenCanvas;
      (globalThis as Record<string, unknown>).createImageBitmap = origCreateImageBitmap;
    }
  });

  it("Stage 3 renderer applies calligraphic nib taper, incremental source-in feathered-mask composite, backward scrub replay, [0.88, 1.0] seal, and clean ink-overlay handoff", () => {
    // 1. Calligraphic nib taper curve
    expect(computeCalligraphicTaper(0)).toBeCloseTo(0.35, 4);
    expect(computeCalligraphicTaper(0.06)).toBeCloseTo(0.675, 3);
    expect(computeCalligraphicTaper(0.5)).toBeCloseTo(1.0, 4);
    expect(computeCalligraphicTaper(0.94)).toBeCloseTo(0.675, 3);
    expect(computeCalligraphicTaper(1)).toBeCloseTo(0.35, 4);

    // 2. Clean ink-overlay handoff curve (eliminates double-ink halo on finished panels)
    expect(computeInkOverlayAlpha(0)).toBeCloseTo(1.0, 4);
    expect(computeInkOverlayAlpha(0.3)).toBeCloseTo(1.0, 4);
    expect(computeInkOverlayAlpha(0.61)).toBeCloseTo(0.5, 2);
    expect(computeInkOverlayAlpha(0.92)).toBeCloseTo(0.0, 4);
    expect(computeInkOverlayAlpha(1.0)).toBeCloseTo(0.0, 4);

    // 3. Incremental O(delta) mask update + source-in real image composite + backward scrub reset
    const { doc, page, scrambledPlans } = makeEducationalFixture();
    const singlePlan = {
      ...scrambledPlans[3],
      colorStrokes: [
        {
          id: "panel-tl:wash:0",
          panelId: "panel-tl",
          color: "#60a5fa",
          points: [
            { x: 60, y: 80 },
            { x: 300, y: 120 },
            { x: 540, y: 160 },
          ],
          brushWidth: 36,
          opacity: 0.65,
          regionArea: 20000,
          pass: 0 as const,
        },
        {
          id: "panel-tl:wash:1",
          panelId: "panel-tl",
          color: "#34d399",
          points: [
            { x: 80, y: 200 },
            { x: 320, y: 220 },
            { x: 520, y: 260 },
          ],
          brushWidth: 24,
          opacity: 0.9,
          regionArea: 14000,
          pass: 1 as const,
        },
      ],
    };
    const timeline = buildPlaybackTimeline(page, doc, [singlePlan]);

    const origOffscreenCanvas = (globalThis as Record<string, unknown>).OffscreenCanvas;
    const origCreateImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;

    interface TrackedSurface {
      width: number;
      height: number;
      initialWidth: number;
      initialHeight: number;
      clearCount: number;
      drawImageCount: number;
      sourceInCount: number;
      fillRectAlphas: number[];
    }
    const surfaces: TrackedSurface[] = [];

    function makeMock2D(track?: TrackedSurface) {
      let compOp = "source-over";
      const ctx = {
        canvas: { width: 1280, height: 720 },
        fillStyle: "#ffffff",
        strokeStyle: "#000000",
        lineWidth: 1,
        lineCap: "round",
        lineJoin: "round",
        globalAlpha: 1,
        font: "16px sans-serif",
        textAlign: "left",
        textBaseline: "middle",
        filter: "none",
        get globalCompositeOperation() {
          return compOp;
        },
        set globalCompositeOperation(v: string) {
          compOp = v;
          if (v === "source-in" && track) {
            track.sourceInCount++;
          }
        },
        save: () => {},
        restore: () => {},
        translate: () => {},
        scale: () => {},
        rotate: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        bezierCurveTo: () => {},
        quadraticCurveTo: () => {},
        arc: () => {},
        rect: () => {},
        clip: () => {},
        fill: () => {},
        stroke: () => {},
        setLineDash: () => {},
        clearRect: () => {
          if (track) track.clearCount++;
        },
        fillRect: () => {
          if (track) track.fillRectAlphas.push(ctx.globalAlpha);
        },
        strokeRect: () => {},
        fillText: () => {},
        strokeText: () => {},
        drawImage: () => {
          if (track) track.drawImageCount++;
        },
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
        measureText: (t: string) => ({ width: t.length * 8 }),
      };
      return ctx;
    }

    class TrackingOffscreenCanvas {
      private _w: number;
      private _h: number;
      readonly rec: TrackedSurface;
      readonly ctx: ReturnType<typeof makeMock2D>;
      constructor(w: number, h: number) {
        this._w = w;
        this._h = h;
        this.rec = {
          width: w,
          height: h,
          initialWidth: w,
          initialHeight: h,
          clearCount: 0,
          drawImageCount: 0,
          sourceInCount: 0,
          fillRectAlphas: [],
        };
        this.ctx = makeMock2D(this.rec);
        surfaces.push(this.rec);
      }
      get width() {
        return this._w;
      }
      set width(v: number) {
        this._w = v;
        this.rec.width = v;
      }
      get height() {
        return this._h;
      }
      set height(v: number) {
        this._h = v;
        this.rec.height = v;
      }
      getContext() {
        return this.ctx;
      }
    }

    try {
      (globalThis as Record<string, unknown>).OffscreenCanvas = TrackingOffscreenCanvas;
      (globalThis as Record<string, unknown>).createImageBitmap = undefined;

      const fakeImg = {
        width: 400,
        height: 300,
        naturalWidth: 400,
        naturalHeight: 300,
      } as unknown as HTMLImageElement;

      const renderer = new PlaybackRenderer({
        doc,
        page,
        timeline,
        panelImages: new Map([["panel-tl", fakeImg]]),
      });

      const colorBeat = timeline.beats.find((b) => b.kind === "panel_color")!;
      const colorSpan = colorBeat.endMs - colorBeat.startMs;
      const mainCtx = makeMock2D() as unknown as CanvasRenderingContext2D;

      // Frame 1: colorProgress = 0.25 (early color reveal; ink overlay alpha = 1.0)
      renderer.renderAt(mainCtx, colorBeat.startMs + colorSpan * 0.25);

      const panelSurfaces = surfaces.filter(
        (s) => s.initialWidth === 580 && s.initialHeight === 300,
      );
      // maskSurface, paintSurface, and panelInkCache surface
      expect(panelSurfaces.length).toBeGreaterThanOrEqual(2);
      const paintSurface = panelSurfaces.find((s) => s.sourceInCount > 0)!;
      expect(paintSurface).toBeDefined();
      const maskSurface = panelSurfaces.find(
        (s) => s !== paintSurface && s.drawImageCount > 0,
      )!;
      expect(maskSurface).toBeDefined();

      const clearsAfterFrame1 = maskSurface.clearCount;
      const stampsAfterFrame1 = maskSurface.drawImageCount;

      // Frame 2: forward step to colorProgress = 0.55 -> O(delta) stamps WITHOUT clearing maskSurface!
      renderer.renderAt(mainCtx, colorBeat.startMs + colorSpan * 0.55);
      expect(maskSurface.clearCount).toBe(clearsAfterFrame1);
      expect(maskSurface.drawImageCount).toBeGreaterThan(stampsAfterFrame1);

      // Frame 3: forward step to colorProgress = 0.96 -> triggers [0.88, 1.0] smoothstep seal on paintSurface
      const sealsBefore = paintSurface.fillRectAlphas.length;
      renderer.renderAt(mainCtx, colorBeat.startMs + colorSpan * 0.96);
      expect(paintSurface.fillRectAlphas.length).toBeGreaterThan(sealsBefore);

      // Frame 4: backward scrub to colorProgress = 0.20 -> cleanly clears maskSurface and replays!
      renderer.renderAt(mainCtx, colorBeat.startMs + colorSpan * 0.2);
      expect(maskSurface.clearCount).toBe(clearsAfterFrame1 + 1);

      // Dispose releases both maskSurface and paintSurface
      renderer.dispose();
      expect(maskSurface.width).toBe(0);
      expect(paintSurface.width).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).OffscreenCanvas = origOffscreenCanvas;
      (globalThis as Record<string, unknown>).createImageBitmap = origCreateImageBitmap;
    }
  });
});
