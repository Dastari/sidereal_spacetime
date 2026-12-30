import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  createEntryBeam,
  entryPose,
  ENTRY_BEAM_MS,
  prepareEntryBeam,
} from "./entry-beam";
it("charges before lift, accelerates and runs backwards on arrival", () => {
  expect(entryPose(600, false).lift).toBe(0);
  expect(entryPose(700, false).stretch).toBeLessThan(1);
  expect(entryPose(1100, false).lift).toBeGreaterThan(
    5 * entryPose(900, false).lift,
  );
  for (let t = 0; t <= ENTRY_BEAM_MS; t += 25) {
    const a = entryPose(t, false),
      b = entryPose(ENTRY_BEAM_MS - t, true);
    expect(a.lift).toBeCloseTo(b.lift);
    expect(a.width).toBeCloseTo(b.width);
  }
});
it("leaves the avatar and nearby objects at their actual deck pose after rendering", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode("deck", scene),
      actor = new TransformNode("body", scene),
      crate = new TransformNode("crate", scene);
    actor.parent = crate.parent = root;
    actor.position.y = 2;
    const beam = createEntryBeam(actor, true);
    beam.draw(0, () => {
      expect(actor.position.y).toBeGreaterThan(4);
      expect(crate.position.y).toBe(0);
    });
    expect(actor.position.y).toBe(2);
    expect(actor.scaling.x).toBe(1);
    expect(beam.draw(ENTRY_BEAM_MS, () => {})).toBe(false);
    expect(scene.meshes.length).toBe(0);
  } finally {
    engine.dispose();
  }
});

it("compiles the entry column through Babylon's WebGPU translation path", async () => {
  const { createWebGPUShaderHarness, describeShaderFailure } =
    await import("./webgpu-shader-harness");
  const { ArcRotateCamera } =
    await import("@babylonjs/core/Cameras/arcRotateCamera");
  const { Vector3 } = await import("@babylonjs/core/Maths/math.vector");
  const harness = await createWebGPUShaderHarness();
  const scene = new Scene(harness.engine);
  try {
    vi.stubGlobal("location", { search: "?wgsl=0" });
    new ArcRotateCamera("camera", 0.4, 1, 6, Vector3.Zero(), scene);
    const beam = createEntryBeam(new TransformNode("actor", scene), true);
    const column = scene.meshes[0];
    await column.material!.forceCompilationAsync(column);
    expect(harness.failures.map(describeShaderFailure)).toEqual([]);
    expect(harness.glslStages.count).toBeGreaterThanOrEqual(2);
    beam.dispose();
  } finally {
    vi.unstubAllGlobals();
    scene.dispose();
    harness.dispose();
  }
}, 30000);

it("sinks back from the last rendered pose and releases the interrupted beam", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const actor = new TransformNode("actor", scene);
    const beam = createEntryBeam(actor, false);
    const height = (t: number) => {
      let y = 0;
      beam.draw(t, () => {
        y = actor.position.y;
      });
      return y;
    };
    height(0);
    const lifted = height(1120);
    expect(lifted).toBeGreaterThan(0);
    beam.reverse();
    expect(height(1170)).toBeCloseTo(lifted);
    expect(height(1270)).toBeLessThan(lifted);
    expect(height(2290)).toBe(0);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});

it("can hold the empty stage after the final picture and resume on cancel", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const actor = new TransformNode("actor", scene);
    const beam = createEntryBeam(actor, false);
    beam.draw(42, () => {});
    beam.draw(42 + ENTRY_BEAM_MS - 1, () => {});
    expect(beam.departed).toBe(false);
    beam.draw(42 + ENTRY_BEAM_MS, () => {});
    expect(beam.departed).toBe(true);
    beam.reverse();
    expect(beam.departed).toBe(false);
    beam.draw(5000, () => expect(actor.position.y).toBeCloseTo(3.8));
    expect(beam.draw(5000 + ENTRY_BEAM_MS, () => {})).toBe(false);
  } finally {
    engine.dispose();
  }
});

it("reuses the prepared departure column without creating extra meshes", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    await prepareEntryBeam(scene);
    expect(scene.meshes).toHaveLength(1);
    const prepared = scene.meshes[0]!;
    expect(prepared.isEnabled()).toBe(false);

    const actor = new TransformNode("actor", scene);
    const first = createEntryBeam(actor, false);
    expect(first.column).toBe(prepared);
    expect(scene.meshes).toHaveLength(1);
    expect(prepared.isEnabled()).toBe(true);

    first.dispose();
    expect(scene.meshes).toHaveLength(1);
    expect(prepared.isEnabled()).toBe(false);
    expect(prepared.parent).toBeNull();

    const second = createEntryBeam(actor, false);
    expect(second.column).toBe(prepared);
    expect(prepared.isEnabled()).toBe(true);
    second.dispose();

    // Arrival beams stay independent of the pooled departure column.
    const arrival = createEntryBeam(actor, true);
    expect(arrival.column).not.toBe(prepared);
    expect(scene.meshes).toHaveLength(2);
    arrival.dispose();
    expect(scene.meshes).toHaveLength(1);
  } finally {
    engine.dispose();
  }
});

it("keeps the beam clock monotonic and anchored to press time", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const actor = new TransformNode("actor", scene);
    const beam = createEntryBeam(actor, false);
    const height = (now: number, startedAt?: number) => {
      let y = 0;
      beam.draw(
        now,
        () => {
          y = actor.position.y;
        },
        startedAt,
      );
      return y;
    };
    // First frame arrives 50 ms late relative to press time (1000).
    height(1050, 1000);
    const mid = height(2100, 1000);
    expect(mid).toBeGreaterThan(0);
    // An out-of-order / jittered timestamp never moves the character backward.
    expect(height(1900, 1000)).toBeCloseTo(mid);
    // A late final frame clamps cleanly to ENTRY_BEAM_MS and marks departed.
    expect(height(1000 + ENTRY_BEAM_MS + 400, 1000)).toBeCloseTo(3.8);
    expect(beam.departed).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("keeps the pooled beam identical across Enter -> cancel -> Enter and for a second character", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    await prepareEntryBeam(scene);
    const actorA = new TransformNode("actor-a", scene);
    actorA.position.set(-1.5, 0.25, -2);
    const actorB = new TransformNode("actor-b", scene);
    actorB.position.set(1.5, 0.25, -2);

    const sampleBeam = (
      actor: TransformNode,
      originMs: number,
      offsets: readonly number[],
    ) => {
      const beam = createEntryBeam(actor, false);
      const samples: {
        dt: number;
        y: number;
        sx: number;
        sy: number;
        colX: number;
        colY: number;
        colZ: number;
        enabled: boolean;
      }[] = [];
      for (const dt of offsets) {
        beam.draw(
          originMs + dt,
          () => {
            samples.push({
              dt,
              y: actor.position.y,
              sx: actor.scaling.x,
              sy: actor.scaling.y,
              colX: beam.column.position.x,
              colY: beam.column.position.y,
              colZ: beam.column.position.z,
              enabled: beam.column.isEnabled(),
            });
          },
          originMs,
        );
      }
      return { beam, samples };
    };

    const offsets = [0, 350, 700, 1100, ENTRY_BEAM_MS];
    // 1) Enter on actorA, then cancel/reverse mid-way back to rest.
    const first = sampleBeam(actorA, 1000, [0, 350, 700, 1100]);
    first.beam.reverse();
    first.beam.draw(2200, () => {});
    expect(first.beam.draw(3400, () => {})).toBe(false);
    expect(first.beam.column.isEnabled()).toBe(false);
    expect(actorA.position.y).toBeCloseTo(0.25);
    expect(actorA.scaling.x).toBeCloseTo(1);

    // 2) Enter again on actorA: curve and column pose match first departure identically.
    const second = sampleBeam(actorA, 5000, offsets);
    expect(second.beam.column).toBe(first.beam.column);
    for (let i = 0; i < first.samples.length; i++) {
      expect(second.samples[i]).toEqual(first.samples[i]);
    }
    expect(second.beam.departed).toBe(true);
    second.beam.dispose();

    // 3) Enter on a second character at a different platform position.
    const third = sampleBeam(actorB, 9000, offsets);
    expect(third.beam.column).toBe(first.beam.column);
    expect(third.samples.map((s) => s.y)).toEqual(
      second.samples.map((s) => s.y),
    );
    expect(third.samples.map((s) => s.sx)).toEqual(
      second.samples.map((s) => s.sx),
    );
    expect(third.samples.every((s) => s.colX === 1.5 && s.colZ === -2)).toBe(
      true,
    );
    expect(actorA.position.y).toBeCloseTo(0.25);
    expect(scene.meshes).toHaveLength(1);
    third.beam.dispose();
  } finally {
    engine.dispose();
  }
});
