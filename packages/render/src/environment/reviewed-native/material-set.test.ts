import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { createReviewedMaterialSet } from "./material-set";
import { acquireReferenceTransmission } from "./planet_reference_transmission";
import type { ReferenceMaterialRole } from "./planet_reference_materials";

test("a planet asks for the WebP of each picture its kit names as PNG", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const set = await createReviewedMaterialSet(scene, {
    header: {
      layout: "rocky-crater-geology",
      materials: [
        {
          name: "rock",
          linearColor: [1, 1, 1],
          baseColorTexture: "rock-albedo.png",
          normalTexture: "rock-normal.png",
        } as unknown as ReferenceMaterialRole,
      ],
    },
    textureBaseURL: "/reviewed-planets/rocky-r010/",
  });
  const [{ albedoTexture, bumpTexture }] = set.materials;
  expect([albedoTexture, bumpTexture].map((t) => (t as Texture).url)).toEqual([
    "/reviewed-planets/rocky-r010/rock-albedo.webp",
    "/reviewed-planets/rocky-r010/rock-normal.webp",
  ]);
  set.dispose();
  engine.dispose();
});

test("an icy planet leaves the materials of everything else as they are (#1637)", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const [ice, gate] = ["ice", "gate"].map((name) => {
    const material = new PBRMaterial(name, scene);
    CreateBox(name, {}, scene).material = material;
    return material;
  });
  ice.subSurface.isRefractionEnabled = true;
  const glass = acquireReferenceTransmission(scene, [ice]);
  const seen = glass.target as RenderTargetTexture;
  await vi.waitFor(() =>
    expect(seen.renderList!.map(({ name }) => name)).toEqual(["gate"]),
  );
  // The library's own adapter turns it on, and the gate builds all its shaders again.
  expect(gate.enableSpecularAntiAliasing).toBe(false);
  glass.dispose();
  engine.dispose();
});
