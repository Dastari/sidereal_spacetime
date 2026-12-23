import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { beforeAll, expect, test } from "vitest";
import { addLampCells, GLOW_MASK_ERROR_M, thinMask } from "./glow-mask-detail";
import {
  createShipGlowOccluders,
  glowPlacementAtTriangle,
} from "./ship-glow-occluders";
import { withGlowPreviewIndexPatch } from "./ship-glow-occluders";

beforeAll(() => MeshoptSimplifier.ready);

/** A flat plate of 20 x 20 squares, 2 m wide, with nine blocks of the given height. */
function plate(height: number, x = 0) {
  const positions: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= 20; i++)
    for (let j = 0; j <= 20; j++)
      positions.push(x + i / 10, i % 6 > 2 && j % 6 > 2 ? height : 0, j / 10);
  for (let i = 0; i < 20; i++)
    for (let j = 0; j < 20; j++) {
      const a = i * 21 + j;
      indices.push(a, a + 1, a + 21, a + 1, a + 22, a + 21);
    }
  return { positions, indices };
}
function finish<T, R>(steps: Generator<T, R>) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value as R;
  }
}

test("detail below the limit goes, larger shapes and the owner of every range stay", () => {
  const small = plate(0.002),
    large = plate(0.05, 5);
  const positions = [...small.positions, ...large.positions],
    indices = [...small.indices, ...large.indices.map((i) => i + 441)];
  const thin = finish(
    thinMask(MeshoptSimplifier, positions, indices, [
      { start: 0, count: 800 },
      { start: 800, count: 0 },
      { start: 800, count: 800 },
    ]),
  );
  expect(thin.counts[0]).toBeLessThan(80);
  expect(thin.counts[1]).toBe(0);
  // The four top corners of every block.
  expect(
    thin.positions.filter((y, i) => i % 3 === 1 && y > 0.04).length,
  ).toBeGreaterThanOrEqual(36);
  expect(thin.indices).toHaveLength(thin.counts.reduce((a, b) => a + b, 0) * 3);
  // Every corner is one of the old ones, inside the plate of its own range.
  for (const [n, i] of thin.indices.entries()) {
    const x = thin.positions[i * 3]!;
    if (n < thin.counts[0]! * 3) expect(x).toBeLessThanOrEqual(2);
    else expect(x).toBeGreaterThanOrEqual(5);
  }
  // The outline is kept.
  const xs = thin.positions.filter((_, i) => i % 3 === 0);
  expect(Math.min(...xs)).toBeLessThan(GLOW_MASK_ERROR_M);
  expect(Math.max(...xs)).toBeGreaterThan(7 - GLOW_MASK_ERROR_M);
});

test("around a lamp every corner stays where it is", () => {
  const { positions, indices } = plate(0.002),
    cells = new Set<number>();
  finish(
    addLampCells(
      cells,
      [0.95, 0.03, 0.95, 1.05, 0.03, 0.95, 1, 0.03, 1.05],
      [0, 1, 2],
    ),
  );
  const corners = (lamps?: Set<number>) => {
    const thin = finish(
      thinMask(
        MeshoptSimplifier,
        positions,
        indices,
        [{ start: 0, count: 800 }],
        lamps,
      ),
    );
    const near = new Set<string>();
    for (let i = 0; i < thin.positions.length; i += 3)
      if (Math.hypot(thin.positions[i]! - 1, thin.positions[i + 2]! - 1) < 0.11)
        near.add(thin.positions.slice(i, i + 3).join());
    return { near: near.size, count: thin.counts[0]! };
  };
  const whole = corners(),
    lit = corners(cells);
  expect(whole.near).toBeLessThan(5);
  // The middle one and its four neighbours.
  expect(lit.near).toBe(5);
  expect(lit.count).toBeGreaterThan(whole.count);
  expect(lit.count).toBeLessThan(200);
});

test("a panel that covers a lamp stays, however far away its corners are", () => {
  // Squares of 0.5 m, so no corner is near the lamp under the middle of one.
  const { positions, indices } = plate(0.002),
    wide = positions.map((at, i) => (i % 3 === 1 ? at : at * 5)),
    cells = new Set<number>();
  finish(
    addLampCells(
      cells,
      [4.7, -0.01, 4.7, 4.8, -0.01, 4.7, 4.75, -0.01, 4.8],
      [0, 1, 2],
    ),
  );
  const around = (lamps?: Set<number>) => {
    const thin = finish(
      thinMask(
        MeshoptSimplifier,
        wide,
        indices,
        [{ start: 0, count: 800 }],
        lamps,
      ),
    );
    let corners = 0;
    for (let i = 0; i < thin.positions.length; i += 3)
      if (
        Math.abs(thin.positions[i]! - 4.75) < 0.3 &&
        Math.abs(thin.positions[i + 2]! - 4.75) < 0.3
      )
        corners++;
    return { corners, count: thin.counts[0]! };
  };
  expect(around().corners).toBeLessThan(4);
  expect(around(cells).corners).toBe(4);
  expect(around(cells).count).toBeLessThan(200);
});

test("masks appear whole and are thinned later; sources, small masks and hidden objects are respected", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    layer = new GlowLayer("glow", scene);
  const floor = CreateGround("floor", { subdivisions: 30 }, scene),
    box = CreateBox("box", {}, scene);
  floor.metadata = {
    role: "floor",
    authoredStudy: {
      materialKey: "plates",
      placementRanges: ["left", "right"].map((object, n) => ({
        object,
        piece: "floor.a",
        role: "floor",
        material: "trim",
        indexStart: n * 2700,
        indexCount: 2700,
      })),
    },
  };
  box.metadata = { role: "wall", partId: "box" };
  for (const mesh of [floor, box]) {
    mesh.parent = root;
    mesh.material = new PBRMaterial(mesh.name, scene);
  }
  const camera = new ArcRotateCamera("camera", 0, 1, 40, Vector3.Zero(), scene);
  const glow = createShipGlowOccluders(scene, root, layer, true);
  const mask = (role: string) =>
    glow.proxies.find((p) => p.metadata.structuralRole === role)!;
  const pass = async (frames: number) => {
    for (let i = 0; i < frames; i++) {
      glow.update();
      if (i % 20 === 0) await new Promise((r) => setTimeout(r, 1));
    }
  };
  try {
    glow.set([floor, box]);
    const first = mask("floor"),
      whole = first.getTotalIndices();
    expect(whole).toBe(5400);
    await pass(30);
    expect(first.getTotalIndices()).toBe(whole);
    // While an object is lifted, its mask must be able to come back exactly.
    withGlowPreviewIndexPatch(floor, "left", true, () => {});
    await pass(150);
    expect(first.getTotalIndices()).toBe(whole);
    withGlowPreviewIndexPatch(floor, "left", false, () => {});
    await expect
      .poll(async () => {
        await pass(20);
        return first.getTotalIndices();
      })
      .toBeLessThan(whole / 10);
    // The same mesh, so nothing was built again; both objects are still known.
    expect(mask("floor")).toBe(first);
    expect(glowPlacementAtTriangle(first, 0)).toBe("left");
    expect(
      glowPlacementAtTriangle(first, first.getTotalIndices() / 3 - 1),
    ).toBe("right");
    expect(floor.getTotalIndices()).toBe(5400);
    expect(mask("wall").getTotalIndices()).toBe(36);
    // An object can be lifted from the thinned mask too.
    const thin = Array.from(first.getIndices()!);
    withGlowPreviewIndexPatch(floor, "right", true, () => {});
    expect(Array.from(first.getIndices()!)).not.toEqual(thin);
    withGlowPreviewIndexPatch(floor, "right", false, () => {});
    expect(Array.from(first.getIndices()!)).toEqual(thin);
    // Close to the ship the exact mask is drawn, and further away the thin one again.
    const geometries = scene.geometries.length;
    camera.radius = 2;
    glow.update();
    expect(first.getTotalIndices()).toBe(whole);
    expect(
      glowPlacementAtTriangle(first, first.getTotalIndices() / 3 - 1),
    ).toBe("right");
    camera.radius = 40;
    glow.update();
    expect(Array.from(first.getIndices()!)).toEqual(thin);
    // Held for somebody who shortens the masks room by room: exact at once, at any distance.
    glow.holdExact(true);
    expect(first.getTotalIndices()).toBe(whole);
    await pass(150);
    expect(first.getTotalIndices()).toBe(whole);
    glow.holdExact(false);
    glow.update();
    expect(Array.from(first.getIndices()!)).toEqual(thin);
    expect(scene.geometries.length).toBe(geometries);
    // Nothing is left behind when the masks go.
    glow.dispose();
    expect(scene.geometries).toHaveLength(2);
  } finally {
    glow.dispose();
    scene.dispose();
    engine.dispose();
  }
});
