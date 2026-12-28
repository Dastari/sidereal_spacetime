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
