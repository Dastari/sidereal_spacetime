import { expect, test } from "vitest";
import { evaSteering } from "./steering";
test("EVA steering is keyboard-only and clears facing on release or block", () => {
  for (const mode of ["hold", "free"]) {
    const released = evaSteering(new Set(), mode, 1.2, false);
    expect(released).toMatchObject({
      active: false,
      facing: 1.2,
      intent: { dx: 0, dy: 0, turn: 0 },
    });
    const keyboard = evaSteering(new Set(["KeyW", "KeyA"]), mode, 0, false);
    expect(keyboard.facing).toBe(mode === "hold" ? 0.8 : 0);
    expect(keyboard.intent.dx).toBeCloseTo(0);
    expect(keyboard.intent.dy).toBe(1);
    expect(keyboard.intent.turn).toBe(1);
    expect(keyboard.active).toBe(mode === "hold");
    const strafe = evaSteering(new Set(["ShiftLeft", "KeyD"]), mode, 0, false);
    expect(strafe.intent.dx).toBe(1);
    expect(strafe.intent.turn).toBe(0);
    expect(strafe.active).toBe(false);
    const blocked = evaSteering(new Set(["KeyW", "KeyA"]), mode, 0, true);
    expect(blocked.active).toBe(false);
    expect(blocked.intent).toEqual({
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
    });
  }
});
