import { uiTheme } from "@sidereal/ui/theme";
import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawSurface } from "./card";
import { drawIcon } from "./icon";
import { alpha, chamfer, drawText } from "./text";

/** Corner brackets and faint edges around something in a 3D view. */
export function drawHoloFrame(ui: CanvasUI, r: Rect, opacity = 1) {
  if (opacity <= 0.01 || r.w < 8 || r.h < 8) return;
  const c = ui.ctx;
  const cut = Math.min(16, r.w * 0.06);
  const run = Math.min(cut + r.w * 0.13, r.w / 2, r.h / 2);
  c.save();
  c.globalAlpha *= Math.min(1, opacity);
  chamfer(ui, r, cut, 0);
  c.strokeStyle = alpha(palette.blue, 0.55);
  c.lineWidth = 1.2;
  c.stroke();
  c.beginPath();
  for (const sx of [1, -1])
    for (const sy of [1, -1]) {
      const x = sx > 0 ? r.x : r.x + r.w,
        y = sy > 0 ? r.y : r.y + r.h;
      c.moveTo(x, y + sy * run);
      c.lineTo(x, y + sy * cut);
      c.lineTo(x + sx * cut, y);
      c.lineTo(x + sx * run, y);
    }
  c.strokeStyle = palette.blue;
  c.lineWidth = Math.max(2.5, Math.min(6, r.w * 0.016));
  c.shadowColor = palette.blue;
  c.shadowBlur = uiTheme.glow.active;
  c.stroke();
  c.restore();
}

export interface NamePlateProps {
  readonly name: string;
  readonly detail?: string;
  /** 1 for the main subject, 0 for the ones beside it. */
  readonly emphasis?: number;
  readonly opacity?: number;
}
/** Name and detail on the front of a platform. */
export function drawNamePlate(ui: CanvasUI, r: Rect, props: NamePlateProps) {
  const { name, detail, emphasis = 0, opacity = 1 } = props;
  if (opacity <= 0.01 || r.w < 24) return;
  const c = ui.ctx;
  c.save();
  c.globalAlpha *= Math.min(1, opacity);
  chamfer(ui, r, 8, 0.5);
  c.fillStyle = alpha(uiTheme.surface.inset, 0.88);
  c.fill();
  c.strokeStyle = alpha(palette.blue, 0.3 + emphasis * 0.5);
  c.lineWidth = 1 + emphasis * 0.5;
  c.stroke();
  const size = Math.max(11, Math.min(r.h * 0.42, 24));
  const sub = Math.max(10, size * 0.72);
  const top = r.y + (r.h - size - (detail ? sub + 3 : 0)) / 2;
  const middle = r.x + r.w / 2;
  drawText(ui, name, middle, top, {
    name: true,
    size,
    align: "center",
    width: r.w - 12,
  });
  if (detail)
    drawText(ui, detail.toUpperCase(), middle, top + size + 3, {
      size: sub,
      color: alpha(palette.blue, emphasis > 0.5 ? 1 : 0.85),
      tracking: sub * 0.05,
      align: "center",
      width: r.w - 12,
    });
  c.restore();
}

/** A picture in a small well, with a figure where there is none. */
export function drawPortrait(
  ui: CanvasUI,
  r: Rect,
  source?: GlassMediaSource,
  options: { readonly disabled?: boolean; readonly pending?: boolean } = {},
) {
  if (r.w <= 0 || r.h <= 0) return;
  const c = ui.ctx;
  const cut = Math.min(8, r.w * 0.12);
  drawSurface(ui, r, { kind: "inset", cut });
  c.save();
  chamfer(ui, r, cut, 1);
  c.clip();
  const glow = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  glow.addColorStop(0, alpha(palette.blue, 0));
  glow.addColorStop(1, alpha(palette.blue, 0.2));
  c.fillStyle = glow;
  c.fillRect(r.x, r.y, r.w, r.h);
  const mark = Math.min(32, Math.min(r.w, r.h) * 0.6);
  const middle = {
    x: r.x + (r.w - mark) / 2,
    y: r.y + (r.h - mark) / 2,
    w: mark,
    h: mark,
  };
  if (options.pending) ui.spinner(middle);
  else if (source) drawGlassMedia(ui, r, source, options);
  else drawIcon(ui, middle, "user", { color: uiTheme.colors.textMuted });
  c.restore();
}
