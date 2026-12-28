import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createPlanetShadows } from "./planet-shadows";

test("a crossing between light variants defers the next link and resumes one per frame", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 0;
  const links: number[] = [];
  const shadows = createPlanetShadows(scene, () => frame === 2 || frame === 3);
  try {
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const hull = CreateBox("visible hull", {}, scene);
    const dirty = vi.spyOn(hull, "_markSubMeshesAsLightDirty");
    const mesh = CreateBox("coast", {}, scene);
    mesh.metadata = { planetShadow: { cast: false } };
    const material = new PBRMaterial("beach", scene);
    mesh.material = material;
    vi.spyOn(material, "forceCompilationAsync").mockImplementation(async () => {
      links.push(frame);
    });
    await shadows.prepare(mesh, async () => {
      frame++;
      if (frame === 1)
        expect(
          scene.textures.some((t) => t.name.includes("planet-preparation-key")),
        ).toBe(false);
    });
    expect(links).toEqual([1, 4, 5]);
    expect(dirty).not.toHaveBeenCalled();
  } finally {
    shadows.dispose();
    scene.dispose();
    engine.dispose();
  }
});
