import type { TipBox, TipCommand } from "./object-tip";

/** Doors need room before them, and hands go over the edge of a low crate. What the
 * arms hold must not be in it before. Metres from
 * the outside of the thing to the middle of the body. */
const DOORS = { near: 0.86, far: 0.98 },
  LID = { near: 0.56, far: 0.64 },
  /** Higher than this it has doors. */
  LID_MOST_M = 1.2;
/** Not worth a step, and too far for one. */
const LEAST_M = 0.07,
  MOST_M = 0.9;
/** One stands before the middle of something this narrow, give or take, metres. */
const WIDE_M = 1.5,
  ASIDE_M = 0.08;
/** The commands of a walk go out this often. */
const BEAT_S = 0.05;
/** An easy step, as a part of the walking pace. */
const EASY = 0.4;

/** Goods go into the thing or come out of it. */
const opens = (command: TipCommand) =>
  /^(container|storage|take-all)$/.test(command.kind) ||
  (command.kind === "object" &&
    /^(open-storage|repair-stock)$/.test(command.action)) ||
  (command.kind === "carry" &&
    (command.action === "in" || command.action === "lift"));

/** From where the body stands to where it stands well before the thing. */
export function wayToStand(
  [x0, y0, z0, x1, y1, z1]: TipBox,
  body: { x: number; y: number },
) {
  const x = body.x - Math.min(x1, Math.max(x0, body.x)),
    y = body.y - Math.min(y1, Math.max(y0, body.y)),
    away = Math.hypot(x, y),
    doors = z1 - z0 > LID_MOST_M,
    { near, far } = doors ? DOORS : LID,
    by = Math.min(far, Math.max(near, away)) - away;
  if (away < 0.05) return undefined;
  const step = { dx: (x / away) * by, dy: (y / away) * by };
  // Between the two leaves, and not beside them.
  const aside = (at: number, a: number, b: number) =>
    doors && b - a < WIDE_M
      ? Math.min((a + b) / 2 + ASIDE_M, Math.max((a + b) / 2 - ASIDE_M, at)) -
        at
      : 0;
  if (Math.abs(y) >= Math.abs(x)) step.dx = aside(body.x, x0, x1);
  else step.dy = aside(body.y, y0, y1);
  const size = Math.hypot(step.dx, step.dy);
  return size < LEAST_M || size > MOST_M ? undefined : step;
}

/** One step by itself before a crate or a locker is opened. Any key of the player ends it, and the
 * server walks it like every other step. */
export function createStepUp() {
  let step: { dx: number; dy: number; beats: number } | undefined;
  return {
    /** Tells how long the step takes, ms. */
    begin(
      command: TipCommand,
      box: TipBox,
      body: { x: number; y: number },
      /** Metres per second. */
      pace: number,
    ) {
      step = undefined;
      const way = opens(command) ? wayToStand(box, body) : undefined;
      if (!way || !(pace > 1)) return 0;
      const far = Math.hypot(way.dx, way.dy),
        beats = Math.ceil(far / (pace * EASY * BEAT_S)),
        part = far / (pace * beats * BEAT_S);
      step = { dx: (way.dx / far) * part, dy: (way.dy / far) * part, beats };
      return beats * BEAT_S * 1000;
    },
    /** Once per command of the walk: the player's own way, or the step. */
    steer<T extends { dx: number; dy: number }>(own: T) {
      if (own.dx || own.dy || !step?.beats) {
        step = undefined;
        return own;
      }
      step.beats--;
      return { ...own, dx: step.dx, dy: step.dy };
    },
  };
}
