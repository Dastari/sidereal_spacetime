import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { PrefabMount } from "@sidereal/content/ship-prefab";
import { technologyPacks } from "@sidereal/content/technology-art";
import { plainPartId } from "@sidereal/content/technology";
import { createShipExhaust } from "./exhaust";
import { driveProfiles, driveShells } from "./drive-technology";
import { MachineState } from "../machine-state";
import { playback } from "../orbital-motion";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import kit from "./orbital-kit.json";
import looks from "./part-looks.json";

vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 5 }));

it("keeps each fitted bank together, increases reach and cuts all thrust on loss of output", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("ship", scene);
    const mounts = [1, 2, 3, 4, 5].map(
      (n) =>
        ({
          id: "bank" + n,
          component: n === 1 ? "ion-drive.sm" : "ion-drive.t" + n + ".sm",
        }) as PrefabMount,
    );
    expect(driveProfiles(mounts, 1).size).toBe(0);
    const bank = createShipExhaust(scene, root, "federation", {
      mounts,
    });
    const jets = mounts.map((m, i) => ({
      id: "mount-" + m.id + "#exit-1",
      kind: "main" as const,
      throttle: 0.8,
      nozzleX: i,
      nozzleY: -1,
      height: 0,
      exhaustX: 0,
      exhaustY: -1,
      radius: 1 - i * 0.026,
    }));
    bank.update(jets, 1000);
    const reaches = jets.map((j) => {
      // Five levels, five shapes: each has the one flame of its engine.
      const [mesh] = bank
        .meshes()
        .filter(
          (m): m is Mesh =>
            m.isEnabled() &&
            (m as Mesh).thinInstanceGetWorldMatrices()[0]!.m[12] === j.nozzleX,
        );
      expect(mesh!.thinInstanceCount).toBe(1);
      const points = mesh!.getVerticesData("position")!;
      for (let i = 2; i < points.length; i += 3)
        expect(points[i]).toBeGreaterThanOrEqual(0);
      return mesh!.thinInstanceGetWorldMatrices()[0]!.getRow(2)!.length();
    });
    expect(reaches).toEqual([...reaches].sort((a, b) => a - b));
    expect(new Set(reaches).size).toBe(5);
    expect(driveShells(5).filter((s) => s.phase !== undefined)).toHaveLength(4);
    bank.update([], 1050);
    expect(bank.lit()).toHaveLength(0);
    bank.dispose();
  } finally {
    engine.dispose();
  }
});

it("preserves T1 nozzle axes and gives every fitted machine a moving part, a fault cover and a lamp through repair", () => {
  const seen = new Set<string>();
  for (const [file, pack] of Object.entries(technologyPacks)) {
    const family = file.split("/").at(-1)!.split(".")[0]!;
    if (!["drive", "thruster", "fuel", "life"].includes(family)) continue;
    const bytes = gunzipSync(
      readFileSync(
        new URL(
          "../../../../assets/source/ship-kit/technology/" + family + ".kit.gz",
          import.meta.url,
        ),
      ),
    );
    let offset = 0;
    for (const pin of pack.pieces) {
      const data = bytes.subarray(offset, (offset += pin.bytes));
      if (pin.id.startsWith("far.")) continue;
      seen.add(pin.id);
      const glb = JSON.parse(
        data.subarray(20, 20 + data.readUInt32LE(12)).toString(),
      );
      const slots: string[] = glb.materials.map(
        (m: { name: string }) => m.name,
      );
      expect(
        slots.some((s) => /~(fan|blower|louver)\d+/.test(s)),
        pin.id,
      ).toBe(true);
      expect(
        slots.some((s) => s.includes("~casing")),
        pin.id,
      ).toBe(true);
      expect(
        slots.some((s) => /^(emit_|scr_|trace\.)/.test(s)),
        pin.id,
      ).toBe(true);
      if (pin.id.startsWith("drive.")) {
        const id = plainPartId(pin.id);
        const p = looks.pieces.find((l) => l.part === id);
        const exits =
          p && "exits" in p
            ? p.exits
            : kit.pieces.find((k) => k.id === id)?.exits;
        expect(pin.exits?.map(([x, , z]) => [x, z])).toEqual(
          exits?.map(([x, , z]) => [x, z]),
        );
        const end = Math.max(
          ...glb.meshes[0].primitives.map(
            (v: { attributes: { POSITION: number } }) =>
              glb.accessors[v.attributes.POSITION].max[2],
          ),
        );
        for (const [, y] of pin.exits!) expect(-y).toBeCloseTo(end, 5);
      }
    }
  }
  expect(seen.has("drive.ion-drive.t5.sm")).toBe(true);
  const machine = new MachineState(),
    controls = playback();
  const step = () => {
    machine.advance(controls, "mount:d", 0.1);
    return machine.phase;
  };
  controls.state = "off";
  expect(step()).toBe("off");
  controls.state = "running";
  expect(step()).toBe("starting");
  for (let i = 0; i < 25; i++) step();
  expect(step()).toBe("idle");
  controls.machines = new Map([["mount:d", { load: 1 }]]);
  expect(step()).toBe("working");
  controls.state = "overload";
  expect(step()).toBe("overloaded");
  controls.damage = new Map([["mount:d", 0.45]]);
  expect(step()).toBe("damaged");
  controls.damage = new Map([["mount:d", 1]]);
  for (let i = 0; i < 4; i++) expect(step()).toBe("broken");
  controls.state = "running";
  controls.machines = undefined;
  controls.damage = undefined;
  expect(step()).toBe("repaired");
  expect(machine.load).toBe(0);
  for (let i = 0; i < 25; i++) step();
  expect(machine.phase).toBe("idle");
});

it("separates hot metal from thrust, and stops the pump when its reading disappears", () => {
  const machine = new MachineState(),
    controls = playback();
  controls.paused = true;
  controls.machines = new Map([["mount:drive", { load: 0 }]]);
  controls.instruments = new Map([
    ["mount:drive", { heat: 1 }],
    ["mount:pump", { load: 0.5 }],
  ]);
  machine.advance(controls, "mount:drive", 0.05);
  expect(machine.phase).toBe("overloaded");
  expect(machine.load).toBe(0);
  machine.advance(controls, "mount:pump", 0.05);
  expect(machine.load).toBe(0.5);
  controls.instruments = undefined;
  machine.advance(controls, "mount:pump", 0.05);
  expect(machine.load).toBe(0);
});
