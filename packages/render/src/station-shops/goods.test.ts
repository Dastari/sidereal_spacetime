import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { NELCYNDA_FURNISH } from "@sidereal/content/station-furnish";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { expect, it } from "vitest";
import { createShopGoods, seatGood } from "./goods";

it("lays a long engine along its stand at its real size (#885)", () => {
  const engine: [number, number, number] = [2, 1.92, 4.63],
    stand: [number, number, number] = [5.1, 2.9, 2.1];
  expect(seatGood(engine, stand, "flat", false, true).size).toEqual([
    4.63, 1.92, 2,
  ]);
  // Goods on a shelf still show their front.
  expect(seatGood(engine, stand, "flat").size[2]).toBeCloseTo(2.1);
});

it("takes the goods away with a shelf that hangs on a low wall", () => {
  const shop = STATION_SHOPS.find(
    (s) =>
      "room" in s.place &&
      s.place.room === "store" &&
      s.planId === NELCYNDA_PLAN.id,
  )!;
  const home = { plan: NELCYNDA_PLAN, furnish: NELCYNDA_FURNISH };
  const { pieces } = shopLayout(home, shop)!;
  const scene = new Scene(new NullEngine());
  const made = createShopGoods(scene).show(
    shopLayout(home, shop)!,
    new TransformNode("wing", scene),
  );
  const on = () =>
    pieces
      .filter((p) => p.hung)
      .map((p) => scene.getNodeByName(`shop-group:${p.id}`)!.isEnabled());
  expect(on().length).toBeGreaterThan(2);
  // The wall behind the customer side that looks to -Y.
  made.setWallLow([0, -1], true);
  expect(on()).toContain(false);
  made.setWallLow([0, -1], false);
  expect(on()).not.toContain(false);
  scene.dispose();
});
