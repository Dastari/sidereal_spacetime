import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { alpha, chamfer, drawText } from "./text";

/** 0 to 1 and back over a pulse, or a steady middle with reduced motion.
 * Repaints ten times a second rather than on every frame. */
export function pulse(ui: CanvasUI, period: number = uiTheme.motion.pulse) {
  if (ui.reducedMotion?.()) return 0.5;
  ui.wake(100);
  return 0.5 - Math.cos((performance.now() / period) * Math.PI * 2) / 2;
}

export type SkeletonPart =
  | { readonly kind: "line"; readonly width?: number; readonly height?: number }
  | { readonly kind: "block"; readonly height: number }
  | { readonly kind: "row" };
/** Placeholders with the shape of what is loading. Returns the height used. */
export function drawSkeleton(
  ui: CanvasUI,
  r: Rect,
  parts: readonly SkeletonPart[],
) {
  const c = ui.ctx;
  c.save();
  c.fillStyle = alpha(palette.line, 0.16 + 0.16 * pulse(ui));
  let y = r.y;
  const bar = (box: Rect, cut: number) => {
    chamfer(ui, box, cut, 0);
    c.fill();
  };
  for (const part of parts) {
    if (part.kind === "line") {
      const h = part.height ?? 12;
      bar({ x: r.x, y, w: r.w * (part.width ?? 1), h }, 3);
      y += h + 10;
    } else if (part.kind === "block") {
      bar({ x: r.x, y, w: r.w, h: part.height }, 8);
      y += part.height + 10;
    } else {
      bar({ x: r.x, y, w: 40, h: 40 }, 6);
      bar({ x: r.x + 52, y: y + 4, w: Math.max(0, r.w - 52) * 0.6, h: 13 }, 3);
      bar(
        { x: r.x + 52, y: y + 25, w: Math.max(0, r.w - 52) * 0.36, h: 10 },
        3,
      );
      y += 50;
    }
  }
  c.restore();
  return y - r.y;
}

/** Work in progress with no known length. */
export function drawLoading(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly label?: string;
    readonly kind?: "spinner" | "dots" | "bar" | "orbit";
    readonly color?: string;
  } = {},
) {
  const c = ui.ctx;
  const color = options.color ?? palette.blue;
  const kind = options.kind ?? "spinner";
  const still = ui.reducedMotion?.() ?? false;
  const t = still ? 0 : performance.now();
  const label = (y: number) =>
    options.label &&
    drawText(ui, options.label, r.x + r.w / 2, y, {
      size: 14,
      color: palette.muted,
      align: "center",
      width: r.w,
    });
  const cx = r.x + r.w / 2;
  const mid = r.y + (r.h - (options.label ? 24 : 0)) / 2;
  if (kind === "spinner") {
    const s = Math.min(34, r.h - (options.label ? 24 : 0), r.w);
    ui.spinner({ x: cx - s / 2, y: mid - s / 2, w: s, h: s }, color);
    label(mid + s / 2 + 8);
    return;
  }
  c.save();
  if (kind === "dots") {
    const step = uiTheme.motion.slow;
    const lead = Math.floor(t / step) % 3;
    for (let i = 0; i < 3; i++) {
      c.fillStyle = alpha(color, still ? 0.7 : i === lead ? 1 : 0.3);
      chamfer(ui, { x: cx - 19 + i * 14, y: mid - 5, w: 10, h: 10 }, 3, 0);
      c.fill();
    }
    if (!still) ui.wake(step);
    label(mid + 14);
  } else if (kind === "bar") {
    const w = Math.min(r.w, 260),
      x = cx - w / 2,
      span = w * 0.32;
    c.fillStyle = uiTheme.surface.inset;
    c.fillRect(x, mid - 3, w, 6);
    c.strokeStyle = alpha(palette.line, 0.6);
    c.strokeRect(x + 0.5, mid - 2.5, w - 1, 5);
    c.beginPath();
    c.rect(x + 1, mid - 2, w - 2, 4);
    c.clip();
    const at = still ? 0.5 : (t % 1500) / 1500;
    const left = x - span + at * (w + span);
    const fill = c.createLinearGradient(left, 0, left + span, 0);
    fill.addColorStop(0, alpha(color, 0));
    fill.addColorStop(0.5, color);
    fill.addColorStop(1, alpha(color, 0));
    c.fillStyle = fill;
    c.fillRect(left, mid - 2, span, 4);
    if (!still) ui.invalidate();
    c.restore();
    label(mid + 12);
    return;
  } else {
    const radius = Math.min(20, (r.h - (options.label ? 28 : 4)) / 2);
    c.strokeStyle = alpha(palette.line, 0.7);
    c.lineWidth = 1;
    c.beginPath();
    c.arc(cx, mid, radius, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = palette.text;
    c.beginPath();
    c.arc(cx, mid, radius * 0.28, 0, Math.PI * 2);
    c.fill();
    const angle = (t / 1400) * Math.PI * 2 - Math.PI / 2;
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(cx, mid, radius, angle - 1.1, angle);
    c.stroke();
    c.fillStyle = color;
    c.beginPath();
    c.arc(
      cx + Math.cos(angle) * radius,
      mid + Math.sin(angle) * radius,
      3.5,
      0,
      Math.PI * 2,
    );
    c.fill();
    if (!still) ui.invalidate();
    label(mid + radius + 10);
  }
  c.restore();
}
