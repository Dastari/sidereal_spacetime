import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { moldedLightRig } from "../molded-plastic";
import { paintAhead } from "./paint-ahead";

test("a triangle stands in for the torn hull and the pieces of a whole ship, once for each paint", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    hull = CreateBox("hull", {}, scene);
  hull.material = new PBRMaterial("armour", scene);
  hull.receiveShadows = true;
  moldedLightRig(scene).include([hull]);
  const copy = hull.createInstance("copy"),
    asked: unknown[] = [];
  let ready = false,
    picture = 0;
  // The limit for the whole scene counts pictures, and nothing is drawn here.
  vi.spyOn(scene, "getFrameId").mockImplementation(() => ++picture);
  const spy = vi.spyOn(Mesh.prototype, "isReady").mockImplementation(function (
    this: Mesh,
    ...how
  ) {
    asked.push([
      ...[how, this.isVerticesDataPresent("color"), this.metadata.role],
      this.lightSources.length === hull.lightSources.length,
    ]);
    return ready;
  });
  const ahead = paintAhead(scene),
    wears = [
      { mesh: copy, role: "remote", coloured: true },
      { mesh: copy, role: "remote", coloured: false },
      { mesh: hull, role: "equipment", coloured: false },
    ],
    stands = () => scene.meshes.filter((m) => m.name === "ship-shader");
  ahead.ask(wears);
  ahead.step();
  ahead.step();
  // One at a time, until the graphics card has it.
  expect(stands()).toHaveLength(1);
  ready = true;
  for (let i = 0; i < 5; i++) ahead.step();
  expect(asked).toEqual([
    [[true, true], true, "remote", true],
    [[true, true], true, "remote", true],
    [[true, true], true, "remote", true],
    [[true, true], false, "remote", true],
    [[true, false], false, "equipment", true],
  ]);
  expect(stands()).toHaveLength(0);
  expect(scene.materials).toContain(hull.material);
  // The next ship in the same paint asks for nothing.
  const next = paintAhead(scene);
  next.ask(wears);
  next.step();
  expect(asked).toHaveLength(5);

  // The paint of the shared surfaces does not wait for its turn.
  ready = false;
  hull.material = new PBRMaterial("surface", scene);
  void next.askNow(wears);
  expect(stands()).toHaveLength(3);
  scene.onAfterRenderObservable.notifyObservers(scene);
  await Promise.resolve();
  expect(stands()).toHaveLength(3);
  ready = true;
  scene.onAfterRenderObservable.notifyObservers(scene);
  await Promise.resolve();
  expect(stands()).toHaveLength(0);
  spy.mockRestore();
  engine.dispose();
});
