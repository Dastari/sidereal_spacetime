import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { createAppearFades } from "../appear-fade";
import {
  createShipLampSources,
  withoutRoofLamps,
  type LampShip,
} from "./ships";

it("projects the full Wren outline, with both wings, in its moving frame", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    doc = prefabById("fed.s.wren-plan")!;
  root.position.set(30, 0, -12);
  root.rotation.y = Math.PI / 2;
  const [hull] = createShipLampSources().hulls([{ doc, root }]);
  expect(hull).toMatchObject({ x: 30, z: -12, sin: -1, source: root });
  const edges = hull!.outline.edges;
  const across = edges.filter((_, i) => i % 2 === 0);
  expect(Math.max(...across) - Math.min(...across)).toBe(12);
  const along = edges.filter((_, i) => i % 2 === 1);
  expect(Math.max(...along) - Math.min(...along)).toBe(14);
  scene.dispose();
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
    shadows = () => [...createShipLampSources().hulls([{ doc, root }])];
  fades.settle();
  for (let ms = 0; ms <= 1000; ms += 100) fades.step(ms);
  const whole = shadows();
  let ready = false;
  fades.arrive(root, () => ready);
  fades.step(1100);
  expect(shadows()).toEqual([]);
  ready = true;
  for (let ms = 1200; ms <= 1800; ms += 100) fades.step(ms);
  expect(shadows()).toEqual(whole);
  fades.leave(root, () => {});
  expect(shadows()).toEqual(whole);
});
