import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { createFlightActiveSet } from "./flight-active-set";
import { createActiveSetRevision } from "./active-set-revision";

test("Flight caches the real active list without freezing mesh transforms and drops it on changes", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
  const mesh = CreateBox("part", {}, scene);
  mesh.metadata = { role: "hull", partId: "part" };
  const material = new StandardMaterial("material", scene);
  mesh.material = material;
  // NullEngine supplies the scene/culling/render queue; shader readiness and GPU draw are controlled here.
  vi.spyOn(material, "isReady").mockReturnValue(true);
  vi.spyOn(material, "isReadyForSubMesh").mockReturnValue(true);
  vi.spyOn(mesh, "render").mockReturnValue(mesh);
  const freeze = vi.spyOn(scene, "freezeActiveMeshes"),
    owner = createFlightActiveSet(scene);
  const geometryCallback = mesh.geometry!.onGeometryUpdated;
  const frame = (flight = true) => {
    owner.prepare(flight);
    scene.render();
  };
  for (let i = 0; i < 6; i++) frame();
  expect(owner.snapshot().frozen).toBe(true);
  expect(freeze).toHaveBeenCalledTimes(1);
  expect(freeze.mock.calls[0][0]).toBe(true);
  expect(freeze.mock.calls[0][3]).toBe(false);
  expect(mesh.isWorldMatrixFrozen).toBe(false);
  expect(scene.getActiveMeshes().data[0]).toBe(mesh);
  mesh.position.x = 2;
  frame();
  expect(owner.snapshot().frozen).toBe(false);
  for (let i = 0; i < 4; i++) frame();
  expect(owner.snapshot().frozen).toBe(true);
  mesh.setEnabled(false);
  frame();
  expect(scene.getActiveMeshes().length).toBe(0);
  const revision = createActiveSetRevision();
  const hidden = revision.capture(scene);
  material.alpha = 0.5;
  expect(revision.capture(scene)).toBe(hidden);
  mesh.setEnabled(true);
  expect(revision.capture(scene)).not.toBe(hidden);
  revision.dispose();
  material.alpha = 1;
  for (let i = 0; i < 5; i++) frame();
  expect(owner.snapshot().frozen).toBe(true);
  frame(false);
  expect(owner.snapshot().frozen).toBe(false);
  expect(mesh.geometry!.onGeometryUpdated).toBe(geometryCallback);
  expect(mesh.metadata.partId).toBe("part");
  owner.dispose();
  scene.dispose();
  engine.dispose();
});

test("late ready callbacks cannot re-freeze after a view change or disposal", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  vi.spyOn(scene, "isReady").mockReturnValue(true);
  let complete: (() => void) | undefined;
  vi.spyOn(scene, "freezeActiveMeshes").mockImplementation((_skip, success) => {
    complete = success;
    return scene;
  });
  const release = vi.spyOn(scene, "unfreezeActiveMeshes"),
    owner = createFlightActiveSet(scene);
  const frame = () => {
    owner.prepare(true);
    scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  for (let i = 0; i < 5; i++) frame();
  expect(owner.snapshot().pending).toBe(true);
  owner.prepare(false);
  complete!();
  expect(owner.snapshot().frozen).toBe(false);
  expect(release).toHaveBeenCalled();
  for (let i = 0; i < 5; i++) frame();
  owner.dispose();
  complete!();
  expect(owner.snapshot().frozen).toBe(false);
  scene.dispose();
  engine.dispose();
});

test("active-list revision covers geometry, material queue classification, camera and placement replacement", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  const mesh = CreateBox("part", { updatable: true }, scene);
  mesh.metadata = { role: "hull", partId: "part" };
  const material = new StandardMaterial("material", scene);
  mesh.material = material;
  const revision = createActiveSetRevision();
  let value = revision.capture(scene);
  expect(revision.capture(scene)).toBe(value);
  for (const change of [
    () => {
      material.alpha = 0.4;
    },
    () => {
      camera.position.x++;
    },
    () => {
      mesh.metadata.partId = "replacement";
    },
    () => {
      mesh.updateVerticesData("position", mesh.getVerticesData("position")!);
    },
    () => {
      mesh
        .getBoundingInfo()
        .reConstruct(new Vector3(-4, -4, -4), new Vector3(4, 4, 4));
    },
  ]) {
    change();
    scene.incrementRenderId();
    const next = revision.capture(scene);
    expect(next).toBeGreaterThan(value);
    value = next;
  }
  revision.dispose();
  scene.dispose();
  engine.dispose();
});

test("exposes active-set telemetry and backs off futile full-scene scans during dynamic flight", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
  const mesh = CreateBox("ship-hull", {}, scene);
  mesh.metadata = { role: "hull", partId: "ship-hull" };
  const material = new StandardMaterial("hull-mat", scene);
  mesh.material = material;
  vi.spyOn(material, "isReady").mockReturnValue(true);
  vi.spyOn(material, "isReadyForSubMesh").mockReturnValue(true);
  vi.spyOn(mesh, "render").mockReturnValue(mesh);
  const owner = createFlightActiveSet(scene);
  try {
    const frame = (flight = true) => {
      owner.prepare(flight);
      scene.render();
    };
    // Static scene freezes cleanly with zero cooldown skips or invalidations.
    for (let i = 0; i < 6; i++) frame();
    expect(owner.snapshot().frozen).toBe(true);
    expect(owner.metrics()).toMatchObject({
      attempts: 6,
      freezes: 1,
      invalidations: 0,
      skippedCooldown: 0,
    });
    expect(owner.metrics().lastCaptureMs).toBeGreaterThanOrEqual(0);

    // Continuous dynamic flight (ship moves every frame for 60 frames) backs off scans.
    const beforeDynamic = owner.metrics();
    for (let i = 0; i < 60; i++) {
      mesh.position.x += 0.25;
      frame();
    }
    const afterDynamic = owner.metrics();
    const dynamicAttempts = afterDynamic.attempts - beforeDynamic.attempts;
    const dynamicSkips =
      afterDynamic.skippedCooldown - beforeDynamic.skippedCooldown;
    expect(owner.snapshot().frozen).toBe(false);
    expect(dynamicAttempts + dynamicSkips).toBe(60);
    // Exponential backoff capped at 16 frames skips the vast majority of futile scans.
    expect(dynamicSkips).toBeGreaterThanOrEqual(45);
    expect(dynamicAttempts).toBeLessThanOrEqual(15);
    expect(afterDynamic.invalidations).toBeGreaterThan(
      beforeDynamic.invalidations,
    );

    // A beam that changes its geometry in every frame does not end the backoff.
    const beforeFight = owner.metrics();
    for (let i = 0; i < 30; i++) {
      mesh.position.x += 0.25;
      mesh.geometry!.onGeometryUpdated(mesh.geometry!, "position");
      frame();
    }
    expect(owner.metrics().attempts - beforeFight.attempts).toBeLessThanOrEqual(
      3,
    );

    // Explicit invalidate() resets cooldown immediately so the next frame probes.
    const beforeInvalidate = owner.metrics();
    owner.invalidate();
    frame();
    expect(owner.metrics().attempts).toBe(beforeInvalidate.attempts + 1);
    expect(owner.metrics().skippedCooldown).toBe(
      beforeInvalidate.skippedCooldown,
    );

    // Sustained weapon fire explicitly invalidates the list every frame.
    // Repeated changes must not turn the cooldown into a scan every time.
    const first = owner.metrics().attempts;
    for (let i = 0; i < 10; i++) {
      owner.invalidate();
      owner.invalidate();
      frame();
    }
    expect(owner.metrics().attempts).toBe(first);
    expect(owner.snapshot().frozen).toBe(false);

    // Once motion stops, the scene transitions back to quiet and freezes conservatively.
    frame();
    expect(owner.metrics().attempts).toBe(first + 1);
    for (let i = 0; i < 3; i++) frame();
    expect(owner.snapshot().frozen).toBe(true);
    expect(owner.metrics().freezes).toBe(2);
  } finally {
    owner.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("passing a station drops the frozen list and waits for a steady origin before scanning again", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("ship", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
  const owner = createFlightActiveSet(scene);
  const origin = { x: 1, y: 1 };
  const step = (point?: typeof origin) => {
    owner.prepare(true, point);
    scene.render();
  };
  for (let i = 0; i < 6; i++) step(origin);
  expect(owner.snapshot().frozen).toBe(true);
  const { attempts } = owner.metrics();
  origin.x++;
  step(origin);
  expect(owner.snapshot().frozen).toBe(false);
  origin.y++;
  step(origin);
  expect(owner.metrics().attempts).toBe(attempts);
  step(origin);
  expect(owner.metrics().attempts).toBe(attempts + 1);
  step();
  expect(owner.metrics().attempts).toBe(attempts + 2);
  owner.dispose();
  engine.dispose();
});
