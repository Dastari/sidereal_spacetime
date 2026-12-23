import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { createShipShutters } from "./shutters";

it("closes over the shown windows from bow to stern, on a turned ship too", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode("ship", scene);
  root.position.set(40, 0, -7);
  root.rotation.y = 1.1;
  const glass = new PBRMaterial("glass_canopy", scene),
    paint = new PBRMaterial("primary", scene);
  const add = (name: string, z: number, material: PBRMaterial) => {
    const mesh = CreateBox(name, { size: 1 }, scene);
    mesh.parent = root;
    mesh.position.z = z;
    mesh.material = material;
    return mesh;
  };
  const bow = add("bow", -5, glass);
  add("stern", 5, glass);
  add("wall", 0, paint);
  add("deck window", 0, glass).setEnabled(false);
  const shutters = createShipShutters(root, SHIP_THEMES.federation.slots);
  const made = () =>
    scene.meshes.filter(({ name }) => name.startsWith("ship-shutter:"));
  shutters.update(0);
  expect(made()).toHaveLength(0);

  shutters.update(0.5);
  expect(made().map(({ name }) => name)).toEqual([
    "ship-shutter:bow",
    "ship-shutter:stern",
  ]);
  const plane = made()[0]!.material!.clipPlane!;
  const open = (z: number) =>
    plane.signedDistanceTo(
      Vector3.TransformCoordinates(new Vector3(0, 0, z), root.getWorldMatrix()),
    ) > 0;
  expect([open(-5), open(5)]).toEqual([false, true]);
  // Two centimetres in front of the pane it covers.
  const size = made()[0]!.getBoundingInfo().boundingBox.extendSize;
  expect(size.x).toBeCloseTo(0.522);

  shutters.update(1);
  expect([open(-5), open(5)]).toEqual([false, false]);
  bow.setEnabled(false);
  expect(made()[0]!.isEnabled()).toBe(false);
  shutters.update(0);
  expect(made()[1]!.isEnabled()).toBe(false);
  shutters.dispose();
  expect(made()).toHaveLength(0);
  engine.dispose();
});
