import { expect, it } from "vitest";
import { jumpLook, type JumpMoment, type JumpPhase } from "./jump-look";

const ship = { length: 9, width: 6 },
  reach = 120,
  lengths = { "build-up": 6, travel: 5, exit: 1.5 };
const at = (phase: JumpPhase, elapsed: number, calm = false) =>
  jumpLook(
    { phase, elapsed, length: lengths[phase], ship } satisfies JumpMoment,
    reach,
    calm,
  );

it.each([false, true])(
  "a jump starts and ends in plain space and hides it only between (less motion: %s)",
  (calm) => {
    const first = at("build-up", 0, calm),
      last = at("exit", lengths.exit, calm);
    expect([first.radius, first.bend, first.bubble]).toEqual([0, 0, 0]);
    expect([last.bubble, first.light, last.light]).toEqual([0, 0, 0]);
    expect(calm ? last.veil === 0 : last.radius >= reach).toBe(true);
    expect(at("travel", 0, calm).covered).toBe(false);
    expect(at("travel", lengths.travel, calm).covered).toBe(true);
  },
);

it("each phase goes on where the one before stopped", () => {
  const opened = at("build-up", lengths["build-up"]),
    entry = at("travel", 0);
  expect(entry.radius).toBeCloseTo(opened.radius);
  expect(entry.ahead).toBeCloseTo(opened.ahead);
  expect(entry.bend).toBeCloseTo(opened.bend);
});

it("less motion never lets the mouth grow past its own size, and the walls crawl", () => {
  const full = at("build-up", lengths["build-up"], true).radius;
  for (let t = 0; t <= lengths.travel; t += 0.1) {
    const look = at("travel", t, true);
    expect(look.radius).toBeLessThanOrEqual(full + 1e-9);
    expect(look.travelled).toBeLessThanOrEqual(t * 20);
  }
});
