import { describe, expect, test } from "vitest";
import { evaCameraAlpha, screenToDeck } from "@sidereal/render/camera";
import { createEvaPointer, evaSteering } from "./steering";

const TURNS = [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7];
/** The world-frame mapping App uses while floating free, for a turned view. */
const view =
  (turn: number, heading = 0) =>
  (h: number, v: number) =>
    screenToDeck(h, v, evaCameraAlpha(turn), heading);
const press = (...keys: string[]) => new Set(keys);

describe("EVA without mouse guidance follows the screen", () => {
  test.each(TURNS)(
    "W flies away from the camera, D to the right, at turn %f",
    (turn) => {
      const up = evaSteering(press("forward"), "hold", 1.2, false, view(turn));
      // The camera stands at alpha on its circle and looks through the middle:
      // away from it is (-cos, sin) of alpha in the world's x and y.
      const alpha = evaCameraAlpha(turn);
      expect(up.intent.dx).toBeCloseTo(-Math.cos(alpha), 9);
      expect(up.intent.dy).toBeCloseTo(Math.sin(alpha), 9);
      const right = evaSteering(press("right"), "hold", 1.2, false, view(turn));
      expect(right.intent.dx).toBeCloseTo(up.intent.dy, 9);
      expect(right.intent.dy).toBeCloseTo(-up.intent.dx, 9);
    },
  );
  test("a turned ship frame gives the same way on the screen", () => {
    const free = evaSteering(
        press("forward"),
        "hold",
        0,
        false,
        view(0.7),
      ).intent,
      riding = evaSteering(
        press("forward"),
        "hold",
        0,
        false,
        view(0.7, 1.1),
      ).intent;
    const c = Math.cos(1.1),
      s = Math.sin(1.1);
    expect(riding.dx * c - riding.dy * s).toBeCloseTo(free.dx, 9);
    expect(riding.dx * s + riding.dy * c).toBeCloseTo(free.dy, 9);
  });
  test("a held suit faces its flight, a free one keeps its spin", () => {
    const held = evaSteering(press("right"), "hold", 0, false, view(0));
    expect(held.active).toBe(true);
    // Forward of a heading is (-sin, cos).
    expect(-Math.sin(held.facing)).toBeCloseTo(held.intent.dx, 9);
    expect(Math.cos(held.facing)).toBeCloseTo(held.intent.dy, 9);
    const free = evaSteering(press("right"), "free", 0.4, false, view(0));
    expect(free).toMatchObject({ active: false, facing: 0.4 });
    expect(free.intent.turn).toBe(0);
  });
  test("Shift+A/D turns without flying, and W still thrusts", () => {
    for (const mode of ["hold", "free"]) {
      const left = evaSteering(
        press("spin", "left"),
        mode,
        0.2,
        false,
        view(0),
      );
      expect(left.intent).toMatchObject({ turn: 1, dx: 0, dy: 0 });
      expect(left.active).toBe(mode === "hold");
      expect(left.facing).toBeCloseTo(mode === "hold" ? 1 : 0.2);
      const both = evaSteering(
        press("spin", "right", "forward"),
        mode,
        0,
        false,
        view(0),
      );
      expect(both.intent.turn).toBe(-1);
      expect(both.intent.dy).toBeCloseTo(1);
    }
  });
  test("nothing held, opposite keys or a window in front send nothing", () => {
    const none = { throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false };
    for (const [keys, blocked] of [
      [press(), false],
      [press("left", "right"), false],
      [press("forward", "left", "spin"), true],
    ] as const)
      expect(evaSteering(keys, "hold", 1.2, blocked, view(0.7))).toEqual({
        intent: none,
        active: false,
        facing: 1.2,
      });
  });
});

describe("EVA pointer flight", () => {
  test.each(TURNS)("same point in space through a view turn of %f", (turn) => {
    const beta = 0.22;
    // Project world east onto the displayed horizontal and vertical axes.
    const pointer = {
      right: 200 * Math.cos(turn),
      up: 200 * Math.sin(turn) * Math.cos(beta),
      alpha: evaCameraAlpha(turn),
      beta,
    };
    for (const frame of [0, 1.1]) {
      const aim = createEvaPointer()(0, 0.4, frame, true, pointer);
      for (const [keys, x, y] of [
        [press("forward"), 1, 0],
        [press("back"), -1, 0],
        [press("right"), 0, -1],
        [press("left"), 0, 1],
        [press("forward", "left"), Math.SQRT1_2, Math.SQRT1_2],
      ] as const) {
        const result = evaSteering(
          keys,
          "hold",
          0.4,
          false,
          view(turn, frame),
          undefined,
          aim,
        );
        const { dx, dy } = result.intent;
        expect(dx * Math.cos(frame) - dy * Math.sin(frame)).toBeCloseTo(x, 9);
        expect(dx * Math.sin(frame) + dy * Math.cos(frame)).toBeCloseTo(y, 9);
        expect(result.facing + frame).toBeCloseTo(-Math.PI / 2, 9);
      }
    }
  });

  test("turns on the heartbeat and keeps the world bearing in the middle or over a window", () => {
    const course = createEvaPointer();
    const north = { right: 0, up: 100, alpha: evaCameraAlpha(0), beta: 0.22 };
    const west = { ...north, right: -100, up: 0 };
    expect(course(0, 0.3, 0, true, north)).toBeCloseTo(0);
    expect(course(50, 0.3, 0, true, west)).toBeCloseTo(0);
    expect(course(100, 0.3, 0, true, west)).toBeCloseTo(Math.PI / 2);
    expect(course(200, 0.3, 1, true, { ...north, up: 8 })).toBeCloseTo(
      Math.PI / 2 - 1,
    );
    expect(course(300, 0.3, 0, true, undefined)).toBeCloseTo(Math.PI / 2);
  });

  test("free flight only faces while thrusting, spin and sticks keep their own control", () => {
    const fly = (...keys: string[]) =>
      evaSteering(press(...keys), "free", 0.4, false, view(0), undefined, 1);
    expect(fly("back")).toMatchObject({ active: true, facing: 1 });
    expect(fly()).toMatchObject({ active: false, intent: { dx: 0, dy: 0 } });
    expect(fly("forward", "spin", "left")).toMatchObject({
      active: false,
      intent: { turn: 1 },
    });
    const stick = { x: 0.3, y: -0.4 };
    for (const mode of ["hold", "free"])
      expect(
        evaSteering(press(), mode, 0.4, false, view(0.7), stick, 1),
      ).toEqual(evaSteering(press(), mode, 0.4, false, view(0.7), stick));
  });
});
