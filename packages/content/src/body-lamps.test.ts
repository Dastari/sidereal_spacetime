import { expect, it } from "vitest";
import { hasGunLamp } from "./body-lamps";
import { GUN_MARKS } from "./gun-looks";
import { GUN_LAMP_URL, gunLampGlass, gunLampPlace } from "./gun-lamp-model";
import { crewModelUrls } from "./crew-study";
import { MILITARY_GUNS } from "./military-guns";

it("shows a lamp on every gun that has one: the clip-on lamp, or the one in its own model", () => {
  const own = ["outrider", "stockade", "escarp"].map((g) => `${g}-ballistic`);
  for (const { id } of MILITARY_GUNS)
    for (const mark of GUN_MARKS)
      expect(!!gunLampPlace({ id, look: `${mark}.` }), `${id} ${mark}`).toBe(
        hasGunLamp(id) && !own.includes(id),
      );
  // Its light comes from its glass, not from the muzzle.
  for (const { id } of MILITARY_GUNS)
    expect(!!gunLampGlass({ id }), id).toBe(hasGunLamp(id));
  expect(own.every(hasGunLamp)).toBe(true);
  expect(crewModelUrls()).toContain(GUN_LAMP_URL);
});
