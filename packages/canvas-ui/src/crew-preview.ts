import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

/** The viewport also defines the render target and drag surface. Reserve the
 * bottom strip for recovery only on failure so a live rig gets the full area. */
export function crewViewport(r: Rect, recovery = false): Rect {
  const inset = Math.min(5, r.w / 8, r.h / 8);
  return {
    x: r.x + inset,
    y: r.y + inset,
    w: r.w - inset * 2,
    h: Math.max(1, r.h - inset * 2 - (recovery ? Math.min(44, r.h * 0.45) : 0)),
  };
}

export function drawCrewPreview(
  ui: CanvasUI,
  r: Rect,
  source: GlassMediaSource,
  reducedMotion = false,
  framed = true,
) {
  const c = ui.ctx;
  const view = crewViewport(r, source.status === "error");
  if (view.w < 2 || view.h < 2) return "empty";
  // Clip the translucent grid and registration marks to this kit panel.
  if (framed) ui.panel(r);
  c.save();
  c.beginPath();
  c.rect(view.x, view.y, view.w, view.h);
  c.clip();
  const { x, y, w, h } = view;
  const end = x + w,
    bottom = y + h;
  if (source.status === "ready") {
    const cell = Math.max(16, Math.round(Math.min(w, h) / 12));
    c.strokeStyle = palette.blue;
    c.lineWidth = 1;
    c.globalAlpha *= 0.078;
    c.beginPath();
    for (
      let i = x + w / 2 - cell * Math.floor(w / (2 * cell));
      i < end;
      i += cell
    ) {
      c.moveTo(i, y);
      c.lineTo(i, bottom);
    }
    for (
      let i = y + h * 0.82 - cell * Math.floor((h * 0.82) / cell);
      i < bottom;
      i += cell
    ) {
      c.moveTo(x, i);
      c.lineTo(end, i);
    }
    c.stroke();
  }
  c.restore();
  const state = drawGlassMedia(ui, view, source, { reducedMotion });
  if (framed && state === "ready") {
    c.save();
    c.strokeStyle = palette.blue;
    c.lineWidth = 1.5;
    c.globalAlpha *= 0.66;
    const len = Math.min(15, w / 8, h / 8);
    c.beginPath();
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const u = i < 0 ? x + 2 : end - 2,
          v = j < 0 ? y + 2 : bottom - 2;
        c.moveTo(u - i * len, v);
        c.lineTo(u, v);
        c.lineTo(u, v - j * len);
      }
    c.stroke();
    c.restore();
  }
  return state;
}

export function crewSource(
  canvas: HTMLCanvasElement | undefined,
  status: string | undefined,
  failed = false,
): GlassMediaSource {
  if (failed || status === "error")
    return { status: "error", statusLabel: "Character preview unavailable" };
  if (status !== "ready" || !canvas)
    return { status: "pending", statusLabel: "Loading character…" };
  return {
    status: "ready",
    image: canvas,
    alt: "Current character and equipped gear",
  };
}
