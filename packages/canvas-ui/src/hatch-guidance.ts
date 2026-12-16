import { palette, type CanvasUI } from "./toolkit";

export interface HatchCue {
  x: number;
  y: number;
  dx: number;
  dy: number;
  status: string;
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

/** Passive navigation cue, never a boarding action or grant. */
export function drawHatchGuidance(ui: CanvasUI, rows: readonly HatchCue[]) {
  const c = ui.ctx;
  const occupied: { x: number; y: number }[] = [];
  for (const row of rows) {
    const layout = hatchLayout(row, ui.scale, ui.width, ui.height);
    if (!layout) continue;
    const { x, y, dx, dy, gap } = layout;
    const colour =
      row.status === "Locked" || row.status === "Blocked"
        ? palette.red
        : row.status.startsWith("Open")
          ? palette.green
          : palette.gold;
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(dy, dx));
    c.fillStyle = colour;
    c.strokeStyle = palette.well;
    c.lineWidth = 2.5;
    c.lineJoin = "round";
    c.shadowColor = colour;
    c.shadowBlur = 5;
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
    const label = row.status === "Closed · Unlocked" ? "Unlocked" : row.status;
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
    ui.panel({ x: left, y: top, w, h: 24 });
    ui.text(label, left + 10, top + 4, 14, colour, w - 16);
  }
}
