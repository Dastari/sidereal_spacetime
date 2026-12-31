import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { cabinLighting } from "../cabin-lighting";
import { opensForPlayer } from "../see-player";
import { litByLamps } from "../ship-lamps/light";
import { createStationView } from "./station-view";
import { quietMeshes } from "../shader-keeping";
import {
  createStationAhead,
  createRootWarmUp,
  preparePassageWhenQuiet,
} from "./ahead";
import type { StationVessel } from "./vessel";

/** Without the covers of the rooms, which ask for themselves (room-fade.ts). */
const passage = (scene: Scene) =>
  quietMeshes(scene).filter(({ name }) => name !== "station-room-fade-probe");

it("warms rooms, lamps, glass and instanced doors in cabin light before any door rows arrive", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("staged", scene);
  try {
    root.setEnabled(false);
    cabinLighting(scene, [new DirectionalLight("sun", Vector3.Down(), scene)]);
    const station = createStationView(scene, root, {
      id: "k",
      planId: "keystone",
      planRevision: 1,
    });
    const before = scene.meshes.length;
    const vessel = { station } as StationVessel;
    createStationAhead(vessel, root);
    createStationAhead(vessel, root);
    const probes = scene.meshes
      .slice(before)
      .filter((m): m is Mesh => m instanceof Mesh);
    expect(probes).toHaveLength(9);
    const signal = probes[0]!.material!;
    expect(signal.name).toBe("station signal calm");
    const dispose = vi.spyOn(signal, "dispose");
    const checks = probes.map((m) =>
      vi.spyOn(m, "isReady").mockReturnValue(true),
    );
    for (let i = 0; i < probes.length; i++) {
      scene.onAfterRenderObservable.notifyObservers(scene);
      await Promise.resolve();
    }
    expect(probes.map((m) => m.material)).toEqual([
      signal,
      station.materials.solid,
      station.materials.solid,
      station.materials.clear,
      station.materials.clear,
      station.materials.clear,
      station.materials.clear,
      station.materials.solid,
      station.materials.solid,
    ]);
    expect(probes.map((m) => m.hasThinInstances)).toEqual([
      ...[true, false, false, false],
      ...[false, true, true],
      ...[true, false],
    ]);
    // The leaves of a door between two rooms are ordinary copies (station-view.ts).
    expect(probes.map((m) => m.instances.length)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
    // Panes open for the player, but not a leaf that one walks through, be it of glass or not.
    expect(probes.map(opensForPlayer)).toEqual([
      ...[false, true, false, false],
      ...[true, true, false],
      ...[false, false],
    ]);
    expect(probes.map((m) => litByLamps(m, m.material!))).toEqual([
      ...[false, true, true, false],
      ...[false, false, false],
      ...[true, true],
    ]);
    for (const [i, m] of probes.entries()) {
      expect(m.lightSources.map((l) => l.name)).toEqual(["cabin-ceiling"]);
      expect(checks[i]).toHaveBeenCalledWith(true);
    }
    root.setEnabled(true);
    const forget = preparePassageWhenQuiet(station, root);
    expect(passage(scene)).toEqual([]);
    forget();
    expect(probes.every((m) => !m.isEnabled())).toBe(true);
    root.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(probes.every((m) => m.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("shares the one compilation limit across rooms and the rest of the scene", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("staged", scene);
  try {
    let frame = 1,
      builds = 0;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    for (const name of ["floor", "walls", "curtain"]) {
      const mesh = CreateBox(name, {}, scene);
      mesh.parent = root;
      vi.spyOn(mesh, "isReady").mockImplementation(() => {
        builds++;
        engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
        return true;
      });
    }
    const step = createRootWarmUp(root);
    engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
    expect(step(Infinity)).toBe(false);
    expect(builds).toBe(0);
    for (frame = 2; frame <= 4; frame++) {
      expect(step(Infinity)).toBe(frame === 4);
      step(Infinity);
      expect(builds).toBe(frame - 1);
    }
  } finally {
    engine.dispose();
  }
});

it("prepares passage shaders once after direct entry, never for a hidden station", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("direct", scene);
  try {
    const station = createStationView(scene, root, {
      id: "k",
      planId: "keystone",
      planRevision: 1,
    });
    root.setEnabled(false);
    const forget = preparePassageWhenQuiet(station, root);
    expect(passage(scene)).toEqual([]);
    root.setEnabled(true);
    const samples = passage(scene);
    expect(samples).toHaveLength(9);
    expect(samples.every((m) => !m.isEnabled())).toBe(true);
    expect(passage(scene)).toEqual([]);
    forget();
    root.dispose();
    expect(samples.every((m) => m.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("gives all station meshes on WebGPU, also those built later and again after a change (#3266, #3323)", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("direct-webgpu", scene);
  try {
    Object.defineProperty(engine, "isWebGPU", { value: true });
    const station = createStationView(scene, root, {
      id: "k",
      planId: "keystone",
      planRevision: 1,
    });
    const forget = preparePassageWhenQuiet(station, root);
    const first = new Set(passage(scene));
    expect(first.size).toBeGreaterThanOrEqual(9);
    expect(new Set(passage(scene))).toEqual(first);
    const roomMesh = CreateBox("room-prop", {}, scene);
    roomMesh.parent = root;
    expect(new Set(passage(scene))).toEqual(first.add(roomMesh));
    forget();
    root.dispose();
  } finally {
    engine.dispose();
  }
});
