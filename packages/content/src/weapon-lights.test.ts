import { expect, it } from "vitest";
import { lampClipSeconds, lampLevel, type WeaponLights } from "./weapon-lights";

const gun: WeaponLights = {
  rest: { emit: 0.5, heat: 0 },
  clips: {
    fire: {
      emit: [
        [0, 0.5],
        [2, 3],
        [12, 0.5],
      ],
    },
    reload: {
      emit: [
        [0, 0.5],
        [6, 0.1],
        [24, 0.5],
      ],
    },
  },
  states: { empty: { emit: 0.05 }, hot: { emit: 0.8, heat: 1 } },
  heat: { perShot: 0.1, coolS: 2, showAt: 0.5 },
};

it("rests, follows a clip key by key and ends where it began", () => {
  expect(lampLevel(gun, "emit", {})).toBe(0.5);
  expect(lampLevel(gun, "heat", {})).toBe(0);
  expect(lampLevel(gun, "unknown", {})).toBe(1);
  expect(lampLevel(gun, "emit", { clip: "fire", seconds: 0 })).toBe(0.5);
  expect(lampLevel(gun, "emit", { clip: "fire", seconds: 1 / 24 })).toBeCloseTo(
    1.75,
  );
  expect(lampLevel(gun, "emit", { clip: "fire", seconds: 9 })).toBe(0.5);
  expect(lampClipSeconds(gun, "fire")).toBe(0.5);
  expect(lampClipSeconds(gun, "vent")).toBe(0);
});
it("goes dark when empty, but not while the reload tells its own story", () => {
  expect(lampLevel(gun, "emit", { empty: true })).toBe(0.05);
  expect(
    lampLevel(gun, "emit", { empty: true, clip: "reload", seconds: 1 }),
  ).toBe(0.5);
});
it("glows with heat only past the point where it shows", () => {
  expect(lampLevel(gun, "heat", { heat: 0.5 })).toBe(0);
  expect(lampLevel(gun, "heat", { heat: 1 })).toBe(1);
  expect(lampLevel(gun, "emit", { heat: 1 })).toBeCloseTo(0.8);
});
it("never flashes hard when flashing is reduced", () => {
  const at = { clip: "fire", seconds: 2 / 24 };
  expect(lampLevel(gun, "emit", at)).toBe(3);
  expect(lampLevel(gun, "emit", { ...at, reducedFlashing: true })).toBe(1.4);
});
