import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { composeCraterMoon } from "./crater-moon-composition";
import { applyNativeGeology } from "./native-geology";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** An upright and a buried face: enough to see where a piece stands. */
const piece = (name: string, size = 1) => ({
  name,
  positions: [0, 0, 0.1, size, 0, 0.1, 0, size, 0.1].concat([
    1.5, 1.2, -0.4, 1.5, 1.3, -0.4, 1.6, 1.2, -0.4,
  ]),
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1],
  uvs: new Array(12).fill(0),
  indices: [0, 1, 2, 3, 4, 5],
  triangleMaterials: [0, 5],
});
const kit = {
  schema: "sidereal.native-planet-kit.v1",
  materials: ["crust", "rim", "cavity", "wall", "fault", "pale"].map(
    (name) => ({
      name: `planets--desert-moon-1-${name}`,
      linearColor: [1, 1, 1],
      roughness: 1,
    }),
  ),
  variants: [
    piece("ground-sphere"),
    piece("battered-region-a"),
    piece("battered-region-b"),
    piece("crater-small"),
    piece("fractured-shelf", 0.2),
    piece("angular-outcrops", 0.2),
    piece("mineral-seam", 0.2),
  ],
  compositionRecipe: {
    referenceId: "planets--desert-moon-1",
    layoutSeed: 307,
    scales: new Array(12).fill(0.4),
    variantOffset: 1,
  },
} as unknown as ReviewedComposerInput;

it("dresses a moon in rocks and young craters, without faces under the ground", () => {
  const batches = composeCraterMoon(kit, 7, "solid-moon-craters");
  const parts = batches.flatMap((b) => b.ranges.map((r) => r.partId));
  const count = (start: string) =>
    new Set(parts.filter((id) => id.startsWith(start))).size;
  expect(["crust-", "ejecta-", "young-crater-"].map(count)).toEqual([
    12, 84, 7,
  ]);
  // The undersides of the big regions, beside their holes deep in the ball.
  expect(
    batches[5].ranges.filter((r) => r.partId.startsWith("crust-")),
  ).toEqual([]);
});

it("gives every kind of moon the finish of its ground", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const finish = (layout: string, role: string) => {
    const material = new PBRMaterial(role, scene);
    applyNativeGeology(material, layout, role);
    const plugin = material.pluginManager?.getPlugin("NativeGeology");
    return (plugin as { finish?: string } | null | undefined)?.finish;
  };
  expect([
    finish("solid-moon-craters", "planets--desert-moon-1-crust"),
    finish("solid-moon-craters", "planets--gas-giant-moon-2-rim"),
    finish("toxic-moon-craters", "planets--toxic-moon-1-wet-chemical-fault"),
    finish("volcanic-moon-craters", "planets--volcanic-moon-2-molten-fault"),
    finish("hybrid-moon-craters", "planets--ocean-moon-1-sunlit-green-cap"),
    finish("ice-moon-glacial", "powder-snow"),
    finish("crystal-moon-native-body", "crystal-violet"),
  ]).toEqual([
    "moonsand",
    "moon",
    "brine",
    "molten",
    "grass",
    "glacier",
    "facet",
  ]);
  engine.dispose();
});
