import { expect, it } from "vitest";
import {
  CHARACTER_COMPONENT_SETS,
  CHARACTER_EQUIPMENT_SLOTS,
} from "./character-components";
import { ARSENAL_PARTS } from "./crew-arsenal";
import { CREW_STUDY, crewStudyEquipment } from "./crew-study";
import {
  CREW_WARDROBE,
  evaMissingNames,
  evaPieceHelps,
  evaRating,
  evaSuitCheck,
  isMaglockBoots,
  isVisoredHelmet,
} from "./crew-wardrobe";
import { rateEvaSet, visorContract } from "./eva-rating";
import { INVENTORY_DEFINITIONS } from "./inventory";

const wearable = INVENTORY_DEFINITIONS.filter(
  (d) => d.equipSlot && d.equipSlot !== "hand",
);
const drawn = (d: { id: string; equipSlot?: string }) =>
  crewStudyEquipment(d.equipSlot!, d.id)?.id;

/** Every set a player can own: the crew role sets and the wardrobe sets. */
const SETS = new Map<string, { id: string; slot: string }[]>(
  Object.entries(CHARACTER_COMPONENT_SETS).map(([role, pieces]) => [
    role,
    Object.entries(pieces).map(([slot, id]) => ({ id: `crew-${id}`, slot })),
  ]),
);
for (const item of CREW_WARDROBE)
  // A single piece is no set; `crew-arsenal.test.ts` compares it with the set of its model.
  if (item.set && !item.ratedWith)
    SETS.set(item.set, [
      ...(SETS.get(item.set) ?? []),
      { id: `wardrobe-${item.id}`, slot: item.slot },
    ]);

it("a drawn helmet with face glass always has a visor that opens; a lamp or goggles are no visor", () => {
  // The hard hat paints its brow lamp with the glass colour, and the others have goggles or slits.
  // None has a window that shuts.
  const NO_WINDOW =
    /^(headwear\.hardhat_lamp|armor\.helmet\.(?:picket|skiff|strider|spiral)\..+|epic\.ridgeline\.helmet)$/;
  const glass = Object.entries(CREW_STUDY.parts)
    .filter(([, p]) => p.slot === "helmet" && p.palette.visor)
    .map(([id]) => id);
  expect(
    glass.filter((id) => !visorContract(id) && !NO_WINDOW.test(id)),
  ).toEqual([]);
  for (const id of glass) {
    const visor = visorContract(id);
    if (!visor) continue;
    expect(CREW_STUDY.parts[id].visor).toEqual(visor);
    expect(Object.keys(visor.open).sort()).toEqual([...visor.nodes].sort());
    expect(visor.seconds).toBeGreaterThanOrEqual(0.25);
    expect(visor.seconds).toBeLessThanOrEqual(0.4);
    for (const node of visor.nodes) {
      expect(node).toMatch(/^part\.visor/);
      // At most one turning axis, so that half way is well defined in both directions.
      const { rotateDeg, translate } = visor.open[node];
      expect(rotateDeg.filter(Boolean).length).toBeLessThanOrEqual(1);
      expect([...rotateDeg, ...translate].some(Boolean)).toBe(true);
    }
    // A closed helmet covers the face; the game shows the head again when it opens.
    expect(CREW_STUDY.parts[id].covers).toContain("head");
  }
});

it("an owned helmet is an EVA helmet exactly when its drawn shape has a moving visor", () => {
  const helmets = wearable.filter((d) => d.equipSlot === "helmet");
  expect(helmets.length).toBeGreaterThan(20);
  for (const d of helmets)
    expect(isVisoredHelmet(d.id), d.id).toBe(!!visorContract(drawn(d)));
  expect(
    helmets
      .filter((d) => isVisoredHelmet(d.id) && !ARSENAL_PARTS[drawn(d)!])
      .map((d) => d.id),
  ).toEqual([
    "crew-medic-helmet",
    "crew-pilot-helmet",
    "crew-marine-helmet",
    "wardrobe-suit-helmet",
    "wardrobe-study-eva-medic-helmet",
    "wardrobe-study-eva-pilot-helmet",
    "wardrobe-study-eva-marine-helmet",
    "wardrobe-study-eva-salvage-helmet",
    "wardrobe-study-eva-recon-helmet",
  ]);
});

it("every full set with a visored helmet is an EVA suit, and no other set is", () => {
  for (const [name, set] of SETS) {
    const helmet = set.find((p) => p.slot === "helmet");
    const visor =
      !!helmet && !!visorContract(drawn({ ...helmet, equipSlot: "helmet" }));
    expect(evaSuitCheck(set).ready, name).toBe(visor);
    for (const { id, slot } of set) {
      const rating = evaRating(id);
      if (!visor) {
        expect(rating, id).toBeUndefined();
        continue;
      }
      expect(!!rating?.helmet, id).toBe(slot === "helmet");
      expect(!!rating?.pack, id).toBe(slot === "back");
      expect(isMaglockBoots(id), id).toBe(slot === "boots");
      // Each piece alone is not a suit, and the set without it is not one, except optional boots
      // under a suit body.
      expect(evaSuitCheck([{ id, slot }]).ready).toBe(false);
      if (rating && !set.some((p) => p.slot === "uniform"))
        expect(evaSuitCheck(set.filter((p) => p.id !== id)).ready, id).toBe(
          false,
        );
    }
  }
});

it("nobody loses protection they had before #475", () => {
  // The rated items of 2026-12-22, before the rating was derived.
  const before = [
    ...["body", "helmet", "pack", "boots"].map((p) => `wardrobe-suit-${p}`),
    ...["medic", "pilot", "marine", "salvage", "recon"].flatMap((family) =>
      ["chest", "legs", "gloves", "boots", "helmet", "back"].map(
        (slot) => `wardrobe-study-eva-${family}-${slot}`,
      ),
    ),
  ];
  const now = wearable
    .filter((d) => evaRating(d.id) && !ARSENAL_PARTS[drawn(d) ?? ""])
    .map((d) => d.id);
  expect(before.filter((id) => !now.includes(id))).toEqual([]);
  expect(now.filter((id) => !before.includes(id)).sort()).toEqual(
    ["marine", "medic", "pilot"].flatMap((role) =>
      ["back", "boots", "chest", "gloves", "helmet", "legs"].map(
        (slot) => `crew-${role}-${slot}`,
      ),
    ),
  );
});

it("mixed sets work by what each piece covers, and the warning names what is missing", () => {
  const mixed = [
    { slot: "helmet", id: "wardrobe-study-eva-salvage-helmet" },
    { slot: "chest", id: "crew-medic-chest" },
    { slot: "legs", id: "wardrobe-study-eva-recon-legs" },
    { slot: "gloves", id: "crew-pilot-gloves" },
    { slot: "boots", id: "wardrobe-suit-boots" },
    { slot: "back", id: "crew-marine-back" },
  ];
  expect(evaSuitCheck(mixed)).toEqual({ ready: true, missing: [] });
  expect(evaMissingNames(mixed)).toEqual([]);
  const without = (...slots: string[]) =>
    mixed.filter((p) => !slots.includes(p.slot));
  expect(evaMissingNames(without("gloves", "back"))).toEqual([
    "sealed gloves",
    "EVA jetpack",
  ]);
  expect(evaMissingNames([])).toEqual([
    "pressure suit",
    "helmet with a visor",
    "EVA jetpack",
  ]);
  expect(evaPieceHelps("crew-marine-gloves", without("gloves"))).toBe(true);
  expect(evaPieceHelps("crew-marine-gloves", mixed)).toBe(false);
  expect(evaPieceHelps("crew-salvage-gloves", [])).toBe(false);
  // A piece in the wrong slot covers nothing.
  expect(
    evaSuitCheck(mixed.map((p) => ({ ...p, slot: "hand" }))).missing,
  ).toHaveLength(3);
});

it("a set rates itself from its helmet alone: a new set needs no list entry", () => {
  const pieces = (part?: string) =>
    CHARACTER_EQUIPMENT_SLOTS.filter((s) => s !== "uniform").map((slot) => ({
      id: `new-${slot}`,
      slot,
      part: slot === "helmet" ? part : undefined,
    }));
  expect([...rateEvaSet(pieces("armor.helmet.t1")).keys()].sort()).toEqual([
    "new-back",
    "new-boots",
    "new-chest",
    "new-gloves",
    "new-helmet",
    "new-legs",
  ]);
  for (const part of [undefined, "headwear.nv_helmet", "toString"])
    expect(rateEvaSet(pieces(part)).size).toBe(0);
});
