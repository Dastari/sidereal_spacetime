import { expect, it } from "vitest";
import { JUMP_PEAK, jumpDriveMoment, type JumpDriveState } from "./clock";

const drive = (part: Partial<JumpDriveState>): JumpDriveState => ({
  phase: "idle",
  part: 0,
  charge: 0,
  fuel: 1,
  tank: "large",
  damaged: false,
  ...part,
});

it("shows each state of the drive with its own clip", () => {
  const clip = (part: Partial<JumpDriveState>) =>
    jumpDriveMoment(drive(part), 1).clip;
  expect(clip({})).toBe("idle");
  expect(clip({ dark: true })).toBe("off");
  expect(clip({ phase: "charging", charge: 0.5 })).toBe("charge");
  expect(clip({ phase: "charging", charge: 1 })).toBe("hold");
  expect(clip({ phase: "transit" })).toBe("jump");
  expect(clip({ phase: "cooldown", part: 0.5 })).toBe("cooldown");
  expect(clip({ damaged: true })).toBe("damaged");
  expect(clip({ destroyed: true })).toBe("destroyed");
});

it("waits with the largest ball while the ship travels", () => {
  const t = (phase: string, part: number) =>
    jumpDriveMoment(drive({ phase, part }), 0).t;
  expect(t("opening", 1)).toBeCloseTo(JUMP_PEAK);
  expect(t("transit", 0.7)).toBeCloseTo(JUMP_PEAK);
  expect(t("exit", 0)).toBeCloseTo(JUMP_PEAK);
  expect(t("exit", 1)).toBeCloseTo(1);
});

it("never flickers: the light changes slowly in every clip", () => {
  for (const part of [
    { phase: "charging" },
    { phase: "cooldown" },
    { damaged: true },
    {},
  ])
    for (let s = 0; s < 8; s += 1 / 30) {
      const at = (sec: number) =>
        jumpDriveMoment(
          drive({ ...part, charge: sec / 15, part: sec / 600 }),
          sec,
        );
      const a = at(s),
        b = at(s + 1 / 30);
      expect(Math.abs(a.glow - b.glow)).toBeLessThan(0.05);
      expect(Math.abs(a.rim - b.rim)).toBeLessThan(0.05);
    }
});
