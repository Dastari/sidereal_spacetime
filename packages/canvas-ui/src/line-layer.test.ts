import { expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createWebGPUShaderHarness } from "@sidereal/render/webgpu-shader-harness";
import { LineLayer } from "./line-layer";

it("compiles for both engines and sends only what the lines need", async () => {
  const harness = await createWebGPUShaderHarness();
  const scene = new Scene(harness.engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const layer = new LineLayer("lines", scene);
  const line = (n: number) => {
    layer.pen.clear();
    layer.pen.stroke(
      Array.from({ length: n + 1 }, (_, i) => ({ x: i * 10, y: 5 })),
      { color: "#ffffff", alpha: 1, dashed: true },
    );
    return layer.send(1280, 800);
  };
  line(4);
  expect(line(4)).toBe(4 * 6 * 11 * 4);
  // More than fits: the buffer grows once, then small changes stay small.
  line(400);
  expect(line(1)).toBe(6 * 11 * 4);
  for (let i = 0; i < 40 && !layer.isReady(); i++)
    await new Promise((done) => setTimeout(done, 50));
  expect(harness.failures.map((f) => f.log)).toEqual([]);
  expect(layer.isReady()).toBe(true);
  expect(harness.glslStages.count).toBe(2);
  scene.dispose();
  harness.dispose();
}, 60_000);
