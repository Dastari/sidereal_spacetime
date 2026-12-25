import type { Rect } from "./layout";
import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";

export interface AirlockStatus {
  phase: string;
  warning?: boolean;
  pressureKpa?: number;
  unsafe?: boolean;
  /** Shown instead of "No reading" when a sensor reading is missing or late. */
  readingNote?: string;
  /** A zero deadline during a cycle means the doors have not sealed yet. */
  cycle?: { endsMicros: bigint; cycleMicros?: number };
}

/** Epoch deadline, like the respawn HUD. Refresh only on visible tenths.
 * On expiry or clock skew, wait for a new controller row to announce the
 * next phase. Never derive a door position or complete a cycle locally. */
export function airlockCountdown(
  cycle: AirlockStatus["cycle"],
  wallMicros = Date.now() * 1000,
) {
  if (!cycle) return "";
  if (cycle.endsMicros === 0n) return "Sealing · Clear doorway";
  const left = Number(cycle.endsMicros) - wallMicros;
  if (left <= 0 || !cycle.cycleMicros || left > cycle.cycleMicros)
    return "Wait";
  return (Math.ceil(left / 100000) / 10).toFixed(1) + " s";
}

/** Passive two-line instrument. The regular interaction button owns input. */
export function drawAirlockStatus(
  ui: CanvasUI,
  r: Rect,
  status: AirlockStatus,
  countdown = airlockCountdown(status.cycle),
) {
  const kpa = status.pressureKpa;
  const pressure =
    kpa !== undefined && Number.isFinite(kpa) && kpa >= 0
      ? (Math.floor(kpa * 10) / 10).toFixed(1) + " kPa"
      : (status.readingNote ?? "No reading");
  const x = r.x + 12,
    y = r.y + (r.h - 34) / 2,
    w = r.w - 24;
  drawPlate(ui, r, { accent: status.warning ? palette.gold : palette.blue });
  const sealing = status.cycle?.endsMicros === 0n;
  const reading = drawText(ui, pressure, x + w, y, {
    size: 13,
    align: "right",
    color: status.unsafe ? palette.red : palette.muted,
    width: w - 56,
  });
  drawText(ui, "AIRLOCK", x, y, {
    size: 13,
    color: palette.blue,
    tracking: 0.8,
    width: w - reading - 6,
  });
  const time =
    countdown && !sealing
      ? drawText(ui, countdown, x + w, y + 18, { size: 15, align: "right" }) + 8
      : 0;
  drawText(ui, sealing ? countdown : status.phase, x, y + 18, {
    size: 15,
    color: status.warning ? palette.gold : palette.text,
    width: w - time,
  });
}
