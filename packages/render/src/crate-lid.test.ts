import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { openCrate, Solid, type CrateWay } from "./crate-lid";
import { wayInto } from "./crew/crew-stow";
import { hideRanges, wholeIndices } from "./hidden-ranges";
import { leafSlides, swinging } from "./open-crate";

/** From the middle of a crate to the body. */
const STANDS = 1.36;
/** As the models are built: feet, a solid block, a frame on top and a panel in front. */
function closed(w: number, h: number, d: number) {
  const crate = new Solid(),
    x = w / 2,
    z = d / 2;
  crate.box([-x, 0, -z, x, 0.09, z], [0.1, 0.1, 0.1]);
  crate.box(
    [-x + 0.06, 0.02, -z + 0.06, x - 0.06, h - 0.05, z - 0.06],
    [0, 0, 0],
  );
  crate.box([-x, h - 0.1, -z, x, h, z], [0.7, 0.2, 0.1]);
  crate.box(
    [-x + 0.12, 0.14, z - 0.05, x - 0.12, h - 0.14, z],
    [0.1, 0.3, 0.8],
  );
  const { positions, normals, colors, indices } = crate.data();
  return {
    positions: positions!,
    normals: normals!,
    colors: colors!,
    indices: indices!,
  };
}
const extent = (data: VertexData, axis: number) => {
  const all = Array.from(data.positions!).filter((_, i) => i % 3 === axis);
  return [Math.min(...all), Math.max(...all)] as const;
};
/** Width, depth and height of the bulky goods that people carry. */
const LOADS = [
  [1.02, 0.17, 0.17],
  [0.62, 0.62, 0.55],
  [0.3, 0.3, 0.8],
] as const;

it.each([
  ["lid", [1, 0.5, 1]],
  ["lid", [2, 1, 1]],
  ["front", [1, 1.5, 1]],
] as [CrateWay, [number, number, number]][])(
  "a crate that opens by its %s takes a load over the edge and quite into it",
  (way, size) => {
    const [w, h, d] = size,
      open = openCrate(closed(w, h, d), size, way)!;
    expect(open.leaves).toHaveLength(way === "lid" ? 1 : 2);
    // Closed again nothing stands out of the crate that was there.
    for (const leaf of open.leaves)
      for (const [axis, half] of [
        [0, w / 2],
        [2, d / 2],
      ] as const) {
        const [lo, hi] = extent(leaf.data, axis);
        expect(lo).toBeGreaterThanOrEqual(-half - 1e-6);
        expect(hi).toBeLessThanOrEqual(half + 1e-6);
      }
    const { opening } = swinging(() => Matrix.Translation(3, 1, 2), open, []);
    for (const load of LOADS) {
      const path = wayInto(
          opening,
          load,
          new Vector3(3, 1, 2 + STANDS),
          Quaternion.Identity(),
        ),
        box = ({ at, turn, scale }: typeof path.inside) => {
          const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((n) =>
            new Vector3(
              (n & 1 ? 0.5 : -0.5) * load[0] * scale,
              (n & 2 ? 0.5 : -0.5) * load[2] * scale,
              (n & 4 ? 0.5 : -0.5) * load[1] * scale,
            )
              .applyRotationQuaternionInPlace(turn)
              .addInPlace(at)
              .addInPlaceFromFloats(-3, -1, -2),
          );
          return (k: "x" | "y" | "z") => {
            const all = corners.map((c) => c[k]);
            return [Math.min(...all), Math.max(...all)] as const;
          };
        };
      const inside = box(path.inside),
        over = box(path.over);
      // Within the walls, and under the lid or behind the doors.
      expect(inside("x")[0]).toBeGreaterThan(-w / 2);
      expect(inside("x")[1]).toBeLessThan(w / 2);
      expect(inside("z")[0]).toBeGreaterThan(-d / 2);
      expect(inside("z")[1]).toBeLessThan(d / 2);
      expect(inside("y")[1]).toBeLessThan(h);
      // Before that it is quite outside.
      if (way === "lid")
        expect(over("y")[0]).toBeGreaterThan(open.hollow.max[1]);
      else {
        // Nothing of it is in the chest, and it goes in over the floor.
        expect(over("z")[1]).toBeLessThan(STANDS - 0.2);
        expect(path.held!.at.y).toBeGreaterThanOrEqual(path.inside.at.y);
      }
    }
  },
);

it("lifts the lids of a crate with ribs between them, and the ribs stay", () => {
  const crate = new Solid(),
    size = [2, 1, 1] as const,
    lids = [
      [-0.94, -0.06],
      [0.06, 0.94],
    ] as const;
  crate.box([-1, 0, -0.5, 1, 0.09, 0.5], [0.1, 0.1, 0.1]);
  crate.box([-0.94, 0.02, -0.44, 0.94, 0.95, 0.44], [0, 0, 0]);
  for (const x of [-0.97, 0, 0.97])
    crate.box([x - 0.03, 0.05, -0.5, x + 0.03, 1, 0.5], [0.7, 0.2, 0.1]);
  for (const [x0, x1] of lids)
    crate.box([x0, 0.92, -0.46, x1, 0.99, 0.46], [0.7, 0.2, 0.1]);
  const { positions, normals, colors, indices } = crate.data(),
    open = openCrate(
      {
        positions: positions!,
        normals: normals!,
        colors: colors!,
        indices: indices!,
      },
      size,
      "lid",
    )!,
    all = open.leaves[0]!.data.positions!;
  expect(open.leaves).toHaveLength(1);
  for (let i = 0; i < all.length; i += 3)
    expect(
      lids.some(([a, b]) => all[i]! > a - 1e-6 && all[i]! < b + 1e-6),
    ).toBe(true);
});

it("nothing opens where there is no room inside", () => {
  const tank = new Solid();
  tank.box([-0.5, 0, -0.5, 0.5, 0.3, 0.5], [1, 1, 1]);
  const { positions, normals, colors, indices } = tank.data();
  expect(
    openCrate(
      {
        positions: positions!,
        normals: normals!,
        colors: colors!,
        indices: indices!,
      },
      [1, 1, 1],
      "lid",
    ),
  ).toBeUndefined();
});

it("two who leave things out of one batch give back only their own", () => {
  const engine = new NullEngine(),
    mesh = new Mesh("batch", new Scene(engine)),
    data = new VertexData();
  data.positions = Array.from({ length: 27 }, (_, i) => i);
  data.indices = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  data.applyToMesh(mesh, true);
  const wreck = {},
    locker = {},
    triangle = (n: number) => [{ indexStart: n * 3, indexCount: 3 }];
  hideRanges(mesh, locker, triangle(1));
  // Damage comes while the locker stands open, and is still there when it shuts.
  hideRanges(mesh, wreck, triangle(2));
  hideRanges(mesh, locker, []);
  expect([...mesh.getIndices()!]).toEqual([0, 1, 2, 3, 4, 5, 6, 6, 6]);
  expect([...wholeIndices(mesh)!]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  hideRanges(mesh, wreck, []);
  expect([...mesh.getIndices()!]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  engine.dispose();
});

it("the leaves of a front slide aside, and swing where something stands in their way", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new FreeCamera("eye", new Vector3(6, 6, 6), scene);
  camera.setTarget(Vector3.Zero());
  const wall = CreateBox("wall", { width: 0.2, height: 4, depth: 4 }, scene);
  wall.position.set(0.7, 1, 0);
  scene.render();
  const slides = (side: number) =>
    leafSlides(
      scene,
      Matrix.Identity(),
      [side * 0.4, 0, 0.5] as const,
      side,
      0.5,
    );
  expect(slides(1)).toBe(0);
  expect(slides(-1)).toBe(-0.5);

  const leaf = { rotation: new Vector3(), position: new Vector3(-0.4, 0, 0.5) },
    free = { mesh: leaf, axis: "y" as const, opens: -1.9, slides: -0.5 };
  const { opening, step } = swinging(
    () => Matrix.Identity(),
    { way: "front", hollow: { min: [0, 0, 0], max: [1, 1, 1] } },
    [free],
  );
  opening.hold();
  for (let i = 0; i < 30; i++) step(0.02);
  expect(leaf.position.x).toBeCloseTo(-0.9);
  expect(leaf.position.z).toBeGreaterThan(0.55);
  opening.release();
  for (let i = 0; i < 30; i++) step(0.02);
  expect(leaf.position.asArray()).toEqual([-0.4, 0, 0.5]);
  expect(leaf.rotation.y).toBe(0);
  engine.dispose();
});
