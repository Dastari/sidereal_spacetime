import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { expect, test } from "vitest";
import { frameData, framePartsOf } from "./screen-frames";

const FILE = new URL(
  "../../../../assets/runtime/station/screen-frames-r001/frames.glb",
  import.meta.url,
);
const SIZES = [
  [0.62, 0.36],
  [0.42, 0.32],
  [1.04, 0.68],
  [0.62, 1.04],
  [1.8, 1.0125],
] as const;

test("a frame goes round every glass, and nothing of it lies over the page", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const file = await LoadAssetContainerAsync(readFileSync(FILE), scene, {
      pluginExtension: ".glb",
    }),
    parts = framePartsOf(file.meshes as Mesh[]);
  for (const theme of ["industrial", "federation", "riftjack"] as const)
    for (const [w, h] of SIZES) {
      const { positions, indices, normals } = frameData(parts, theme, w, h)!,
        far = [0, 0, 0, 0];
      let over = 0,
        inside = 0;
      for (let i = 0; i < positions!.length; i += 3) {
        const [x, y, z] = [0, 1, 2].map((k) => positions![i + k]!) as [
          number,
          number,
          number,
        ];
        far[0] = Math.min(far[0]!, x + w / 2);
        far[1] = Math.max(far[1]!, x - w / 2);
        far[2] = Math.min(far[2]!, y + h / 2);
        far[3] = Math.max(far[3]!, y - h / 2);
        if (z > 0 && Math.abs(x) < w / 2 && Math.abs(y) < h / 2) over++;
      }
      // Boxes of the housing and the frame share a material: their faces look the same way.
      for (let i = 0; i < indices!.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => indices![i + k]! * 3) as [
            number,
            number,
            number,
          ],
          at = (v: number, k: number) => positions![v + k]!,
          u = [0, 1, 2].map((k) => at(b, k) - at(a, k)),
          v = [0, 1, 2].map((k) => at(c, k) - at(a, k)),
          turn =
            (u[1]! * v[2]! - u[2]! * v[1]!) * normals![a]! +
            (u[2]! * v[0]! - u[0]! * v[2]!) * normals![a + 1]! +
            (u[0]! * v[1]! - u[1]! * v[0]!) * normals![a + 2]!;
        if (turn > 1e-9) inside++;
      }
      const name = `${theme} ${w} x ${h}`;
      expect([name, over, inside]).toEqual([name, 0, 0]);
      for (const m of far) {
        expect(Math.abs(m)).toBeGreaterThan(0.015);
        expect(Math.abs(m)).toBeLessThan(0.05);
      }
    }
  expect(frameData(parts, "plain" satisfies ScreenTheme, 1, 1)).toBeUndefined();
  engine.dispose();
});
