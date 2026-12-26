import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { expect, it } from "vitest";
import { technologyPacks } from "@sidereal/content/technology-art";
import { manifest } from "./prefab-ship/orbital-kit";
import { sensorPart } from "./sensor-motion";
import { loadAuthoredStudy } from "./prefab-ship/wayfarer-authored-study";

import { machineryMotion, playback } from "./orbital-motion";

const pack = Object.entries(technologyPacks).find(
  ([path]) => path.split("/").at(-1) === "sensors.json",
)![1];
const bytes = gunzipSync(
  readFileSync(
    new URL(
      "../../../assets/source/ship-kit/technology/sensors.kit.gz",
      import.meta.url,
    ),
  ),
);
let at = 0;
const models = new Map(
  pack.pieces.map((p) => {
    const data = bytes.subarray(at, at + p.bytes);
    at += p.bytes;
    return [p.id, data] as const;
  }),
);
it("keeps the bearing and a detachable optical head on every near and far model", () => {
  expect(models.size).toBe(56);
  for (const [id, glb] of models) {
    const doc = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    const joints = new Set(
      doc.meshes[0].primitives.map(
        (p: { material: number }) =>
          doc.materials[p.material].name.split("~")[1],
      ),
    );
    expect(joints.has("scan") && joints.has("scanHead"), id).toBe(true);
    if (id.includes("sensor-dish")) {
      const count = id.includes(".t5.") ? 12 : id.includes(".t3.") ? 6 : 0;
      for (let j = 0; j < count; j++)
        expect(joints.has("scanLeaf" + j), id).toBe(true);
    }
    if (id.includes("radar-array")) {
      expect(joints.has("scanCell0"), id).toBe(true);
      expect(joints.has("scanCellHead0"), id).toBe(true);
    }
    if (id.includes("scanner-mast.t5."))
      for (let i = 0; i < 5; i++)
        expect(joints.has("scanFacet" + i), id).toBe(true);
  }
});

it.each(["", "far."])(
  "plays all levels and isolates faults across %smodule mounts",
  async (prefix) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    try {
      const parent = new TransformNode("ship", scene);
      const { palette } = JSON.parse(
        readFileSync(
          new URL(
            "../../../assets/runtime/ship-study/template-authored-r001/manifest.json",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      const ids = [
        "module.sensor-dish.t5.sm",
        "module.radar-array.t5.md",
        "module.scanner-mast.t5.sm",
      ];
      const data = new Map<string, Uint8Array>();
      const pins = pack.pieces
        .filter((p) => p.id.startsWith(prefix + "module."))
        .map((p) => {
          const id = p.id.slice(prefix.length);
          data.set(id, models.get(p.id)!);
          return { ...p, id };
        });
      if (!prefix) {
        const kit = gunzipSync(
          readFileSync(
            new URL(
              "../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
              import.meta.url,
            ),
          ),
        );
        let cursor = 512 * 512 * 4 * 3;
        for (const pin of manifest.pieces) {
          if (sensorPart(pin.id)) {
            pins.push(pin);
            data.set(pin.id, kit.subarray(cursor, cursor + pin.bytes));
          }
          cursor += pin.bytes;
        }
      }
      const pieces = pins.map((p) => ({
        ...p,
        frame: "piece-local" as const,
        file: "",
      }));
      expect(pieces).toHaveLength(prefix ? 28 : 35);
      const mounts = [
        ...ids,
        ids[0],
        ...pieces.map((p) => p.id).filter((id) => !ids.includes(id)),
      ];
      const study = await loadAuthoredStudy(
        scene,
        pieces,
        mounts.map((piece, i) => ({
          object: "mount:" + i,
          piece,
          role: "equipment",
          matrix: [
            [1, 0, 0, i * 2],
            [0, 1, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1],
          ],
        })),
        palette,
        [0, 0],
        async (p) => new Uint8Array(data.get(p.id)!),
        {
          parent,
          themed: true,
          reuseSources: true,
          paintKit: new Map(),
          mergeStaticSolid: true,
          gunLamps: true,
        },
      );
      const controls = playback();
      const step = machineryMotion(study.meshes, controls)!;
      const mesh = (i: number, tag: string) =>
        study.meshes.find(
          (m) =>
            m.metadata.orbitalJoint === tag &&
            m.metadata.authoredStudy.placementRanges[0].object === "mount:" + i,
        )!;
      const lamp = (i: number, tag: string) =>
        study.meshes.find(
          (m) =>
            m.metadata.sensorLamp &&
            m.metadata.orbitalJoint === tag &&
            m.metadata.authoredStudy.placementRanges[0].object === "mount:" + i,
        )!.material as PBRMaterial;
      const optics = mounts.map((id, i) => {
        const light = study.meshes.find(
          (m) =>
            m.metadata.sensorLamp &&
            m.metadata.orbitalJoint !== "scanBase" &&
            m.metadata.authoredStudy.placementRanges[0].object === "mount:" + i,
        );
        expect(light, id).toBeDefined();
        return light!.material as PBRMaterial;
      });
      controls.state = "off";
      step(0.1);
      for (const light of optics) expect(light.emissiveIntensity).toBe(0);
      const folded = mesh(0, "scanLeaf0").rotationQuaternion!.clone();
      expect(lamp(1, "scanCell0").emissiveIntensity).toBe(0);
      controls.state = "running";
      step(0.1);
      const starting = lamp(2, "scanFacet4").emissiveIntensity;
      for (let i = 0; i < 24; i++) step(0.1);
      expect(mesh(0, "scanLeaf0").rotationQuaternion!.equals(folded)).toBe(
        false,
      );
      expect(lamp(2, "scanFacet4").emissiveIntensity).toBeGreaterThan(starting);
      expect(lamp(2, "scanFacet4").emissiveIntensity).toBeGreaterThan(
        lamp(2, "scanFacet0").emissiveIntensity,
      );
      expect(lamp(0, "scanHead")).not.toBe(lamp(3, "scanHead"));
      expect(lamp(1, "scanCellHead0").emissiveIntensity).toBeCloseTo(
        lamp(1, "scanCell0").emissiveIntensity,
      );
      for (const light of optics)
        expect(light.emissiveIntensity).toBeGreaterThan(0);
      controls.state = "overload";
      step(0.1);
      for (const light of optics)
        expect(light.emissiveColor.g).toBeCloseTo(0.16);
      controls.state = "running";
      step(0.1);
      const ready = lamp(1, "scanCell0").emissiveColor.clone();
      controls.machines = new Map([
        ["mount:1", { overheated: true }],
        ["mount:2", { load: 1 }],
      ]);
      controls.damage = new Map([["mount:0", 0.6]]);
      step(0.1);
      expect(lamp(1, "scanCell0").emissiveColor.g).toBeCloseTo(0.16);
      expect(
        mesh(0, "scanLeaf0").rotationQuaternion!.equals(
          mesh(3, "scanLeaf0").rotationQuaternion!,
        ),
      ).toBe(false);
      controls.damage = new Map([
        ["mount:0", 1],
        ["mount:1", 1],
      ]);
      controls.machines = undefined;
      step(0.1);
      expect(mesh(0, "scanHead").isEnabled()).toBe(false);
      expect(mesh(3, "scanHead").isEnabled()).toBe(true);
      expect(mesh(1, "scanCellHead0").isEnabled()).toBe(false);
      expect(mesh(1, "scanCell0").isEnabled()).toBe(true);
      expect(lamp(1, "scanCell0").emissiveColor.equals(ready)).toBe(true);
      controls.damage = undefined;
      step(0.1);
      expect(mesh(0, "scanHead").isEnabled()).toBe(true);
      const faults = (loss: number) =>
        new Map(mounts.map((_, i) => ["mount:" + i, loss] as const));
      controls.machines = new Map(
        mounts.map((_, i) => ["mount:" + i, { load: 1 }]),
      );
      step(0.1);
      controls.damage = faults(0.5);
      step(0.1);
      for (const light of optics)
        expect(light.emissiveIntensity).toBeGreaterThan(0);
      controls.damage = faults(1);
      step(0.1);
      for (const light of optics) expect(light.emissiveIntensity).toBe(0);
      controls.damage = undefined;
      step(0.1);
      for (const light of optics)
        expect(light.emissiveIntensity).toBeGreaterThan(0);
      controls.paused = true;
      const still = mesh(1, "scan").rotationQuaternion!.clone();
      step(0.1);
      expect(mesh(1, "scan").rotationQuaternion!.equals(still)).toBe(true);
      study.dispose();
    } finally {
      engine.dispose();
    }
  },
);
