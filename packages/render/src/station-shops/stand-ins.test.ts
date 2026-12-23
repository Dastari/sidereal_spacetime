import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { foldedColors, standIn } from "./stand-ins";

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(readFileSync(url.replace("/assets/", "assets/runtime/"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});
const tints = (meshes: Awaited<ReturnType<typeof standIn>>) =>
  meshes.map((m) => {
    const c = m.getVerticesData("color")!;
    const brightest = [0, 0, 0];
    c.forEach((v, i) => {
      if (i % 4 < 3) brightest[i % 4] = Math.max(brightest[i % 4]!, v);
    });
    return brightest;
  });

it("folds a uniform in its two colours", async () => {
  const uniform = INVENTORY_DEFINITIONS.find((d) => {
    const colors = foldedColors(d);
    return colors && colors[0] !== colors[1];
  })!;
  const meshes = await standIn(scene, uniform);
  expect(meshes).toHaveLength(2);
  const [a, b] = tints(meshes);
  expect(a).not.toEqual(b);
});
