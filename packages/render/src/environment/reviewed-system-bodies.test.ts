import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { createReviewedPlanetRuntime } from "./reviewed-native/runtime";
import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { createAppearFades } from "../appear-fade";
import { registerSceneWatcher } from "../scene-watchers";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createReviewedSystemBodies } from "./reviewed-system-bodies";
import { createStarRuntime } from "./stellar-runtime";
import { starLook } from "@sidereal/content/stars";
import type { SpaceBodyState } from "./index";
vi.mock("./stellar-runtime", async (load) => ({
  ...(await load<typeof import("./stellar-runtime")>()),
  createStarRuntime: vi.fn(),
}));
vi.mock("./reviewed-native/runtime", () => ({
  createReviewedPlanetRuntime: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
function fixture(fading = false) {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    fades = fading ? createAppearFades(scene) : undefined,
    root = new TransformNode("environment", scene);
  const glow = {
    addIncludedOnlyMesh: vi.fn(),
    removeIncludedOnlyMesh: vi.fn(),
    isEnabled: false,
  };
  const manager = createReviewedSystemBodies(
    scene,
    root,
    {} as never,
    {} as never,
    glow as never,
  );
  const body = (id: string, x = 0, seed = 1): SpaceBodyState => ({
    id,
    kind: "star",
    appearance: "yellow-main-sequence-r013",
    x,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    height: -160,
    radius: 72,
    seed,
  });
  const update = (bodies: SpaceBodyState[]) =>
    manager.update(bodies, { x: 0, y: 0 }, Vector3.Zero(), undefined, 1, true);
  const ready = (id: string) => {
    const node = new TransformNode(id, scene);
    node.setEnabled(false);
    return {
      root: node,
      update: vi.fn(),
      dispose: vi.fn(() => node.dispose()),
      look: starLook("star-yellow-r001")!,
      meshes: [],
    };
  };
  return {
    scene,
    fades,
    glow,
    manager,
    body,
    update,
    ready,
    dispose() {
      manager.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
it("keeps the old star visible until its replacement is ready and publishes only during update", async () => {
  const f = fixture();
  try {
    const a = f.ready("a");
    vi.mocked(createStarRuntime).mockResolvedValueOnce(a);
    f.update([f.body("star")]);
    await Promise.resolve();
    expect(a.root.isEnabled()).toBe(false);
    f.update([f.body("star")]);
    expect(a.root.isEnabled()).toBe(true);
    let resolve!: (value: ReturnType<typeof f.ready>) => void;
    vi.mocked(createStarRuntime).mockImplementationOnce(
      () => new Promise((r) => (resolve = r)),
    );
    f.update([f.body("star", 0, 2)]);
    expect(a.root.isEnabled()).toBe(true);
    const b = f.ready("b");
    resolve(b);
    await Promise.resolve();
    expect(a.root.isEnabled()).toBe(true);
    expect(b.root.isEnabled()).toBe(false);
    f.update([f.body("star", 0, 2)]);
    expect(b.root.isEnabled()).toBe(true);
    expect(a.dispose).toHaveBeenCalledOnce();
  } finally {
    f.dispose();
  }
});
it("disposes a late cancelled result without publishing it", async () => {
  const f = fixture();
  try {
    let resolve!: (value: ReturnType<typeof f.ready>) => void;
    vi.mocked(createStarRuntime).mockImplementationOnce(
      () => new Promise((r) => (resolve = r)),
    );
    f.update([f.body("gone")]);
    f.update([]);
    const late = f.ready("late");
    resolve(late);
    await Promise.resolve();
    expect(late.dispose).toHaveBeenCalledOnce();
    expect(f.manager.stats().retainedBodies).toBe(0);
  } finally {
    f.dispose();
  }
});
it("lets a body that a larger one displaces fade at its place in the world", async () => {
  const f = fixture(true),
    fades = f.fades!;
  try {
    let now = 0;
    const pass = (ms: number) => {
      for (const end = now + ms; now < end;) fades.step((now += 50));
    };
    fades.settle();
    pass(1100);
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) =>
      f.ready(options.bodyId),
    );
    const three = ["a", "b", "c"].map((id, i) => f.body(id, (i + 1) * 10)),
      node = () => f.scene.getTransformNodeByName("c")!;
    f.update(three);
    await Promise.resolve();
    f.update(three);
    // Worked out only now: it comes into view.
    expect(fades.share(node())).toBe(0);
    pass(4000);
    f.update(three);
    expect(fades.fades(node())).toBe(false);
    const four = [...three, { ...f.body("d"), radius: 300 }];
    f.update(four);
    pass(250);
    f.update(four);
    expect(node().isEnabled(false)).toBe(true);
    expect(fades.share(node())).toBeCloseTo(0.5);
    pass(400);
    f.update(four);
    expect(f.scene.getTransformNodeByName("c")?.isEnabled(false) ?? false).toBe(
      false,
    );
    // One that is no longer told goes the same way, and then all of it is released.
    const b = f.scene.getTransformNodeByName("b")!;
    f.update([]);
    pass(250);
    expect(b.isEnabled(false)).toBe(true);
    pass(400);
    f.update([]);
    expect(b.isDisposed()).toBe(true);
  } finally {
    f.dispose();
  }
});
it("bounds native retention to three and reuses a retained body when it returns into range", async () => {
  const f = fixture();
  try {
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) =>
      f.ready(options.bodyId),
    );
    const bodies = ["a", "b", "c", "d"].map((id, i) => f.body(id, i * 10));
    f.update(bodies);
    await Promise.resolve();
    f.update(bodies);
    expect(f.manager.stats().retainedBodies).toBe(3);
    expect(createStarRuntime).toHaveBeenCalledTimes(3);
    f.update(bodies.map((b) => ({ ...b, x: 1e9 })));
    expect(f.manager.shadowCandidates().every((c) => !c.node.isEnabled())).toBe(
      true,
    );
    f.update(bodies);
    expect(createStarRuntime).toHaveBeenCalledTimes(3);
  } finally {
    f.dispose();
  }
});

it("releases a cancelled native planet while its atmosphere compilation is pending", async () => {
  const f = fixture();
  try {
    const planet = f.ready("pending-planet");
    vi.mocked(createReviewedPlanetRuntime).mockResolvedValue(planet as never);
    const compilation = vi
      .spyOn(ShaderMaterial.prototype, "forceCompilationAsync")
      .mockImplementation(() => new Promise(() => {}));
    f.update([
      { ...f.body("planet"), kind: "planet", appearance: "temperate-r003" },
    ]);
    await vi.waitFor(() => expect(compilation).toHaveBeenCalled());
    f.update([]);
    await vi.waitFor(() => expect(planet.dispose).toHaveBeenCalled());
    expect(planet.root.isDisposed()).toBe(true);
    expect(f.manager.stats().pendingBodies).toBe(0);
  } finally {
    f.dispose();
  }
});

it("does not queue native builds for unresolved distant bodies", () => {
  const f = fixture();
  try {
    f.update([
      {
        ...f.body("tiny", 300000),
        kind: "planet",
        appearance: "temperate-r003",
        radius: 5,
      },
    ]);
    expect(createReviewedPlanetRuntime).not.toHaveBeenCalled();
    expect(f.manager.stats().retainedBodies).toBe(0);
  } finally {
    f.dispose();
  }
});

it("removes disposed LOD meshes from planetGlow and registers equal-count replacement LOD meshes", async () => {
  const f = fixture();
  try {
    const planetRoot = new TransformNode("volcanic-root", f.scene);
    const mat = new PBRMaterial("lava-mat", f.scene);
    const lod2 = CreateBox("lod2-mesh", {}, f.scene);
    lod2.material = mat;
    lod2.parent = planetRoot;
    let swapped = false;
    let lod0: ReturnType<typeof CreateBox> | undefined;
    const planet = {
      root: planetRoot,
      update: vi.fn(() => {
        if (swapped && !lod0) {
          lod2.dispose();
          lod0 = CreateBox("lod0-mesh", {}, f.scene);
          lod0.material = mat;
          lod0.parent = planetRoot;
        }
      }),
      stats: () => ({ active: swapped ? 0 : 2, requestedLOD: swapped ? 0 : 2 }),
      dispose: vi.fn(() => planetRoot.dispose()),
    };
    vi.mocked(createReviewedPlanetRuntime).mockResolvedValue(planet as never);
    vi.spyOn(
      ShaderMaterial.prototype,
      "forceCompilationAsync",
    ).mockResolvedValue();
    const volcanicBody: SpaceBodyState = {
      ...f.body("volcanic"),
      kind: "planet",
      appearance: "volcanic-r023",
    };
    f.update([volcanicBody]);
    await vi.waitFor(() => expect(f.manager.stats().pendingBodies).toBe(1));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    f.update([volcanicBody]);
    expect(f.glow.addIncludedOnlyMesh).toHaveBeenCalledWith(lod2);
    expect(f.glow.isEnabled).toBe(true);

    // Swap LOD 2 -> LOD 0 with identical child mesh count (1 -> 1).
    swapped = true;
    f.update([volcanicBody]);
    expect(f.glow.removeIncludedOnlyMesh).toHaveBeenCalledWith(lod2);
    expect(lod0).toBeDefined();
    expect(f.glow.addIncludedOnlyMesh).toHaveBeenCalledWith(lod0);
  } finally {
    f.dispose();
  }
});

it("sleeps celestial glow when zero emitters are active, wakes immediately, and skips steady-frame membership rebuilds", async () => {
  const f = fixture();
  try {
    const planetRoot = new TransformNode("volcanic-root", f.scene);
    const mat = new PBRMaterial("lava-mat", f.scene);
    const mesh = CreateBox("lava-mesh", {}, f.scene);
    mesh.material = mat;
    mesh.parent = planetRoot;
    const planet = {
      root: planetRoot,
      update: vi.fn(),
      stats: () => ({ active: 2, requestedLOD: 2 }),
      dispose: vi.fn(() => planetRoot.dispose()),
    };
    vi.mocked(createReviewedPlanetRuntime).mockResolvedValue(planet as never);
    vi.spyOn(
      ShaderMaterial.prototype,
      "forceCompilationAsync",
    ).mockResolvedValue();
    const volcanicBody: SpaceBodyState = {
      ...f.body("volcanic"),
      kind: "planet",
      appearance: "volcanic-r023",
    };

    // Initially no emitting bodies -> glow stays asleep.
    f.update([]);
    expect(f.glow.isEnabled).toBe(false);
    expect(f.manager.activeGlowCount()).toBe(0);

    // Activate volcanic planet -> glow wakes immediately.
    f.update([volcanicBody]);
    await vi.waitFor(() => expect(f.manager.stats().pendingBodies).toBe(1));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    f.update([volcanicBody]);
    expect(f.glow.isEnabled).toBe(true);
    expect(f.manager.activeGlowCount()).toBe(1);

    // Steady-state frames should NOT re-scan child meshes or re-add glow membership.
    const childSpy = vi.spyOn(planetRoot, "getChildMeshes");
    const addCallsBefore = f.glow.addIncludedOnlyMesh.mock.calls.length;
    for (let i = 0; i < 5; i++) f.update([volcanicBody]);
    expect(childSpy).not.toHaveBeenCalled();
    expect(f.glow.addIncludedOnlyMesh.mock.calls.length).toBe(addCallsBefore);

    // Move planet out of render range -> glow sleeps immediately.
    f.update([{ ...volcanicBody, x: 1e9 }]);
    expect(f.glow.isEnabled).toBe(false);
    expect(f.manager.activeGlowCount()).toBe(0);

    // Return planet into range -> glow wakes immediately without re-scanning.
    f.update([volcanicBody]);
    expect(f.glow.isEnabled).toBe(true);
    expect(f.manager.activeGlowCount()).toBe(1);
    expect(childSpy).not.toHaveBeenCalled();

    // Disable planets -> glow sleeps again.
    f.manager.update(
      [volcanicBody],
      { x: 0, y: 0 },
      Vector3.Zero(),
      undefined,
      1,
      false,
    );
    expect(f.glow.isEnabled).toBe(false);
    expect(f.manager.activeGlowCount()).toBe(0);
  } finally {
    f.dispose();
  }
});

it("selects the exact top-3 bodies by descending projected radius with stable tie-breaking", async () => {
  const f = fixture();
  try {
    const created: string[] = [];
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) => {
      created.push(options.bodyId);
      return f.ready(options.bodyId);
    });
    // Construct 6 stars with different projected radii (closer / larger = larger projected radius),
    // including an exact tie between tieA and tieB.
    const bodies: SpaceBodyState[] = [
      { ...f.body("far", 2000), radius: 50 },
      { ...f.body("tieA", 200), radius: 80 },
      { ...f.body("biggest", 100), radius: 120 },
      { ...f.body("medium", 500), radius: 60 },
      { ...f.body("tieB", 200), radius: 80 },
      { ...f.body("tieC", 200), radius: 80 },
    ];
    f.update(bodies);
    await Promise.resolve();
    f.update(bodies);
    // Top 3 must be: biggest, tieA, tieB (stable tie-breaking keeps tieA & tieB over tieC).
    expect(created).toEqual(["biggest", "tieA", "tieB"]);
    expect(f.manager.stats().retainedBodies).toBe(3);

    // Promote "far" to be closest/largest; it should evict the oldest unselected entry.
    bodies[0] = { ...bodies[0], x: 10, radius: 150 };
    f.update(bodies);
    await Promise.resolve();
    f.update(bodies);
    expect(created).toEqual(["biggest", "tieA", "tieB", "far"]);
    expect(f.manager.stats().retainedBodies).toBe(3);
  } finally {
    f.dispose();
  }
});

it("builds a disclosed destination early but shows it only once it is in range", async () => {
  const f = fixture();
  try {
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) =>
      f.ready(options.bodyId),
    );
    const near = f.body("near"),
      goal = f.body("goal", 5e6),
      other = f.body("other", -5e6);
    const step = (at: { x: number; y: number }, arrival?: typeof at) =>
      f.manager.update(
        [near, goal, other],
        at,
        Vector3.Zero(),
        undefined,
        1,
        true,
        1,
        arrival,
      );
    const start = { x: 0, y: 0 };
    step(start);
    expect(createStarRuntime).toHaveBeenCalledTimes(1);
    step(start, { x: 5e6, y: 0 });
    await Promise.resolve();
    step(start, { x: 5e6, y: 0 });
    expect(createStarRuntime).toHaveBeenCalledTimes(2);
    const roots = () =>
      Object.fromEntries(
        f.manager
          .shadowCandidates()
          .map((c) => [c.node.parent?.name ?? c.node.name, c.node.isEnabled()]),
      );
    expect(Object.values(roots()).filter(Boolean)).toHaveLength(1);
    step({ x: 5e6, y: 0 });
    // Arrival publishes the prepared result without a second build.
    expect(createStarRuntime).toHaveBeenCalledTimes(2);
    expect(Object.values(roots()).filter(Boolean)).toHaveLength(1);
  } finally {
    f.dispose();
  }
});

it("hides off-screen bodies outside the camera frustum while keeping them retained for instant re-entry", async () => {
  const f = fixture();
  try {
    const cam = new FreeCamera("cam", Vector3.Zero(), f.scene);
    cam.minZ = 1;
    cam.maxZ = 5000;
    cam.setTarget(new Vector3(0, 0, 100));
    f.scene.activeCamera = cam;
    const star = f.ready("star");
    vi.mocked(createStarRuntime).mockResolvedValueOnce(star);
    // Star at (x=0, y=-400) -> render (0, -160, +400), inside frustum;
    // star at (x=0, y=+400) -> render (0, -160, -400), behind camera.
    const behind = { ...f.body("star"), y: 400, height: -10, radius: 36 };
    const inFront = { ...f.body("star"), y: -400, height: -10, radius: 36 };
    f.update([behind]);
    await Promise.resolve();
    f.update([behind]);
    expect(f.manager.stats().retainedBodies).toBe(1);
    expect(star.root.isEnabled()).toBe(false);
    // A mounted camera can see the star behind the player.
    const stop = registerSceneWatcher(f.scene, {
      active: () => true,
      watchesPoint: (point, radius) =>
        point.z === -400 && radius >= behind.radius,
    });
    f.update([behind]);
    expect(star.root.isEnabled()).toBe(true);
    stop();
    f.update([behind]);
    expect(star.root.isEnabled()).toBe(false);
    // Panning / moving into view re-enables immediately without rebuilding.
    f.update([inFront]);
    expect(star.root.isEnabled()).toBe(true);
    expect(createStarRuntime).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});

it("builds the bodies of the next system behind the walls of a jump and shows them after it", async () => {
  const f = fixture();
  try {
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) =>
      f.ready(options.bodyId),
    );
    const step = (covered: boolean) =>
      f.manager.update(
        [f.body("next")],
        { x: 0, y: 0 },
        Vector3.Zero(),
        undefined,
        1,
        true,
        1,
        undefined,
        () => covered,
      );
    step(true);
    await Promise.resolve();
    step(true);
    const shown = () =>
      f.manager.shadowCandidates().map(({ node }) => node.isEnabled());
    expect(shown()).toEqual([false]);
    step(false);
    expect(shown()).toEqual([true]);
    expect(createStarRuntime).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});

it("builds the largest body of the next system while the ship is still in this one (#1637)", async () => {
  const f = fixture();
  try {
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) =>
      f.ready(options.bodyId),
    );
    const here = f.body("here"),
      there = f.body("there", 5e6),
      step = (bodies: SpaceBodyState[], x: number, beyond?: SpaceBodyState[]) =>
        f.manager.update(
          bodies,
          { x, y: 0 },
          Vector3.Zero(),
          undefined,
          1,
          true,
          1,
          beyond && { x: 5e6, y: 0, bodies: beyond },
        );
    step([here], 0, [there]);
    await Promise.resolve();
    step([here], 0, [there]);
    expect(f.manager.aheadReady).toBe(true);
    // The ship is there before the list of the bodies is.
    step([here], 5e6);
    step([there], 5e6);
    expect(
      f.manager.shadowCandidates().map(({ node }) => node.isEnabled()),
    ).toEqual([true]);
    expect(createStarRuntime).toHaveBeenCalledTimes(2);
  } finally {
    f.dispose();
  }
});

it("uses covered departure slots and waits for every selected arrival body", async () => {
  const f = fixture();
  try {
    vi.mocked(createStarRuntime).mockImplementation(async (_scene, options) =>
      f.ready(options.bodyId),
    );
    const here = [f.body("a"), f.body("b", 40), f.body("c", 80)];
    const bodies = [f.body("one", 5e6), f.body("two", 5e6 + 100)];
    const step = (hidden: boolean) =>
      f.manager.update(
        here,
        { x: 0, y: 0 },
        Vector3.Zero(),
        undefined,
        1,
        true,
        1,
        { x: 5e6, y: 0, bodies, committed: true },
        () => hidden,
      );
    step(false);
    await Promise.resolve();
    step(false);
    expect(createStarRuntime).toHaveBeenCalledTimes(3);
    step(true);
    await Promise.resolve();
    step(true);
    expect(createStarRuntime).toHaveBeenCalledTimes(5);
    expect(f.manager.stats().retainedBodies).toBe(3);
    expect(f.manager.aheadReady).toBe(true);
    expect(f.manager.preparingArrival).toBe(true);
    await Promise.resolve();
    step(true);
    expect(f.manager.preparingArrival).toBe(false);
    for (const body of bodies)
      expect(f.manager.bodyPosition(body.id)).toBeUndefined();
  } finally {
    f.dispose();
  }
});

it("never re-gates a previously shown body when turning back under stalled WebGPU prewarm", async () => {
  const f = fixture();
  const cam = new FreeCamera("cam", Vector3.Zero(), f.scene);
  cam.minZ = 1;
  cam.maxZ = 5000;
  cam.setTarget(new Vector3(0, 0, 100));
  f.scene.activeCamera = cam;
  const star = f.ready("star");
  CreateBox("globe", {}, f.scene).parent = star.root;
  const queue = createWebGPUPipelinePrewarm(f.scene);
  Object.defineProperty(queue, "supported", { value: true });
  queue.ensureMeshReady = () => true;
  vi.mocked(createStarRuntime).mockResolvedValueOnce(star);
  const visible = { ...f.body("star"), y: -400, height: -10, radius: 36 };
  try {
    f.update([visible]);
    await Promise.resolve();
    f.update([visible]);
    expect(star.root.isEnabled()).toBe(true);
    // Turn away so the body leaves the frustum.
    f.update([{ ...visible, y: 400 }]);
    expect(star.root.isEnabled()).toBe(false);
    // Turn back while pipeline prewarm is stalled: must show on the very first frame.
    queue.ensureMeshReady = () => false;
    f.update([visible]);
    expect(star.root.isEnabled()).toBe(true);
  } finally {
    queue.dispose();
    f.dispose();
  }
});
