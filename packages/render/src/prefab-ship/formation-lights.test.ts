import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/instancedMesh";
import { it, expect, vi } from "vitest";
import { configureShipBatches } from "./ship-palette";
import { batchDriveLights, formationLights } from "./formation-lights";
import { moldedLightRig } from "../molded-plastic";

function fixture() {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene);
  scene.useRightHandedSystem = true;
  configureShipBatches(scene);
  Object.assign(engine.getCaps(), { textureFloat: true, maxTextureSize: 1024 });
  const sources = [0, 1, 2, 3].map((i) => {
    const mesh = CreateBox("nozzle" + i, {}, scene);
    mesh.parent = root;
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    mesh.metadata = { authoredStudy: {}, driveSource: "drive" + i };
    const m = new PBRMaterial("emit_b", scene);
    m.backFaceCulling = false;
    m.twoSidedLighting = true;
    m.metadata = { moldedFinish: "emissive" };
    m.emissiveColor.set(0.5, 0, 1);
    m.emissiveIntensity = 4;
    mesh.material = m;
    return mesh;
  });
  sources[3].material!.alpha = 0.4;
  return { engine, scene, root, sources };
}
it("preserves per-insert HDR, positions and alpha exclusions, uploading only on change", () => {
  const { engine, scene, sources } = fixture();
  try {
    engine.getCaps().textureFloat = false;
    expect(formationLights(sources)).toBeUndefined();
    engine.getCaps().textureFloat = true;
    sources[1].position.x = 6;
    const { mesh, replaced } = formationLights(sources)!;
    expect(replaced.size).toBe(3);
    expect(replaced.has(sources[3])).toBe(false);
    expect(mesh.getTotalIndices()).toBe(108);
    expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(6.5);
    expect(sources[1].getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(0.5);
    expect(mesh.getVerticesData("uv")![0]).toBeCloseTo(1 / 6);
    mesh.createInstance("wingmate");
    const tex = (mesh.material as PBRMaterial).emissiveTexture as RawTexture;
    const upload = vi.spyOn(tex, "update");
    const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    frame();
    expect(upload).not.toHaveBeenCalled();
    (sources[1].material as PBRMaterial).emissiveIntensity = 0;
    frame();
    frame();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(Array.from(upload.mock.calls[0][0] as Float32Array)).toEqual([
      2, 0, 4, 1, 0, 0, 0, 1, 2, 0, 4, 1,
    ]);
    mesh.dispose();
    expect(scene.textures.includes(tex)).toBe(false);
    expect(sources[1].isDisposed()).toBe(false);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
it("restores independent local drives when a source is lost or the batch retires", () => {
  const { engine, scene, root, sources } = fixture();
  try {
    const mask = sources[0].layerMask;
    moldedLightRig(scene).include(sources);
    const release = batchDriveLights(root)!;
    const mesh = scene.meshes.find((m) => m.metadata?.drivePalette)!;
    vi.spyOn(mesh, "isReady").mockReturnValue(true);
    const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    frame();
    expect(mesh.layerMask).toBe(mask);
    expect(sources.map((s) => s.layerMask)).toEqual([0, 0, 0, mask]);
    sources[1].setEnabled(false);
    frame();
    expect(mesh.layerMask).toBe(0);
    expect(sources[0].layerMask).toBe(mask);
    sources[1].setEnabled(true);
    frame();
    expect(mesh.layerMask).toBe(mask);
    release();
    expect(mesh.isDisposed()).toBe(true);
    expect(sources.every((s) => s.layerMask === mask)).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
