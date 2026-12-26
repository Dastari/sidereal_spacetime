import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { expect, it } from "vitest";
import { technologyPacks } from "@sidereal/content/technology-art";
import { loadAuthoredStudy } from "./prefab-ship/wayfarer-authored-study";
import { shipSystems, type ShipSystems } from "./prefab-ship/orbital-systems";
import { machineryMotion, playback } from "./orbital-motion";

const pack = Object.entries(technologyPacks).find(
  ([path]) => path.split("/").at(-1) === "shield.json",
)![1];
const bytes = gunzipSync(
  readFileSync(
    new URL(
      "../../../assets/source/ship-kit/technology/shield.kit.gz",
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
it("keeps a drive, charge indicator and removable cover on every shield, including distant copies", () => {
  expect(models.size).toBe(48);
  for (const [id, glb] of models) {
    const doc = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    const tags = new Set<string>(
      doc.meshes[0].primitives.map(
        (p: { material: number }) =>
          doc.materials[p.material].name.split("~")[1],
      ),
    );
    expect(tags.has("field"), id).toBe(true);
    expect(tags.has("casing0") || tags.has("petal1"), id).toBe(true);
    if (id.includes("generator"))
      for (let i = 0; i < 5; i++) expect(tags.has("gauge" + i), id).toBe(true);
    if (id.includes("emitter")) {
      const materials = doc.meshes[0].primitives.map(
        (p: { material: number }) => doc.materials[p.material].name,
      );
      expect(materials, id).toEqual(
        expect.arrayContaining([
          "accent",
          "emit_a~field",
          "emit_a@low~field",
          "emit_a@dim~field",
        ]),
      );
      if (id.includes(".t5."))
        for (const ring of ["iris", "returnRing"])
          expect(materials, id).toEqual(
            expect.arrayContaining([
              "metal~" + ring,
              "accent~" + ring,
              "emit_a~" + ring,
            ]),
          );
    }
    if (id.includes(".t5."))
      expect(tags.has("returnRing") && tags.has("iris"), id).toBe(true);
  }
});

it("drives packed shields from the current ship, isolates faults and restores the bearings on repair", async () => {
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
    const pieces = pack.pieces
      .filter((p) => p.id.startsWith("module.") && p.id.endsWith(".t5.sm"))
      .map((p) => ({ ...p, frame: "piece-local" as const, file: "" }));
    const study = await loadAuthoredStudy(
      scene,
      pieces,
      ["generator", "emitter", "emitter"].map((kind, i) => ({
        object: "mount:" + i,
        piece: "module.shield-" + kind + ".t5.sm",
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
      async (p) => new Uint8Array(models.get(p.id)!),
      {
        parent,
        themed: true,
        reuseSources: true,
        paintKit: new Map(),
        mergeStaticSolid: true,
        gunLamps: true,
      },
    );
    const controls = playback(),
      systems = shipSystems(parent, controls),
      step = machineryMotion(study.meshes, controls)!;
    const mesh = (i: number, tag: string) =>
      study.meshes.find(
        (m) =>
          m.metadata.orbitalJoint === tag &&
          m.metadata.authoredStudy.placementRanges[0].object === "mount:" + i,
      )!;
    const lamp = (i: number, name = "emit_a~field") =>
      study.meshes.find(
        (m) =>
          m.material?.name === name &&
          m.metadata.authoredStudy.placementRanges[0].object === "mount:" + i,
      )!.material as PBRMaterial;
    const state = (chargeHp: number, rechargePerS = 0): ShipSystems => ({
      shipId: "hull",
      revision: 1n,
      shields: [{ capacityHp: 100, chargeHp, powered: true, rechargePerS }],
    });
    const tick = (s: ShipSystems, now: number) => {
      systems(s, now, false);
      step(0.1);
    };
    tick(state(100), 100);
    expect(lamp(1)).not.toBe(lamp(2));
    const ready = lamp(1).emissiveIntensity;
    expect(ready).toBeGreaterThan(0);
    const mid = lamp(1, "emit_a@low~field").emissiveIntensity;
    const dim = lamp(1, "emit_a@dim~field").emissiveIntensity;
    expect(mid).toBeLessThan(ready / 2);
    expect(dim).toBeLessThan(mid / 2);
    expect(dim).toBeGreaterThan(0);
    expect(
      mesh(1, "iris").rotationQuaternion!.y *
        mesh(1, "returnRing").rotationQuaternion!.y,
    ).toBeLessThan(0);
    tick(state(40), 200);
    expect(lamp(1).emissiveIntensity).toBeGreaterThan(ready);
    expect(lamp(0, "emit_a~gauge1").emissiveIntensity).toBeGreaterThan(0);
    expect(lamp(0, "emit_a~gauge2").emissiveIntensity).toBe(0);
    tick(state(40, 6), 600);
    expect(controls.machines?.get("mount:0")).toMatchObject({
      loading: true,
      hit: false,
    });
    tick(state(0, 6), 700);
    expect(lamp(1).emissiveIntensity).toBe(0);
    expect(lamp(0, "emit_a").emissiveIntensity).toBeGreaterThan(0);
    tick(
      {
        ...state(40),
        damage: [
          { id: "a", objectId: "mount:1", hp: 0, maxHp: 10, revision: 1n },
        ],
      },
      850,
    );
    expect(mesh(1, "petal1").isEnabled()).toBe(false);
    expect(mesh(2, "petal1").isEnabled()).toBe(true);
    tick(state(40), 1000);
    expect(mesh(1, "petal1").isEnabled()).toBe(true);
    expect(lamp(1).emissiveIntensity).toBeGreaterThan(0);
    tick({ ...state(40), resting: new Set(["mount:1"]) }, 1200);
    expect(lamp(1).emissiveIntensity).toBe(0);
    expect(lamp(2).emissiveIntensity).toBeGreaterThan(0);
    tick({ ...state(40), shields: undefined, shipId: "next" }, 1300);
    expect(controls.machines?.has("mount:0")).toBe(false);
    expect(lamp(0, "emit_a~gauge0").emissiveIntensity).toBe(0);
    const normal = lamp(0, "emit_a~orb").emissiveColor.clone();
    const tint = lamp(2).emissiveColor.clone();
    controls.state = "overload";
    step(0.1);
    expect(lamp(0, "emit_a~orb").emissiveColor.r).toBe(1);
    expect(lamp(2).emissiveColor.equals(tint)).toBe(true);
    controls.state = "off";
    step(0.1);
    expect(mesh(0, "orb").isEnabled()).toBe(false);
    expect(lamp(0, "emit_a~orb").emissiveColor.equals(normal)).toBe(true);
    expect(lamp(2).emissiveIntensity).toBe(0);
    controls.state = "running";
    step(0.1);
    expect(mesh(0, "orb").isEnabled()).toBe(true);
    study.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
