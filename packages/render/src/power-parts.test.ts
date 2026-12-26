import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { machineryMotion, playback } from "./orbital-motion";
import { batteryDisplay, isChargeLamp } from "./prefab-ship/store-lights";
import { technologyPieces } from "@sidereal/content/technology-art";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import { fleetUrl } from "./prefab-ship/fleet-components";

it("centres two wider indicators on separate rails without moving the source", () => {
  const raw = [-0.588, 0, 0, -0.43, 0, 0, 0.252, 0, 0, 0.41, 0, 0];
  const p = batteryDisplay(raw, true);
  expect(p[3] - p[0]).toBeCloseTo(0.316);
  expect(p[9] - p[6]).toBeCloseTo(0.316);
  expect((p[0] + p[3]) / 2).toBeCloseTo(-0.42);
  expect((p[9] + p[6]) / 2).toBeCloseTo(0.42);
  expect(raw[0]).toBe(-0.588);
});

it("plays every exported power assembly independently through shutdown, charge, heat, loss and repair", async () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const models = technologyPieces.filter((p) =>
      /^module\.(battery|capacitor)\./.test(p.id),
    );
    expect(models).toHaveLength(24);
    for (const pin of models) {
      const data = Buffer.from(
        await (await fleetAsset(fleetUrl(pin.sha256))).arrayBuffer(),
      );
      const names: string[] = JSON.parse(
        data.subarray(20, 20 + data.readUInt32LE(12)).toString(),
      ).materials.map((m: { name: string }) => m.name);
      const controls = playback(),
        key = "mount:one";
      const meshes = names
        .filter((n) => n.includes("~"))
        .map((name) => {
          const mesh = CreateBox(name, { size: 0.12 }, scene);
          mesh.material = new PBRMaterial(name, scene);
          mesh.metadata = {
            orbitalJoint: name.split("~")[1],
            authoredStudy: {
              placementRanges: [{ piece: pin.id, object: key }],
            },
          };
          if (name.startsWith("emit_a"))
            expect(isChargeLamp(pin.id, name)).toBe(true);
          return mesh;
        });
      const covers = meshes.filter(
        (m) => m.metadata.orbitalJoint === "powerCover",
      );
      expect(covers.length).toBeGreaterThan(0);
      const step = machineryMotion(meshes, controls, pin.id)!;
      const advance = (n = 1) => {
        for (let i = 0; i < n; i++) step(0.1);
      };
      const byTag = (tag: string) =>
        meshes.find((m) => m.metadata.orbitalJoint === tag)!
          .material as PBRMaterial;
      const battery = pin.id.startsWith("module.battery.");
      const lamps = Array.from({ length: 5 }, (_, i) =>
        byTag((battery ? "powerGauge" : "powerPulse") + i),
      );
      controls.state = "off";
      advance();
      expect(covers.every((m) => m.isEnabled())).toBe(true);
      expect(lamps.every((m) => !m.emissiveIntensity)).toBe(true);
      controls.state = "running";
      controls.charge = new Map([[key, { level: 0.4, charging: true }]]);
      for (let i = 0; i < 30; i++) {
        advance();
        if (battery)
          expect(lamps.filter((m) => m.emissiveIntensity > 0)).toHaveLength(2);
      }
      expect(lamps[0].emissiveColor.g).toBeGreaterThan(0.9);
      controls.charge = new Map([[key, { level: 0.4, charging: false }]]);
      advance(12);
      expect(lamps.filter((m) => m.emissiveIntensity > 0)).toHaveLength(2);
      controls.charge = new Map([[key, { level: 0, charging: false }]]);
      advance();
      if (!battery) {
        expect(lamps[0].emissiveIntensity).toBeGreaterThan(0);
        advance(6);
        expect(lamps[4].emissiveIntensity).toBeGreaterThan(
          lamps[0].emissiveIntensity,
        );
      }
      advance(12);
      expect(lamps.every((m) => m.emissiveIntensity === 0)).toBe(true);
      controls.state = "overload";
      advance();
      expect((battery ? byTag("powerEdge1") : lamps[4]).emissiveColor.r).toBe(
        1,
      );
      controls.state = "running";
      controls.damage = new Map([[key, 0.57]]);
      advance();
      if (battery) {
        expect(byTag("powerEdge0").emissiveColor.r).toBe(1);
        expect(byTag("powerEdge1").emissiveColor.r).toBeLessThan(0.1);
      }
      controls.damage = new Map([[key, 1]]);
      advance();
      expect(covers.some((m) => m.isEnabled())).toBe(false);
      expect(lamps.every((m) => !m.emissiveIntensity)).toBe(true);
      controls.damage = undefined;
      advance();
      expect(covers.every((m) => m.isEnabled())).toBe(true);
      meshes.forEach((m) => m.dispose(false, true));
    }
  } finally {
    engine.dispose();
  }
});
