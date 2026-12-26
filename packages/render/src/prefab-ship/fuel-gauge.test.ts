import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { playback } from "../orbital-motion";
import { isChargeLamp, storeLights } from "./store-lights";

it("leaves fuel bars unlit without a reading and blanks them when power or the tank fails", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const piece = "module.fuel-tank.t4.md";
    expect(isChargeLamp(piece, "emit_g@mid")).toBe(true);
    expect(isChargeLamp("module.fuel-tank.md", "emit_g@mid")).toBe(false);
    expect(isChargeLamp("module.life-support.t4.md", "emit_g@mid")).toBe(false);
    const mesh = new Mesh("bars", scene);
    const mount = "mount:feed";
    mesh.metadata = {
      chargeLamp: mount,
      authoredStudy: { placementRanges: [{ piece }] },
    };
    mesh.material = new PBRMaterial("emit_g@mid", scene);
    const bars = [0, 0.1, 0.2, 0.3, 0.4];
    mesh.setVerticesData(
      "position",
      bars.flatMap((y) => [0, y, 0, 0.06, y, 0, 0, y + 0.02, 0]),
    );
    mesh.setIndices(bars.flatMap((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]));
    const controls = playback();
    controls.state = "running";
    const step = storeLights([mesh], controls)!;
    step(0);
    expect(mesh.isVisible).toBe(false);
    controls.charge = new Map([[mount, { level: 0.6, charging: false }]]);
    step(0.1);
    expect(mesh.isVisible).toBe(true);
    expect(mesh.subMeshes[0].indexCount).toBe(9);
    controls.charge = new Map([[mount, { level: 0.6, charging: true }]]);
    step(0.1);
    expect(mesh.subMeshes.map((s) => s.indexCount)).toEqual([9, 0]);
    controls.supply = 0;
    step(0.1);
    expect(mesh.isVisible).toBe(false);
    controls.supply = 1;
    controls.damage = new Map([[mount, 1]]);
    step(0.1);
    expect(mesh.isVisible).toBe(false);
    controls.damage = undefined;
    step(0.1);
    expect(mesh.isVisible).toBe(true);
  } finally {
    engine.dispose();
  }
});
