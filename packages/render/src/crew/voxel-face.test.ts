import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { createVoxelFace } from "./voxel-face";

it.each([
  [true, [3, 4, 1, 2]],
  [false, [1, 2, 3, 4]],
])(
  "keeps the drawn face for others to copy (flipped: %s)",
  (flipRows, want) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const face = createVoxelFace(scene, undefined, undefined, { flipRows });
    expect(face.pixels).toBeUndefined();
    let shade = 0;
    // Two by two pixels, numbered from the top left.
    face.setComposer(new PBRMaterial("face", scene), () =>
      Uint8Array.from({ length: 16 }, (_, i) => (i >> 2) + 1 + shade),
    );
    const reds = () => [0, 4, 8, 12].map((i) => face.pixels!.rgba[i]);
    expect(face.pixels!.size).toBe(2);
    expect(reds()).toEqual(want);
    shade = 10;
    face.setLook(1);
    expect(reds()).toEqual(want.map((v) => v + 10));
    face.dispose();
    scene.dispose();
    engine.dispose();
  },
);
