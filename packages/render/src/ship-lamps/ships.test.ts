import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { volumeGeometry } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipLampPlaces } from "@sidereal/sim/ship-lamps";
import { createAppearFades } from "../appear-fade";
import {
  createShipLampSources,
  fillOutline,
  withoutRoofLamps,
  type LampShip,
} from "./ships";

const area = (p: readonly (readonly [number, number])[]) =>
  Math.abs(
    p.reduce((sum, [x, y], i) => {
      const [u, v] = p[(i + 1) % p.length]!;
      return sum + (x * v - u * y) / 2;
    }, 0),
  );

it("fills most of every hull with a few boxes and leaves its lamps outside", () => {
  for (const plan of [prefabById("fed.s.wren-plan")!, ...SHIP_PLANS]) {
    // Lamps on the roof stand above the boxes.
    const heads = shipLampPlaces(plan, defaultPrefabComponentCatalog()).filter(
      (l) => l.out !== undefined,
    );
    for (const volume of plan.volumes) {
      const { outline } = volumeGeometry(volume),
        boxes = fillOutline(outline?.outer ?? []);
      expect(boxes.length).toBeLessThanOrEqual(3);
      for (const { x, y } of boxes)
        for (const { head } of heads)
          expect(
            head[0] > x[0] &&
              head[0] < x[1] &&
              head[1] > y[0] &&
              head[1] < y[1],
            `${plan.id} ${volume.id}`,
          ).toBe(false);
      if (volume.kind === "hull" && outline)
        expect(
          boxes.reduce(
            (sum, { x, y }) => sum + (x[1] - x[0]) * (y[1] - y[0]),
            0,
          ) / area(outline.outer),
          `${plan.id} ${volume.id}`,
        ).toBeGreaterThan(0.6);
    }
  }
});

it("takes the roof lamps of the own ship away with its roof, and no others (#1717)", () => {
  const doc = prefabById("fed.l.bastion-plan")!,
    ship = (id: string, own: boolean) =>
      ({ id, doc, own, state: undefined }) as unknown as LampShip,
    shown = createShipLampSources().step(
      [ship("own", true), ship("other", false)],
      0.1,
    ),
    left = withoutRoofLamps(shown),
    onRoof = (id: string) =>
      left.filter((l) => l.ship.id === id && l.place.out === undefined).length;
  expect(onRoof("own")).toBe(0);
  expect(onRoof("other")).toBeGreaterThan(0);
  expect(left.some((l) => l.ship.id === "own")).toBe(true);
});

it("throws no shadow while a ship waits to be drawn, and all of it when it begins to leave (#1841)", () => {
  const scene = new Scene(new NullEngine()),
    fades = createAppearFades(scene),
    root = new TransformNode("ship", scene),
    doc = prefabById("fed.s.wren-plan")!,
    boxes = () => [...createShipLampSources().hulls([{ doc, root }])];
  fades.settle();
  for (let ms = 0; ms <= 1000; ms += 100) fades.step(ms);
  const whole = boxes();
  let ready = false;
  fades.arrive(root, () => ready);
  fades.step(1100);
  expect(boxes()).toEqual([]);
  ready = true;
  for (let ms = 1200; ms <= 1800; ms += 100) fades.step(ms);
  expect(boxes()).toEqual(whole);
  fades.leave(root, () => {});
  expect(boxes()).toEqual(whole);
});
