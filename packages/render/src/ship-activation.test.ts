import { expect, it, vi, afterEach } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { quietMeshes } from "./shader-keeping";
import { createMountEffects } from "./ship-activation";
import { gunMuzzles, SHIP_GUN_FOOT_M } from "./gun-kit/pieces";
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
    doc: prefabById(marauder ? "rj.m.marauder" : "fed.s.wren")!,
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
    }).filter((r) => Math.floor(r.shape) === shape);
  }
  expect(show(-1)).toBe(false);
  expect(scene.meshes).toHaveLength(0);
  event.sequence++;
  return { fx, show, event, scene, root, strips, activeMounts, binding };
}

it("aiming at the helm leaves the salvo shader to quiet time and firing reuses it", () => {
  const { fx, scene, binding, show } = setup();
  fx.update([], "w", () => binding, 0, false, 5000, {
    x: 0,
    y: 0,
    aim: new Map([["mount:turret", 0.3]]),
  });
  expect(fx.headings.get("mount:turret")).toBe(0.3);
  expect(scene.getMeshByName("ship-salvos")).toBeNull();
  const salvo = quietMeshes(scene).find((m) => m.name === "ship-salvos")!;
  expect(salvo.isEnabled()).toBe(false);
  show(1);
  expect(salvo.isEnabled()).toBe(true);
  expect(scene.getMeshesById("ship-salvos")).toEqual([salvo]);
});

it("tells those aboard of a shot when it lands on their ship, not one that lands beside it", () => {
  const aboard = (x: number) => {
    const { fx, show, scene, binding } = setup(
        "plasma-turret.md",
        0,
        true,
        true,
      ),
      ship = new TransformNode("own", scene);
    // The shot flies 54 m forwards, to -z.
    ship.position.set(x, 0, -54);
    ship.rotation.y = Math.PI / 2;
    const frame = { x: 0, y: 0, cabin: { ...binding, root: ship } },
      all: (typeof fx.blows)[number][] = [];
    for (let t = 0; t < 1500; t += 50) {
      show(t, frame);
      all.push(...fx.blows);
      if (t < 200) expect(all).toHaveLength(0);
    }
    return all;
  };
  const [blow, ...more] = aboard(0);
  expect(more).toHaveLength(0);
  expect(blow).toMatchObject({ shield: false, strong: 1 });
  // The ship lies across: what flies along -z comes from its side.
  expect(Math.abs(blow!.dx)).toBeCloseTo(1, 5);
  expect(aboard(60)).toHaveLength(0);
});

it("presents only new accepted events and reuses one bounded, light-free batch", () => {
  const { fx, show, event, scene, strips } = setup();
  expect(show(0)).toBe(true);
  expect(fx.active.has("mount:turret")).toBe(true);
  expect(scene.meshes).toHaveLength(1);
  expect(scene.meshes[0].subMeshes[0].getBoundingInfo()).toBeDefined();
  show(145);
  expect(strips(Shape.Tracer)).toHaveLength(1);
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
  "sounds one flak shell per accepted shot, reduced motion %s",
  (reduced) => {
    const { show, event } = setup("flak-cannon.sm", 0, true, false, true);
    event.mountId = "flak";
    const round = vi.fn();
    const frame = { x: 100, y: 25, round };
    for (const ms of [
      0, 45, 45, 75, 110, 145, 180, 210, 260, 310, 350, 390, 700,
    ])
      show(ms, frame, reduced);
    expect(round).toHaveBeenCalledTimes(1);
    for (const [
      ,
      [path, travel, age, own, heavy],
    ] of round.mock.calls.entries()) {
      expect(path.x).toBeCloseTo(100.5);
      expect(path.z).toBeLessThan(-25);
      expect(path.z + path.dz * path.length).toBeCloseTo(
        -25 - 4 - event.distanceM,
      );
      expect(travel).toBeCloseTo(125 + 54 * 1.45);
      expect(own).toBe(true);
      expect(heavy).toBe(false);
      expect(age).toBe(0);
      expect(round.mock.calls[0][5]).toBe(true);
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
  expect(round).toHaveBeenCalledTimes(1);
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
  expect(round.mock.calls[0].slice(3, 5)).toEqual([false, true]);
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
  const shots = round.mock.calls.length;
  expect(shots).toBeGreaterThanOrEqual(3);
  expect(round.mock.calls[0][0].x).not.toEqual(round.mock.calls[1][0].x);
  update(40, true);
  update(800, false);
  update(850, true);
  expect(round).toHaveBeenCalledTimes(shots);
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
    const tip = -gunMuzzles("point-defense.sm")[0][2];
    expect(shot.x).toBeCloseTo(tip * dx);
    expect(shot.z).toBeCloseTo(0.5 + tip * dz);
    show(165);
    for (const r of strips(Shape.Tracer)) {
      expect((r.endZ - 0.5) * dx - r.endX * dz).toBeCloseTo(0);
      expect(Math.hypot(r.endX, r.endZ - 0.5)).toBeLessThanOrEqual(
        event.distanceM,
      );
    }
    show(220);
    const flash = strips(Shape.Flash).at(-1)!;
    expect((flash.x + flash.endX) * 0.5).toBeCloseTo(dx * event.distanceM);
    expect(flash.z).toBeCloseTo(0.5 + dz * event.distanceM);
  },
);

it("keeps tracking through delayed fire and coasts already released streaks during a turn and origin shift", () => {
  const { fx, show, strips, root } = setup("point-defense.sm");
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
  expect(streaks).toHaveLength(4);
  show(220, { x: 4, y: 2, aim });
  const flash = strips(Shape.Flash).at(-1)!;
  expect((flash.x + flash.endX) / 2).toBeCloseTo(-4);
  expect(flash.z).toBeCloseTo(0.5 - 54 + 2);
});

it.each([5, 80])(
  "releases all six paid PDC rounds evenly at %i ms frame intervals and chains the next burst",
  (step) => {
    const { show, event } = setup("point-defense.sm", 0, false);
    event.distanceM = 400;
    const released: number[] = [];
    const round = vi.fn((...args: unknown[]) => {
      released.push(now - (args[2] as number));
    });
    const aim = new Map([["mount:turret", 0]]);
    let now = 0;
    for (; now <= 640; now += step) {
      // The second acknowledgement arrives 40 ms early.
      if (now === 160) event.sequence++;
      aim.set("mount:turret", now * 0.004);
      show(now, { x: 0, y: 0, round, aim });
    }
    expect(round).toHaveBeenCalledTimes(12);
    released.sort((a, b) => a - b);
    for (let i = 1; i < 12; i++)
      expect(released[i] - released[i - 1]).toBeCloseTo(200 / 6, 5);
    // Rounds leave on the live bearing at release and coast from there.
    const bearings = round.mock.calls.map(([path]) => {
      const { dx, dz } = path as { dx: number; dz: number };
      return Math.atan2(-dx, -dz);
    });
    expect(Math.min(...bearings)).toBeCloseTo(0);
    expect(Math.max(...bearings)).toBeGreaterThan(1.1);
  },
);

const charge = {
  key: "w/turret",
  shipId: "w",
  mountId: "turret",
  component: "railgun.md",
  sequence: 3n,
  localHeading: 0.4,
  startedMicros: 5_000_000n,
  readyMicros: 6_500_000n,
};
it("builds a visible railgun charge, then recoils hard and leaves a long fading trail", () => {
  const { fx, show, event, strips, scene } = setup("railgun.md", 0.4);
  event.sequence = 1n;
  const frame = { x: 0, y: 0, charges: [charge] };
  show(0, frame);
  const size = () => {
    const flash = strips(Shape.Flash)[0];
    return flash.endX - flash.x;
  };
  const early = size();
  expect(fx.active.size).toBe(0);
  expect(fx.headings.get("mount:turret")).toBeCloseTo(0.4);
  show(1500, frame);
  expect(size()).toBeGreaterThan(early * 2);
  expect(strips(Shape.Beam)).toHaveLength(1);
  expect(fx.kicks.get("mount:turret")).toBeLessThan(0);

  event.sequence = 3n;
  show(1600);
  show(1645);
  expect(fx.kicks.get("mount:turret")).toBeGreaterThan(1.5);
  show(2200);
  const settling = fx.kicks.get("mount:turret")!;
  expect(settling).toBeGreaterThan(0);
  expect(settling).toBeLessThan(1);
  // The slug landed long ago. Its wake is still drawn to the impact.
  expect(strips(Shape.Tracer)).toHaveLength(0);
  expect(strips(Shape.Wake).length).toBeGreaterThan(10);
  show(4800);
  expect(strips(Shape.Wake).length).toBeGreaterThan(0);
  expect(fx.kicks.size).toBe(0);
  show(5400);
  expect(scene.meshes[0].isEnabled()).toBe(false);
});
it("shares remote charge and recoil motion, and keeps reduced motion still", () => {
  const remote = setup("railgun.md", 0.4, true, true);
  const frame = { x: 0, y: 0, charges: [charge] };
  remote.event.sequence = 1n;
  remote.show(0, frame);
  remote.show(750, frame);
  const [, headings, kicks] = remote.activeMounts.mock.lastCall!;
  expect(headings.get("mount:turret")).toBeCloseTo(0.4);
  expect(kicks.get("mount:turret")).toBeLessThan(0);
  remote.show(800, { x: 0, y: 0, charges: [] });
  expect(remote.activeMounts.mock.lastCall![2].size).toBe(0);
  const still = setup("railgun.md", 0.4);
  still.event.sequence = 1n;
  still.show(0, frame, true);
  still.show(900, frame, true);
  expect(still.fx.kicks.size).toBe(0);
  expect(still.strips(Shape.Flash)).toHaveLength(1);
  expect(still.strips(Shape.Tracer)).toHaveLength(0);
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
  expect(strips(Shape.Tracer)).toHaveLength(37);
  expect(fx.active.has("mount:turret")).toBe(false);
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
    yaw.computeWorldMatrix(true);
    step(0.1);
    expect(yaw._isSynchronized()).toBe(true);
    expect(moving._isSynchronized()).toBe(true);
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
    const offsets = gunMuzzles("autocannon.lg").filter(
      (_, i) => mask & (1 << i),
    );
    const shots = strips(Shape.Shell),
      flashes = strips(Shape.Flash);
    expect(shots).toHaveLength(offsets.length);
    expect(flashes).toHaveLength(offsets.length);
    for (const [i, [lateral, height, tip]] of offsets.entries()) {
      // Marauder pivot (2, 5.5) rotates with the hull, barrel points aft.
      const shot = shots[i],
        flash = flashes[i];
      expect(shot.x).toBeCloseTo(5.5 - lateral);
      expect(shot.z).toBeCloseTo(-2 - tip);
      expect(shot.y).toBeCloseTo(2.9375 + SHIP_GUN_FOOT_M + height);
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
    // However many barrels fired, it is one hit at the one place the server gave.
    expect(strips(Shape.Fire)).toHaveLength(1);
    expect(strips(Shape.Flash)[0].z).toBeCloseTo(52);
  },
);

it("fires flak from one barrel after the other", () => {
  const { show, strips, event } = setup("flak-cannon.md", 0);
  const [left, right] = gunMuzzles("flak-cannon.md");
  show(0);
  const first = strips(Shape.Tracer)[0];
  event.sequence++;
  show(450);
  const second = strips(Shape.Tracer)[0];
  // The trace starts with its second shot.
  expect(second.x - first.x).toBeCloseTo(left[0] - right[0]);
  expect(second.z).toBeCloseTo(first.z);
});
it("draws a large laser as one beam without shells", () => {
  const { show, strips } = setup("laser-cannon.lg", 0, false);
  show(0);
  expect(strips(Shape.Flash)).toHaveLength(1);
  expect(strips(Shape.Beam)).toHaveLength(2);
  expect(strips(Shape.Shell)).toHaveLength(0);
});

it("uses one rotating lens for older traces without barrel metadata", () => {
  const { show, event, strips } = setup("autocannon.lg", 0, true, false, true);
  const [left, middle, right] = gunMuzzles("autocannon.lg");
  // The trace starts with its second shot.
  for (const [i, [x]] of [middle, right, left].entries()) {
    show(i * 800);
    expect(strips(Shape.Shell)).toHaveLength(1);
    expect(strips(Shape.Shell)[0].x).toBeCloseTo(2 + x);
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

it("flashes at every barrel of a side gun, turned about its own axis", () => {
  const { show, strips, event, binding } = setup("side-cannon.lg");
  binding.doc = {
    ...binding.doc,
    mounts: [
      ...binding.doc.mounts,
      {
        id: "side",
        component: "side-cannon.lg",
        attach: "face",
        at: [6, 0],
        normal: "starboard",
      },
    ],
  };
  event.mountId = "side";
  event.key = "w/side";
  const flashes = (heading: number) => {
    event.localHeading = heading;
    event.sequence++;
    show(Number(event.sequence) * 5000);
    return strips(Shape.Flash).map(({ x, endX, z, y }) => ({
      x: (x + endX) / 2,
      y,
      z,
    }));
  };
  show(0);
  const out = flashes(-Math.PI / 2);
  expect(out).toHaveLength(3);
  // Three barrels side by side, 6.35 m out from the hull.
  expect(new Set(out.map(({ x }) => x.toFixed(2))).size).toBe(1);
  expect(out[0].z - out[1].z).toBeCloseTo(out[1].z - out[2].z);
  expect(Math.abs(out[0].z - out[2].z)).toBeCloseTo(1.24);
  const turned = flashes(-Math.PI / 4);
  expect(turned[1].x).toBeCloseTo(out[1].x - 5 * (1 - Math.SQRT1_2));
  expect(turned[1].z).toBeCloseTo(out[1].z - 5 * Math.SQRT1_2);
});
