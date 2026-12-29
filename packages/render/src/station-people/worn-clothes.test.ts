import { expect, it, vi } from "vitest";
import "@babylonjs/core/Meshes/Builders/boxBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { wearClothes } from "./worn-clothes";

const BONES = ["chest", "upper_arm.L", "upper_arm.R"];
/** A shirt, or the body in it: a box on each bone, in one paint. */
function boxes(scene: Scene, name: string, paint: string, root: TransformNode) {
  const skeleton = new Skeleton(name, name, scene);
  for (const bone of BONES) new Bone(bone, skeleton, null, Matrix.Identity());
  const parts = BONES.map((_, i) => {
    const data = VertexData.CreateBox({ size: 0.4 }),
      n = data.positions!.length / 3;
    data.transform(Matrix.Translation([0, 1, -1][i]!, 1, 0));
    data.uvs = null;
    data.colors = Array<number>(n * 4).fill(0.5);
    data.matricesIndices = Array.from({ length: n * 4 }, (_, k) =>
      k % 4 ? 0 : i,
    );
    data.matricesWeights = Array.from({ length: n * 4 }, (_, k) =>
      k % 4 ? 0 : 1,
    );
    return data;
  });
  const mesh = new Mesh(name, scene),
    all = parts[0]!.merge(parts.slice(1), true);
  all.applyToMesh(mesh);
  mesh.skeleton = skeleton;
  mesh.parent = root;
  mesh.material = new PBRMaterial(name, scene);
  mesh.material.metadata = {
    gltf: { extras: { crewPaint: [[paint, mesh.getTotalVertices()]] } },
  };
  return mesh;
}
/** On which bones a mesh has triangles. */
const drawnOn = (mesh: Mesh) => {
  const { indices, matricesIndices } = VertexData.ExtractFromMesh(mesh);
  return new Set(Array.from(indices!, (i) => BONES[matricesIndices![i * 4]!]!));
};

it("makes clothes dirty and patched, and takes one sleeve off the arm in it", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("root", scene),
    shirt = boxes(scene, "GEO-shirt", "suit_primary", root),
    body = boxes(scene, "GEO-crew-base-male", "skin", root),
    clean = shirt.getTotalVertices();
  let covered: string[] = [];
  wearClothes(
    {
      root: root as never,
      setStudyCoverage: (regions) => void (covered = [...regions]),
    },
    ["torso", "upperArms"],
    { dirt: 1, patches: 2, cloth: ["#ff0000"], bareArm: "L" },
    { skin: "#8F5B41", equippedComponents: { uniform: "shirt" } },
  );
  expect(drawnOn(shirt)).toEqual(new Set(["chest", "upper_arm.R"]));
  // The other arm stays hidden in its sleeve.
  expect(covered).toEqual(["torso"]);
  expect(drawnOn(body)).toEqual(new Set(["upper_arm.L"]));

  const { positions, colors, matricesWeights } =
    VertexData.ExtractFromMesh(shirt);
  expect(positions!.length / 3).toBeGreaterThan(clean);
  // Every new point is on a bone, or it would stay behind when they walk.
  for (let i = 0; i < matricesWeights!.length; i += 4)
    expect(Math.max(...matricesWeights!.slice(i, i + 4))).toBe(1);
  const shade = Array.from(colors!).filter((_, i) => i % 4 === 1);
  expect(Math.min(...shade)).toBeLessThan(0.3);
  // Red cloth on a grey shirt.
  expect(
    Array.from({ length: colors!.length / 4 }, (_, i) => i * 4).some(
      (i) => colors![i]! > 0.4 && colors![i + 1]! < 0.05,
    ),
  ).toBe(true);
  scene.getEngine().dispose();
});

it("edits a shared shirt without asking Babylon for another full copy or changing its donor", () => {
  const scene = new Scene(new NullEngine());
  try {
    const root = new TransformNode("wearer", scene),
      shirt = boxes(scene, "GEO-shirt", "suit_primary", root),
      donor = shirt.clone("donor", null, true),
      before = donor.getVerticesData("color", true, true),
      reads = vi.spyOn(shirt, "getVerticesData");
    donor.parent = null;
    wearClothes(
      { root: root as never, setStudyCoverage() {} },
      [],
      { dirt: 1, patches: 2, cloth: ["#ff0000"] },
      {},
    );
    expect(reads.mock.calls.some(([, shared, force]) => shared || force)).toBe(
      false,
    );
    expect(donor.getVerticesData("color")).toEqual(before);
    expect(shirt.getTotalVertices()).toBeGreaterThan(donor.getTotalVertices());
  } finally {
    scene.getEngine().dispose();
  }
});
