import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, rgba, type CanvasUI } from "./toolkit";

/** How much somebody's attention is on the player (#728). The server decides it;
 * this only shows it, and it runs on between two messages. */
export interface NoticeMeterState {
  /** 0..1 */
  level: number;
  stage: "unaware" | "suspicious" | "alerted";
  /** Somebody sees the player at this moment. */
  seen: boolean;
  reported?: boolean;
  guard?: boolean;
  by: "camera" | "drone" | "person";
}
const WHO = {
  camera: "A camera",
  drone: "A drone",
  person: "Somebody",
} as const;
export const NOTICE_METER_H = 40;
/** Below this nothing shows: a glance in passing is no news. */
const QUIET = 0.05;
export const noticeMeterShows = (s: NoticeMeterState | undefined) =>
  !!s && s.level > QUIET;
export function noticeMeterText({
  stage,
  seen,
  by,
  reported,
  guard,
}: NoticeMeterState) {
  if (reported && seen) return "Reported";
  if (seen && stage === "alerted")
    return guard
      ? "A guard saw you"
      : by === "camera"
        ? "The operator saw you"
        : by === "person"
          ? "Staff saw you"
          : "A drone saw you";
  if (stage === "alerted") return "Out of sight";
  return seen ? `${WHO[by]} looks your way` : "Nobody looks now";
}
/** Changes when the picture has to: the bar moves in steps of two per cent. */
export const noticeMeterRevision = (s: NoticeMeterState | undefined) =>
  noticeMeterShows(s)
    ? `eye:${Math.round(s!.level * 50)}${s!.stage[0]}${s!.seen ? 1 : 0}${s!.by}${s!.reported ? 1 : 0}${s!.guard ? 1 : 0}`
    : "";

/** An eye that opens with the attention, words, and a bar that fills. */
export function drawNoticeMeter(ui: CanvasUI, r: Rect, s: NoticeMeterState) {
  const { ctx } = ui,
    colour =
      s.stage === "alerted"
        ? palette.red
        : s.seen
          ? palette.gold
          : palette.muted,
    level = Math.max(0, Math.min(1, s.level));
  drawPlate(ui, r, { accent: colour, passive: true });
  const x = r.x + 27,
    y = r.y + r.h / 2,
    half = 11,
    open = s.seen ? 2.5 + 4.5 * level : 1;
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(x - half, y);
  ctx.quadraticCurveTo(x, y - 2 * open, x + half, y);
  ctx.quadraticCurveTo(x, y + 2 * open, x - half, y);
  ctx.stroke();
  if (s.seen) {
    ctx.beginPath();
    ctx.arc(x, y, Math.min(open * 0.8, 4), 0, Math.PI * 2);
    ctx.fill();
  }
  const bar = { x: r.x + 48, y: r.y + r.h - 12, w: r.w - 62, h: 4 };
  ctx.fillStyle = rgba(palette.text, 0.16);
  ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  ctx.fillStyle = colour;
  ctx.fillRect(bar.x, bar.y, bar.w * level, bar.h);
  ctx.restore();
  drawText(ui, noticeMeterText(s), bar.x, r.y + 7, {
    size: 14,
    color: s.stage === "alerted" ? colour : palette.text,
    width: bar.w,
  });
}
