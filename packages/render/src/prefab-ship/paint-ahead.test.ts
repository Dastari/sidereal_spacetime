import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { moldedLightRig } from "../molded-plastic";
import { shaderBudget } from "../shader-budget";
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

  spy.mockRestore();
  engine.dispose();
});

test("the torn hull of the shared surfaces is made behind the loading screen, and waits for quiet in play", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    hull = CreateBox("hull", {}, scene),
    budget = shaderBudget(scene),
    stands = () => scene.meshes.filter((m) => m.name === "ship-shader").length,
    picture = async () => {
      frame++;
      scene.onAfterRenderObservable.notifyObservers(scene);
      await Promise.resolve();
      await Promise.resolve();
    };
  let frame = 0,
    ready = false;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const spy = vi
    .spyOn(Mesh.prototype, "isReady")
    .mockImplementation(() => ready);
  const wears = () => {
    hull.material = new PBRMaterial("surface", scene);
    return [{ mesh: hull, role: "equipment", coloured: true }];
  };

  budget.cover(true);
  const ahead = paintAhead(scene);
  void ahead.askEarly(wears());
  // The lamps of the scene come after the ship.
  expect(stands()).toBe(0);
  await picture();
  expect(stands()).toBe(1);
  ready = true;
  await picture();
  // They can change until the screen opens, and then it is another shader.
  expect(stands()).toBe(1);
  budget.cover(false);
  await picture();
  expect(stands()).toBe(0);

  // Built again in play, just after the view has changed.
  ready = false;
  budget.hold(true, false);
  void ahead.askEarly(wears());
  await picture();
  ahead.step();
  expect(stands()).toBe(0);
  budget.hold(false, false);
  await picture();
  ahead.step();
  expect(stands()).toBe(1);
  spy.mockRestore();
  engine.dispose();
});

test("paintAhead re-checks when vertex buffer kinds or strides change and keeps late-material asks", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    mat = new PBRMaterial("hull", scene),
    mesh = new Mesh("tri", scene);
  mesh.setVerticesData("position", [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  mesh.setIndices([0, 1, 2]);
  let picture = 0,
    compiled = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => ++picture);
  const spy = vi.spyOn(Mesh.prototype, "isReady").mockImplementation(() => {
    compiled++;
    return true;
  });
  const ahead = paintAhead(scene);
  // Material assigned after ask() must still be compiled when step() runs.
  ahead.ask([{ mesh, role: "hull", coloured: false }]);
  mesh.material = mat;
  ahead.step();
  expect(compiled).toBe(1);
  // Adding normals and UVs without changing vertex count must compile a new shader.
  mesh.setVerticesData("normal", [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  mesh.setVerticesData("uv", [0, 0, 1, 0, 0, 1]);
  ahead.ask([{ mesh, role: "hull", coloured: false }]);
  ahead.step();
  expect(compiled).toBe(2);
  // Changing color buffer stride from 3 to 4 must also compile a new shader.
  mesh.setVerticesData("color", [1, 1, 1, 1, 1, 1, 1, 1, 1], false, 3);
  ahead.ask([{ mesh, role: "hull", coloured: false }]);
  ahead.step();
  expect(compiled).toBe(3);
  mesh.setVerticesData("color", [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], false, 4);
  ahead.ask([{ mesh, role: "hull", coloured: false }]);
  ahead.step();
  expect(compiled).toBe(4);
  spy.mockRestore();
  engine.dispose();
});
