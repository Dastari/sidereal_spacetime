import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import {
  gateAdvice,
  gateApproach,
  gateFare,
  gatePull,
  gateThrow,
  gateToWorld,
  gateWait,
  inGate,
  inGateExit,
} from "./jump-gate";

const gate = { x: 4000, y: -900, heading: 2.2 },
  LOOKS = Object.entries(GATE_LOOKS);

it.each(LOOKS)(
  "%s: flies round it from every side, in three legs",
  (_, look) => {
    for (let turn = 0; turn < 24; turn++) {
      const a = (turn / 24) * 2 * Math.PI;
      let at = gateToWorld(gate, [Math.sin(a) * 9000, Math.cos(a) * 9000]),
        legs = 0;
      const goal = gateWait(gate, look);
      while (Math.hypot(at.x - goal.x, at.y - goal.y) > 1) {
        expect(++legs).toBeLessThanOrEqual(3);
        const next = gateApproach(gate, look, at),
          from = inGate(gate, at),
          to = inGate(gate, next);
        // The walls of the halves end about 100 m from the middle.
        if (from.along > -40 && to.along < 0) {
          const t = from.along / (from.along - to.along);
          expect(
            Math.abs(from.side + (to.side - from.side) * t),
          ).toBeGreaterThan(150);
        }
        at = next;
      }
    }
  },
);

it.each(LOOKS)("%s: takes a ship down the middle and lets it go", (_, look) => {
  // As far aside as the gate allows, and not quite straight.
  const at = gateToWorld(gate, [look.mouthM * 0.6 - 0.1, -look.waitM]);
  let ship = { ...at, heading: gate.heading + 0.4, vx: 0, vy: 0 },
    along = -look.waitM;
  expect(gateAdvice(gate, look, ship)).toBeUndefined();
  for (let t = 0.05; t < look.light.pullS + 0.05; t += 0.05) {
    ship = gatePull(gate, look, ship, t);
    const now = inGate(gate, ship);
    expect(now.along).toBeGreaterThanOrEqual(along);
    along = now.along;
    // The largest ship is 10 m wide to each side; the rings leave 30 m.
    if (look.rings && along > look.rings[0]! - 20)
      expect(Math.abs(now.side) + 10).toBeLessThan(look.mouthM - 4);
  }
  expect(inGate(gate, ship).along).toBeCloseTo(look.light.atM);
  expect(ship.heading).toBeCloseTo(gate.heading);

  const out = (t: number) => gateThrow(gate, look, t);
  expect(inGate(gate, out(0)).along).toBeCloseTo(look.light.atM);
  expect(inGate(gate, out(9)).along).toBeCloseTo(look.outM);
  expect(inGateExit(gate, look, out(0.5), 8)).toBe(true);
  // Those who wait are not in the way of those who come.
  expect(inGateExit(gate, look, at, 8)).toBe(false);
});

it("asks for the fare at home, and lets everybody home", () => {
  const { fares } = GATE_LOOKS.ring!;
  expect(gateFare(fares, "S", HOME_SYSTEM, 0)).toEqual({ fare: 0, short: 0 });
  expect(gateFare(fares, "M", HOME_SYSTEM, 40)).toEqual({
    fare: 100,
    short: 60,
  });
  expect(gateFare(fares, "L", "far", 40)).toEqual({ fare: 40, short: 0 });
  expect(gateFare(fares, "L", "far", 900)).toEqual({ fare: 300, short: 0 });
});
