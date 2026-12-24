import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { playback } from "../orbital-motion";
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
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  bindCabinBounce(mesh, mat, controls, [1, 0.5, 0], [0, 0.5, 1]);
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
  } finally {
    buffer.dispose();
    freeze.dispose();
    mesh.subMeshes[0].setEffect(null);
  }
});
