import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { machineryMotion, playback } from "./orbital-motion";
import { technologyPieces } from "@sidereal/content/technology-art";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import { fleetUrl } from "./prefab-ship/fleet-components";

it("opens every cooling assembly under load, isolates heat to fins and restores lost covers after repair", async () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const models = technologyPieces.filter((p) =>
      /^module\.(heat-sink|radiator)\./.test(p.id),
    );
    expect(models).toHaveLength(20);
    for (const pin of models) {
      const data = Buffer.from(
        await (await fleetAsset(fleetUrl(pin.sha256))).arrayBuffer(),
      );
      const names: string[] = JSON.parse(
        data.subarray(20, 20 + data.readUInt32LE(12)).toString(),
      ).materials.map((m: { name: string }) => m.name);
      const controls = playback(),
        key = "mount:heat";
      const meshes = names
        .filter((n) => n.includes("~"))
        .map((name) => {
          const mesh = CreateBox(name, { size: 0.14 }, scene);
          mesh.material = new PBRMaterial(name, scene);
          mesh.metadata = {
            orbitalJoint: name.split("~")[1],
            authoredStudy: {
              placementRanges: [{ piece: pin.id, object: key }],
            },
          };
          return mesh;
        });
      const byTag = (prefix: string) =>
        meshes.filter((m) => m.metadata.orbitalJoint.startsWith(prefix));
      const gates = [...byTag("powerGate"), ...byTag("powerShutter")],
        covers = byTag("powerCover"),
        fins = byTag("powerFin"),
        edge = byTag("powerEdge");
      expect(covers.length).toBeGreaterThan(0);
      expect(edge.length).toBeGreaterThan(0);
      expect(gates.length + byTag("fan").length).toBeGreaterThan(0);
      if (pin.id.includes(".t5."))
        expect(new Set(gates.map((m) => m.metadata.orbitalJoint)).size).toBe(8);
      const step = machineryMotion(meshes, controls, pin.id)!;
      const run = (n = 1) => {
        for (let i = 0; i < n; i++) step(0.1);
      };
      const glow = (m: (typeof meshes)[number]) =>
        (m.material as PBRMaterial).emissiveIntensity;
      controls.state = "off";
      run();
      expect(edge.every((m) => glow(m) === 0)).toBe(true);
      controls.state = "running";
      controls.load = 0;
      run(27);
      for (const gate of gates)
        expect(Math.abs(gate.rotationQuaternion!.z)).toBeLessThan(0.3);
      controls.load = 0.95;
      run(6);
      for (const gate of gates)
        expect(Math.abs(gate.rotationQuaternion!.z)).toBeGreaterThan(0.68);
      for (const gate of byTag("powerGate")) {
        const index = Number(gate.metadata.orbitalJoint.slice(9)) % 8;
        expect(Math.sign(gate.position.x)).toBe(
          index === 0 || index === 7 ? 0 : index < 4 ? 1 : -1,
        );
      }
      expect(fins.every((m) => glow(m) === 0)).toBe(true);
      controls.state = "overload";
      run();
      expect(fins.every((m) => glow(m) > 0.75)).toBe(true);
      expect(edge.every((m) => glow(m) > 1)).toBe(true);
      controls.state = "running";
      controls.damage = new Map([[key, 0.55]]);
      run(5);
      expect(covers.every((m) => m.isEnabled())).toBe(true);
      controls.damage = new Map([[key, 1]]);
      run();
      expect(covers.some((m) => m.isEnabled())).toBe(false);
      expect(edge.every((m) => glow(m) === 0)).toBe(true);
      controls.damage = undefined;
      run();
      expect(covers.every((m) => m.isEnabled())).toBe(true);
      meshes.forEach((m) => m.dispose(false, true));
    }
  } finally {
    engine.dispose();
  }
});
