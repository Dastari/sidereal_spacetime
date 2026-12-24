import { expect, test } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createShipDesign } from "./design";
import { orderView } from "./view";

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
  expect(orderView(design, () => 600).total).toBe(600);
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
