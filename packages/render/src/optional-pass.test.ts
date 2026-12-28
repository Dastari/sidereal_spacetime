import { afterEach, expect, it, vi } from "vitest";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { JumpWave } from "./environment/jump-wave";
import { createJumpWaves } from "./environment/jump-wave-pass";
import { watchWebGPUFailures } from "./webgpu-backend";
import { createWebGPUShaderHarness } from "./webgpu-shader-harness";

/** A graphics card that refuses all shaders, or none. It answers after `read`. */
async function card(refuses: boolean, read?: Promise<void>) {
  const info = {
      messages: refuses
        ? [{ type: "error", message: "not uniform", lineNum: 3, linePos: 1 }]
        : [],
    },
    asked = vi.fn(() => (read ? read.then(() => info) : info)),
    harness = await createWebGPUShaderHarness({ getCompilationInfo: asked }),
    scene = new Scene(harness.engine),
    failed = vi.fn(),
    log = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  new FreeCamera("camera", new Vector3(0, 10, 0), scene);
  watchWebGPUFailures(harness.engine, failed);
  return { harness, scene, failed, log, asked };
}
afterEach(() => vi.restoreAllMocks());
/** The real compilers block the thread, for seconds on a busy machine. So it counts
 * turns of the event loop and no time: the answer of the card is the next thing in it. */
async function until(done: () => boolean) {
  while (!done()) await new Promise((turn) => setTimeout(turn));
}
const wave: JumpWave = {
  ...{ key: "a", shipId: "a", kind: "arrive", drive: true, own: true },
  ...{ x: 0, y: 0, heading: 0, ship: { length: 10, width: 4 }, at: 0.1 },
};

it("a jump goes on without its pressure wave when the card refuses the shader", async () => {
  const { harness, scene, failed, log } = await card(true),
    waves = createJumpWaves(scene);
  waves.prepare();
  await until(() => waves.prepare());
  waves.update([wave], wave);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(waves.attached).toBe(false);
  expect(failed).not.toHaveBeenCalled();
  expect(
    log.mock.calls.flat().filter((line) => /jump-wave/.test(line)),
  ).toEqual(["Left out of the picture, its shader is refused: jump-wave"]);
  harness.dispose();
}, 60_000);

it("the wave is drawn once the card has read its shader, not before", async () => {
  let answer!: () => void;
  const { harness, scene, asked } = await card(
      false,
      new Promise<void>((done) => (answer = done)),
    ),
    waves = createJumpWaves(scene),
    frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  waves.update([wave], wave);
  // Babylon has compiled both parts long before the card has answered.
  await until(() => (frame(), asked.mock.calls.length > 1));
  for (let i = 0; i < 5; i++) {
    await new Promise((turn) => setTimeout(turn));
    frame();
    expect(waves.attached).toBe(false);
  }
  answer();
  await until(() => (frame(), waves.attached));
  harness.dispose();
}, 60_000);

it("any other refused shader still leads to WebGL2", async () => {
  const { harness, scene, failed } = await card(true);
  createJumpWaves(scene).prepare();
  new PostProcess(
    "p",
    "siderealJumpWave",
    [],
    [],
    1,
    null,
    1,
    harness.engine,
    false,
    "#define OTHER",
  );
  await until(() => failed.mock.calls.length > 0);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(failed.mock.calls[0]![0]).toContain("not uniform");
  harness.dispose();
}, 60_000);
