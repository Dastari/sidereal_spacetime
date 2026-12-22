import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, expect, it } from "vitest";
import "@babylonjs/loaders/glTF";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { crewStudyPartFile, crewStudyUrl } from "@sidereal/content/crew-study";
import { PATTERN_ATTRIBUTE } from "../surface-pattern";
import { paintCheckBand } from "./crew-check-band";

const engine = new NullEngine();
const scene = new Scene(engine);
afterAll(() => {
  scene.dispose();
  engine.dispose();
});
async function garment(id: string, female: boolean) {
  const url = crewStudyUrl(crewStudyPartFile(id, female)!.file);
  const pack = readFileSync(
    new URL(
      "../../../../assets/runtime" + url.slice("/assets".length),
      import.meta.url,
    ),
  );
  const { meshes } = await SceneLoader.LoadAssetContainerAsync(
    "",
    new Uint8Array(gunzipSync(pack)),
    scene,
    undefined,
    ".glb",
  );
  return meshes.filter((m) => m.getTotalVertices() > 0) as Mesh[];
}
/** Triangles with checks: how many face each way, and the area inside the band in square voxels. */
function checks(meshes: readonly Mesh[], bottom: number, top: number) {
  const sides = { left: 0, right: 0, front: 0, back: 0 };
  for (const mesh of meshes) {
    const marks = mesh.getVerticesData(PATTERN_ATTRIBUTE);
    if (!marks) continue;
    const p = mesh.getVerticesData("position")!,
      indices = mesh.getIndices()!;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => indices[i + k]);
      if (![a, b, c].every((v) => marks[3 * v + 2] > 0)) continue;
      const at = (v: number, k: number) => p[3 * v + k] * 32;
      const y = (at(a, 1) + at(b, 1) + at(c, 1)) / 3;
      if (y < bottom - 4 || y > top + 4) continue;
      const u = [0, 1, 2].map((k) => at(b, k) - at(a, k)),
        w = [0, 1, 2].map((k) => at(c, k) - at(a, k));
      const n = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ];
      const area = Math.hypot(...n) / 2;
      if (Math.abs(n[0]) > Math.abs(n[2]))
        sides[(at(a, 0) < 0 ? "left" : "right") as "left" | "right"] += area;
      else sides[n[2] < 0 ? "front" : "back"] += area;
    }
  }
  return Object.fromEntries(
    Object.entries(sides).map(([k, v]) => [k, Math.round(v)]),
  );
}

it("puts the checks on whole plates of every piece that has a band", async () => {
  const seen: Record<string, unknown> = {};
  for (const [id, { check }] of Object.entries(ARSENAL_PARTS)) {
    if (!check) continue;
    for (const female of [false, true]) {
      const meshes = await garment(id, female);
      const marked = paintCheckBand(id, meshes);
      expect(marked.length, id).toBeGreaterThan(0);
      for (const mesh of marked)
        expect(
          mesh.material!.pluginManager!.getPlugin("PatternPaint"),
          id,
        ).toBeTruthy();
      seen[`${id} ${female ? "narrow" : "wide"}`] = checks(
        meshes,
        check.bottom,
        check.top,
      );
    }
  }
  expect(seen).toMatchInlineSnapshot(`
    {
      "armor.chest.picket.security narrow": {
        "back": 97,
        "front": 68,
        "left": 24,
        "right": 24,
      },
      "armor.chest.picket.security wide": {
        "back": 101,
        "front": 72,
        "left": 26,
        "right": 26,
      },
      "armor.chest.sapper.security narrow": {
        "back": 0,
        "front": 72,
        "left": 0,
        "right": 0,
      },
      "armor.chest.sapper.security wide": {
        "back": 0,
        "front": 77,
        "left": 0,
        "right": 0,
      },
      "armor.shoulders.cordon.security narrow": {
        "back": 56,
        "front": 56,
        "left": 0,
        "right": 0,
      },
      "armor.shoulders.cordon.security wide": {
        "back": 60,
        "front": 60,
        "left": 0,
        "right": 22,
      },
      "armor.shoulders.sapper.security narrow": {
        "back": 54,
        "front": 54,
        "left": 0,
        "right": 0,
      },
      "armor.shoulders.sapper.security wide": {
        "back": 57,
        "front": 57,
        "left": 0,
        "right": 0,
      },
      "wear.chest.garrison.security narrow": {
        "back": 25,
        "front": 25,
        "left": 6,
        "right": 14,
      },
      "wear.chest.garrison.security wide": {
        "back": 28,
        "front": 28,
        "left": 6,
        "right": 16,
      },
    }
  `);
}, 60_000);

it("leaves every other garment as it is", async () => {
  const meshes = await garment("armor.chest.picket.uncommon", false);
  expect(paintCheckBand("armor.chest.picket.uncommon", meshes)).toEqual([]);
  expect(meshes.every((m) => !m.isVerticesDataPresent(PATTERN_ATTRIBUTE))).toBe(
    true,
  );
});
