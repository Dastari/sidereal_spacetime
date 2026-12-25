import { expect, it } from "vitest";
import { packKit } from "../../../../scripts/pack_planets.mjs";
import { decodeReviewedNativePayload } from "./reviewed-native-planet-encoding";

const kit = () => ({
  schema: "sidereal.native-planet-kit.v1",
  variants: [
    {
      name: "ground",
      // The third corner is the first one again; -0 is not 0.
      positions: [1.125, -0, 0, 5, 6, 7, 1.125, -0, 0, 1.125, 0, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0],
      uvs: [0.1, 1, 0.25, 0, 0.1, 1, 0.5, 0.5],
      indices: [0, 1, 2, 3],
      triangleMaterials: [2],
    },
    { name: "cloud", positions: [1, 2, 3], indices: [70_000, 0, 1] },
  ],
});
const decode = (bytes: Uint8Array) =>
  decodeReviewedNativePayload(bytes, "native-packed-v2") as ReturnType<
    typeof kit
  >;

it("gives back every number, in 32 bits as the graphics card gets it", () => {
  const [ground, cloud] = decode(packKit(kit())).variants,
    [from, bare] = kit().variants;
  expect([...ground!.positions]).toEqual(from!.positions);
  expect(Object.is(ground!.positions[1], -0)).toBe(true);
  expect([...ground!.normals!]).toEqual(from!.normals);
  expect([...ground!.uvs!]).toEqual(from!.uvs!.map(Math.fround));
  expect([...ground!.indices]).toEqual(from!.indices);
  expect([...ground!.triangleMaterials!]).toEqual([2]);
  expect([...cloud!.indices]).toEqual(bare!.indices);
  expect(cloud!.normals).toBeUndefined();
});

it("refuses positions that would lose something, and damaged files", () => {
  const fine = kit();
  fine.variants[0]!.positions[0] = 0.1;
  expect(() => packKit(fine)).toThrow("32-bit");
  const bytes = packKit(kit());
  expect(() => decode(bytes.subarray(0, -1))).toThrow("bounds");
  expect(() => decode(Buffer.concat([bytes, Buffer.alloc(1)]))).toThrow(
    "bounds",
  );
  const magic = Buffer.from(bytes);
  magic[0] = 0;
  expect(() => decode(magic)).toThrow("magic");
});
