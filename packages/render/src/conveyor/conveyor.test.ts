/** The exported models against the numbers the rules use. */
import { existsSync, readFileSync } from "node:fs";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import {
  BELT_HALF_WIDTH_M,
  BELT_Z_M,
  BELT_UNDER_M,
  ITEM_MAX_M,
  LEVEL_M,
  LOAD_CLEAR_M,
  MACHINE_HEIGHT_M,
  PIECE_KINDS,
  STORE,
  STRAIGHT_LOOKS,
  rampHeight,
} from "@sidereal/content/conveyor";
import { MACHINE_SIZES, transportFor } from "@sidereal/content/factory";
import { batchMesh, conveyorMaterials, crateShape } from "./assets";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";

const library = "assets/art-library/";
type Gltf = {
  nodes: {
    name: string;
    mesh?: number;
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    children?: number[];
  }[];
  meshes: {
    primitives: { attributes: { POSITION: number }; indices: number }[];
  }[];
  accessors: { min: number[]; max: number[]; count: number }[];
};
function read(path: string): Gltf {
  const data = readFileSync(library + path);
  return JSON.parse(
    data.subarray(20, 20 + data.readUInt32LE(12)).toString("utf8"),
  );
}
/** Renderer space bounds of the named parts: x forward, y up, z right. */
function bounds(gltf: Gltf, start: string) {
  const min = [1e9, 1e9, 1e9],
    max = [-1e9, -1e9, -1e9];
  let found = 0;
  for (const n of gltf.nodes) {
    if (n.mesh === undefined || !n.name.startsWith(start)) continue;
    found++;
    for (const p of gltf.meshes[n.mesh].primitives) {
      const a = gltf.accessors[p.attributes.POSITION];
      for (let i = 0; i < 3; i++) {
        const at = n.translation?.[i] ?? 0;
        min[i] = Math.min(min[i], a.min[i] + at);
        max[i] = Math.max(max[i], a.max[i] + at);
      }
    }
  }
  expect(found, start).toBeGreaterThan(0);
  return { min, max };
}
const pieces = read("conveyor/r001/pieces.glb");
const looks = new Set(
  pieces.nodes
    .filter((n) => n.name.includes(":"))
    .map((n) => n.name.split(":")[0]),
);

test("there is a model for every piece and every look", () => {
  for (const kind of PIECE_KINDS) {
    if (kind.startsWith("lift"))
      for (const part of [".base", ".shaft", ".top"])
        expect(looks).toContain(kind + part);
    else expect(looks).toContain(kind);
  }
  for (const look of STRAIGHT_LOOKS) expect(looks).toContain(look);
  for (const look of ["post", "store", "lift.plate"])
    expect(looks).toContain(look);
});
test("belts lie at the height and width the ports expect", () => {
  for (const look of [
    "straight",
    "corner-left",
    "splitter",
    "merger",
    "buffer",
  ]) {
    const belt = bounds(pieces, look + ":belt:belt");
    expect(belt.max[1], look).toBeCloseTo(0, 2);
    expect(belt.max[2] - belt.min[2]).toBeLessThanOrEqual(1.001);
  }
  const straight = bounds(pieces, "straight:belt:belt");
  // A roller fills the small gap at each joint.
  expect(straight.min[0]).toBeCloseTo(-0.488, 3);
  expect(straight.max[0]).toBeCloseTo(0.488, 3);
  expect(straight.max[2]).toBeLessThanOrEqual(BELT_HALF_WIDTH_M + 1e-3);
  const ramp = bounds(pieces, "ramp-up:belt:belt");
  expect(ramp.max[1]).toBeCloseTo(LEVEL_M * rampHeight(1), 2);
  expect(ramp.max[0]).toBeCloseTo(1.488, 3);
});
test("nothing under a raised belt reaches into the level below", () => {
  for (const look of [
    "straight",
    "bridge",
    "corner-left",
    "corner-right",
    "splitter",
    "merger",
    "sorter",
    "buffer",
  ])
    for (const part of [":body", ":belt"])
      expect(
        bounds(pieces, look + part).min[1],
        look + part,
      ).toBeGreaterThanOrEqual(-BELT_UNDER_M - 1e-3);
});
test("legs end on the deck and a post is one level high", () => {
  for (const look of ["straight", "corner-left", "splitter"])
    expect(bounds(pieces, look + ":legs").min[1]).toBeCloseTo(-BELT_Z_M, 2);
  const post = bounds(pieces, "post:");
  expect(post.max[1] - post.min[1]).toBeCloseTo(LEVEL_M, 1);
  const store = bounds(pieces, "store:");
  expect(store.max[0] - store.min[0]).toBeLessThanOrEqual(STORE.widthM + 0.01);
  expect(store.max[1]).toBeLessThanOrEqual(STORE.heightM + 0.01);
});
test("every solid product has a belt model that fits the clearance", () => {
  const models = new Map<string, Gltf>();
  for (const file of ["stock-1.glb", "stock-2.glb"]) {
    const gltf = read("conveyor/r001/" + file);
    for (const n of gltf.nodes)
      if (n.mesh !== undefined) models.set(n.name, gltf);
  }
  const missing = [...manufacturingCatalog().values()]
    .filter(
      (p) =>
        transportFor(p) === "belt" &&
        existsSync(library + "industry/r002/" + p.id + ".glb") &&
        !models.has(p.id),
    )
    .map((p) => p.id);
  // Fluids and gases go by pipe and need none.
  expect(missing).toEqual([]);
  expect(models.size).toBeGreaterThan(120);
  for (const [id, gltf] of models) {
    const n = gltf.nodes.find((n) => n.name === id)!;
    const a =
      gltf.accessors[gltf.meshes[n.mesh!].primitives[0].attributes.POSITION];
    for (const i of [0, 2]) {
      expect(a.max[i], id).toBeLessThanOrEqual(ITEM_MAX_M / 2);
      expect(a.min[i], id).toBeGreaterThanOrEqual(-ITEM_MAX_M / 2);
    }
    expect(a.min[1], id).toBeGreaterThanOrEqual(-0.005);
    expect(a.max[1], id).toBeLessThan(LOAD_CLEAR_M);
  }
});
/** Top of a whole model with its node tree applied. */
function heightOf(gltf: Gltf) {
  const child = new Set(gltf.nodes.flatMap((n) => n.children ?? []));
  let top = 0;
  const visit = (i: number, parent: Matrix) => {
    const n = gltf.nodes[i];
    const own = Matrix.Compose(
      Vector3.FromArray(n.scale ?? [1, 1, 1]),
      Quaternion.FromArray(n.rotation ?? [0, 0, 0, 1]),
      Vector3.FromArray(n.translation ?? [0, 0, 0]),
    ).multiply(parent);
    if (n.mesh !== undefined)
      for (const p of gltf.meshes[n.mesh].primitives) {
        const { min, max } = gltf.accessors[p.attributes.POSITION];
        for (let c = 0; c < 8; c++)
          top = Math.max(
            top,
            Vector3.TransformCoordinates(
              new Vector3(
                (c & 1 ? max : min)[0],
                (c & 2 ? max : min)[1],
                (c & 4 ? max : min)[2],
              ),
              own,
            ).y,
          );
      }
    for (const c of n.children ?? []) visit(c, own);
  };
  gltf.nodes.forEach((_, i) => child.has(i) || visit(i, Matrix.Identity()));
  return top;
}
test("machine heights used for clearance cover the exported machines", () => {
  const wrong: string[] = [];
  for (const [facility, height] of Object.entries(MACHINE_HEIGHT_M)) {
    const tops = MACHINE_SIZES.flatMap((size) => {
      const file = `industry/r003/${facility}/federation-${size}.glb`;
      return existsSync(library + file) ? [heightOf(read(file))] : [];
    });
    const top = Math.max(...tops);
    if (top > height + 0.01 || top < height - 0.35)
      wrong.push(`${facility} is ${top.toFixed(2)} m, table says ${height}`);
  }
  expect(wrong).toEqual([]);
});
test("conveyor paint shows the outside of imported models", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const data = readFileSync(library + "conveyor/r001/pieces.glb");
  const container = await LoadAssetContainerAsync(new Uint8Array(data), scene, {
    pluginExtension: ".glb",
  });
  const imported = container.meshes.find((m) => m.material) as Mesh;
  const paint = conveyorMaterials(scene).plastic;
  const { mesh } = batchMesh("crate", crateShape(), scene, paint);
  expect(paint.sideOrientation).toBeNull();
  expect(mesh.sideOrientation).toBe(imported.sideOrientation);
  // The stand-in crate is wound like the imported models.
  const { positions: p, indices: t } = crateShape();
  const top = Math.max(...p!.filter((_, i) => i % 3 === 1));
  for (let i = 0; i < t!.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) =>
      Vector3.FromArray(p as number[], t![i + k] * 3),
    );
    if (Math.min(a.y, b.y, c.y) < top) continue;
    expect(b.subtract(a).cross(c.subtract(a)).y).toBeGreaterThan(0);
  }
  scene.dispose();
  engine.dispose();
});
