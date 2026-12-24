import { expect, test } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createShipDesign, hasFloorFor } from "./design";
import { orderView, shelfGroups } from "./view";

const open = () => createShipDesign(WREN_PLAN, defaultPrefabComponentCatalog());

test("a second bunk goes in where the lockers stood, and undo brings all back", () => {
  const design = open();
  design.pick("crew-bunk.sm");
  design.turnHeld(3);
  design.point([7, 3]);
  expect(design.preview()?.why).toBeTruthy();
  expect(design.place()).not.toEqual([]);
  expect(design.takeOut("locker-a")).toEqual([]);
  expect(design.takeOut("locker-b")).toEqual([]);
  design.lift("table");
  design.point([6.3, 1.45]);
  expect(design.place()).toEqual([]);
  design.pick("crew-bunk.sm");
  design.turnHeld(3);
  design.point([7, 3]);
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);
  expect(orderView(design, () => ({ price: 600, left: 5 })).total).toBe(600);
  while (design.undoLabel) design.undo();
  expect(design.ship).toEqual(WREN_PLAN);
  while (design.redoLabel) design.redo();
  expect(design.pieces.filter((p) => p.what === "crew-bunk.sm")).toHaveLength(
    2,
  );
});
test("a swap offers only what fits in that place", () => {
  const design = open(),
    drive = design.pieces.find((p) => p.what === "thrust-block.sm")!;
  design.startSwap(drive.id, [
    "thrust-block.sm",
    "thrust-block.xl",
    "reactor.sm",
  ]);
  expect(design.swapping).toEqual([]);
  const gun = design.pieces.find((p) => p.what === "autocannon.sm")!;
  design.startSwap(gun.id, ["pd-turret.sm", "reactor.sm", "autocannon.sm"]);
  expect(design.swapping).not.toContain("reactor.sm");
  expect(design.swapping).not.toContain("autocannon.sm");
});
test("the list has outside parts too, and says why a part cannot be had", () => {
  const design = open(),
    groups = shelfGroups(
      design,
      (id) => ({
        price: 100,
        left: id === "battery.sm" ? 0 : 5,
        again: "in 2 h",
      }),
      () => 10,
    ),
    part = (id: string) =>
      groups.flatMap((g) => g.parts).find((p) => p.id === id)!;
  expect(part("battery.sm").off).toBe("Sold out, more in 2 h");
  expect(part("crew-bunk.sm")).toMatchObject({ size: "2 × 1 tiles" });
  expect(part("crew-bunk.sm").off).toBeUndefined();
  expect(hasFloorFor(design, [4, 4])).toBe(true);
  expect(hasFloorFor(design, [12, 12])).toBe(false);
  // It has guns of this kind on every mount, and no place at all for a large drive.
  expect(part("autocannon.sm").off).toBe("Already in every place for it");
  expect(part("thrust-block.xl").off).toBe("No place for it on this ship");
  for (const p of groups.flatMap((g) => g.parts))
    expect(p.picture ?? p.id, p.id).toBeTruthy();
});
test("an outside part replaces one of its kind and size", () => {
  const design = open(),
    gun = design.pieces.find((p) => p.id === "guns-a")!;
  design.pick("laser-cannon.sm");
  expect(design.fitting?.places.map(({ id }) => id)).toContain(gun.id);
  expect(design.fitInto(gun.id)).toEqual([]);
  // Two guns on one mount have to be alike, so both change.
  expect(design.pieces.some((p) => p.id.startsWith("guns-"))).toBe(false);
  expect(
    design.pieces.filter((p) => p.what === "laser-cannon.sm"),
  ).toHaveLength(2);
  expect(design.fitting).toBeUndefined();
});
