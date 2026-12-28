import { planetRecipe } from "@sidereal/content/environment";
import { expect, it, vi } from "vitest";
import {
  createReviewedWorkerRegistry,
  type ReviewedAssetDescriptor,
} from "./reviewed-worker-registry";

let composed = 0;
vi.mock("../modern-native-planet-schema", async (load) => ({
  ...(await load<object>()),
  validateModernNativePlanetKit: (kit: unknown) => kit,
}));
vi.mock("./build-reviewed-planet", () => ({
  composeReviewedPlanet: () => {
    composed++;
    return {
      batches: [
        {
          positions: Float32Array.of(0, 0, 1, 1, 0, 1, 0, 1, 1),
          normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
          uvs: Float32Array.of(0, 0, 1, 0, 0, 1),
          indices: Uint32Array.of(0, 1, 2),
          ranges: [{ firstTriangle: 0, triangleCount: 1, partId: "ground" }],
        },
      ],
      shadowRadii: [1],
    };
  },
}));
/** Like the worker: the arrays of an answer go to the page and are gone here. */
const send = (answer: { batches: object[] }) =>
  structuredClone(answer.batches, {
    transfer: answer.batches.flatMap((part) =>
      Object.values(part)
        .filter((value) => ArrayBuffer.isView(value))
        .map((value) => value.buffer as ArrayBuffer),
    ),
  });

it("makes a coarser version while the finest one is sent away (#766)", async () => {
  const descriptor = {
      ...{ id: "test", style: "ice", layout: "test", fixedDetail: true },
      ...{ kitURL: "kit", runtimeKitSha256: "hash", textureBaseURL: "/" },
    } as unknown as ReviewedAssetDescriptor,
    registry = createReviewedWorkerRegistry({
      catalog: [descriptor],
      fetch: async () => new Response("x"),
      digest: async () => "hash",
      decode: (() => ({
        ...{ layout: "test", variants: [] },
        materials: [{ name: "a", linearColor: [1, 1, 1], roughness: 1 }],
      })) as never,
    }),
    { assetKey } = await registry.register(descriptor),
    build = async (lod: 0 | 1 | 2) =>
      send(
        await registry.build(assetKey, {
          ...{ bodyId: "one", seed: 7, lod },
          recipe: planetRecipe("ice", 7),
        }),
      );
  const coarse = [build(2), build(1)];
  await build(0);
  for (const batches of await Promise.all(coarse))
    expect(batches).toMatchObject([{ indices: { length: 3 } }]);
  // One that nobody works with is used again.
  const before = composed;
  expect(await build(0)).toMatchObject([{ positions: { length: 9 } }]);
  expect(composed).toBe(before);
  registry.dispose();
});
