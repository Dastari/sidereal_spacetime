import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawIcon, type KitIcon } from "./icon";
import { alpha, drawText } from "./text";

/** Signal instrument. The caller supplies the actual phase and step. No local clock. */
export function drawCircuit(
  ui: CanvasUI,
  r: Rect,
  signal: {
    icon: KitIcon;
    tone: string;
    phase?: string;
    step?: number;
    total?: number;
  },
) {
  const c = ui.ctx,
    cx = Math.round(r.x + r.w / 2),
    cy = Math.round(r.y + r.h / 2);
  const radius = Math.min(r.h * 0.405, r.w * 0.29),
    tau = Math.PI * 2;
  if (radius < 10) return;
  const ink = signal.tone,
    trace = palette.blue;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  c.translate(cx, cy);
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, radius * 2.3);
  glow.addColorStop(0, alpha(ink, 0.18));
  glow.addColorStop(0.53, alpha(trace, 0.071));
  glow.addColorStop(1, alpha(trace, 0));
  c.fillStyle = glow;
  c.fillRect(-r.w / 2, -r.h / 2, r.w, r.h);
  c.fillStyle = alpha(trace, 0.19);
  for (let x = 0; x < r.w / 2; x += 14)
    for (let y = -Math.floor(r.h / 28) * 14; y < r.h / 2; y += 14) {
      if (Math.hypot(x, y) < radius * 1.12) continue;
      c.fillRect(x, y, 1.25, 1.25);
      if (x) c.fillRect(-x, y, 1.25, 1.25);
    }
  const ring = (
    radius: number,
    start: number,
    end: number,
    width: number,
    color: string,
  ) => {
    c.beginPath();
    c.arc(0, 0, radius, start, end);
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  };
  // Taper the traces toward the edge of the instrument.
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    const wire = c.createLinearGradient(radius, 0, r.w / 2, 0);
    wire.addColorStop(0, alpha(trace, 0.68));
    wire.addColorStop(1, alpha(trace, 0));
    for (let i = -3; i <= 3; i++) {
      const y = i * radius * 0.17,
        start = Math.sqrt((radius * 1.13) ** 2 - y ** 2),
        bend = radius * (1.76 - Math.abs(i) * 0.12),
        rise = i * radius * 0.14;
      c.beginPath();
      c.moveTo(start, y);
      c.lineTo(bend, y);
      c.lineTo(bend + Math.abs(rise), y + rise);
      c.lineTo(r.w / 2, y + rise);
      c.lineWidth = i ? 1 : 2;
      c.strokeStyle = wire;
      c.stroke();
      c.beginPath();
      c.arc(start, y, i ? 1.6 : 3, 0, tau);
      c.fillStyle = alpha(i ? trace : ink, 0.93);
      c.fill();
      if (Math.abs(i) === 1 || i === 0) {
        const x = bend + Math.abs(rise) + radius * (i === 0 ? 0.75 : 0.27);
        c.fillStyle = alpha(trace, 0.66);
        c.fillRect(x, y + rise - 1, 6, 2);
      }
    }
    c.restore();
  }
  ring(radius, 0, tau, 1, alpha(trace, 0.44));
  for (let i = 0; i < 64; i++) {
    const a = (i * tau) / 64;
    ring(
      radius * 0.91,
      a,
      a + 0.024,
      i % 4 ? 4 : 9,
      alpha(trace, i % 4 ? 0.45 : 0.9),
    );
  }
  const n = signal.total && signal.total <= 24 ? signal.total : 6;
  for (let i = 0; i < n; i++) {
    const a = (i * tau) / n - tau / 4;
    const color = signal.step
      ? i + 1 < signal.step
        ? palette.green
        : i + 1 === signal.step
          ? ink
          : alpha(trace, 0.2)
      : alpha(ink, i % 3 === 1 ? 0.42 : 0.93);
    ring(radius * 0.74, a + 0.043, a + tau / n - 0.043, 3.5, color);
  }
  ring(radius * 0.62, 0, tau, 1, alpha(ink, 0.33));
  if (signal.phase) {
    const size = Math.min(24, radius * 0.39);
    drawText(ui, signal.phase, 0, -size * 0.55, {
      align: "center",
      size,
      tracking: 1.2,
      color: ink,
    });
  } else {
    const size = radius * 0.74;
    drawIcon(
      ui,
      { x: -size / 2, y: -size / 2, w: size, h: size },
      signal.icon,
      { color: ink },
    );
  }
  c.restore();
}
