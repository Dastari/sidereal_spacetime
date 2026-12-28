import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import "@babylonjs/loaders/glTF";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloads } from "../asset-downloads";
import { createFirstFrameGate } from "../first-frame-gate";
import { loadAllStudyAnimations } from "./crew-study-assets";

const file = (url: string) =>
  readFileSync(
    new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
  );
let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  scene.dispose();
  engine.dispose();
});
const moment = () => new Promise((done) => setTimeout(done, 150));

it("lets the first picture come before all clips", async () => {
  let send = () => {};
  const asked = vi.fn(
    (url: string) =>
      new Promise<Response>((resolve) => {
        send = () => resolve(new Response(file(url)));
      }),
  );
  vi.stubGlobal("fetch", asked);
  const gate = createFirstFrameGate(scene);
  const model = {};
  scene.addPendingData(model);
  const ready = vi.spyOn(scene, "isReady"),
    all = loadAllStudyAnimations(scene);
  // The world is still put together: nobody asks for its shaders yet.
  await moment();
  expect(ready).not.toHaveBeenCalled();
  await moment();
  // Something for the picture is still on its way.
  expect(asked).not.toHaveBeenCalled();
  scene.removePendingData(model);
  // So are files that the ship needs first.
  downloads.begin("/assets/ship/hull.webp");
  await new Promise((done) => setTimeout(done, 400));
  expect(asked).not.toHaveBeenCalled();
  downloads.end("/assets/ship/hull.webp");
  await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
  expect(gate.open(0)).toBe(true);
  send();
  expect((await all)?.animationGroups).toHaveLength(
    Object.keys(CREW_STUDY.clips).length,
  );
});

it("asks again after a failure, once for all bodies, and in the end again for the next body", async () => {
  vi.useFakeTimers();
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  const asked = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", asked);
  const bodies = [0, 1].map(() => loadAllStudyAnimations(scene));
  const counts = [];
  for (const s of [1, 2, 10, 30]) {
    await vi.advanceTimersByTimeAsync(s * 1000);
    counts.push(asked.mock.calls.length);
  }
  expect(counts).toEqual([1, 2, 3, 4]);
  expect(await Promise.all(bodies)).toEqual([undefined, undefined]);
  expect(warned).toHaveBeenCalledOnce();
  void loadAllStudyAnimations(scene);
  await vi.advanceTimersByTimeAsync(1000);
  expect(asked).toHaveBeenCalledTimes(5);
});
