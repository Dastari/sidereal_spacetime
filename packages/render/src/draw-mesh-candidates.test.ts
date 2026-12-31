import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { ActionManager } from "@babylonjs/core/Actions/actionManager";
import { ExecuteCodeAction } from "@babylonjs/core/Actions/directActions";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { createDrawMeshCandidates } from "./draw-mesh-candidates";
import { createStationView } from "./station/station-view";
import { alwaysOpens, staysSolid } from "./see-player";

test("hidden banks skip readiness and bounds work and return on the first enabled frame", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("view", new Vector3(0, 0, -5), scene).setTarget(
    Vector3.Zero(),
  );
  const bank = new TransformNode("bank", scene),
    mesh = CreateBox("floor", {}, scene);
  mesh.parent = bank;
  const ready = vi.spyOn(mesh, "isReady").mockReturnValue(true);
  const bounds = vi.spyOn(mesh, "computeWorldMatrix");
  const original = scene.getActiveMeshCandidates;
  const shadowList = [mesh];
  const owner = createDrawMeshCandidates(scene);
  const evaluate = () => {
    scene.updateTransformMatrix();
    ready.mockClear();
    bounds.mockClear();
    (
      scene as unknown as { _evaluateActiveMeshes(): void }
    )._evaluateActiveMeshes();
  };
  bank.setEnabled(false);
  evaluate();
  expect(ready).not.toHaveBeenCalled();
  expect(bounds).not.toHaveBeenCalled();
  expect(scene.meshes).toContain(mesh);
  expect(shadowList).toEqual([mesh]);
  mesh.position.x = 1;
  bank.setEnabled(true);
  evaluate();
  expect(ready).toHaveBeenCalled();
  expect(bounds).toHaveBeenCalled();
  expect(mesh.getAbsolutePosition().x).toBe(1);
  expect(
    scene.getActiveMeshes().data.slice(0, scene.getActiveMeshes().length),
  ).toContain(mesh);
  mesh.isVisible = false;
  evaluate();
  expect(ready).not.toHaveBeenCalled();
  expect(bounds).not.toHaveBeenCalled();
  mesh.isVisible = true;
  mesh.visibility = 0;
  evaluate();
  expect(ready).not.toHaveBeenCalled();
  mesh.visibility = 1;
  const mask = mesh.layerMask;
  mesh.layerMask = 0;
  evaluate();
  expect(ready).not.toHaveBeenCalled();
  expect(bounds).not.toHaveBeenCalled();
  expect(owner.receivers()).toContain(mesh);
  mesh.layerMask = mask;
  evaluate();
  expect(ready).toHaveBeenCalled();
  owner.dispose();
  expect(scene.getActiveMeshCandidates).toBe(original);
  scene.dispose();
  engine.dispose();
});

test("preserves upstream prefix/order, hidden instance owners and intersection side effects", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const source = CreateBox("prototype", {}, scene),
    instance = source.createInstance("placed");
  source.isVisible = false;
  const hidden = CreateBox("hidden", {}, scene);
  hidden.isVisible = false;
  const trigger = CreateBox("trigger", {}, scene);
  trigger.isVisible = false;
  trigger.actionManager = new ActionManager(scene);
  trigger.actionManager.registerAction(
    new ExecuteCodeAction(ActionManager.OnIntersectionEnterTrigger, () => {}),
  );
  const suffix = CreateBox("outside-prefix", {}, scene);
  const upstream = {
    data: [hidden, source, instance, trigger, suffix],
    length: 4,
  };
  const previous = vi.fn(function (this: Scene) {
    expect(this).toBe(scene);
    return upstream;
  });
  scene.getActiveMeshCandidates = previous;
  let enabled = true;
  const owner = createDrawMeshCandidates(scene, () => enabled);
  const selected = scene.getActiveMeshCandidates();
  expect(selected.data).toEqual([source, instance, trigger]);
  expect(selected.length).toBe(3);
  expect(upstream.data).toEqual([hidden, source, instance, trigger, suffix]);
  const particle = { isStarted: () => true, emitter: hidden };
  scene.particleSystems.push(
    particle as unknown as Scene["particleSystems"][number],
  );
  expect(scene.getActiveMeshCandidates().data).toEqual([
    hidden,
    source,
    instance,
    trigger,
  ]);
  scene.particleSystems.length = 0;
  enabled = false;
  expect(scene.getActiveMeshCandidates()).toBe(upstream);
  enabled = true;
  const stockLOD = scene.customLODSelector;
  scene.customLODSelector = (mesh) => mesh;
  expect(scene.getActiveMeshCandidates()).toBe(upstream);
  scene.customLODSelector = stockLOD;
  // A later owner can keep our callback in its chain; disposing must fall through.
  const owned = scene.getActiveMeshCandidates;
  const later = () => owned();
  scene.getActiveMeshCandidates = later;
  owner.dispose();
  owner.dispose();
  expect(scene.getActiveMeshCandidates).toBe(later);
  expect(scene.getActiveMeshCandidates()).toBe(upstream);
  scene.dispose();
  engine.dispose();
});

test("receiver and material-use registries retain live exceptions without preparing static hidden banks", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const visible = CreateBox("visible", {}, scene),
    hidden = CreateBox("bank", {}, scene);
  const live = CreateBox("hidden-mutable", {}, scene);
  visible.metadata = hidden.metadata = { role: "floor" };
  live.metadata = { role: "floor", mutableMaterial: true };
  hidden.setEnabled(false);
  live.isVisible = false;
  let enabled = true;
  const owner = createDrawMeshCandidates(scene, () => enabled);
  expect(owner.receivers()).toEqual([visible]);
  expect(owner.materialUses()).toEqual([visible, live]);
  hidden.setEnabled(true);
  expect(owner.receivers()).toEqual([visible, hidden]);
  expect(owner.materialUses()).toEqual([visible, hidden, live]);
  // An original drawn in a batch still compares its lights, but no camera uses its paint.
  hidden.layerMask = 0;
  expect(owner.receivers()).toEqual([visible, hidden]);
  expect(owner.materialUses()).toEqual([visible, live]);
  expect(owner.materialUseScan()!.meshes).toEqual([visible, live]);
  expect(owner.materialUseScan(false)!.meshes).toEqual([visible]);
  hidden.dispose();
  const late = CreateBox("late", {}, scene);
  late.metadata = { role: "equipment" };
  expect(owner.receivers()).toEqual([visible, late]);
  enabled = false;
  expect(owner.receivers()).toBe(scene.meshes);
  expect(owner.materialUses()).toBe(scene.meshes);
  owner.dispose();
  scene.dispose();
  engine.dispose();
});

test("the owner of hidden instances rests, takes its turn now and then and is there with the first one shown", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const deck = new TransformNode("deck", scene),
    source = CreateBox("prototype", {}, scene),
    instance = source.createInstance("placed");
  source.isVisible = false;
  instance.parent = deck;
  const reset = vi.spyOn(source, "_preActivate");
  const owner = createDrawMeshCandidates(scene);
  const visited = () => {
    const { data, length } = scene.getActiveMeshCandidates();
    return data.slice(0, length);
  };
  for (let i = 0; i < 40; i++) expect(visited()).toEqual([source, instance]);
  expect(reset).not.toHaveBeenCalled();
  deck.setEnabled(false);
  let turns = 0;
  for (let i = 0; i < 64; i++) turns += visited().length;
  expect(turns).toBe(2);
  // What the last picture showed is forgotten on the transition to hidden and after
  // each warmup turn, without re-calling _preActivate on every idle hidden frame.
  expect(reset).toHaveBeenCalledTimes(3);
  deck.setEnabled(true);
  expect(visited()).toEqual([source, instance]);
  instance.layerMask = 0;
  for (let i = 0; i < 64; i++) turns += visited().length;
  expect(turns).toBe(4);
  // One that is drawn itself stands in the list once, and a new one is met at once.
  source.isVisible = true;
  instance.layerMask = 1;
  expect(visited()).toEqual([source, instance]);
  const late = CreateBox("late", {}, scene);
  late.isVisible = false;
  late.createInstance("late placed").setEnabled(false);
  expect(visited()).toEqual([source, instance, late]);
  expect(visited()).toEqual([source, instance]);
  owner.dispose();
  scene.dispose();
  engine.dispose();
});

test("exact active-mesh parity across every visibility/transform/parent mutation, dot fade and thin/regular instances", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("cam", new Vector3(0, 8, -18), scene);
  camera.setTarget(new Vector3(0, 0, 0));
  scene.activeCamera = camera;

  const evalSet = (useNew: boolean, toggle: (v: boolean) => void) => {
    toggle(useNew);
    scene.updateTransformMatrix();
    (
      scene as unknown as { _evaluateActiveMeshes(): void }
    )._evaluateActiveMeshes();
    const active = scene.getActiveMeshes();
    const ids = new Set<number>();
    for (let i = 0; i < active.length; i++) {
      const m = active.data[i]!;
      // Babylon includes hidden instance owners in _activeMeshes only when prepared;
      // compare actual drawn meshes (layerMask !== 0 && isVisible && visibility > 0).
      if (m.layerMask !== 0 && m.isVisible && m.visibility > 0)
        ids.add(m.uniqueId);
    }
    return ids;
  };

  let enabled = true;
  const owner = createDrawMeshCandidates(scene, () => enabled);
  const assertParity = (step: string) => {
    const got = evalSet(true, (v) => (enabled = v));
    const expected = evalSet(false, (v) => (enabled = v));
    expect(got, `mismatch at ${step}`).toEqual(expected);
  };

  const bankA = new TransformNode("bank-a", scene);
  const bankB = new TransformNode("bank-b", scene);
  bankB.setEnabled(false);

  const staticNear = CreateBox("static-near", { size: 2 }, scene);
  staticNear.position.set(0, 0, 0);
  staticNear.parent = bankA;
  alwaysOpens(staticNear);
  staticNear.computeWorldMatrix(true);
  staticNear.freezeWorldMatrix();

  const staticFar = CreateBox("static-far", { size: 2 }, scene);
  staticFar.position.set(0, 0, -80);
  staticFar.computeWorldMatrix(true);
  staticFar.freezeWorldMatrix();

  const moving = CreateBox("moving", { size: 1 }, scene);
  moving.position.set(2, 0, 0);
  staysSolid(moving);

  const proto = CreateBox("proto", { size: 1 }, scene);
  proto.isVisible = false;
  const inst = proto.createInstance("inst-1");
  inst.position.set(-2, 0, 0);
  inst.parent = bankA;

  const thin = CreateBox("thin", { size: 1 }, scene);
  thin.thinInstanceSetBuffer(
    "matrix",
    new Float32Array(Matrix.Identity().m),
    16,
    false,
  );

  const inhParent = CreateBox("inh-parent", { size: 1 }, scene);
  const inhChild = CreateBox("inh-child", { size: 0.5 }, scene);
  inhChild.parent = inhParent;
  inhChild.inheritVisibility = true;

  assertParity("initial");

  // Ancestor setEnabled + reparenting between disabled and enabled banks
  bankA.setEnabled(false);
  assertParity("bankA disabled");
  staticNear.parent = bankB;
  assertParity("reparented to disabled bankB");
  bankB.setEnabled(true);
  assertParity("bankB enabled");
  bankA.setEnabled(true);
  assertParity("bankA re-enabled");

  // isVisible + inheritVisibility
  inhParent.isVisible = false;
  assertParity("inheritVisibility parent hidden");
  inhParent.isVisible = true;
  assertParity("inheritVisibility parent shown");

  // visibility including sourceMesh.visibility affecting InstancedMesh
  proto.visibility = 0;
  assertParity("proto visibility=0 hides instance");
  proto.visibility = 0.5;
  assertParity("proto visibility=0.5 restores instance");

  // layerMask 0 <-> non-zero
  staticNear.layerMask = 0;
  assertParity("layerMask=0");
  staticNear.layerMask = 0x10000001;
  assertParity("layerMask restored");

  // Unfreeze, move into view, refreeze + setBoundingInfo
  staticFar.unfreezeWorldMatrix();
  staticFar.position.set(1, 0, 1);
  staticFar.computeWorldMatrix(true);
  staticFar.freezeWorldMatrix();
  assertParity("staticFar moved into view and refrozen");
  staticFar.setBoundingInfo(
    new BoundingInfo(new Vector3(-5, -5, -5), new Vector3(5, 5, 5)),
  );
  assertParity("setBoundingInfo on frozen mesh");

  // Late mesh + dispose
  const late = CreateBox("late-box", { size: 1 }, scene);
  late.position.set(0, 1, 0);
  assertParity("late mesh added");
  late.dispose();
  assertParity("late mesh disposed");

  // Thin instances cleared & restored
  thin.thinInstanceCount = 0;
  assertParity("thinInstanceCount=0");
  thin.thinInstanceCount = 1;
  assertParity("thinInstanceCount=1");

  owner.dispose();
  scene.dispose();
  engine.dispose();
});

test("exact active-mesh parity across a Keystone station walk, shadow map, glow list and camera screens", () => {
  const engine = new NullEngine({
    renderWidth: 512,
    renderHeight: 256,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new FreeCamera("cam", new Vector3(59, 18, -150), scene);
  camera.setTarget(new Vector3(59, 0, -133));
  scene.activeCamera = camera;

  // Explicit shadow map + glow list must remain completely unaffected.
  const sun = new DirectionalLight("sun", new Vector3(-0.3, -1, 0.2), scene);
  const shadow = new ShadowGenerator(256, sun);
  const glowList: AbstractMesh[] = [];

  let candidatesEnabled = true;
  const owner = createDrawMeshCandidates(scene, () => candidatesEnabled);
  const root = new TransformNode("station-root", scene);
  const view = createStationView(scene, root, {
    id: "keystone",
    planId: "keystone",
    planRevision: 3,
  });

  const waypoints: readonly [number, number][] = [
    [59, 133.5], // Cargo bay
    [59, 100], // Freight Street
    [95, 82], // Market Row
    [121, 91], // The Atrium
    [138, 105], // Security -> Arrivals
    [135, 126], // The Wharf
  ];

  const activeDrawnIds = () => {
    scene.updateTransformMatrix();
    (
      scene as unknown as { _evaluateActiveMeshes(): void }
    )._evaluateActiveMeshes();
    const active = scene.getActiveMeshes();
    const ids = new Set<number>();
    for (let i = 0; i < active.length; i++) {
      const m = active.data[i]!;
      if (m.layerMask !== 0 && m.isVisible && m.visibility > 0)
        ids.add(m.uniqueId);
    }
    return ids;
  };

  for (const [x, y] of waypoints) {
    for (const [dx, dy] of [
      [0, -18],
      [18, 0],
      [-14, 14],
    ] as const) {
      camera.position.set(x + dx, 16, -(y + dy));
      camera.setTarget(new Vector3(x, 0, -y));
      view.update({
        deck: 2,
        player: [x, y],
        toCamera: [dx / Math.hypot(dx, dy), dy / Math.hypot(dx, dy)],
        people: [{ deck: 2, x, y }],
        dt: Infinity,
      });

      const visibleMeshes = root
        .getChildMeshes(false)
        .filter((m) => m.isEnabled() && m.isVisible && m.layerMask !== 0);
      const expectedShadow = visibleMeshes.slice(0, 6);
      const expectedGlow = visibleMeshes.slice(0, 4);
      shadow.getShadowMap()!.renderList = [...expectedShadow];
      glowList.splice(0, glowList.length, ...expectedGlow);

      candidatesEnabled = true;
      const got = activeDrawnIds();
      // Compare against raw scene.meshes (bypass both draw-mesh-candidates & filterRoomCandidates).
      const wrapped = scene.getActiveMeshCandidates;
      scene.getActiveMeshCandidates = () => ({
        data: scene.meshes,
        length: scene.meshes.length,
      });
      const expected = activeDrawnIds();
      scene.getActiveMeshCandidates = wrapped;

      expect(got, `station parity at (${x},${y}) cam(${dx},${dy})`).toEqual(
        expected,
      );
      expect(got.size).toBeGreaterThan(0);
      // Shadow map & glow pass lists stay untouched across active-mesh evaluation.
      expect([...(shadow.getShadowMap()!.renderList ?? [])]).toEqual(
        expectedShadow,
      );
      expect(glowList).toEqual(expectedGlow);
    }

    // Verify camera-screen room rendering (`withRoom`) returns matching drawable meshes.
    const someRoom = [...view.rooms.visible][0];
    if (someRoom) {
      let screenMeshes: readonly AbstractMesh[] = [];
      expect(
        view.withRoom(someRoom, (meshes) => {
          screenMeshes = meshes;
        }),
      ).toBe(true);
      expect(screenMeshes.length).toBeGreaterThan(0);
    }
  }

  view.dispose();
  owner.dispose();
  shadow.dispose();
  scene.dispose();
  engine.dispose();
});

test("exact active-mesh parity across moving ship interior/exterior and open space", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("cam", new Vector3(0, 12, -16), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;

  const shipRoot = new TransformNode("ship-root", scene);
  const interiorBank = new TransformNode("ship-interior", scene);
  interiorBank.parent = shipRoot;
  const deckFloor = CreateBox(
    "deck-floor",
    { width: 12, height: 0.2, depth: 20 },
    scene,
  );
  deckFloor.parent = interiorBank;
  const wallCut = CreateBox(
    "wall-cut",
    { width: 12, height: 3, depth: 0.2 },
    scene,
  );
  wallCut.parent = interiorBank;
  wallCut.position.set(0, 1.5, -10);

  const exteriorBank = new TransformNode("ship-exterior", scene);
  exteriorBank.parent = shipRoot;
  const hull = CreateBox(
    "ship-hull",
    { width: 14, height: 4, depth: 22 },
    scene,
  );
  hull.parent = exteriorBank;

  const sky = CreateBox("space-sky", { size: 500 }, scene);
  sky.alwaysSelectAsActiveMesh = true;

  const planet = CreateBox("planet", { size: 30 }, scene);
  planet.position.set(80, 0, 120);
  planet.computeWorldMatrix(true);
  planet.freezeWorldMatrix();

  const farRock = CreateBox("far-rock", { size: 4 }, scene);
  farRock.position.set(-150, 0, -200);
  farRock.computeWorldMatrix(true);
  farRock.freezeWorldMatrix();

  const dust = CreateBox("space-dust", { size: 0.5 }, scene);
  dust.thinInstanceSetBuffer(
    "matrix",
    new Float32Array(Matrix.Identity().m),
    16,
    false,
  );

  const owner = createDrawMeshCandidates(scene);
  const evalDrawnIds = (raw: boolean) => {
    const saved = scene.getActiveMeshCandidates;
    if (raw) {
      scene.getActiveMeshCandidates = () => ({
        data: scene.meshes,
        length: scene.meshes.length,
      });
    }
    scene.updateTransformMatrix();
    (
      scene as unknown as { _evaluateActiveMeshes(): void }
    )._evaluateActiveMeshes();
    scene.getActiveMeshCandidates = saved;
    const active = scene.getActiveMeshes();
    const ids = new Set<number>();
    for (let i = 0; i < active.length; i++) {
      const m = active.data[i]!;
      if (m.layerMask !== 0 && m.isVisible && m.visibility > 0)
        ids.add(m.uniqueId);
    }
    return ids;
  };

  // Phase 1: Inside ship (exterior hidden, ship moving, wall toggled)
  exteriorBank.setEnabled(false);
  for (let step = 0; step < 4; step++) {
    shipRoot.position.set(step * 3, 0, step * 2);
    shipRoot.rotation.y = step * 0.25;
    wallCut.setEnabled(step % 2 === 0);
    camera.position.set(step * 3, 12, step * 2 - 16);
    camera.setTarget(shipRoot.position);
    expect(evalDrawnIds(false)).toEqual(evalDrawnIds(true));
  }

  // Phase 2: Open space flight (interior hidden, exterior visible, looking at planet & away)
  interiorBank.setEnabled(false);
  exteriorBank.setEnabled(true);
  for (const target of [
    new Vector3(80, 0, 120),
    new Vector3(-150, 0, -200),
    shipRoot.position.clone(),
  ]) {
    camera.setTarget(target);
    expect(evalDrawnIds(false)).toEqual(evalDrawnIds(true));
  }

  owner.dispose();
  scene.dispose();
  engine.dispose();
});
