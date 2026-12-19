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
  marauder = false,
) {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("ship", scene),
    activeMounts = vi.fn();
  const binding = {
    doc: PREFAB_SHIPS.find(
      (d) => d.id === (marauder ? "rj.m.marauder" : "fed.s.wren"),
    )!,
    catalog: defaultPrefabComponentCatalog(),
    root,
    activeMounts,
  };
  const fx = createMountEffects(scene);
  const event = {
    key: "w/turret",
    shipId: "w",
    mountId: marauder ? "guns" : "turret",
    barrelMask: 0,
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
        y: data[base + 1],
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

it.each([false, true])(
  "sounds every release from both sockets once, reduced motion %s",
  (reduced) => {
    const { show, event } = setup("flak-cannon.sm", 0, true, false, true);
    event.mountId = "flak";
    const round = vi.fn();
    const frame = { x: 100, y: 25, round };
    for (const ms of [
      0, 45, 45, 75, 110, 145, 180, 210, 260, 310, 350, 390, 700,
    ])
      show(ms, frame, reduced);
    expect(round).toHaveBeenCalledTimes(11);
    for (const [
      i,
      [path, travel, age, own, heavy],
    ] of round.mock.calls.entries()) {
      expect(path.x).toBeCloseTo(100.5 + (i % 2 ? 0.117 : -0.117));
      expect(path.z).toBeLessThan(-25);
      expect(path.z + path.dz * path.length).toBeCloseTo(
        -25 - 4 - event.distanceM,
      );
      expect(travel).toBeCloseTo(125 + 54 * 1.45);
      expect(own).toBe(true);
      expect(heavy).toBe(false);
      if (i === 1) expect(age).toBe(10);
    }
  },
);

it("voices roof guns in the cabin without drawing streaks or enabling roof controls", () => {
  const { fx, event, binding, scene } = setup();
  const round = vi.fn();
  for (let t = 0; t < 420; t += 35) {
    fx.update([event], "w", () => undefined, t, false, 5000, {
      x: 0,
      y: 0,
      cabin: binding,
      round,
    });
  }
  expect(round).toHaveBeenCalledTimes(11);
  expect(scene.meshes).toHaveLength(0);
  expect(fx.active.size).toBe(0);
});

it("voices the admitted heavy barrel mask, never beams or stale traces", () => {
  const round = vi.fn(),
    frame = { x: 0, y: 0, round };
  const { event, show } = setup("autocannon.lg", 0, true, true, true);
  event.barrelMask = 7;
  show(0, frame);
  show(400, frame);
  expect(round).toHaveBeenCalledTimes(3);
  expect(round.mock.calls[0].slice(3)).toEqual([false, true]);
  setup("laser-cannon.sm").show(0, frame);
  event.sequence++;
  event.activatedMicros = 1n;
  show(800, frame);
  expect(round).toHaveBeenCalledTimes(3);
});

it("releases simultaneous ship mounts once even across a visibility gap", () => {
  const { fx, event, binding } = setup();
  const round = vi.fn(),
    frame = { x: 0, y: 0, round };
  const traces = [
    event,
    { ...event, key: "w/guns-a", mountId: "guns-a" },
    { ...event, key: "w/guns-b", mountId: "guns-b" },
  ];
  const update = (ms: number, visible: boolean) =>
    fx.update(
      visible ? traces : [],
      "w",
      () => binding,
      ms,
      false,
      5000 + ms,
      frame,
    );
  update(0, true);
  expect(round).toHaveBeenCalledTimes(3);
  expect(round.mock.calls[0][0].x).not.toEqual(round.mock.calls[1][0].x);
  update(40, true);
  expect(round).toHaveBeenCalledTimes(6);
  for (let ms = 70; ms <= 350; ms += 35) update(ms, true);
  expect(round).toHaveBeenCalledTimes(33);
  update(800, false);
  update(850, true);
  expect(round).toHaveBeenCalledTimes(33);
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

it("samples each PDC release between frames across the angle seam, even if the accepted miss lags behind", () => {
  const { show, strips, root } = setup("point-defense.sm", 0, false);
  const aim = new Map([["mount:turret", Math.PI - 0.28]]);
  show(0, { x: 0, y: 0, aim });
  aim.set("mount:turret", -Math.PI + 0.36);
  // One late frame spans four release times, a moving ship and a camera rebase.
  root.position.set(-8, 0, 2);
  show(160, { x: 24, y: 2, aim });
  const streaks = strips(Shape.Tracer);
  expect(streaks).toHaveLength(5);
  for (const [i, r] of streaks.entries()) {
    const angle = Math.PI - 0.28 + i * 0.14;
    const dx = -Math.sin(angle),
      dz = -Math.cos(angle);
    const length = Math.hypot(r.endX - r.x, r.endZ - r.z);
    expect((r.endX - r.x) / length).toBeCloseTo(dx, 5);
    expect((r.endZ - r.z) / length).toBeCloseTo(dz, 5);
    // Back-project the strip to the pivot at release, in the new camera frame.
    expect((r.x + 24 - i * 3.5) * dz - (r.z - 2.5) * dx).toBeCloseTo(0, 4);
  }
  aim.set("mount:turret", 1);
  show(175, { x: 24, y: 2, aim });
  const next = strips(Shape.Tracer);
  for (const [i, r] of streaks.entries()) {
    expect(next[i].endX - next[i].x).toBeCloseTo(r.endX - r.x, 4);
    expect(next[i].endZ - next[i].z).toBeCloseTo(r.endZ - r.z, 4);
  }
});

it("keeps a continuous sweep across two accepted bursts at both high and low frame rates", () => {
  function render(step: number) {
    const { show, strips, event, root } = setup("point-defense.sm", -1, false);
    event.distanceM = 400;
    const aim = new Map<string, number>();
    for (let ms = 0; ms <= 480; ms += step) {
      if (ms === 400) {
        event.sequence++;
        event.localHeading = 0.6;
      }
      root.rotation.y = ms * 0.001;
      aim.set("mount:turret", ms * 0.002);
      show(ms, { x: 0, y: 0, aim });
    }
    return strips(Shape.Tracer);
  }
  const fast = render(5);
  const slow = render(80);
  expect(fast).toHaveLength(14);
  expect(slow).toHaveLength(fast.length);
  for (const [i, strip] of slow.entries()) {
    const released = i < 3 ? 400 + i * 35 : (i - 3) * 35;
    const heading = Math.atan2(strip.x - strip.endX, strip.z - strip.endZ);
    expect(heading).toBeCloseTo(released * 0.003, 4);
    // The offset pivot takes a chord between frames (under 0.5 mm at 80 ms).
    expect(strip.x).toBeCloseTo(fast[i].x, 3);
    expect(strip.z).toBeCloseTo(fast[i].z, 3);
  }
});

it("pins an accepted hit while the following cosmetic streaks follow the slewing turret", () => {
  const { show, strips } = setup("point-defense.sm");
  const aim = new Map([["mount:turret", 0]]);
  show(0, { x: 0, y: 0, aim });
  aim.set("mount:turret", Math.PI / 2);
  show(70, { x: 0, y: 0, aim });
  const [first, midway, latest] = strips(Shape.Tracer);
  expect(first.endX).toBeCloseTo(0);
  expect(midway.endZ - midway.z).toBeCloseTo(midway.endX - midway.x);
  expect(latest.endZ).toBeCloseTo(latest.z);
  expect(latest.endX).toBeLessThan(latest.x);
  show(600, { x: 0, y: 0, aim });
  const flashes = strips(Shape.Flash);
  expect(flashes).toHaveLength(1);
  expect((flashes[0].x + flashes[0].endX) / 2).toBeCloseTo(0);
  expect(flashes[0].z).toBeCloseTo(0.5 - 54);
});

it("beams connect immediately and misses never get a terminal flash", () => {
  const { show, strips } = setup("laser-cannon.sm", 0, false);
  show(0);
  expect(strips(Shape.Beam)[0].endZ).toBeCloseTo(0.5 - 54);
  expect(strips(Shape.Flash)).toHaveLength(1);
  expect(strips(Shape.Tracer)).toHaveLength(0);
  expect(show(220)).toBe(true);
});
it("animates a missile pod but never infers a flying missile or explosion from a launch trace", () => {
  const { show, strips, scene, fx } = setup("missile-pod.sm");
  show(0);
  expect(fx.active.has("mount:turret")).toBe(true);
  expect(strips(Shape.Flash)).toHaveLength(1);
  expect(strips(Shape.Missile)).toHaveLength(0);
  expect(strips(Shape.Trail)).toHaveLength(0);
  show(290);
  expect(scene.meshes[0].isEnabled()).toBe(false);
  expect(show(600)).toBe(false);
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

it.each([1, 2, 4, 7])(
  "places every accepted Marauder shell and muzzle flash at its own live barrel (mask %d)",
  (mask) => {
    const { show, event, strips, root } = setup(
      "autocannon.lg",
      Math.PI / 2,
      true,
      false,
      true,
    );
    event.barrelMask = mask;
    root.rotation.y = Math.PI / 2;
    show(0);
    const offsets = [
      [-0.615, 0.57],
      [0.615, 0.57],
      [0, 0.73],
    ].filter((_, i) => mask & (1 << i));
    const shots = strips(Shape.Shell),
      flashes = strips(Shape.Flash);
    expect(shots).toHaveLength(offsets.length);
    expect(flashes).toHaveLength(offsets.length);
    for (const [i, [lateral, height]] of offsets.entries()) {
      // Marauder pivot (2, 5.5) rotates with the hull, barrel points aft.
      const shot = shots[i],
        flash = flashes[i];
      expect(shot.x).toBeCloseTo(5.5 - lateral);
      expect(shot.z).toBeCloseTo(-2 + 3.69);
      expect(shot.y).toBeCloseTo(2.9375 + height * 3.96);
      expect((flash.x + flash.endX) / 2).toBeCloseTo(shot.x);
      expect(flash.z).toBeCloseTo(shot.z);
      expect(flash.y).toBeCloseTo(shot.y);
    }
    show(250);
    // A rapid PDC round at this distance has already arrived.
    expect(strips(Shape.Shell)).toHaveLength(offsets.length);
    expect(strips(Shape.Flash)).toHaveLength(0);
    show(385);
    expect(strips(Shape.Shell)).toHaveLength(0);
    expect(strips(Shape.Flash)).toHaveLength(1);
    expect(strips(Shape.Flash)[0].z).toBeCloseTo(52);
  },
);

it("alternates flak streaks across the actual two rotating lenses", () => {
  const { show, strips, event } = setup("flak-cannon.sm", 0, true, false, true);
  event.mountId = "flak";
  show(0);
  const first = strips(Shape.Tracer)[0];
  expect(first.x).toBeCloseTo(0.5 - 0.117);
  show(35);
  const second = strips(Shape.Tracer)[1];
  expect(second.x).toBeCloseTo(0.5 + 0.117);
  expect(second.z).toBeCloseTo(first.z);
});
it("keeps both large laser channels continuous without firing shell tracers", () => {
  const { show, strips } = setup("laser-cannon.lg", 0, false);
  show(0);
  expect(strips(Shape.Flash)).toHaveLength(2);
  expect(strips(Shape.Beam)).toHaveLength(4);
  expect(strips(Shape.Shell)).toHaveLength(0);
});

it("uses one rotating lens for older traces without barrel metadata", () => {
  const { show, event, strips } = setup("autocannon.lg", 0, true, false, true);
  for (const [i, x] of [2 + 0.615, 2, 2 - 0.615].entries()) {
    show(i * 800);
    expect(strips(Shape.Shell)).toHaveLength(1);
    expect(strips(Shape.Shell)[0].x).toBeCloseTo(x);
    event.sequence++;
  }
});

it("sweeps a hit across the roof in flight and leaves the cabin clear on deck", () => {
  const { fx, binding, strips, scene } = setup();
  const hit = {
    key: "w|0",
    shipId: "w",
    sequence: 1n,
    activatedMicros: 5000000n,
    localX: 0,
    localY: 6,
    strength: 0.75,
    absorbed: 40,
    kind: "energy",
    sector: 0,
    offsetM: 0.45,
  };
  const frame = { x: 0, y: 0, shieldImpacts: [hit] };
  fx.update([], "w", () => undefined, 0, false, 5000, {
    ...frame,
    cabin: binding,
  });
  expect(strips(Shape.Shield).length).toBeGreaterThan(0);
  expect(strips(Shape.ShieldSurface)).toHaveLength(0);
  fx.update([], "w", () => binding, 350, false, 5350, frame);
  expect(strips(Shape.ShieldSurface).length).toBeGreaterThan(0);
  expect(scene.meshes).toHaveLength(1);
  fx.update([], "w", () => binding, 450, true, 5450, frame);
  expect(strips(Shape.ShieldSurface)).toHaveLength(0);
  fx.update([], "w", () => binding, 1550, false, 6550, frame);
  expect(scene.meshes[0].isEnabled()).toBe(false);
});
