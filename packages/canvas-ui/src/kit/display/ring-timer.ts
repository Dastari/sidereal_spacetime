import { uiTheme } from "@sidereal/ui/theme";
import { palette, type CanvasUI } from "../../toolkit";
import { alpha, drawText } from "./text";

const TURN = Math.PI * 2;
const TOP = -Math.PI / 2;

/** Weapons faster than this gap (ms) skip the ring timer so rapid fire never flickers. */
export const RING_TIMER_MIN_MS = 700;
/** At most ~15 repaints a second while a ring moves. */
export const RING_TIMER_STEP_MS = 67;
/** Short soft brightening at the end of a wait (skipped under reduced-flash). */
export const RING_TIMER_FLASH_MS = 280;
/** Show one decimal below this many seconds, whole seconds at or above it. */
export const RING_TIMER_DECIMAL_BELOW_S = 3;

export interface RingTimer {
  /** Monotonic `performance.now()` ms when the wait started. */
  readonly startedAt: number;
  /** Monotonic `performance.now()` ms when the wait ends. */
  readonly readyAt: number;
  /** Optional accent colour for the ring (defaults to `palette.blue`). */
  readonly color?: string;
}

export type RingTimerState =
  | {
      readonly phase: "waiting";
      /** 0 at start, 1 at completion, quantized so tiny sub-frame drift skips repaints. */
      readonly progress: number;
      readonly remainingS: number;
      /** Short text inside the button: whole seconds >= 3 s, one decimal < 3 s. */
      readonly text: string;
      /** Tooltip line: e.g. "READY IN 12 S". */
      readonly readyIn: string;
      readonly wakeMs: number;
      readonly color: string;
    }
  | {
      readonly phase: "done";
      /** 1 at completion, easing smoothly to 0 over `RING_TIMER_FLASH_MS`. */
      readonly flash: number;
      readonly wakeMs: number;
      readonly color: string;
    }
  | { readonly phase: "idle" };

/** Whole seconds at >= 3 s; one calm decimal below 3 s, stepping down monotonically. */
export function formatTimerSeconds(remainingS: number): string {
  if (!(remainingS > 0)) return "";
  if (remainingS >= RING_TIMER_DECIMAL_BELOW_S)
    return String(Math.ceil(remainingS));
  const tenths = Math.max(1, Math.ceil(remainingS * 10));
  return tenths >= RING_TIMER_DECIMAL_BELOW_S * 10
    ? String(RING_TIMER_DECIMAL_BELOW_S)
    : (tenths / 10).toFixed(1);
}

/** Tooltip wording for a recharging action, e.g. "READY IN 12 S". */
export function formatReadyIn(remainingS: number): string {
  const shown = formatTimerSeconds(remainingS);
  return shown ? `READY IN ${shown} S` : "";
}

/** Pure timer evaluation without UI state (for unit tests and stateless callers). */
export function evaluateRingTimer(
  timer: RingTimer | undefined,
  now: number,
  options: {
    readonly reducedFlash?: boolean;
    readonly reducedMotion?: boolean;
  } = {},
): RingTimerState {
  const durationMs = timer ? timer.readyAt - timer.startedAt : 0;
  if (!timer || !(durationMs > 0)) return { phase: "idle" };
  const color = timer.color ?? palette.blue;
  const remainingMs = timer.readyAt - now;
  if (remainingMs > 0) {
    const remainingS = remainingMs / 1000;
    const raw = Math.max(0, Math.min(1, 1 - remainingMs / durationMs));
    const progress = Math.round(raw * 240) / 240;
    const step = options.reducedMotion
      ? remainingS < RING_TIMER_DECIMAL_BELOW_S
        ? 100
        : 250
      : RING_TIMER_STEP_MS;
    return {
      phase: "waiting",
      progress,
      remainingS,
      text: formatTimerSeconds(remainingS),
      readyIn: formatReadyIn(remainingS),
      wakeMs: Math.min(Math.max(16, Math.ceil(remainingMs)), step),
      color,
    };
  }
  const since = now - timer.readyAt;
  if (!options.reducedFlash && since >= 0 && since < RING_TIMER_FLASH_MS) {
    const t = 1 - since / RING_TIMER_FLASH_MS;
    return {
      phase: "done",
      flash: Math.round(t * t * 32) / 32,
      wakeMs: Math.min(
        RING_TIMER_STEP_MS,
        Math.max(16, Math.ceil(RING_TIMER_FLASH_MS - since)),
      ),
      color,
    };
  }
  return { phase: "idle" };
}

interface TrackedTimer {
  readyAt: number;
  flashedAt?: number;
  color: string;
}

const tracked = new WeakMap<CanvasUI, Map<string, TrackedTimer>>();
const memoryOf = (ui: CanvasUI) => {
  let map = tracked.get(ui);
  if (!map) tracked.set(ui, (map = new Map()));
  return map;
};

/** Evaluates a cell's ring timer at `ui.now` and remembers active timers so a
 * server row clearing right at `readyAt` still plays one short soft brightening.
 * Idempotent within the same `ui.now` (required for `CanvasUI.piece` dry/verify runs). */
export function sampleRingTimer(
  ui: CanvasUI,
  id: string,
  timer: RingTimer | undefined,
): RingTimerState {
  const now = ui.now;
  const reducedFlash = ui.reducedFlash?.() ?? ui.still();
  const reducedMotion = ui.still();
  const map = memoryOf(ui);
  const prior = map.get(id);
  const direct = evaluateRingTimer(timer, now, { reducedFlash, reducedMotion });
  if (direct.phase === "waiting") {
    map.set(id, { readyAt: timer!.readyAt, color: direct.color });
    return direct;
  }
  if (direct.phase === "done") {
    map.set(id, {
      readyAt: timer!.readyAt,
      flashedAt: timer!.readyAt,
      color: direct.color,
    });
    return direct;
  }
  // If the server cleared the timer right as it finished (e.g. sensor ping),
  // honour the single completion brightening without repeating it.
  if (prior) {
    if (reducedFlash) {
      map.delete(id);
      return { phase: "idle" };
    }
    if (prior.flashedAt === undefined) {
      // Only brighten if the timer actually reached completion (within 1 s tolerance).
      if (Math.abs(now - prior.readyAt) <= 1000) {
        prior.flashedAt = now;
      } else {
        map.delete(id);
        return { phase: "idle" };
      }
    }
    const since = now - prior.flashedAt;
    if (since >= 0 && since < RING_TIMER_FLASH_MS) {
      const t = 1 - since / RING_TIMER_FLASH_MS;
      return {
        phase: "done",
        flash: Math.round(t * t * 32) / 32,
        wakeMs: Math.min(
          RING_TIMER_STEP_MS,
          Math.max(16, Math.ceil(RING_TIMER_FLASH_MS - since)),
        ),
        color: prior.color,
      };
    }
    map.delete(id);
  }
  return { phase: "idle" };
}

/** Draws the clockwise ring progress from 12 o'clock (or completion brightening)
 * around a circular button centred at `(cx, cy)`. */
export function drawRingTimerArc(
  ui: CanvasUI,
  cx: number,
  cy: number,
  radius: number,
  state: RingTimerState,
  options: { readonly width?: number } = {},
) {
  if (state.phase === "idle") return;
  const c = ui.ctx;
  const lw = options.width ?? (radius < 22 ? 3 : 3.5);
  const r = Math.max(2, radius - lw / 2 - 0.5);
  c.save();
  c.lineJoin = "round";
  if (state.phase === "waiting") {
    // Track behind the progress arc.
    c.strokeStyle = alpha(palette.text, 0.16);
    c.lineWidth = lw;
    c.beginPath();
    c.arc(cx, cy, r, 0, TURN);
    c.stroke();
    const span = Math.max(0.01, state.progress) * TURN;
    const end = TOP + span;
    c.lineCap = "round";
    // Soft halo behind the active arc.
    c.strokeStyle = alpha(state.color, 0.24);
    c.lineWidth = lw + 2.5;
    c.beginPath();
    c.arc(cx, cy, r, TOP, end);
    c.stroke();
    // Crisp progress arc filling clockwise from 12 o'clock.
    c.strokeStyle = state.color;
    c.lineWidth = lw;
    c.beginPath();
    c.arc(cx, cy, r, TOP, end);
    c.stroke();
    // Bright tip marker so progress reads by position as well as colour.
    c.fillStyle = palette.text;
    c.beginPath();
    c.arc(
      cx + Math.cos(end) * r,
      cy + Math.sin(end) * r,
      Math.max(1.8, lw * 0.55),
      0,
      TURN,
    );
    c.fill();
  } else {
    // One short soft brightening when ready.
    const k = state.flash;
    const wash = c.createRadialGradient(cx, cy, 0, cx, cy, radius);
    wash.addColorStop(0, alpha(palette.text, 0.22 * k));
    wash.addColorStop(1, alpha(state.color, 0.06 * k));
    c.fillStyle = wash;
    c.beginPath();
    c.arc(cx, cy, radius, 0, TURN);
    c.fill();
    c.strokeStyle = alpha(state.color, 0.5 * k);
    c.lineWidth = lw + 2.5;
    c.beginPath();
    c.arc(cx, cy, r, 0, TURN);
    c.stroke();
    c.strokeStyle = alpha(palette.text, 0.4 * k);
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(cx, cy, r, 0, TURN);
    c.stroke();
  }
  c.restore();
}

/** Draws the remaining seconds centred inside a circular cell. */
export function drawRingTimerLabel(
  ui: CanvasUI,
  cx: number,
  cy: number,
  radius: number,
  state: RingTimerState,
  options: { readonly yOffset?: number; readonly maxSize?: number } = {},
) {
  if (state.phase !== "waiting" || !state.text) return;
  const c = ui.ctx;
  const hasDecimal = state.text.includes(".");
  const base = Math.round(radius * (hasDecimal ? 0.62 : 0.72));
  const size = Math.max(11, Math.min(options.maxSize ?? 20, base));
  const y = cy + (options.yOffset ?? 0);
  // Subtle scrim pill behind digits so they stay legible over bright/detailed icons.
  c.save();
  c.fillStyle = alpha(uiTheme.surface.scrim, 0.45);
  c.beginPath();
  c.ellipse(cx, y, radius * 0.62, size * 0.62, 0, 0, TURN);
  c.fill();
  c.restore();
  drawText(ui, state.text, cx, y - size * 0.54, {
    size,
    least: 10,
    align: "center",
    width: radius * 1.75,
    color: palette.text,
  });
}
