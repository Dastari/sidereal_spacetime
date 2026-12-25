import { uiTheme } from "@sidereal/ui/theme";
import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";

export interface HatchCue {
  x: number;
  y: number;
  dx: number;
  dy: number;
  status: string;
  /** Metres from the floating player. */
  distance?: number;
}
const shut = (row: HatchCue) =>
  row.status === "Locked" || row.status === "Blocked";

/** Which way to turn or fly when no hatch that opens is on the screen: from its
 * middle, in screen pixels, to the nearest one. */
export function hatchOffScreen(
  rows: readonly HatchCue[],
  scale: number,
  width: number,
  height: number,
) {
  let nearest: { dx: number; dy: number; distance: number } | undefined;
  for (const row of rows) {
    if (shut(row)) continue;
    const dx = row.x / scale - width / 2,
      dy = row.y / scale - height / 2;
    if (Math.abs(dx) <= width / 2 && Math.abs(dy) <= height / 2) return;
    const distance = row.distance ?? 0;
    if (distance > 0 && (!nearest || distance < nearest.distance))
      nearest = { dx, dy, distance };
  }
  return nearest;
}

/** CSS pixels from the live camera. Positive Y points down the HUD. */
export function hatchLayout(
  row: HatchCue,
  scale: number,
  width: number,
  height: number,
) {
  const length = Math.hypot(row.dx, row.dy);
  const x = row.x / scale,
    y = row.y / scale;
  if (
    !Number.isFinite(length + x + y) ||
    length < 1 ||
    x < 0 ||
    x > width ||
    y < 0 ||
    y > height
  )
    return;
  const dx = row.dx / length,
    dy = row.dy / length;
  const gap = Math.min(72, Math.max(24, (length / scale) * 0.85));
  return { x, y, dx, dy, gap };
}
export function hatchRevision(rows: readonly HatchCue[]) {
  return rows
    .map((r) => [r.x, r.y, r.dx, r.dy].map(Math.round).join(",") + r.status)
    .join("|");
}

/** One travelling highlight, from the outer chevron (2) to the hatch (-1). */
export function hatchHighlight(index: number, nowMs: number) {
  const distance = Math.abs((nowMs % 1200) - (210 + (2 - index) * 220));
  return distance < 210 ? 0.5 + 0.5 * Math.cos((Math.PI * distance) / 210) : 0;
}

/** Passive navigation cue, never a boarding action or grant. */
export function drawHatchGuidance(
  ui: CanvasUI,
  rows: readonly HatchCue[],
  reducedMotion = false,
) {
  const c = ui.ctx;
  const now = performance.now();
  let animating = false;
  const occupied: { x: number; y: number }[] = [];
  for (const row of rows) {
    const layout = hatchLayout(row, ui.scale, ui.width, ui.height);
    if (!layout) continue;
    const { x, y, dx, dy, gap } = layout;
    const colour = shut(row)
      ? uiTheme.colors.signalRed
      : row.status.startsWith("Open")
        ? uiTheme.colors.signalGreen
        : uiTheme.colors.signalYellow;
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(dy, dx));
    c.fillStyle = colour;
    c.strokeStyle = palette.well;
    c.lineWidth = 2.5;
    c.lineJoin = "round";
    c.shadowColor = colour;
    if (!reducedMotion) animating = true;
    c.shadowBlur = reducedMotion ? 5 : 4 + 8 * hatchHighlight(-1, now);
    c.beginPath();
    c.moveTo(-5, 0);
    c.lineTo(0, -5);
    c.lineTo(5, 0);
    c.lineTo(0, 5);
    c.closePath();
    c.stroke();
    c.fill();
    for (let i = 0; i < 3; i++) {
      const a = gap + 9 * i;
      if (!reducedMotion) {
        const pulse = hatchHighlight(i, now);
        c.globalAlpha = 0.42 + 0.58 * pulse;
        c.shadowBlur = 2 + 6 * pulse;
      }
      c.beginPath();
      c.moveTo(a, 0);
      c.lineTo(a + 7, -10);
      c.lineTo(a + 13, -10);
      c.lineTo(a + 6, 0);
      c.lineTo(a + 13, 10);
      c.lineTo(a + 7, 10);
      c.closePath();
      c.stroke();
      c.fill();
    }
    c.restore();
    const label = row.status === "Closed · Unlocked" ? "Closed" : row.status;
    const w = label.length > 10 ? 132 : 86;
    const left = Math.round(x + dx * (gap + 49) - w / 2 + (dx * w) / 2),
      top = Math.round(y + dy * (gap + 49) - 12);
    if (
      left < 2 ||
      left + w > ui.width - 2 ||
      top < 2 ||
      top + 24 > ui.height - 2 ||
      occupied.some(
        (p) => Math.abs(p.x - left) < 136 && Math.abs(p.y - top) < 26,
      )
    )
      continue;
    occupied.push({ x: left, y: top });
    drawPlate(ui, { x: left, y: top, w, h: 24 }, { accent: colour });
    drawText(ui, label, left + 10, top + 4, {
      size: 14,
      color: colour,
      width: w - 16,
    });
  }
  // Use the normal HUD cadence, without forcing projection changes every frame.
  if (animating) ui.invalidateMarks();
}
