import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { packLight } from "../packed-light";
import { createStationGeometry } from "./geometry";

it("packs the light of a large part before creating a mesh, with byte-identical corner colours", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      geometry = createStationGeometry(0);
    for (let i = 0; i < 100; i++)
      geometry.box("primary", [i, 0, 0], [i + 1, 1, 1], {
        shade: (i + 1) / 13,
      });
    const colors = geometry.shades();
    const ordered = [...new Set(geometry.raw().indices)].flatMap((i) =>
      colors.slice(4 * i, 4 * i + 4),
    );
    const expected = packLight(Float32Array.from(ordered));
    const steps = geometry.packSteps();
    let step = steps.next(),
      count = 0;
    while (!step.done) {
      count++;
      step = steps.next();
    }
    expect(count).toBeGreaterThan(1);
    expect(scene.meshes).toHaveLength(0);
    const held = step.value("station", scene, true)!;
    expect(held.getVertexBuffer("color")?.getData()).toEqual(expected);
  } finally {
    engine.dispose();
  }
});

it("draws the walking surface before the backing without removing the sheet visible through gaps", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const build = (floorBackingLast: boolean) => {
      const floor = createStationGeometry(0, { floorBackingLast });
      const panel = (width: number): [number, number][] => [
        [0, 0],
        [width, 0],
        [width, 1],
        [0, 1],
      ];
      floor.plate("metal", panel(2), -0.03);
      floor.box("dark", [0, 0, -0.012], [1, 1, 0], { skip: "udfbl" });
      floor.plate("primary", panel(1), 0);
      floor.plate("trim", panel(1), 0.002);
      return floor.buildParts("floor", scene);
    };
    const before = build(false),
      after = build(true);
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    const first = before[0]!,
      last = after[0]!;
    const original = Array.from(first.getIndices()!);
    expect(original).toHaveLength(24);
    expect(last.getVerticesData("position")).toEqual(
      first.getVerticesData("position"),
    );
    expect(last.getVerticesData("uv2")).toEqual(first.getVerticesData("uv2"));
    expect(Array.from(last.getIndices()!)).toEqual([
      ...original.slice(12),
      ...original.slice(0, 12),
    ]);
  } finally {
    engine.dispose();
  }
});

it("keeps distinct RGB values at both ends of every lighting page", () => {
  const geometry = createStationGeometry(0);
  const tints = Array.from({ length: 513 * 3 }, (_, i) => i / 1703);
  geometry.mesh({
    slot: "metal",
    positions: tints,
    normals: tints,
    tints,
    indices: [255, 256, 512],
  });
  geometry.light([], 0.5);
  const shaded = geometry.shades();
  expect(shaded).toHaveLength(513 * 4);
  for (const i of [0, 255, 256, 511, 512]) {
    expect(shaded.slice(i * 4, i * 4 + 4)).toEqual([
      ...tints.slice(i * 3, i * 3 + 3).map((n) => n * 0.5),
      1,
    ]);
  }
});

it("keeps raw positions and paints live when first read on different pages", () => {
  const geometry = createStationGeometry(0);
  // Furniture follows the same positions array from before its first draw.
  const { positions } = geometry.raw();
  const stamp = (slot: "metal" | "trim", palette: number) =>
    geometry.mesh({
      slot,
      palette,
      positions: Array.from({ length: 257 * 3 }, (_, i) => i + 0.125),
      normals: new Float32Array(257 * 3),
      indices: [0, 255, 256],
    });
  stamp("metal", 3);
  const { paints } = geometry.raw();
  expect(positions.slice(-3)).toEqual([768.125, 770.125, -769.125]);
  expect(paints.slice(-2)).toEqual([4, 3]);
  stamp("trim", 1023);
  expect(geometry.raw().positions).toBe(positions);
  expect(geometry.raw().paints).toBe(paints);
  expect(positions).toHaveLength(514 * 3);
  expect(paints).toHaveLength(514 * 2);
  expect(positions.slice(257 * 3, 257 * 3 + 3)).toEqual([0.125, 2.125, -1.125]);
  expect(paints.slice(256 * 2, 258 * 2)).toEqual([4, 3, 3, 1023]);
});
