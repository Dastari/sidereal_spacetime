import { expect, test } from "vitest";
import { progressState } from "./progress";

const day = 20_000,
  now = day * 86_400_000 + 5;
const row = {
  characterId: "me",
  experience: 380n,
  day,
  dayBonus: 640,
  gainSequence: 0n,
  gainDeed: "",
  gainSkill: "",
  gainAmount: 0,
};

test("reads only the active character's row, and shows nothing without one", () => {
  expect(progressState("other", [row], [], [], now)).toBeUndefined();
  expect(progressState(undefined, [row], [], [], now)).toBeUndefined();
  expect(progressState("me", [], [], [], now)).toBeUndefined();
  expect(
    progressState(
      "me",
      [{ ...row, gainSequence: 4n, gainDeed: "Kill", gainSkill: "gunnery" }],
      [
        { skill: "gunnery", experience: 170n },
        { skill: "from-a-newer-server", experience: 9n },
      ],
      [{ node: "patch-up" }, { node: "cool-hands" }],
      now,
    ),
  ).toEqual({
    characterId: "me",
    experience: 380,
    skills: { gunnery: 170 },
    owned: ["cool-hands", "patch-up"],
    dayBonusLeft: 360,
    gain: { sequence: 4, deed: "Kill", skill: "gunnery", amount: 0 },
  });
});

test("the daily bonus is whole again on the next UTC day", () => {
  const read = (at: number) => progressState("me", [row], [], [], at);
  expect(read(now)?.dayBonusLeft).toBe(360);
  expect(read(now + 86_400_000)?.dayBonusLeft).toBe(1000);
  expect(read(now)?.gain).toBeUndefined();
});
