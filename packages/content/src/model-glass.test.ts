import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { panesOf, partsOf, readGlb, unnamedGlass } from "./model-glass-bake";

/** A file as Blender writes it: upright sheets of 1 x 1 m, one behind the other, each of its own material. */
function model(...materials: { name: string; alphaMode?: string }[]) {
  const points = materials.flatMap((_, i) => {
      const [a, b, c, d] = [0, 1, 1, 0].map((x, n) => [x, n >> 1, -0.2 * i]);
      return [a!, b!, c!, a!, c!, d!].flat();
    }),
    json = JSON.stringify({
      nodes: [{ name: "made-up", mesh: 0 }],
      meshes: [
        {
          primitives: materials.map((_, i) => ({
            attributes: { POSITION: i },
            material: i,
          })),
        },
      ],
      materials,
      accessors: materials.map((_, i) => ({
        ...{ bufferView: 0, byteOffset: i * 72, componentType: 5126, count: 6 },
      })),
      bufferViews: [{}],
    }),
    text = new TextEncoder().encode(
      json.padEnd(Math.ceil(json.length / 4) * 4),
    ),
    file = new Uint8Array(28 + text.length + 4 * points.length);
  new DataView(file.buffer).setUint32(12, text.length, true);
  file.set(text, 20);
  file.set(new Uint8Array(new Float32Array(points).buffer), 28 + text.length);
  return readGlb(file);
}

it("finds the panes of a new model by its materials alone, and glass that does not say what it is", () => {
  const good = model({ name: "glass", alphaMode: "BLEND" }, { name: "steel" });
  expect(unnamedGlass(good)).toEqual([]);
  expect(panesOf(partsOf(good))).toMatchObject([
    { use: "case", low: 0, high: 1 },
  ]);
  const armoured = { name: "glass.armoured", alphaMode: "BLEND" };
  expect(panesOf(partsOf(model(armoured)))).toEqual([]);
  expect(
    unnamedGlass(model(armoured, { name: "my window", alphaMode: "BLEND" })),
  ).toEqual(["my window"]);
});

it("is the list of the models as they are now", () => {
  execFileSync("npx", ["tsx", "scripts/model-glass.ts", "--check"]);
});
