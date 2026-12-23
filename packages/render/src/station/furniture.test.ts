import { afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import {
  createStationFurniture,
  stationFurnitureIsNear,
  type StationFurnitureItem,
} from "./furniture";

const engine = new NullEngine();
const scene = new Scene(engine);
afterEach(() => scene.meshes.slice().forEach((mesh) => mesh.dispose()));

/** One box near, one plate far, at each place. */
const box = (x: number, y: number): StationFurnitureItem => ({
  at: [x, y],
  draw: (solid, _clear, far) =>
    far
      ? solid.at(x, y).drum("dark", [0, 0, 0], 1, 1, { sides: 3 })
      : solid.at(x, y).box("primary", [0, 0, 0], [1, 1, 1]),
});
/** All steps at once. */
function whole<T>(steps: Generator<unknown, T>) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
const make = (items: StationFurnitureItem[]) => {
  const finish = whole(
    createStationFurniture(
      undefined,
      items,
      0,
      () => {},
      (geometry, name) => {
        const mesh = geometry.build(name, scene);
        return mesh ? [mesh] : [];
      },
      (geometry) => new Float32Array(geometry.triangles),
    ),
  );
  return whole(finish());
};
const drawn = () =>
  scene.meshes
    .filter((mesh) => mesh.isEnabled())
    .map(({ name }) => name)
    .sort();

it("starts far, comes near, and keeps one version of each square", () => {
  const furniture = make([box(2, 2), box(4, 4), box(50, 2)]);
  expect(drawn()).toEqual(["furniture:0:far", "furniture:1:far"]);
  expect(furniture.update([3, 3], true, Infinity)).toBe(true);
  expect(drawn()).toEqual(["furniture:0", "furniture:1:far"]);
  expect(furniture.update([3, 3], true, Infinity)).toBe(false);
  furniture.update([48, 2], true, Infinity);
  expect(drawn()).toEqual(["furniture:0:far", "furniture:1"]);
  // Out of the room: only what stands by the door stays in full detail.
  furniture.update([70, 2], false, Infinity);
  expect(drawn()).toEqual(["furniture:0:far", "furniture:1:far"]);
});

it("glows with the lamps of the version that is shown", () => {
  const furniture = make([box(2, 2)]);
  const sizes = () => furniture.glows().map((cards) => cards.length);
  const [far] = sizes();
  furniture.update([3, 3], true, Infinity);
  const [near] = sizes();
  expect(near).toBeGreaterThan(0);
  expect(near).not.toBe(far);
});

it("makes no more near meshes in a frame than it may", () => {
  const furniture = make([box(1, 1), box(13, 1)]);
  furniture.update([7, 1], true, 1);
  expect(drawn()).toEqual(["furniture:0", "furniture:1:far"]);
  furniture.update([7, 1], true, 1);
  expect(drawn()).toEqual(["furniture:0", "furniture:1"]);
  furniture.update([7, 1], true, 0);
  expect(drawn()).toEqual(["furniture:0", "furniture:1"]);
});

it("does not flicker at the edge", () => {
  expect(stationFurnitureIsNear(20.5, true)).toBe(false);
  expect(stationFurnitureIsNear(20.5, true, true)).toBe(true);
  expect(stationFurnitureIsNear(23, true, true)).toBe(false);
  expect(stationFurnitureIsNear(12, false)).toBe(false);
});
