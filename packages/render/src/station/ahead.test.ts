import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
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
import { createStationAhead } from "./ahead";
import type { StationVessel } from "./vessel";

it("warms passage glass and instanced doors in cabin light before any door rows arrive", async () => {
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
    const probes = scene.meshes.slice(before) as Mesh[];
    expect(probes).toHaveLength(3);
    const checks = probes.map((m) =>
      vi.spyOn(m, "isReady").mockReturnValue(true),
    );
    for (let i = 0; i < 5; i++) {
      scene.onAfterRenderObservable.notifyObservers(scene);
      await Promise.resolve();
    }
    expect(probes.map((m) => m.material)).toEqual([
      station.materials.clear,
      station.materials.clear,
      station.materials.solid,
    ]);
    expect(probes.map((m) => m.hasThinInstances)).toEqual([false, true, true]);
    expect(probes.map(opensForPlayer)).toEqual([true, true, false]);
    expect(probes.map((m) => litByLamps(m, m.material!))).toEqual([
      false,
      false,
      true,
    ]);
    for (const [i, m] of probes.entries()) {
      expect(m.lightSources.map((l) => l.name)).toEqual(["cabin-ceiling"]);
      expect(checks[i]).toHaveBeenCalledWith(true);
    }
    root.setEnabled(true);
    expect(probes.every((m) => !m.isEnabled())).toBe(true);
    root.dispose();
    expect(probes.every((m) => m.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});
