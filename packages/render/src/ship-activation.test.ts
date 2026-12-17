import { expect, it, vi, afterEach } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createMountEffects } from "./ship-activation";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { articulateParts } from "./orbital-parts";

import type { MountFrame } from "./ship-activation";
import { Shape, createCombatBatch } from "./ship-activation-batch";
import { createWebGPUShaderHarness } from "./webgpu-shader-harness";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});
function setup(
  componentId = "autocannon.sm",
  heading = 0,
  hit = true,
  remote = false,
) {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("ship", scene),
    activeMounts = vi.fn();
  const binding = {
    doc: PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!,
    catalog: defaultPrefabComponentCatalog(),
    root,
    activeMounts,
  };
  const fx = createMountEffects(scene);
  const event = {
    key: "w/turret",
    shipId: "w",
    mountId: "turret",
    sequence: 1n,
    activatedMicros: 5000000n,
    localHeading: heading,
    distanceM: 54,
    hit,
    componentId,
  };
  const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
  const show = (time: number, frame?: MountFrame, reduced = false) =>
    fx.update(
      [event],
      remote ? "another" : "w",
      () => binding,
      time,
      reduced,
      5000,
      frame,
    );
  // Read centres and profile from the actual interleaved GPU upload. The
  // single mesh must only submit the live prefix of its index buffer.
  function strips(shape: Shape) {
    const call = uploads.mock.calls.at(-1)!;
    const data = call[1];
    const count = scene.meshes[0].subMeshes[0].indexCount / 6;
    expect(count * 40 * 4).toBe(call[3]);
    return Array.from({ length: count }, (_, i) => {
      const base = 40 * i;
      return {
        shape: data[base + 9],
        x: (data[base] + data[base + 10]) / 2,
        z: (data[base + 2] + data[base + 12]) / 2,
        endX: (data[base + 20] + data[base + 30]) / 2,
        endZ: (data[base + 22] + data[base + 32]) / 2,
      };
    }).filter((r) => r.shape === shape);
  }
  expect(show(-1)).toBe(false);
  expect(scene.meshes).toHaveLength(0);
  event.sequence++;
  return { fx, show, event, scene, root, strips, activeMounts, binding };
}

it("presents only new accepted events and reuses one bounded, light-free batch", () => {
  const { fx, show, event, scene, strips } = setup();
  expect(show(0)).toBe(true);
  expect(fx.active.has("mount:turret")).toBe(true);
  expect(scene.meshes).toHaveLength(1);
  expect(scene.meshes[0].subMeshes[0].getBoundingInfo()).toBeDefined();
  show(145);
  expect(strips(Shape.Tracer)).toHaveLength(5);
  expect(show(800)).toBe(true);
  expect(scene.meshes[0].isEnabled()).toBe(false);
  expect(show(900)).toBe(false);
  event.sequence--;
  expect(show(910)).toBe(false);
  event.sequence += 2n;
  expect(show(1000, undefined, true)).toBe(true);
  expect(fx.active.size).toBe(0);
  expect(strips(Shape.Tracer)).toHaveLength(0);
  expect(scene.meshes).toHaveLength(1);
  expect(scene.lights).toHaveLength(0);
});

it.each([0, Math.PI / 2, -Math.PI / 2, Math.PI / 4])(
  "aligns the Wren muzzle, streaks and endpoint to the accepted bearing %s",
  (a) => {
    const { fx, show, strips, event } = setup("point-defense.sm", a);
    show(0);
    expect(fx.headings.get("mount:turret")).toBeCloseTo(a);
    const dx = -Math.sin(a),
      dz = -Math.cos(a);
    const shot = strips(Shape.Tracer)[0];
    expect(shot.x).toBeCloseTo(1.23 * dx);
    expect(shot.z).toBeCloseTo(0.5 + 1.23 * dz);
    show(165);
    for (const r of strips(Shape.Tracer)) {
      expect((r.endZ - 0.5) * dx - r.endX * dz).toBeCloseTo(0);
      expect(Math.hypot(r.endX, r.endZ - 0.5)).toBeLessThanOrEqual(
        event.distanceM,
      );
    }
    show(600);
    const flash = strips(Shape.Flash)[0];
    expect((flash.x + flash.endX) * 0.5).toBeCloseTo(dx * event.distanceM);
    expect(flash.z).toBeCloseTo(0.5 + dz * event.distanceM);
  },
);

it("keeps tracking through delayed fire and coasts already released streaks during a turn and origin shift", () => {
  const { fx, show, strips, root } = setup();
  const aim = new Map([["mount:turret", 0.05]]);
  show(0, { x: 0, y: 0, aim });
  expect(fx.headings.get("mount:turret")).toBe(0.05);
  root.rotation.y = 0.3;
  for (let i = 1; i <= 25; i++) {
    const angle = i * 0.055;
    aim.set("mount:turret", angle);
    show(i * 5, { x: 4, y: 2, aim });
    expect(fx.headings.get("mount:turret")).toBe(angle);
  }
  const streaks = strips(Shape.Tracer);
  expect(streaks[0].x).toBeCloseTo(-4.02, 1);
  const latest = streaks.at(-1)!;
  expect(Math.abs(latest.x - streaks[0].x)).toBeGreaterThan(0.5);
  show(600, { x: 4, y: 2, aim });
  const flash = strips(Shape.Flash)[0];
  expect((flash.x + flash.endX) / 2).toBeCloseTo(-4);
  expect(flash.z).toBeCloseTo(0.5 - 54 + 2);
});

it("beams connect immediately and misses never get a terminal flash", () => {
  const { show, strips } = setup("laser-cannon.sm", 0, false);
  show(0);
  expect(strips(Shape.Beam)[0].endZ).toBeCloseTo(0.5 - 54);
  expect(strips(Shape.Flash)).toHaveLength(1);
  expect(strips(Shape.Tracer)).toHaveLength(0);
  expect(show(220)).toBe(true);
});
it("a missile travels behind its nose, leaves a trail and flashes only after arrival", () => {
  const { show, strips } = setup("missile-pod.sm");
  show(0);
  const start = strips(Shape.Missile)[0].z;
  show(290);
  const body = strips(Shape.Missile)[0];
  expect(body.z).toBeLessThan(start);
  expect(body.endZ).toBeGreaterThan(0.5 - 54);
  expect(strips(Shape.Trail)[0].endZ).toBeCloseTo(body.z);
  show(600);
  expect(strips(Shape.Missile)).toHaveLength(0);
  expect(strips(Shape.Flash)[0].z).toBeCloseTo(0.5 - 54);
});
it("dispatches and clears remote mount activity without moving the local turret", () => {
  const { show, fx, activeMounts } = setup("autocannon.sm", 1.2, true, true);
  show(0);
  expect(fx.headings.size).toBe(0);
  expect(activeMounts.mock.lastCall![0].has("mount:turret")).toBe(true);
  expect(activeMounts.mock.lastCall![1].get("mount:turret")).toBeCloseTo(1.2);
  show(430);
  expect(activeMounts.mock.lastCall![0].size).toBe(0);
});

it("batches a crowded scene in one upload and retains space for the local ship", () => {
  const { fx, scene, binding, event, strips } = setup();
  const upload = vi.spyOn(scene.getEngine(), "updateDynamicVertexBuffer");
  const events = Array.from({ length: 90 }, (_, i) => ({
    ...event,
    key: "remote-" + i + "/turret",
    shipId: "remote-" + i,
    distanceM: 1000,
  }));
  events.push({ ...event, distanceM: 1000 });
  const frame = (now: number) =>
    fx.update(events, "w", () => binding, now, false, 5000);
  frame(0);
  upload.mockClear();
  frame(360);
  expect(upload).toHaveBeenCalledTimes(1);
  expect(strips(Shape.Tracer)).toHaveLength(37 * 11);
  expect(fx.active.has("mount:turret")).toBe(true);
  expect(scene.meshes).toHaveLength(1);
  expect(scene.meshes[0].subMeshes).toHaveLength(1);
  expect(scene.lights).toHaveLength(0);
  upload.mockClear();
  frame(3000);
  expect(upload).not.toHaveBeenCalled();
  expect(scene.meshes[0].isEnabled()).toBe(false);
});

it("compiles the shared combat material on the WebGPU GLSL path", async () => {
  const gpu = await createWebGPUShaderHarness();
  try {
    const scene = new Scene(gpu.engine);
    createCombatBatch(scene);
    const mesh = scene.meshes[0];
    await mesh.material!.forceCompilationAsync(mesh);
    expect(gpu.failures).toEqual([]);
    expect(gpu.glslStages.count).toBeGreaterThanOrEqual(2);
    scene.dispose();
  } finally {
    gpu.dispose();
  }
}, 20000);

it("keeps the joint and moving sub-pivot together on the accepted bearing between events", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const pivot = Matrix.Translation(0, 0, 0.5);
    const yaw = CreateBox("yaw", { size: 1 }, scene);
    const moving = CreateBox("recoil", { size: 1 }, scene);
    for (const mesh of [yaw, moving]) {
      mesh.metadata = {
        orbitalJoint: mesh.name,
        orbitalFrame: pivot,
        authoredStudy: { placementRanges: [{ object: "mount:turret" }] },
      };
    }
    moving.bakeTransformIntoVertices(Matrix.Translation(0, 0, -0.5));
    const active = new Set(["mount:turret"]);
    const step = articulateParts([yaw, moving], {
      state: "running",
      paused: false,
      activeMounts: active,
      mountHeadings: new Map([["mount:turret", Math.PI / 2]]),
    })!;
    step(0.05);
    const center = () =>
      Vector3.TransformCoordinates(
        new Vector3(0, 0, -0.5),
        moving.computeWorldMatrix(true),
      );
    expect(center().x).toBeLessThan(-0.9);
    expect(center().x).toBeGreaterThan(-1);
    expect(center().z).toBeCloseTo(0.5);
    expect(
      moving.rotationQuaternion!.equalsWithEpsilon(yaw.rotationQuaternion!),
    ).toBe(true);
    active.clear();
    step(0.1);
    expect(center().x).toBeCloseTo(-1);
    expect(center().z).toBeCloseTo(0.5);
  } finally {
    engine.dispose();
  }
});
