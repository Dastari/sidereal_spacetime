import { afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createBerthDrones } from "./berth-drones";

const engine = new NullEngine(),
  scene = new Scene(engine);
afterEach(() => engine.dispose());

it("shows the drones on a ship to its owner beside it, and leaves them to the deck of who is aboard", () => {
  const root = new TransformNode("hull", scene),
    drones = createBerthDrones(scene),
    hulls = () => [
      {
        ...{ id: "mine", root },
        doc: prefabById("fed.xs.fighter-plan")!,
        catalog: defaultPrefabComponentCatalog(),
      },
    ],
    bays = [
      {
        ...{ shipId: "mine", deviceId: "build-queue:mine" },
        dronesJson: JSON.stringify([
          { slot: 0, phase: "flying", position: [2, 1, 3], workMs: 0 },
        ]),
      },
    ];
  // Down on the floor of its hangar.
  root.position.set(40, -12, 7);
  root.rotation.y = 1;
  expect(drones.update(bays, "mine", hulls, 0.05, 0)).toBe(false);
  expect(drones.update(bays, "station", () => [], 0.05, 0)).toBe(false);
  expect(drones.update(bays, "station", hulls, 0.05, 0)).toBe(true);
  const at = scene.getTransformNodeByName("berth-drones")!;
  expect(at.position.asArray()).toEqual([40, -12, 7]);
  expect(at.rotation.y).toBe(1);
  // Done: one more frame takes them out of the picture.
  drones.update([], "station", hulls, 0.05, 50);
  expect(drones.update([], "station", hulls, 0.05, 100)).toBe(false);
  drones.dispose();
});
