import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import { drawMessageRow, type Message } from "./message-line";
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
/** Changes when its words do. */
export const noticeMeterWords = (s: NoticeMeterState | undefined) =>
  noticeMeterShows(s) ? `eye:${s!.stage[0]}${noticeMeterText(s!)}` : "";
/** The time moves in steps of two per cent. */
export const noticeMeterLevel = (s: NoticeMeterState | undefined) =>
  noticeMeterShows(s) ? Math.round(s!.level * 50) : -1;

const colourOf = ({ stage, seen }: NoticeMeterState) =>
  stage === "alerted" ? palette.red : seen ? palette.gold : palette.muted;
/** It opens with the attention. */
function drawEye({ ctx }: CanvasUI, x: number, y: number, s: NoticeMeterState) {
  const colour = colourOf(s),
    half = 11,
    open = s.seen ? 2.5 + 4.5 * Math.max(0, Math.min(1, s.level)) : 1;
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
  ctx.restore();
}
/** Who watches the player, as the lowest line of the messages: the ring around the eye fills. */
export const drawWatched = (
  ui: CanvasUI,
  at: Parameters<typeof drawMessageRow>[1],
  s: NoticeMeterState,
) =>
  drawMessageRow(
    ui,
    at,
    {
      ...{ id: "watched", icon: "eye", title: noticeMeterText(s) },
      tone: s.stage === "alerted" ? "danger" : s.seen ? "warning" : "news",
    } satisfies Message,
    {
      hide: false,
      clock: { part: s.level, sign: (x, y) => drawEye(ui, x, y, s) },
    },
  );

/** With touch: an eye, words, and a bar that fills. */
export function drawNoticeMeter(ui: CanvasUI, r: Rect, s: NoticeMeterState) {
  const { ctx } = ui,
    colour = colourOf(s),
    level = Math.max(0, Math.min(1, s.level));
  drawPlate(ui, r, { accent: colour, passive: true });
  drawEye(ui, r.x + 27, r.y + r.h / 2, s);
  ctx.save();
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
