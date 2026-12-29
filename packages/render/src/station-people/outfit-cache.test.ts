import { expect, it } from "vitest";
import "@babylonjs/core/Meshes/Builders/boxBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createOutfitCache, outfitCacheFor } from "./outfit-cache";
import { wearClothes } from "./worn-clothes";

const BONES = ["chest", "upper_arm.L", "upper_arm.R", "forearm.L"];

function makeMesh(
  scene: Scene,
  name: string,
  paint: string,
  root: TransformNode,
  color: [number, number, number],
) {
  const skeleton = new Skeleton(name, name, scene);
  for (const bone of BONES) new Bone(bone, skeleton, null, Matrix.Identity());
  const parts = BONES.map((_, i) => {
    const data = VertexData.CreateBox({ size: 0.4 }),
      n = data.positions!.length / 3;
    data.transform(Matrix.Translation([0, 1, -1, 1.5][i]!, 1, 0));
    data.uvs = null;
    data.colors = Array.from({ length: n * 4 }, (_, k) =>
      k % 4 === 3 ? 1 : color[k % 4]!,
    );
    data.matricesIndices = Array.from({ length: n * 4 }, (_, k) =>
      k % 4 ? 0 : i,
    );
    data.matricesWeights = Array.from({ length: n * 4 }, (_, k) =>
      k % 4 ? 0 : 1,
    );
    return data;
  });
  const mesh = new Mesh(name, scene);
  parts[0]!.merge(parts.slice(1), true).applyToMesh(mesh);
  mesh.skeleton = skeleton;
  mesh.parent = root;
  mesh.material = new PBRMaterial(name, scene);
  mesh.material.metadata = {
    gltf: { extras: { crewPaint: [[paint, mesh.getTotalVertices()]] } },
  };
  return mesh;
}

function channelsOf(mesh: Mesh) {
  const d = VertexData.ExtractFromMesh(mesh, true, true);
  return {
    positions: Array.from(d.positions!),
    normals: Array.from(d.normals!),
    colors: Array.from(d.colors!),
    indices: Array.from(d.indices!),
    matricesIndices: Array.from(d.matricesIndices!),
    matricesWeights: Array.from(d.matricesWeights!),
  };
}

it("shares worn clothes across people with identical outfits and keeps geometry/colours exact", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const cache = outfitCacheFor(scene)!;
    const lookA = {
      bodyType: "male" as const,
      skin: "#CF9782",
      equippedComponents: { uniform: "shirt" },
    };
    const lookB = {
      bodyType: "male" as const,
      skin: "#6E4531",
      equippedComponents: { uniform: "shirt" },
    };
    const wear = {
      dirt: 0.9,
      patches: 2,
      cloth: ["#96482a"],
      bareArm: "L" as const,
    };

    const rootA = new TransformNode("a", scene);
    const shirtA = makeMesh(
      scene,
      "GEO-shirt",
      "suit_primary",
      rootA,
      [0.5, 0.5, 0.5],
    );
    const bodyA = makeMesh(
      scene,
      "GEO-crew-base-male",
      "skin",
      rootA,
      [0.8, 0.6, 0.5],
    );
    const rootB = new TransformNode("b", scene);
    const shirtB = makeMesh(
      scene,
      "GEO-shirt",
      "suit_primary",
      rootB,
      [0.5, 0.5, 0.5],
    );
    const bodyB = makeMesh(
      scene,
      "GEO-crew-base-male",
      "skin",
      rootB,
      [0.4, 0.25, 0.2],
    );

    wearClothes(
      { root: rootA as never, setStudyCoverage() {} },
      ["torso", "upperArms"],
      wear,
      lookA,
    );
    expect(cache.stats().misses).toBe(1);
    expect(cache.stats().hits).toBe(0);

    // Different skin tone with bareArm (no holes) still shares the cached outfit
    // without overwriting person B's own skin colour on the base body.
    wearClothes(
      { root: rootB as never, setStudyCoverage() {} },
      ["torso", "upperArms"],
      wear,
      lookB,
    );
    expect(cache.stats().hits).toBe(1);
    expect(channelsOf(shirtB)).toEqual(channelsOf(shirtA));
    expect(channelsOf(bodyB).indices).toEqual(channelsOf(bodyA).indices);
    expect(channelsOf(bodyB).colors[0]).toBeCloseTo(0.4, 5);
    expect(channelsOf(bodyA).colors[0]).toBeCloseTo(0.8, 5);

    // Holes depend on skin colour, so different skin tones must not collide.
    const rootC = new TransformNode("c", scene);
    const shirtC = makeMesh(
      scene,
      "GEO-shirt",
      "suit_primary",
      rootC,
      [0.5, 0.5, 0.5],
    );
    const rootD = new TransformNode("d", scene);
    const shirtD = makeMesh(
      scene,
      "GEO-shirt",
      "suit_primary",
      rootD,
      [0.5, 0.5, 0.5],
    );
    const holeWear = { dirt: 0.8, holes: 2 };
    wearClothes(
      { root: rootC as never, setStudyCoverage() {} },
      [],
      holeWear,
      lookA,
    );
    wearClothes(
      { root: rootD as never, setStudyCoverage() {} },
      [],
      holeWear,
      lookB,
    );
    expect(cache.stats().misses).toBe(3);
    expect(channelsOf(shirtC).colors).not.toEqual(channelsOf(shirtD).colors);
  } finally {
    engine.dispose();
  }
});

it("enforces the byte cap with LRU eviction and clears on scene dispose", () => {
  const cache = createOutfitCache(128);
  const makeEntry = (name: string) => [
    {
      body: true as const,
      name,
      indices: new Uint16Array(32), // 64 bytes
    },
  ];
  cache.setWorn("a", makeEntry("a"));
  cache.setWorn("b", makeEntry("b"));
  expect(cache.stats().bytes).toBe(128);
  expect(cache.stats().evictions).toBe(0);

  // Touch "a" so "b" becomes LRU.
  expect(cache.getWorn("a")).toBeDefined();
  cache.setWorn("c", makeEntry("c"));
  expect(cache.stats().bytes).toBe(128);
  expect(cache.stats().evictions).toBe(1);
  expect(cache.getWorn("a")).toBeDefined();
  expect(cache.getWorn("b")).toBeUndefined();
  expect(cache.getWorn("c")).toBeDefined();

  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sc = outfitCacheFor(scene)!;
  sc.setWorn("x", makeEntry("x"));
  expect(sc.stats().bytes).toBe(64);
  scene.dispose();
  expect(sc.stats().bytes).toBe(0);
  engine.dispose();
});
