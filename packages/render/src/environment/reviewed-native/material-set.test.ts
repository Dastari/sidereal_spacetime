import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createReviewedMaterialSet } from "./material-set";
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
