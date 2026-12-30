import { framed } from "../../later-builds";
import { uiTheme } from "@sidereal/ui/theme";
import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawSurface } from "./card";
import { drawIcon } from "./icon";
import { alpha, chamfer, drawText, nameText, textWidth } from "./text";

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

/** The roster must distinguish names even when their last letter differs.
 * Use the normal label until it would be cut, then balance two lines. */
export function drawCrewName(
  ui: CanvasUI,
  name: string,
  r: Rect,
  size: number,
  align: "center" | "left",
  color?: string,
) {
  const value = nameText(name);
  const x = r.x + (align === "center" ? r.w / 2 : 0);
  const least = Math.min(size, Math.max(11, Math.round(size * 0.75)));
  if (textWidth(ui, value, least) <= r.w) {
    drawText(ui, value, x, r.y + (r.h - size) / 2, {
      size,
      least,
      align,
      color,
      width: r.w,
    });
    return false;
  }
  const letters = Array.from(value);
  const middle = Math.ceil(letters.length / 2);
  let split = middle;
  for (let d = 0; d < middle / 3; d++) {
    if (letters[middle + d] === " ") {
      split = middle + d;
      break;
    }
    if (letters[middle - d] === " ") {
      split = middle - d;
      break;
    }
  }
  const lines = [
    letters.slice(0, split).join("").trimEnd(),
    letters.slice(split).join("").trimStart(),
  ];
  const line = Math.min(size, Math.floor(r.h / 2));
  const widest = Math.max(...lines.map((t) => textWidth(ui, t, line)));
  const c = ui.ctx;
  c.save();
  c.translate(x, r.y + r.h / 2 - line);
  c.scale(Math.min(1, r.w / Math.max(1, widest)), 1);
  lines.forEach((t, i) =>
    drawText(ui, t, 0, i * line, { size: line, align, color }),
  );
  c.restore();
  return true;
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
  if (framed()) {
    c.strokeStyle = alpha(palette.blue, 0.3 + emphasis * 0.5);
    c.lineWidth = 1 + emphasis * 0.5;
    c.stroke();
  }
  const size = Math.max(11, Math.min(r.h * 0.42, 24));
  const sub = Math.max(10, size * 0.72);
  const top = r.y + (r.h - size - (detail ? sub + 3 : 0)) / 2;
  const middle = r.x + r.w / 2;
  const label = {
    x: r.x + 6,
    y: r.y + 1,
    w: r.w - 12,
    h: r.h - 2 - (detail ? sub + 3 : 0),
  };
  const wrapped = drawCrewName(ui, name, label, size, "center");
  if (detail)
    drawText(
      ui,
      detail.toUpperCase(),
      middle,
      wrapped ? label.y + label.h + 1 : top + size + 3,
      {
        size: sub,
        color: alpha(palette.blue, emphasis > 0.5 ? 1 : 0.85),
        tracking: sub * 0.05,
        align: "center",
        width: r.w - 12,
      },
    );
  c.restore();
}

let patch: { ink: string; image: HTMLCanvasElement } | undefined;
/** One dark patch that fades out on all four sides, drawn once for each ground colour. */
function softPatch(ink: string) {
  if (patch?.ink === ink) return patch.image;
  if (typeof document === "undefined") return;
  const image = document.createElement("canvas"),
    size = (image.width = image.height = 64),
    c = image.getContext("2d");
  if (!c) return;
  c.fillStyle = ink;
  c.fillRect(0, 0, size, size);
  c.globalCompositeOperation = "destination-in";
  for (const [x, y] of [
    [size, 0],
    [0, size],
  ]) {
    const g = c.createLinearGradient(0, 0, x, y);
    for (const at of [0, 0.25, 0.5, 0.75, 1]) {
      const ease = `rgba(0, 0, 0, ${at * at * (3 - 2 * at)})`;
      g.addColorStop(at * SOFT, ease);
      g.addColorStop(1 - at * SOFT, ease);
    }
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
  }
  patch = { ink, image };
  return image;
}
/** Share of the patch that fades, at either end. */
const SOFT = 0.16;
/** Shade behind words that stand straight on the stage: no box, it fades out on its own.
 * `patch` lies round `r`, `foot` darkens everything from `r` down after `soft` of fading. */
export function drawStageShade(
  ui: CanvasUI,
  r: Rect,
  form: "patch" | "foot",
  soft = 28,
) {
  const c = ui.ctx,
    ground = uiTheme.panel.window || uiTheme.surface.panel;
  ui.panels.push(r);
  if (form === "foot") {
    const g = c.createLinearGradient(0, r.y - soft, 0, r.y);
    g.addColorStop(0, alpha(ground, 0));
    g.addColorStop(1, alpha(ground, 0.86));
    c.fillStyle = g;
    c.fillRect(0, r.y - soft, ui.width, ui.height - r.y + soft);
    return;
  }
  const image = softPatch(alpha(ground, 0.8)),
    out = (side: number) => (side * SOFT) / (1 - 2 * SOFT),
    x = out(r.w),
    y = out(r.h);
  if (image) c.drawImage(image, r.x - x, r.y - y, r.w + 2 * x, r.h + 2 * y);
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
