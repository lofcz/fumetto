import { describe, expect, it } from "@rstest/core";
import { drawPlaybackCursor, type Canvas2DLike } from "@/playback/cursor";
import {
  compileInkSchedule,
  compileKinematicStroke,
  evaluateBallisticLift,
  evaluateInkScheduleAt,
  evaluateMinJerkRampCruiseRamp,
  evaluateSigmaLognormal,
  fastErf,
  sampleKinematicStrokeAtTime,
} from "@/playback/kinematics";
import { PlaybackRenderer } from "@/playback/renderer";
import { buildPlaybackTimeline } from "@/playback/timeline";
import type { FumettoDocument, ComicPage, Rect2D } from "@/types/comic";
import type { PanelPlaybackPlan, TracedStroke } from "@/types/playback";

function makeStraightStroke(
  id: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opts?: Partial<TracedStroke>,
): TracedStroke {
  const len = Math.hypot(x1 - x0, y1 - y0);
  return {
    id,
    panelId: "p1",
    segments: [
      {
        p0: { x: x0, y: y0 },
        c1: { x: x0 + (x1 - x0) / 3, y: y0 + (y1 - y0) / 3 },
        c2: { x: x0 + ((x1 - x0) * 2) / 3, y: y0 + ((y1 - y0) * 2) / 3 },
        p3: { x: x1, y: y1 },
        length: len,
      },
    ],
    widths: [4, 4],
    totalLength: len,
    color: "#18181b",
    salience: len,
    ...opts,
  };
}

function makeHairpinCurveStroke(id: string): TracedStroke {
  // Tight U-turn cubic Bezier with high curvature apex
  return {
    id,
    panelId: "p1",
    segments: [
      {
        p0: { x: 20, y: 80 },
        c1: { x: 20, y: 10 },
        c2: { x: 42, y: 10 },
        p3: { x: 42, y: 80 },
        length: 120,
      },
    ],
    widths: [8, 8],
    totalLength: 120,
    color: "#18181b",
    salience: 120,
  };
}

function makeRightAngleCornerStroke(id: string): TracedStroke {
  return {
    id,
    panelId: "p1",
    segments: [
      {
        p0: { x: 0, y: 0 },
        c1: { x: 25, y: 0 },
        c2: { x: 50, y: 0 },
        p3: { x: 75, y: 0 },
        length: 75,
      },
      {
        p0: { x: 75, y: 0 },
        c1: { x: 75, y: 25 },
        c2: { x: 75, y: 50 },
        p3: { x: 75, y: 75 },
        length: 75,
      },
    ],
    widths: [3, 3, 3],
    totalLength: 150,
    color: "#18181b",
    salience: 150,
  };
}

describe("playback-kinematics: motor control, calligraphic G-pen ribbon, fixed-light cursor & mask-aware handoff", () => {
  it("computes Abramowitz & Stegun fastErf and Active-Window Sigma-Lognormal peaking at t = 0.357", () => {
    expect(fastErf(0)).toBeCloseTo(0, 6);
    expect(fastErf(1)).toBeCloseTo(0.8427008, 5);
    expect(fastErf(-1)).toBeCloseTo(-0.8427008, 5);

    const atStart = evaluateSigmaLognormal(0);
    const atEnd = evaluateSigmaLognormal(1);
    expect(atStart.phi).toBe(0);
    expect(atEnd.phi).toBe(1);
    // Zero dead stall at active-window boundaries
    expect(atStart.phiDot).toBeGreaterThan(0.05);
    expect(atEnd.phiDot).toBeGreaterThan(0.05);

    let peakT = 0;
    let peakVel = -1;
    let prevPhi = -1;
    for (let i = 0; i <= 1000; i++) {
      const t = i / 1000;
      const { phi, phiDot } = evaluateSigmaLognormal(t);
      expect(phi).toBeGreaterThanOrEqual(prevPhi - 1e-9);
      prevPhi = phi;
      if (phiDot > peakVel) {
        peakVel = phiDot;
        peakT = t;
      }
    }
    expect(peakT).toBeCloseTo(0.357, 2);
  });

  it("evaluates C2 Minimum-Jerk Ramp-Cruise-Ramp envelopes (border symmetric and long asymmetric)", () => {
    const start = evaluateMinJerkRampCruiseRamp(0, 0.14, 0.14);
    const mid = evaluateMinJerkRampCruiseRamp(0.5, 0.14, 0.14);
    const end = evaluateMinJerkRampCruiseRamp(1, 0.14, 0.14);
    expect(start.phi).toBe(0);
    expect(mid.phi).toBeCloseTo(0.5, 5);
    expect(end.phi).toBe(1);

    // Asymmetric ramp-cruise-ramp has longer deceleration tail than acceleration ramp
    const accel = evaluateMinJerkRampCruiseRamp(0.08, 0.16, 0.16 * 1.45);
    const decel = evaluateMinJerkRampCruiseRamp(0.92, 0.16, 0.16 * 1.45);
    expect(accel.phiDot).toBeGreaterThan(decel.phiDot);
  });

  it("applies Two-Thirds Power Law, corner micro-hesitation, envelope selection, and 65-entry O(1) LUT", () => {
    const shortStraight = makeStraightStroke("short", 0, 0, 90, 0);
    const longStraight = makeStraightStroke("long", 0, 0, 240, 0);
    const borderStroke = makeStraightStroke("border", 0, 0, 90, 0, {
      isBorder: true,
    });
    const curveStroke = makeHairpinCurveStroke("curve");
    const cornerStroke = makeRightAngleCornerStroke("corner");

    const cShort = compileKinematicStroke(shortStraight);
    const cLong = compileKinematicStroke(longStraight);
    const cBorder = compileKinematicStroke(borderStroke);
    const cCurve = compileKinematicStroke(curveStroke);
    const cCorner = compileKinematicStroke(cornerStroke);

    // WeakMap caching returns exact same instance
    expect(compileKinematicStroke(shortStraight)).toBe(cShort);

    expect(cShort.envelopeKind).toBe("sigma_lognormal");
    expect(cLong.envelopeKind).toBe("min_jerk_asymmetric");
    expect(cBorder.envelopeKind).toBe("min_jerk_border");

    // 65-entry LUT is strictly monotonic from 0 to totalLength
    expect(cCurve.timeToDist.length).toBe(65);
    expect(cCurve.timeToSpeed.length).toBe(65);
    expect(cCurve.timeToDist[0]).toBe(0);
    expect(cCurve.timeToDist[64]).toBeCloseTo(cCurve.totalLength, 4);
    for (let i = 1; i < 65; i++) {
      expect(cCurve.timeToDist[i]).toBeGreaterThanOrEqual(cCurve.timeToDist[i - 1]);
    }

    // Two-Thirds Power Law increases effective length significantly on curved paths
    expect(cShort.effectiveLength).toBeCloseTo(cShort.totalLength, 1);
    expect(cCurve.effectiveLength).toBeGreaterThan(cCurve.totalLength * 1.15);

    // Corner micro-hesitation slows pen speed around the 90-degree midpoint junction vs straight cruise
    const straightEquiv = makeStraightStroke("straight150", 0, 0, 150, 0);
    const cStraightEquiv = compileKinematicStroke(straightEquiv);
    const cornerMidSpeed = sampleKinematicStrokeAtTime(cCorner, 0.5).speed;
    const straightMidSpeed = sampleKinematicStrokeAtTime(cStraightEquiv, 0.5).speed;
    expect(cornerMidSpeed).toBeLessThan(straightMidSpeed * 0.65);
  });

  it("synthesizes 35-deg G-pen nib anisotropy, asymmetric taper vs closed-loop suppression, and Hsu-Lee bowtie clamping", () => {
    const horiz = compileKinematicStroke(
      makeStraightStroke("h", 0, 0, 140, 0, { widths: [4, 4] }),
    );
    const vertDown = compileKinematicStroke(
      makeStraightStroke("v", 0, 0, 0, 140, { widths: [4, 4] }),
    );
    const closed = compileKinematicStroke(
      makeStraightStroke("closed", 0, 0, 140, 0, {
        widths: [4, 4],
        isClosed: true,
      }),
    );

    const midH = Math.floor(horiz.ribbon.count / 2);
    const midV = Math.floor(vertDown.ribbon.count / 2);
    // Vertical downstroke should be ~20% fuller than horizontal hairline
    const ratio = vertDown.ribbon.halfWidth[midV] / horiz.ribbon.halfWidth[midH];
    expect(ratio).toBeGreaterThan(1.12);
    expect(ratio).toBeLessThan(1.32);

    // Open stroke tapers at entry (0.24) and sharper razor exit (0.08), while closed loop suppresses taper
    expect(horiz.ribbon.halfWidth[0]).toBeLessThan(horiz.ribbon.halfWidth[midH] * 0.5);
    expect(horiz.ribbon.halfWidth[horiz.ribbon.count - 1]).toBeLessThan(
      horiz.ribbon.halfWidth[0],
    );
    expect(closed.ribbon.halfWidth[0]).toBeGreaterThan(
      closed.ribbon.halfWidth[midH] * 0.75,
    );
    expect(closed.ribbon.halfWidth[closed.ribbon.count - 1]).toBeGreaterThan(
      closed.ribbon.halfWidth[midH] * 0.75,
    );

    // Hairpin curve inner offsets are clamped cleanly (finite, no bowtie blowup)
    const hairpin = compileKinematicStroke(makeHairpinCurveStroke("hairpin"));
    let clampedSampleFound = false;
    for (let i = 0; i < hairpin.ribbon.count; i++) {
      const distL = Math.hypot(
        hairpin.ribbon.leftX[i] - hairpin.ribbon.x[i],
        hairpin.ribbon.leftY[i] - hairpin.ribbon.y[i],
      );
      const distR = Math.hypot(
        hairpin.ribbon.rightX[i] - hairpin.ribbon.x[i],
        hairpin.ribbon.rightY[i] - hairpin.ribbon.y[i],
      );
      expect(Number.isFinite(distL)).toBe(true);
      expect(Number.isFinite(distR)).toBe(true);
      if (Math.min(distL, distR) < hairpin.ribbon.halfWidth[i] * 0.8) {
        clampedSampleFound = true;
      }
    }
    expect(clampedSampleFound).toBe(true);
  });

  it("compiles Fitts-Law air lifts with inter-object cluster breathing and asymmetric C1 hover arcs peaking at q = 0.40", () => {
    const s1 = makeStraightStroke("s1", 10, 10, 60, 10, { clusterId: 1 });
    const s2Same = makeStraightStroke("s2", 120, 10, 170, 10, { clusterId: 1 });
    const s2Diff = makeStraightStroke("s2b", 120, 10, 170, 10, { clusterId: 2 });

    const schedSame = compileInkSchedule([s1, s2Same]);
    const schedDiff = compileInkSchedule([s1, s2Diff]);

    // Inter-object breath bonus adds exactly +14 when clusterId changes
    expect(schedDiff.slots[1].isClusterTransition).toBe(true);
    expect(schedSame.slots[1].isClusterTransition).toBe(false);
    expect(schedDiff.slots[1].liftWeight - schedSame.slots[1].liftWeight).toBeCloseTo(
      14,
      5,
    );

    // Ballistic lift elevation peaks at q = 0.40 and bows upward
    const at0 = evaluateBallisticLift({ x: 0, y: 100 }, { x: 200, y: 100 }, 0, Math.PI / 2, 0);
    const at40 = evaluateBallisticLift({ x: 0, y: 100 }, { x: 200, y: 100 }, 0, Math.PI / 2, 0.4);
    const at60 = evaluateBallisticLift({ x: 0, y: 100 }, { x: 200, y: 100 }, 0, Math.PI / 2, 0.6);
    const at1 = evaluateBallisticLift({ x: 0, y: 100 }, { x: 200, y: 100 }, 0, Math.PI / 2, 1);

    expect(at0.liftHeight).toBe(0);
    expect(at1.liftHeight).toBe(0);
    expect(at40.liftHeight).toBeCloseTo(1, 2);
    expect(at40.liftHeight).toBeGreaterThan(at60.liftHeight);
    expect(at40.point.y).toBeLessThan(100); // upward bow in screen coords

    // Evaluating mid-lift reports phase === "lifting" and liftHeight > 0
    const midLiftProgress =
      (schedDiff.slots[1].startWeight + schedDiff.slots[1].liftWeight * 0.4) /
      schedDiff.totalWeight;
    const evalLift = evaluateInkScheduleAt(schedDiff, midLiftProgress);
    expect(evalLift.phase).toBe("lifting");
    expect(evalLift.completedCount).toBe(1);
    expect(evalLift.liftHeight).toBeGreaterThan(0.2);
  });

  it("casts a fixed world-space top-left shadow independent of stroke angle and elevates the lifted cursor body", () => {
    function captureCursorTransforms(tangentAngle: number, liftHeight: number) {
      const translates: Array<{ x: number; y: number }> = [];
      const scales: number[] = [];
      const mockCtx = {
        globalAlpha: 1,
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineCap: "round",
        lineJoin: "round",
        save: () => {},
        restore: () => {},
        translate: (x: number, y: number) => {
          translates.push({ x, y });
        },
        rotate: () => {},
        scale: (sx: number) => {
          scales.push(sx);
        },
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        bezierCurveTo: () => {},
        arc: () => {},
        fill: () => {},
        stroke: () => {},
        fillRect: () => {},
        strokeRect: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
      } as unknown as Canvas2DLike;

      drawPlaybackCursor(mockCtx, 100, 100, tangentAngle, "pen", "#18181b", 1, 1, liftHeight);
      return { translates, scales };
    }

    const angle0 = captureCursorTransforms(0, 0.5);
    const anglePi = captureCursorTransforms(Math.PI, 0.5);

    // Shadow world-space translations (layer 1 & layer 2) must be identical regardless of tangentAngle!
    expect(angle0.translates[0]).toEqual(anglePi.translates[0]);
    expect(angle0.translates[1]).toEqual(anglePi.translates[1]);
    // Inner shadow offset = (3 + 10*0.5, 4.5 + 13*0.5) = (8, 11) -> (108, 111)
    expect(angle0.translates[1].x).toBeCloseTo(108, 4);
    expect(angle0.translates[1].y).toBeCloseTo(111, 4);
    // Lifted pen body translated upward by -9 * 0.5 = -4.5 -> (100, 95.5) with scale 1 + 0.14 * 0.5 = 1.07
    expect(angle0.translates[2].x).toBeCloseTo(100, 4);
    expect(angle0.translates[2].y).toBeCloseTo(95.5, 4);
    expect(angle0.scales[2]).toBeCloseTo(1.07, 4);
  });

  it("paces curved panels longer via effectiveLength and performs incremental drySurface ink + mask-aware local ink handoff", () => {
    const bounds: Rect2D = { x: 20, y: 20, width: 300, height: 200 };
    const page: ComicPage = {
      id: "pg",
      title: "Kinematics",
      backgroundColor: "#ffffff",
      margin: 20,
      gutter: 20,
      frameTree: { kind: "leaf", id: "leaf-1", panelId: "p1" },
      panels: {
        p1: { id: "p1", imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 } },
      },
      bubbles: [],
      stickers: [],
      inkStrokes: [],
    };
    const doc: FumettoDocument = {
      version: 1,
      id: "doc-k",
      title: "Kinematics",
      locale: "en",
      format: "classroom-16x9",
      themeId: "classroom-clean",
      readingDirection: "ltr",
      styleOptions: {
        coloringMode: false,
        wordlessMode: true,
        worksheetBlankBubbles: false,
        borderStyle: "clean",
        borderWidth: 2,
        borderColor: "#18181b",
        roughSeed: 1,
        defaultFontFamily: "Comic Relief",
        defaultFontSize: 16,
      },
      characters: [],
      pages: [page],
    };

    const makePlan = (inkStrokes: TracedStroke[]): PanelPlaybackPlan => ({
      panelId: "p1",
      readingOrder: 0,
      bounds,
      polygon: [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
        { x: bounds.x, y: bounds.y + bounds.height },
      ],
      inkStrokes,
      colorStrokes: [
        {
          id: "c0",
          panelId: "p1",
          color: "#93c5fd",
          points: [
            { x: 40, y: 60 },
            { x: 280, y: 60 },
          ],
          brushWidth: 40,
          opacity: 0.7,
          regionArea: 12000,
          pass: 0,
          brushKind: "hake_broad",
          regionGroupId: 0,
          tempoScale: 0.85,
        },
        {
          id: "c1",
          panelId: "p1",
          color: "#fca5a5",
          points: [
            { x: 140, y: 120 },
            { x: 180, y: 140 },
          ],
          brushWidth: 22,
          opacity: 0.9,
          regionArea: 4000,
          pass: 2,
          brushKind: "sable_focal",
          regionGroupId: 1,
          tempoScale: 1.3,
        },
      ],
      bubbleIds: [],
      inkDurationMs: 0,
      colorDurationMs: 800,
      dialogueDurationMs: 0,
    });

    // Compare effective-length timeline pacing for straight vs highly curved strokes of same raw totalLength
    const straightStrokes = Array.from({ length: 6 }, (_, i) =>
      makeStraightStroke(`st-${i}`, 30, 40 + i * 20, 150, 40 + i * 20),
    );
    const curvedStrokes = Array.from({ length: 6 }, (_, i) =>
      makeHairpinCurveStroke(`cv-${i}`),
    );
    const tStraight = buildPlaybackTimeline(page, doc, [makePlan(straightStrokes)]);
    const tCurved = buildPlaybackTimeline(page, doc, [makePlan(curvedStrokes)]);
    expect(tCurved.panels[0].inkDurationMs).toBeGreaterThan(
      tStraight.panels[0].inkDurationMs,
    );

    // Verify incremental drySurface + mask-aware destination-out ink handoff + half-res wet-edge multiply
    const origOffscreenCanvas = (globalThis as Record<string, unknown>).OffscreenCanvas;
    const origCreateImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;

    interface SurfaceRec {
      width: number;
      height: number;
      initialWidth: number;
      initialHeight: number;
      destOutCount: number;
      multiplyCount: number;
      clearCount: number;
    }
    const recs: SurfaceRec[] = [];
    const mainMultiplyCount = { value: 0 };

    function makeMockCtx(rec?: SurfaceRec) {
      let compOp = "source-over";
      return {
        canvas: { width: 1280, height: 720 },
        fillStyle: "#fff",
        strokeStyle: "#000",
        lineWidth: 1,
        lineCap: "round",
        lineJoin: "round",
        globalAlpha: 1,
        filter: "none",
        get globalCompositeOperation() {
          return compOp;
        },
        set globalCompositeOperation(v: string) {
          compOp = v;
          if (v === "destination-out" && rec) rec.destOutCount++;
          if (v === "multiply") {
            if (rec) rec.multiplyCount++;
            else mainMultiplyCount.value++;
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
          if (rec) rec.clearCount++;
        },
        fillRect: () => {},
        strokeRect: () => {},
        drawImage: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
      };
    }

    class MockOC {
      private _w: number;
      private _h: number;
      readonly rec: SurfaceRec;
      readonly ctx: ReturnType<typeof makeMockCtx>;
      constructor(w: number, h: number) {
        this._w = w;
        this._h = h;
        this.rec = {
          width: w,
          height: h,
          initialWidth: w,
          initialHeight: h,
          destOutCount: 0,
          multiplyCount: 0,
          clearCount: 0,
        };
        this.ctx = makeMockCtx(this.rec);
        recs.push(this.rec);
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
      (globalThis as Record<string, unknown>).OffscreenCanvas = MockOC;
      (globalThis as Record<string, unknown>).createImageBitmap = undefined;

      const fakeImg = {
        width: 300,
        height: 200,
        naturalWidth: 300,
        naturalHeight: 200,
      } as unknown as HTMLImageElement;

      const renderer = new PlaybackRenderer({
        doc,
        page,
        timeline: tCurved,
        panelImages: new Map([["p1", fakeImg]]),
      });

      const inkBeat = tCurved.beats.find((b) => b.kind === "panel_ink")!;
      const colorBeat = tCurved.beats.find((b) => b.kind === "panel_color")!;
      const mainCtx = makeMockCtx() as unknown as CanvasRenderingContext2D;

      // Forward ink rendering builds drySurface once and advances without clearing
      renderer.renderAt(mainCtx, inkBeat.startMs + (inkBeat.endMs - inkBeat.startMs) * 0.45);
      const dryRec = recs.find(
        (r) => r.initialWidth === 300 && r.initialHeight === 200,
      )!;
      expect(dryRec).toBeDefined();
      const dryClearsAfterFirst = dryRec.clearCount;
      renderer.renderAt(mainCtx, inkBeat.startMs + (inkBeat.endMs - inkBeat.startMs) * 0.75);
      expect(dryRec.clearCount).toBe(dryClearsAfterFirst);
      // Backward ink scrub clears drySurface
      renderer.renderAt(mainCtx, inkBeat.startMs + (inkBeat.endMs - inkBeat.startMs) * 0.15);
      expect(dryRec.clearCount).toBe(dryClearsAfterFirst + 1);

      // Mid-color frame triggers both half-res wet-edge pooling (150x100) and mask-aware destination-out ink handoff
      renderer.renderAt(mainCtx, colorBeat.startMs + (colorBeat.endMs - colorBeat.startMs) * 0.4);
      const wetEdgeRec = recs.find(
        (r) => r.initialWidth === 150 && r.initialHeight === 100,
      );
      expect(wetEdgeRec).toBeDefined();
      expect(wetEdgeRec!.destOutCount).toBeGreaterThan(0);
      expect(mainMultiplyCount.value).toBeGreaterThan(0);

      const inkScratchRec = recs.find(
        (r) => r.initialWidth === 300 && r.initialHeight === 200 && r.destOutCount > 0,
      );
      expect(inkScratchRec).toBeDefined();

      // Dispose releases every offscreen surface cleanly
      renderer.dispose();
      expect(dryRec.width).toBe(0);
      expect(wetEdgeRec!.width).toBe(0);
      expect(inkScratchRec!.width).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).OffscreenCanvas = origOffscreenCanvas;
      (globalThis as Record<string, unknown>).createImageBitmap = origCreateImageBitmap;
    }
  });
});
