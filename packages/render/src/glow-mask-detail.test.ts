import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { createMaskThinner } from "./glow-mask-detail";
import {
  createMaskBuilder,
  type MaskJob,
  type ThinMask,
} from "./glow-mask-geometry";

it("discards cancelled glow work, defers a finished mask through edits and restores the exact mesh up close", async () => {
  await MeshoptSimplifier.ready;
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const mask = CreateSphere("mask", { segments: 20 }, scene),
    exact = mask.geometry;
  const count = mask.getTotalIndices() / 3;
  mask.metadata = { trianglePlacements: [{ start: 0, count, owner: "panel" }] };
  // A small lamp touches one side of the mask.
  const lamp = CreateSphere("lamp", { segments: 3, diameter: 0.05 }, scene);
  lamp.position.x = 0.5;
  let pixel = 0.05;
  const owner = createMaskThinner(
    () => [lamp],
    () => {},
    () => pixel,
  );
  const jobs: FakeWorker[] = [];
  class FakeWorker {
    job!: MaskJob;
    onmessage!: (reply: { data: ThinMask }) => void;
    terminate = vi.fn();
    constructor() {
      jobs.push(this);
    }
    postMessage(job: MaskJob) {
      this.job = job;
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  try {
    const start = () => {
      owner.start([mask]);
      for (let i = 0; i < 60; i++) owner.step(false);
      return jobs.at(-1)!;
    };
    const old = start(),
      current = start();
    expect(old.terminate).toHaveBeenCalledOnce();
    const data = createMaskBuilder(MeshoptSimplifier)(current.job);
    expect(current.job.lamps).toHaveLength(1);
    expect(data.indices.length).toBeLessThan(count * 3);
    expect(data.positions.includes(0.5)).toBe(true);
    old.onmessage({ data });
    owner.step(false);
    expect(mask.geometry).toBe(exact);
    current.onmessage({ data });
    owner.step(true);
    expect(mask.geometry).toBe(exact);
    owner.step(false);
    expect(mask.geometry).not.toBe(exact);
    expect(mask.metadata.trianglePlacements).toEqual([
      { start: 0, count: data.indices.length / 3, owner: "panel" },
    ]);
    expect(current.terminate).toHaveBeenCalledOnce();
    pixel = 0.01;
    owner.step(false);
    expect(mask.geometry).toBe(exact);
  } finally {
    owner.clear();
    engine.dispose();
    vi.unstubAllGlobals();
  }
});
