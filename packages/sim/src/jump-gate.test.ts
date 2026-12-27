import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import {
  gateAdvice,
  gateApproach,
  gateFare,
  gateSizeAdvice,
  gatePull,
  gateThrow,
  gateBeside,
  gateLane,
  gateLaneOf,
  gateToWorld,
  gateWait,
  inGate,
} from "./jump-gate";
import { jumpTravelSeconds } from "./jump-travel";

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
  const at = gateToWorld(gate, [17, -look.waitM]);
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

  // Out at the same front, the other way round, in the other half of the way.
  const out = (t: number) => gateThrow(gate, look, t);
  expect(inGate(gate, out(0)).along).toBeCloseTo(-look.light.atM);
  // Beside the light of some gates hang machines: out of the middle first, and still in a lane of its own.
  for (let t = 0; t < 1.6; t += 0.05)
    for (const lane of [14, -14]) {
      const ship = gateThrow(gate, look, t, lane),
        { side, along } = inGate(gate, ship);
      if (along > -12) expect(Math.abs(side) + 10).toBeLessThan(look.mouthM);
      expect(gateLaneOf(gate, look, ship)).toBe(lane);
      // Also after the world has moved it straight on for one step.
      const { x, y, vx, vy, heading } = ship,
        moved = { x: x + vx * 0.05, y: y + vy * 0.05, heading };
      if (t < 1.4) expect(gateLaneOf(gate, look, moved)).toBe(lane);
    }
  expect(inGate(gate, out(9)).along).toBeCloseTo(-look.outM);
  expect(inGate(gate, out(9)).side).toBeCloseTo(
    -inGate(gate, gateWait(gate, look)).side,
  );
  const { vx, vy, heading } = out(9);
  expect(vx).toBeCloseTo(-Math.sin(heading) * 8);
  expect(inGate(gate, { x: gate.x + vx, y: gate.y + vy }).along).toBeCloseTo(
    -8,
  );
  expect(Math.cos(heading - gate.heading)).toBeCloseTo(-1);
});

it.each(LOOKS)("%s: nobody comes out into another ship", (_, look) => {
  // The widest ships of today: 24 m, and 60 m long with their engines.
  const large = { width: 12, length: 30 },
    at = (side: number, along: number, turn = 0) => ({
      ...gateToWorld(gate, [side, along]),
      heading: gate.heading + turn,
      radiusM: 32,
      hull: large,
    }),
    waits = at(14, -look.waitM),
    lane = (...others: ReturnType<typeof at>[]) =>
      gateLane(gate, look, large, others);
  expect(lane()).toBe(14);
  expect(lane(waits)).toBe(14);
  expect(lane(at(-14, -look.waitM))).toBe(-14);
  expect(lane(waits, at(-14, -look.waitM))).toBeUndefined();
  expect(lane(at(0, -look.waitM, 1))).toBeUndefined();
  // Beside the way, and never where somebody stands already.
  const all = [waits, at(-14, -look.waitM)];
  for (let i = 0; i < 9; i++) {
    const { x, y } = gateBeside(gate, look, large, all);
    for (const one of all)
      expect(Math.hypot(one.x - x, one.y - y)).toBeGreaterThan(64);
    all.push({ ...at(0, 0), x, y });
  }
});

it("travels longer to places that are farther away", () => {
  const { x, y } = ACUBENS.gate;
  // Owner: about 10 seconds to the nearest system, 10 to 15 to the near ones.
  expect(jumpTravelSeconds(Math.hypot(x, y))).toBeCloseTo(10, 0);
  expect(jumpTravelSeconds(1.2e9)).toBeCloseTo(15, 0);
  // From one corner of the map to the other.
  expect(jumpTravelSeconds(2.83e9)).toBe(45);
  expect(jumpTravelSeconds(NaN)).toBe(jumpTravelSeconds(0));
});

it("takes nothing at a wild gate, whatever the size and the money", () => {
  for (const size of ["S", "M", "L"] as const)
    expect(gateFare(GATE_LOOKS.wild!.fares, size, HOME_SYSTEM, 0)).toEqual({
      fare: 0,
      short: 0,
    });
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

it("uses both ends for ship size independently of fare", () => {
  const { halves, ring, wild } = GATE_LOOKS;
  expect(gateSizeAdvice(halves!, "L", ring!)).toBeUndefined();
  expect(gateSizeAdvice(halves!, "XL")).toContain("size L");
  expect(gateSizeAdvice(halves!, "L", wild!)).toContain("size M");
  expect(gateSizeAdvice(wild!, "M")).toBeUndefined();
});
