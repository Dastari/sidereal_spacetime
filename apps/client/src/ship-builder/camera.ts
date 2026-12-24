/**
 * The camera of the ship builder (#985): it goes round the ship, from one room to the whole border
 * of the plan. The window covers a part of the picture, so the ship stands in the middle of what is
 * left, and it turns round that point.
 */
import type { FreeCameraPose } from "@sidereal/render";
import { screenToDeck } from "@sidereal/render/camera";
import { createDeveloperFlight } from "../developer/flight";

type Point = readonly [number, number];
export interface BuilderCameraStage {
  /** Corners on the ground, in the world. */
  readonly hull: readonly Point[];
  readonly plan: readonly Point[];
  readonly floorM: number;
  /** The highest wall, metres above the floor. */
  readonly topM: number;
  readonly heading: number;
}
/** The picture, and the part of it that no window covers. */
export interface BuilderCameraPicture {
  readonly width: number;
  readonly height: number;
  readonly clear: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
}
/** One room fills the picture. */
const NEAREST_M = 2.5;
const EIGHTH = Math.PI / 4;
/** Space around, which also pays for the near side looking larger. */
const ROOMY = 1.14;

export function createBuilderCamera(
  stage: BuilderCameraStage,
  picture: () => BuilderCameraPicture,
  still: () => boolean,
) {
  // With the bow to the left the stairs of a turn end square to the ship.
  const square = Math.PI - stage.heading;
  const axes = (alpha: number) => {
    const right = screenToDeck(1, 0, alpha, 0),
      ahead = screenToDeck(0, 1, alpha, 0);
    return { right, ahead };
  };
  /** The nearest pose that shows all these points, seen from one side. */
  const fit = (points: readonly Point[], alpha: number, beta: number) => {
    const { width, height, clear } = picture(),
      { right, ahead } = axes(alpha),
      flat = Math.cos(beta),
      up = Math.sin(beta) * stage.topM;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) {
      const across = x * right.dx + y * right.dy,
        away = (x * ahead.dx + y * ahead.dy) * flat;
      x0 = Math.min(x0, across);
      x1 = Math.max(x1, across);
      y0 = Math.min(y0, away);
      y1 = Math.max(y1, away + up);
    }
    // Metres for one pixel.
    const scale =
        ROOMY *
        Math.max(
          (x1 - x0) / Math.max(1, clear.w),
          (y1 - y0) / Math.max(1, clear.h),
        ),
      across = (x0 + x1) / 2 - (clear.x + clear.w / 2 - width / 2) * scale,
      away =
        ((y0 + y1) / 2 - (height / 2 - clear.y - clear.h / 2) * scale) / flat;
    return {
      x: across * right.dx + away * ahead.dx,
      y: across * right.dy + away * ahead.dy,
      halfExtent: (scale * height) / 2,
    };
  };
  const whole = (alpha: number, beta: number) => fit(stage.hull, alpha, beta),
    farthest = (alpha: number, beta: number) =>
      Math.max(NEAREST_M * 2, fit(stage.plan, alpha, beta).halfExtent * 1.25);
  const [alpha, beta] = [square + 0.45, 0.62];
  const middleOf = (i: 0 | 1) =>
    stage.hull.reduce((sum, p) => sum + p[i], 0) / stage.hull.length;
  const flight = createDeveloperFlight(
    {
      ...{ x: middleOf(0), y: middleOf(1), z: stage.floorM },
      ...{ alpha, beta, halfExtent: 10 },
    },
    still,
  );
  /** The window has no size yet when it opens: the first view waits for it. */
  let placed = false;
  const settle = () => {
    const { w, h } = picture().clear;
    if (placed || w < 50 || h < 50) return;
    placed = true;
    const at = whole(alpha, beta);
    flight.goTo(at);
    Object.assign(flight.pose, at);
  };
  settle();
  /** From the point the camera looks at to the ground in the middle of the clear part. */
  const aside = (
    pose: FreeCameraPose,
    alpha = pose.alpha,
    beta = pose.beta,
  ) => {
    const { width, height, clear } = picture(),
      { right, ahead } = axes(alpha),
      scale = (pose.halfExtent * 2) / height,
      across = (clear.x + clear.w / 2 - width / 2) * scale,
      away = ((height / 2 - clear.y - clear.h / 2) * scale) / Math.cos(beta);
    return {
      x: across * right.dx + away * ahead.dx,
      y: across * right.dy + away * ahead.dy,
    };
  };
  /** Where the camera has to look, so that the middle stays when it turns. */
  const turned = (alpha: number, beta: number) => {
    const { goal } = flight,
      was = aside(goal),
      now = aside(goal, alpha, beta);
    return { x: goal.x + was.x - now.x, y: goal.y + was.y - now.y };
  };
  const between = (low: number, v: number, high: number) =>
    Math.min(high, Math.max(low, v));
  /** Stays near the ship and between one room and the whole plan. */
  const keep = () => {
    const { goal } = flight,
      size = between(
        NEAREST_M,
        goal.halfExtent,
        farthest(goal.alpha, goal.beta),
      ),
      [xs, ys] = [0, 1].map((i) => stage.plan.map((p) => p[i]!)) as [
        number[],
        number[],
      ],
      off = aside({ ...goal, halfExtent: size }),
      x = between(Math.min(...xs), goal.x + off.x, Math.max(...xs)) - off.x,
      y = between(Math.min(...ys), goal.y + off.y, Math.max(...ys)) - off.y;
    if (size !== goal.halfExtent || Math.hypot(x - goal.x, y - goal.y) > 1e-6)
      flight.goTo({ x, y, halfExtent: size });
  };
  return {
    held: flight.held,
    get pose() {
      return flight.pose;
    },
    drag(...ends: Parameters<typeof flight.drag>) {
      flight.drag(...ends);
      keep();
    },
    /** All the way round, and from steep to flat. */
    turn(by: number, tilt: number) {
      const { goal } = flight,
        [alpha, beta] = [goal.alpha + by, between(0.05, goal.beta + tilt, 1.2)],
        at = turned(alpha, beta);
      flight.turn(by, beta - goal.beta);
      flight.goTo(at);
      Object.assign(flight.pose, at);
    },
    /** To the next eighth of a circle. */
    step(way: 1 | -1) {
      const at = (flight.goal.alpha - square) / EIGHTH,
        next = way > 0 ? Math.floor(at + 1.001) : Math.ceil(at - 1.001),
        alpha = square + next * EIGHTH;
      flight.goTo({ alpha, ...turned(alpha, flight.goal.beta) });
    },
    zoom(factor: number, towards?: { x: number; y: number }) {
      const { goal } = flight,
        next = between(
          NEAREST_M,
          goal.halfExtent * factor,
          farthest(goal.alpha, goal.beta),
        );
      flight.zoom(next / goal.halfExtent, towards ?? middle());
      keep();
    },
    whole() {
      const { alpha, beta } = flight.goal;
      flight.goTo(whole(alpha, beta));
    },
    next(seconds: number) {
      settle();
      const moving = flight.held.size > 0,
        pose = flight.step(seconds);
      if (moving) keep();
      return pose;
    },
  };
  function middle() {
    const { goal } = flight,
      off = aside(goal);
    return { x: goal.x + off.x, y: goal.y + off.y };
  }
}
