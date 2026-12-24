import { expect, test } from "vitest";
import { wornModel } from "@sidereal/content/item-models";
import {
  looseLook,
  mergeCrewAppearance,
  resolveCrewAppearance,
  wornColours,
} from "./appearance";
import { garmentPalette } from "./crew-study-outfit";
import { wornItemPalette } from "./worn-item-view";

test("legacy defaults are adult and neutral, while uniform changes preserve explicit personal choices", () => {
  expect(resolveCrewAppearance({})).toMatchObject({
    eyes: "#754c2b",
    expression: "neutral",
    faceDetail: "none",
    facialHair: "none",
    faceAge: "adult",
  });
  const personal = {
    bodyType: "female",
    hairStyle: "bob",
    skin: "#764e3b",
    hair: "#ff2497",
    eyes: "#29d9ef",
    expression: "determined",
    faceDetail: "scar",
    facialHair: "goatee",
    faceAge: "mature",
    faceVariant: "m_bold",
  } as const;
  const next = mergeCrewAppearance(
    { ...personal, outfit: "engineer", armor: "heavy", weapon: "rifle" },
    { outfit: "medic" },
  );
  expect(next).toMatchObject({ ...personal, outfit: "medic", weapon: "rifle" });
  expect(next.armor).toBeUndefined();
  expect(resolveCrewAppearance(next).armor).toBe("medical");
  expect(
    mergeCrewAppearance(next, {
      outfit: "captain",
      eyes: "#ff0000",
      facialHair: "none",
    }),
  ).toMatchObject({ ...personal, eyes: "#ff0000", facialHair: "none" });
  // Presets can still supply features until the character explicitly chooses them.
  expect(
    mergeCrewAppearance({ outfit: "engineer" }, { outfit: "scientist" }).hair,
  ).toBeUndefined();
});

test("omitted face shapes keep classic body defaults, explicit shapes survive body and uniform changes", () => {
  expect(resolveCrewAppearance({ bodyType: "male" }).faceVariant).toBe(
    "m_classic",
  );
  expect(resolveCrewAppearance({ bodyType: "female" }).faceVariant).toBe(
    "f_classic",
  );
  expect(
    resolveCrewAppearance({ bodyType: "female", faceVariant: "m_bold" })
      .faceVariant,
  ).toBe("m_bold");
  expect(() =>
    resolveCrewAppearance({ faceVariant: "missing" as never }),
  ).toThrow("Unknown crew face");
});

test("the starter pack has one look on the back, in the bag and on the floor, whatever else is worn", () => {
  const pack = { id: "field-pack", equipSlot: "back" };
  const model = wornModel(pack)!;
  for (const look of [{}, { suit: "#335577", accent: "#ffcc00" }])
    for (const uniform of ["", "crew-engineer-uniform", "crew-medic-uniform"]) {
      const own = {
        ...look,
        ...wornColours(look, [
          { definitionId: uniform, equipmentSlot: uniform && "uniform" },
        ]),
        equippedComponents: { back: model.id },
      };
      const worn = garmentPalette(own, model.part);
      expect(wornItemPalette(pack, model, own)).toEqual(worn);
      expect(looseLook(pack, look)!.suit).toBe(worn.suit_primary);
    }
});
