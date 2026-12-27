import type { TipBox, TipCommand } from "./object-tip";

/** Doors that swing out need room before them, and hands go over the edge of a low crate. Metres from
 * the outside of the thing to the middle of the body. */
const DOORS = { near: 0.74, far: 0.9 },
  LID = { near: 0.4, far: 0.62 },
  /** Higher than this it has doors. */
  LID_MOST_M = 1.2;
/** Not worth a step, and too far for one. */
const LEAST_M = 0.07,
  MOST_M = 0.9;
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
    { near, far } = z1 - z0 > LID_MOST_M ? DOORS : LID,
    by = Math.min(far, Math.max(near, away)) - away;
  return away < 0.05 || Math.abs(by) < LEAST_M || Math.abs(by) > MOST_M
    ? undefined
    : { dx: (x / away) * by, dy: (y / away) * by };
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
