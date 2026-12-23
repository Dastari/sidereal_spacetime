import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import {
  flatOverlaps,
  meshFaces,
  openBacks,
  type FlatFaces,
} from "./flat-overlaps";
import { createStationGeometry, type StationGeometry } from "./geometry";

const engine = new NullEngine(),
  scene = new Scene(engine),
  ABOVE = [0, 1, 0] as const;
/** What boxes and plates of the station become, as the finished mesh has it. */
function drawn(name: string, paint: (geometry: StationGeometry) => void) {
  const geometry = createStationGeometry(0);
  paint(geometry);
  return meshFaces(geometry.build(name, scene)!);
}
const slab = (name: string, x: number, top: number, slot: "metal" | "dark") =>
  drawn(name, (g) => g.box(slot, [x, 0, 0], [x + 1, 1, top]));

it("finds two tops at one height, where they lie on each other", () => {
  const tops = (faces: FlatFaces[]) =>
    flatOverlaps(faces).filter(({ normal }) => normal[1] > 0.9);
  const [found, ...others] = tops([
    ...slab("a", 100, 1, "metal"),
    ...slab("b", 100.75, 1, "dark"),
  ]);
  expect(others).toEqual([]);
  expect(found).toMatchObject({ a: "a", b: "b" });
  expect(found!.areaM2).toBeCloseTo(0.25, 5);
  expect(found!.at[0]).toBeGreaterThan(100.75);
  expect(found!.at[0]).toBeLessThan(101);
  expect(found!.at[1]).toBeCloseTo(1, 5);
  // Side by side, or one 3 mm higher, is fine.
  for (const [x, top] of [
    [101, 1],
    [100.75, 1.003],
  ] as const)
    expect(
      tops([...slab("a", 100, 1, "metal"), ...slab("b", x, top, "dark")]),
    ).toEqual([]);
});

it("lets surfaces be that look the same or look apart", () => {
  const plate = (slot: "metal" | "dark", shade: number) =>
    drawn(`${slot}${shade}`, (g) =>
      g.plate(
        slot,
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        0,
        shade,
      ),
    );
  expect(flatOverlaps([...plate("metal", 1), ...plate("metal", 1)])).toEqual(
    [],
  );
  // One paint in two lights does flicker.
  expect(
    flatOverlaps([...plate("metal", 1), ...plate("metal", 0.5)]),
  ).toHaveLength(1);
  // The top of one thing on the bottom of another.
  expect(
    flatOverlaps([
      ...plate("metal", 1),
      ...drawn("on it", (g) =>
        g.box("dark", [0, 0, 0], [1, 1, 1], { skip: "ulrfb" }),
      ),
    ]),
  ).toEqual([]);
});

it("asks only for what a camera sees", () => {
  const faces = [
    ...slab("a", 0, 1, "metal"),
    ...slab("b", 0, 1, "dark"),
    ...drawn("lid", (g) => g.box("trim", [-1, -1, 1.5], [2, 2, 1.6])),
  ];
  const top = (towards: readonly (readonly [number, number, number])[]) =>
    flatOverlaps(faces, { towards }).filter(({ normal }) => normal[1] > 0.9);
  expect(top([ABOVE])).toEqual([]);
  expect(top([[0.98, 0.2, 0]])).toHaveLength(1);
});

it("reads every place of a stamped mesh", () => {
  const geometry = createStationGeometry(0);
  geometry.box("dark", [0, 0, 0], [1, 1, 1]);
  const stamped = geometry.build("stamped", scene)!;
  stamped.thinInstanceSetBuffer(
    "matrix",
    new Float32Array([
      ...Matrix.Translation(5, 0, 0).m,
      ...Matrix.Translation(9, 0, 0).m,
    ]),
    16,
    false,
  );
  const found = flatOverlaps([
    ...meshFaces(stamped),
    ...slab("a", 9, 1, "metal"),
  ]);
  expect(found).toHaveLength(6);
  for (const { at } of found) expect(at[0]).toBeGreaterThanOrEqual(9);
});

it("finds a thing without an end, where one looks into it", () => {
  const box = (skip: string) =>
    openBacks(
      drawn("box", (g) => g.box("dark", [0, 0, 0], [1, 1, 1], { skip })),
      { towards: [ABOVE] },
    );
  expect(box("")).toEqual([]);
  expect(box("u")).toMatchObject([{ name: "box", areaM2: 1 }]);
});
