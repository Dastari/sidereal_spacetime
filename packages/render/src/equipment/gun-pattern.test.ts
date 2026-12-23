import { readFileSync } from "node:fs";
import "@babylonjs/loaders/glTF";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { crewItem } from "@sidereal/content/crew-items";
import { crewStudyItem, crewStudyUrl } from "@sidereal/content/crew-study";
import { FACTION_GUNS } from "@sidereal/content/faction-guns";
import { GUN_MARKS, withLook } from "@sidereal/content/gun-looks";
import { afterAll, expect, it } from "vitest";
import { PATTERN_ATTRIBUTE } from "../surface-pattern";
import { createVoxelItemVisual } from "./voxel-items";

const engine = new NullEngine(),
  scene = new Scene(engine);
afterAll(() => {
  scene.dispose();
  engine.dispose();
});
async function gun(id: string, look: string, lod: "lod0" | "lod1" = "lod0") {
  const name = withLook(id, look);
  const url = crewStudyUrl(crewStudyItem(crewItem(name))!.files[lod].file);
  const visual = await createVoxelItemVisual(
    scene,
    new TransformNode("hand", scene),
    name,
    {
      lod,
      source: new Uint8Array(
        readFileSync(
          new URL(
            "../../../../assets/runtime" + url.slice("/assets".length),
            import.meta.url,
          ),
        ),
      ),
    },
  );
  const meshes = visual.root
    .getChildMeshes()
    .filter((m) => m.getTotalVertices() > 0) as Mesh[];
  return { visual, meshes };
}
const plugin = (mesh: Mesh) =>
  (mesh.material as PBRMaterial).pluginManager?.getPlugin("PatternPaint");

/** Square centimetres of checks on each side of a gun, inside the two rows. */
function checked(meshes: readonly Mesh[]) {
  const sides = { left: 0, right: 0 };
  for (const mesh of meshes) {
    const marks = mesh.getVerticesData(PATTERN_ATTRIBUTE);
    if (!marks) continue;
    const p = mesh.getVerticesData("position")!,
      indices = mesh.getIndices()!;
    for (let i = 0; i < indices.length; i += 3) {
      const v = [indices[i], indices[i + 1], indices[i + 2]];
      if (!v.every((k) => marks[3 * k + 2] > 0)) continue;
      const rows = v.map((k) => marks[3 * k + 1]);
      if (Math.min(...rows) >= 2 || Math.max(...rows) <= 0) continue;
      const [y, z] = [1, 2].map((a) => v.map((k) => p[3 * k + a]));
      sides[p[3 * v[0]] < 0 ? "left" : "right"] +=
        Math.abs(
          (y[1] - y[0]) * (z[2] - z[0]) - (y[2] - y[0]) * (z[1] - z[0]),
        ) * 5000;
    }
  }
  return sides;
}

it("puts checks on both flanks of every Common Watch gun, near and far", async () => {
  for (const id of Object.values(FACTION_GUNS.security))
    for (const mark of GUN_MARKS)
      for (const lod of ["lod0", "lod1"] as const) {
        const { visual, meshes } = await gun(id, `${mark}.security`, lod);
        const { left, right } = checked(meshes);
        expect(left, `${id} Mk ${mark} ${lod}`).toBeGreaterThan(5);
        expect(right, `${id} Mk ${mark} ${lod}`).toBeGreaterThan(5);
        for (const mesh of meshes) {
          const shell = mesh.material!.name.startsWith("slot:primary@");
          expect(!!plugin(mesh)).toBe(shell);
          // The material reads the marks, so every mesh that has it needs them.
          expect(mesh.isVerticesDataPresent(PATTERN_ATTRIBUTE)).toBe(shell);
        }
        visual.dispose();
      }
}, 60_000);
it("weaves the whole shell of a Carbon gun", async () => {
  for (const id of Object.values(FACTION_GUNS.covert)) {
    const { visual, meshes } = await gun(id, "3.covert");
    const shell = meshes.filter((m) => plugin(m));
    expect(shell.length, id).toBeGreaterThan(0);
    for (const mesh of shell) {
      const marks = mesh.getVerticesData(PATTERN_ATTRIBUTE)!;
      for (let i = 0; i < marks.length; i += 3) {
        expect(marks[i + 1]).toBeGreaterThan(0);
        expect(marks[i + 1]).toBeLessThan(marks[i + 2]);
      }
    }
    visual.dispose();
  }
}, 60_000);
it("leaves every other gun plain", async () => {
  for (const look of ["", "3.aegis", "2."]) {
    const { visual, meshes } = await gun("stockade-ballistic", look);
    expect(meshes.some((m) => plugin(m))).toBe(false);
    visual.dispose();
  }
});
