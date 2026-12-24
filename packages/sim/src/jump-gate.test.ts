import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { gateApproach, gateToWorld, gateWait, inGate } from "./jump-gate";

const gate = { x: 4000, y: -900, heading: 2.2 },
  look = GATE_LOOKS.halves!;

it("flies round the gate from every side, in at most three legs", () => {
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
        expect(Math.abs(from.side + (to.side - from.side) * t)).toBeGreaterThan(
          150,
        );
      }
      at = next;
    }
  }
});
