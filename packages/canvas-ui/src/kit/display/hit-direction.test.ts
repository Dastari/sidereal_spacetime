import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uiTheme } from "@sidereal/ui/theme";
import { HIT_DIRECTION } from "@sidereal/content/first-shot";
import {
  createCombatFeedback,
  screenAngle,
  type BodyCompass,
  type StruckFeedback,
} from "../../combat-feedback";
import { kitFixture } from "../test-fixture";
import { drawHitDirection } from "./hit-direction";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
/** A camera turned by this much, looking down at an angle. */
const camera =
  (turn: number): BodyCompass =>
  () => ({
    x: 400,
    y: 300,
    alongX: [40 * Math.cos(turn), 24 * Math.sin(turn)],
    alongY: [40 * Math.sin(turn), -24 * Math.cos(turn)],
  });

it("points on the screen to where the hit came from, also when the camera turns", () => {
  const north = camera(0)(false)!,
    turned = camera(Math.PI / 2)(false)!;
  expect(screenAngle(north, 0)).toBeCloseTo(-Math.PI / 2);
  expect(screenAngle(north, Math.PI / 2)).toBeCloseTo(0);
  expect(screenAngle(turned, 0)).toBeCloseTo(0);
  expect(screenAngle(turned, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
});

it("is told by its shape: a dark and a light edge round the colour", () => {
  const strokes: unknown[] = [];
  const c = kit.ui.ctx;
  c.stroke = () => void strokes.push(c.strokeStyle);
  drawHitDirection(kit.ui, { x: 50, y: 50 }, { angle: 0, age: 0.2 });
  expect(strokes).toHaveLength(2);
  expect(new Set([...strokes, uiTheme.colors.signalRed]).size).toBe(3);
  drawHitDirection(kit.ui, { x: 50, y: 50 }, { angle: 0, age: 1 });
  expect(strokes).toHaveLength(2);
});

it("shows each side of a new hit, outlives the row, and leaves out what is history", () => {
  let now = 1_000,
    turn = 0;
  const angles: number[] = [];
  kit.ui.ctx.rotate = (a: number) => void angles.push(a);
  const draw = createCombatFeedback(() => now),
    again = vi.fn();
  const paint = (struck?: StruckFeedback) => {
    angles.length = 0;
    draw(
      kit.ui,
      800,
      600,
      { connected: true, struck },
      again,
      400,
      400,
      (space) => camera(turn)(space),
    );
    return angles.map((a) => Math.round((a * 180) / Math.PI) + 0);
  };
  const hit = (at: bigint, sides: number) => ({
    hitMicros: at,
    sides,
    space: false,
  });
  // There before the page was: no news.
  expect(paint(hit(5n, 1))).toEqual([]);
  expect(paint(hit(6n, 1 | (1 << 4)))).toEqual([-90, 0]);
  // The row is gone and the camera has turned.
  now += 300;
  turn = Math.PI / 2;
  expect(paint()).toEqual([0, 90]);
  now += HIT_DIRECTION.shownMs;
  expect(paint()).toEqual([]);
  // The next hit is news although the row is a new one.
  expect(paint(hit(9n, 1 << 8))).toEqual([180]);
});
