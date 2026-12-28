import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { playback } from "../orbital-motion";
import { DARK_ROOM, roomPowerLight } from "./running-dark";
import { shipSystems, type ShipSystems } from "./orbital-systems";
import { bindCabinBounce, type CabinBounce } from "./orbital-bounce";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { createStaticMaterialFreeze } from "../static-material-freeze";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { Effect } from "@babylonjs/core/Materials/effect";

let engine: NullEngine;
afterEach(() => engine.dispose());

it("freezes CabinBounce materials in steady state and still updates uniforms on power or dark changes", () => {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("cabin-freeze", scene);
  const controls = playback();
  const mesh = CreateBox("deck", {}, scene);
  mesh.parent = root;
  mesh.metadata = { authoredStudy: true, role: "floor" };
  const mat = new PBRMaterial("deck", scene);
  mesh.material = mat;
  // Install plugins before simulating the first compiled effect. Adding a
  // plugin can dirty the material and require a new program.
  bindCabinBounce(mesh, mat, controls, [1, 0.5, 0], [0, 0.5, 1]);
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  const plugin = mat.pluginManager!.getPlugin("CabinBounce") as CabinBounce;
  const freeze = createStaticMaterialFreeze(scene);
  const buffer = new UniformBuffer(engine);
  Object.defineProperty(buffer, "useUbo", { value: true, configurable: true });
  Object.defineProperty(buffer, "isSync", { value: true, configurable: true });
  const f1 = vi.spyOn(buffer, "updateFloat").mockImplementation(() => {});
  const f3 = vi.spyOn(buffer, "updateFloat3").mockImplementation(() => {});
  try {
    freeze.prepare();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(mat.isFrozen).toBe(true);
    plugin.hardBindForSubMesh(buffer);
    expect(f1).toHaveBeenCalledTimes(2);
    expect(f3).toHaveBeenCalledTimes(2);
    // Steady frame: no redundant UBO writes while synced.
    f1.mockClear();
    f3.mockClear();
    plugin.hardBindForSubMesh(buffer);
    expect(f1).not.toHaveBeenCalled();
    expect(f3).not.toHaveBeenCalled();
    // Power change while frozen immediately writes updated uniforms.
    controls.supply = 0.44;
    controls.display = 0;
    plugin.hardBindForSubMesh(buffer);
    expect(f3).toHaveBeenCalledWith("cabinWarm", 0.44, 0.22, 0);
    expect(f1).toHaveBeenLastCalledWith("cabinDisplay", 0);
    // Without any power the emergency strips still light the walls, in amber.
    Object.assign(controls, { state: "off", darkRooms: 1, unlit: 1 });
    controls.low = [...DARK_ROOM.emergency];
    plugin.hardBindForSubMesh(buffer);
    const [, red, green, blue] = f3.mock.calls
      .filter(([name]) => name === "cabinWarm")
      .at(-1)! as [string, number, number, number];
    expect(red).toBeGreaterThan(0.1);
    expect(red).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(blue);
  } finally {
    buffer.dispose();
    freeze.dispose();
    mesh.subMeshes[0].setEffect(null);
  }
});

it("rooms go dim on the last of the batteries and dark without power, and do not flicker", () => {
  const light = roomPowerLight();
  // A ship seen for the first time shows as it is.
  expect({ ...light("low", 0, 0) }).toEqual({ amount: 0.9, out: 0 });
  // Supply on the edge: the rooms keep their light for three seconds.
  expect(light("normal", 1, 1).amount).toBe(0.9);
  expect(light("normal", 3, 1).amount).toBe(0);
  // Loss of all power does not wait, and fades in.
  const { amount, out } = light("out", 3.3, 0.3);
  expect([amount, out]).toEqual([0.5, 0.5]);
  expect({ ...light("out", 4, 0.7) }).toEqual({ amount: 1, out: 1 });
});

it("keeps the lamps frozen while only the output of the reactor changes", () => {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("ship", scene);
  const lamp = CreateBox("lamp", {}, scene);
  lamp.parent = root;
  lamp.metadata = { authoredStudy: true };
  const glass = new PBRMaterial("emit_w", scene);
  glass.emissiveIntensity = 2;
  lamp.material = glass;
  const controls = playback();
  const update = shipSystems(root, controls, 1000);
  const at = (generationW: number, corePowered = true) =>
    ({
      shipId: "a",
      power: { generationW, energyJ: 5, corePowered, brownout: false },
    }) as unknown as ShipSystems;
  update(at(200), 0, false);
  glass.freeze();
  expect(update(at(600), 50, false)).toBe(true);
  expect(controls.load).toBe(0.6);
  expect(glass.isFrozen).toBe(true);
  expect(glass.emissiveIntensity).toBe(2);
  expect(update(at(600, false), 100, false)).toBe(true);
  expect(glass.isFrozen).toBe(false);
  expect(glass.emissiveIntensity).toBeLessThan(2);
});
