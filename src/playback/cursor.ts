export type PlaybackCursorTool = "pen" | "brush";

export type Canvas2DLike =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Shortest-arc angular smoothing helper so the fountain pen nib or watercolor brush
 * rotates fluidly along stroke tangents without 360-degree snaps.
 */
export function smoothCursorAngle(
  prevAngle: number | null,
  targetAngle: number,
  smoothing = 0.28,
): number {
  if (!Number.isFinite(targetAngle)) {
    return prevAngle ?? -Math.PI * 0.25;
  }
  if (prevAngle === null || !Number.isFinite(prevAngle)) {
    return normalizeAngle(targetAngle);
  }
  const factor = clamp(smoothing, 0.01, 1);
  const delta = normalizeAngle(targetAngle - prevAngle);
  return normalizeAngle(prevAngle + delta * factor);
}

/**
 * Draws a crisp Ink fountain-pen nib rotated smoothly along the stroke tangent
 * during `panel_ink`, or a tinted watercolor brush tip during `panel_color`.
 *
 * The active contact tip touches `(x, y)` directly and the tool trails smoothly
 * behind the motion vector so it never obscures the freshly drawn line.
 */
export function drawPlaybackCursor(
  ctx: Canvas2DLike,
  x: number,
  y: number,
  tangentAngle: number,
  tool: PlaybackCursorTool,
  color: string,
  alpha: number,
  scale = 1,
  liftHeight = 0,
): void {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(tangentAngle) ||
    !Number.isFinite(alpha) ||
    alpha <= 0.005
  ) {
    return;
  }

  const safeAlpha = clamp(alpha, 0, 1);
  const safeScale = clamp(scale, 0.4, 3);
  const safeColor = color && color.trim().length > 0 ? color : "#18181b";
  const z = clamp(liftHeight, 0, 1);

  // Align tool tip at local (0, 0) with barrel trailing smoothly behind the stroke tangent.
  const trailingAngle = tangentAngle + Math.PI;

  // Keep cursor crisp during lifts instead of ghosting dimly
  const liftOpacity = 0.9 + 0.1 * (1 - z);

  // Fixed world-space top-left light offset (never rotates with stroke tangent!)
  const shadowOffsetX = (3 + 10 * z) * safeScale;
  const shadowOffsetY = (4.5 + 13 * z) * safeScale;

  ctx.save();
  ctx.globalAlpha *= safeAlpha * liftOpacity;

  // 1. Two-layer zero-shadowBlur soft penumbra cast onto the paper plane
  const outerAlpha = (tool === "pen" ? 0.055 : 0.048) * (1 - 0.45 * z);
  const innerAlpha = (tool === "pen" ? 0.13 : 0.115) * (1 - 0.42 * z);

  ctx.save();
  ctx.translate(x + shadowOffsetX * 1.18, y + shadowOffsetY * 1.18);
  ctx.rotate(trailingAngle);
  const outerShadowScale = safeScale * (1.07 + 0.14 * z);
  ctx.scale(outerShadowScale, outerShadowScale);
  ctx.fillStyle = `rgba(24, 24, 27, ${outerAlpha.toFixed(4)})`;
  if (tool === "pen") {
    traceFountainPenShadowPath(ctx);
  } else {
    traceWatercolorBrushShadowPath(ctx);
  }
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(x + shadowOffsetX, y + shadowOffsetY);
  ctx.rotate(trailingAngle);
  const innerShadowScale = safeScale * (1 + 0.04 * z);
  ctx.scale(innerShadowScale, innerShadowScale);
  ctx.fillStyle = `rgba(24, 24, 27, ${innerAlpha.toFixed(4)})`;
  if (tool === "pen") {
    traceFountainPenShadowPath(ctx);
  } else {
    traceWatercolorBrushShadowPath(ctx);
  }
  ctx.fill();
  ctx.restore();

  // 2. Lifted tool body elevated in 2.5D perspective above paper plane
  const bodyScale = safeScale * (1 + 0.14 * z);
  ctx.save();
  ctx.translate(x, y - 9 * z * safeScale);
  ctx.rotate(trailingAngle);
  ctx.scale(bodyScale, bodyScale);

  if (tool === "pen") {
    drawFountainPenNib(ctx, safeColor);
  } else {
    drawWatercolorBrushTip(ctx, safeColor);
  }

  ctx.restore();
  ctx.restore();
}

function traceFountainPenShadowPath(ctx: Canvas2DLike): void {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(10, -5.5, 22, -4.5);
  ctx.lineTo(44, -5.5);
  ctx.lineTo(44, 5.5);
  ctx.lineTo(22, 4.5);
  ctx.quadraticCurveTo(10, 5.5, 0, 0);
  ctx.closePath();
}

function traceWatercolorBrushShadowPath(ctx: Canvas2DLike): void {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(8, -6.8, 19, -5.2);
  ctx.lineTo(48, -5.5);
  ctx.lineTo(48, 5.5);
  ctx.lineTo(19, 5.2);
  ctx.quadraticCurveTo(8, 6.8, 0, 0);
  ctx.closePath();
}

function drawFountainPenNib(ctx: Canvas2DLike, inkColor: string): void {
  // Tapered Ink barrel behind the collar
  ctx.beginPath();
  ctx.moveTo(24, -4.8);
  ctx.lineTo(46, -6.2);
  ctx.quadraticCurveTo(49, 0, 46, 6.2);
  ctx.lineTo(24, 4.8);
  ctx.closePath();
  ctx.fillStyle = "#18181b";
  ctx.fill();
  ctx.strokeStyle = "#09090b";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Crisp subtle specular highlight along the Ink barrel
  ctx.beginPath();
  ctx.moveTo(27, -2.5);
  ctx.lineTo(44, -3.5);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
  ctx.lineWidth = 1.2;
  ctx.lineCap = "round";
  ctx.stroke();

  // Metallic silver collar ring separating barrel and nib
  ctx.fillStyle = "#e4e4e7";
  ctx.fillRect(21.5, -5.1, 3.2, 10.2);
  ctx.strokeStyle = "#18181b";
  ctx.lineWidth = 0.9;
  ctx.strokeRect(21.5, -5.1, 3.2, 10.2);

  // Classic metallic fountain-pen diamond nib tapering to razor tip at (0, 0)
  const nibGrad = ctx.createLinearGradient(0, -6, 22, 6);
  nibGrad.addColorStop(0, "#ffffff");
  nibGrad.addColorStop(0.45, "#f4f4f5");
  nibGrad.addColorStop(1, "#d4d4d8");

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(7.5, -2.1, 13.5, -6.4);
  ctx.lineTo(21.5, -4.6);
  ctx.lineTo(21.5, 4.6);
  ctx.lineTo(13.5, 6.4);
  ctx.quadraticCurveTo(7.5, 2.1, 0, 0);
  ctx.closePath();
  ctx.fillStyle = nibGrad;
  ctx.fill();
  ctx.strokeStyle = "#18181b";
  ctx.lineWidth = 1.3;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Center ink slit from breather hole to tip
  ctx.beginPath();
  ctx.moveTo(0.8, 0);
  ctx.lineTo(12.2, 0);
  ctx.strokeStyle = "#18181b";
  ctx.lineWidth = 1;
  ctx.lineCap = "round";
  ctx.stroke();

  // Breather hole
  ctx.beginPath();
  ctx.arc(12.6, 0, 1.55, 0, Math.PI * 2);
  ctx.fillStyle = "#18181b";
  ctx.fill();

  // Tiny fresh ink bead right at the nib point tinted with the active ink color
  ctx.beginPath();
  ctx.arc(0.5, 0, 1.35, 0, Math.PI * 2);
  ctx.fillStyle = inkColor;
  ctx.fill();
}

function drawWatercolorBrushTip(ctx: Canvas2DLike, washColor: string): void {
  // Tapered Ink wooden handle
  ctx.beginPath();
  ctx.moveTo(28, -4.8);
  ctx.lineTo(50, -3.4);
  ctx.quadraticCurveTo(53, 0, 50, 3.4);
  ctx.lineTo(28, 4.8);
  ctx.closePath();
  ctx.fillStyle = "#27272a";
  ctx.fill();
  ctx.strokeStyle = "#18181b";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Subtle handle sheen
  ctx.beginPath();
  ctx.moveTo(30, -2.1);
  ctx.lineTo(48, -1.5);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  ctx.stroke();

  // Brushed metallic ferrule
  const ferruleGrad = ctx.createLinearGradient(18, -5.5, 18, 5.5);
  ferruleGrad.addColorStop(0, "#f4f4f5");
  ferruleGrad.addColorStop(0.5, "#d4d4d8");
  ferruleGrad.addColorStop(1, "#a1a1aa");

  ctx.beginPath();
  ctx.moveTo(18.5, -5.2);
  ctx.lineTo(28, -4.8);
  ctx.lineTo(28, 4.8);
  ctx.lineTo(18.5, 5.2);
  ctx.closePath();
  ctx.fillStyle = ferruleGrad;
  ctx.fill();
  ctx.strokeStyle = "#18181b";
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Ferrule crimp lines
  ctx.beginPath();
  ctx.moveTo(21.5, -5);
  ctx.lineTo(21.5, 5);
  ctx.moveTo(25, -4.9);
  ctx.lineTo(25, 4.9);
  ctx.strokeStyle = "rgba(24, 24, 27, 0.35)";
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Teardrop watercolor bristle tuft loaded with the active region tint
  const bristleGrad = ctx.createLinearGradient(0, 0, 19, 0);
  bristleGrad.addColorStop(0, washColor);
  bristleGrad.addColorStop(0.65, washColor);
  bristleGrad.addColorStop(1, "#f4f4f5");

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(4.5, -5.8, 12.5, -6.8, 18.5, -5.0);
  ctx.lineTo(18.5, 5.0);
  ctx.bezierCurveTo(12.5, 6.8, 4.5, 5.8, 0, 0);
  ctx.closePath();
  ctx.fillStyle = bristleGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(24, 24, 27, 0.65)";
  ctx.lineWidth = 1.1;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Soft pigment shimmer along the wet belly of the bristles
  ctx.beginPath();
  ctx.moveTo(3.5, -1.6);
  ctx.quadraticCurveTo(10.5, -3.5, 16, -2.5);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  ctx.stroke();
}
