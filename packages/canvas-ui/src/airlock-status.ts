import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export interface AirlockStatus {
  phase: string;
  warning?: boolean;
  pressureKpa?: number;
  unsafe?: boolean;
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
      : "No reading";
  const x = r.x + 10,
    y = r.y + (r.h - 34) / 2,
    w = r.w - 20;
  ui.panel(r, true);
  const c = ui.ctx;
  c.save();
  const sealing = status.cycle?.endsMicros === 0n;
  ui.text("Airlock", x, y, 13, palette.blue, 52);
  ui.text(
    sealing ? countdown : status.phase,
    x,
    y + 17,
    14,
    status.warning ? palette.gold : palette.text,
    w - (countdown && !sealing ? 50 : 0),
  );
  c.textAlign = "right";
  ui.text(
    pressure,
    x + w,
    y,
    13,
    status.unsafe ? palette.red : palette.muted,
    w - 54,
  );
  if (countdown && !sealing)
    ui.text(countdown, x + w, y + 17, 14, palette.text, 48);
  c.restore();
}
