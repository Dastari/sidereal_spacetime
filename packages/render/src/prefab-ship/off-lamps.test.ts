import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { offLamps } from "./off-lamps";

/** Corners of all triangles that have a surface. */
const seen = (mesh: Mesh) => {
  const at = mesh.getVerticesData("position")!,
    i = mesh.getIndices()!,
    out: number[] = [];
  for (let t = 0; t < i.length; t += 3)
    if (i[t] !== i[t + 1]) out.push(at[i[t]! * 3]!);
  return out;
};
test("only the lamps of a part without power go dark, and come on again", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    lamps = new Mesh("lamps", scene),
    data = new VertexData();
  // Three lamps of one colour: one triangle each, at x 0, 10 and 20.
  data.positions = [0, 10, 20].flatMap((x) => [x, 0, 0, x + 1, 0, 0, x, 1, 0]);
  data.indices = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  data.applyToMesh(lamps);
  lamps.material = new PBRMaterial("emit_g", scene);
  lamps.metadata = {
    authoredStudy: {
      placementRanges: ["mount:air", "core:reactor", "mount:pump"].map(
        (object, i) => ({ object, indexStart: i * 3, indexCount: 3 }),
      ),
    },
  };
  const update = offLamps([lamps]);
  const dark = () => scene.getMeshByName("resting-lamps") as Mesh | null;
  expect(update(new Set())).toBe(false);
  expect(update(new Set(["mount:reactor"]))).toBe(true);
  expect(seen(lamps)).toEqual([0, 20]);
  expect(seen(dark()!)).toEqual([10]);
  // Another goes off too: the first is not forgotten, nor drawn twice.
  update(new Set(["mount:reactor", "mount:pump"]));
  expect(seen(lamps)).toEqual([0]);
  expect(seen(dark()!)).toEqual([10, 20]);
  expect(scene.meshes.length).toBe(2);
  update(new Set());
  expect(seen(lamps)).toEqual([0, 10, 20]);
  expect(dark()).toBeNull();
  scene.dispose();
  engine.dispose();
});
