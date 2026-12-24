import { describe, expect, it } from "vitest";
import { jumpDriveMoment, type JumpDriveState } from "./clock";

const at = (state: Partial<JumpDriveState>, seconds = 0, still = false) =>
  jumpDriveMoment(
    {
      phase: "standby",
      part: 0,
      charge: 0,
      fuel: 1,
      tank: "large",
      damaged: false,
      ...state,
    },
    seconds,
    still,
  );
describe("the light of a jump drive", () => {
  it("fills with the energy that the drive has, not with the time", () => {
    const low = at({ phase: "charging", part: 0.9, charge: 0.2 });
    expect(low).toMatchObject({ clip: "charge", t: 0.2 });
    expect(at({ phase: "charging", charge: 1 }).glow).toBeGreaterThan(
      2 * low.glow,
    );
  });
  it("goes from the charge through the jump without a leap", () => {
    const steps = [
      { phase: "opening", part: 1 },
      { phase: "transit", part: 0 },
      { phase: "transit", part: 1 },
      { phase: "exit", part: 0 },
    ].map((state) => at(state));
    for (const { clip, t, glow } of steps) {
      expect(clip).toBe("jump");
      expect(t).toBeCloseTo(0.3);
      expect(glow).toBeCloseTo(2.25);
    }
  });
  it("keeps its flaps open for the whole cooldown", () => {
    for (const part of [0.002, 0.5, 0.98]) {
      const { clip, t } = at({ phase: "cooldown", part });
      expect(clip).toBe("cooldown");
      expect(t).toBeGreaterThan(0.12);
      expect(t).toBeLessThan(0.82);
    }
    expect(at({ phase: "cooldown", part: 1 }).t).toBeCloseTo(1);
  });
  it("shows a hit, and rests when the player wants little motion", () => {
    expect(at({ damaged: true }, 1).clip).toBe("damaged");
    expect(at({}, 1.3, true)).toEqual(at({}, 2.9, true));
  });
});
