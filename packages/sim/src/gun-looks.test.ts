import { expect, it } from "vitest";
import { gunSkins, isGunLook } from "@sidereal/content/gun-looks";
import { MILITARY_GUNS } from "@sidereal/content/military-guns";
import { rollGunLook } from "./gun-looks";

it("draws every mark and every skin of a gun, always one that exists", () => {
  for (const { id } of MILITARY_GUNS) {
    const looks = Array.from({ length: 400 }, (_, i) =>
      rollGunLook(`seed-${i}`, id, "found"),
    );
    expect(looks.every((look) => look.mark > 0 && isGunLook(id, look))).toBe(
      true,
    );
    expect(new Set(looks.map((l) => l.mark)).size).toBe(4);
    expect(new Set(looks.map((l) => l.skin))).toEqual(
      new Set(["", ...gunSkins(id)]),
    );
  }
});
it("gives the same look for the same seed, own colours to crafted guns and nothing to other items", () => {
  const roll = (source: "found" | "crafted" | "shop", id = "revet-ballistic") =>
    Array.from({ length: 40 }, (_, i) => rollGunLook(`s${i}`, id, source));
  expect(roll("found")).toEqual(roll("found"));
  expect(roll("crafted").every((l) => l.mark && !l.skin)).toBe(true);
  // The shop window shows the usual look, so that is what the buyer gets.
  expect(roll("shop").every((l) => !l.mark && !l.skin)).toBe(true);
  expect(roll("found", "medkit").every((l) => !l.mark && !l.skin)).toBe(true);
});
