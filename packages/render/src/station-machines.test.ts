import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { hostedStation } from "@sidereal/sim/station-structure";
import { expect, test, vi } from "vitest";
import { machineKitUrl } from "./machine-kit/pieces";
import { STATION_MACHINES } from "./station-furnish/furnish";
import { readRuntimeKit } from "./station-furnish/furnish-test-kit";
import {
  attachStationMachines,
  STATION_MACHINE_LAMPS,
  stationMachineTurn,
  type StationMachineRow,
} from "./station-machines";
import type { StationMaterials } from "./station/materials";

const own = STATION_MACHINES.filter((id) => !id.startsWith("battery")).map(
  (id) => readRuntimeKit(machineKitUrl(id))[0]!,
);

test("every part of a machine that moves or shines is one the game knows", () => {
  for (const piece of own)
    for (const [name, part] of Object.entries(piece.moving)) {
      const lamp = /^(?:lamp-|turn-[^.]+\.)(.+)$/.exec(name)?.[1];
      if (lamp) expect(STATION_MACHINE_LAMPS, piece.id).toContain(lamp);
      if (!name.startsWith("turn-")) continue;
      // It turns about its own middle: nothing leaves its circle.
      const joint = name.slice(5).split(".")[0]!,
        { axis } = stationMachineTurn(joint, 1),
        // Renderer to station frame.
        [x, y, z] = [axis.x, -axis.z, axis.y],
        sum = [0, 0, 0];
      if (lamp) continue;
      for (const { positions } of part!.parts)
        positions.forEach((v, i) => (sum[i % 3] += v));
      const count = part!.parts.reduce((n, p) => n + p.positions.length / 3, 0),
        along = (sum[0]! * x! + sum[1]! * y! + sum[2]! * z!) / count,
        off = Math.hypot(
          ...sum.map((v, k) => v / count - along * [x!, y!, z!][k]!),
        );
      expect(off, `${piece.id} ${name}`).toBeLessThan(0.05);
    }
  const alike = (id: string, a: string, b: string) => {
    const { moving } = own.find((piece) => piece.id === id)!,
      shape = (name: string) =>
        moving[name]!.parts.map(({ indices }) => indices.length);
    expect(shape(a), `${id} ${b}`).toEqual(shape(b));
  };
  alike("coolant-pump.lg", "turn-fan0", "turn-fan1");
  alike("reactor.xxl", "turn-rotor0", "turn-rotor1");
  for (let i = 1; i < 12; i++)
    alike("life-support.lg", "turn-louver0", `turn-louver${i}`);
});

test("machines of a room move and shine while they run, and rest when they are off", async () => {
  const scene = new Scene(new NullEngine()),
    node = new TransformNode("plant", scene),
    input = {
      id: "keystone",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    },
    machines = attachStationMachines(
      scene,
      {
        input,
        station: hostedStation({ ...input, stationId: input.id })!,
        rooms: {
          node: (id) => (id === "plant" ? node : undefined),
          visible: new Set(["plant"]),
          onVisible: () => () => {},
          onCut: () => () => {},
        },
        materials: {
          solid: new PBRMaterial("solid", scene),
          lampColor: () => [1, 0.5, 0],
        } as unknown as StationMaterials,
      },
      async (id) => own.find((piece) => piece.id === id),
    );
  const show = (off: string[], seconds: number, load = 0.3) => {
    const rows: StationMachineRow[] = off.map((deviceId) => ({
      deviceId,
      stationId: "keystone",
      running: false,
      load,
    }));
    for (let t = 0; t < seconds; t += 0.1)
      machines.update(rows, { dt: 0.1, dark: new Set() });
  };
  show([], 0.1);
  await new Promise((done) => setTimeout(done));
  show([], 0.1);
  const meshes = node.getChildMeshes() as Mesh[];
  // Lamps, two kinds of collars and the fans of the pumps: four draws for sixteen machines.
  expect(meshes.map(({ name }) => name).sort()).toEqual([
    "station-machines:plant:coolant-pump.lg:fan",
    "station-machines:plant:lamps",
    "station-machines:plant:reactor.xl:rotor",
    "station-machines:plant:reactor.xxl:rotor",
  ]);
  const at = (name: string, i: number) => {
    const mesh = meshes.find((m) => m.name.endsWith(name))!,
      { matrixData } = mesh._thinInstanceDataStorage;
    return Vector3.TransformCoordinates(
      new Vector3(0.1, 0.2, 0.3),
      Matrix.FromArray(matrixData!, i * 16),
    );
  };
  const moved = (name: string, i: number, off: string[]) => {
    const before = at(name, i);
    show(off, 0.3);
    return Vector3.Distance(before, at(name, i)) > 1e-3;
  };
  expect([moved("xl:rotor", 0, []), moved(":fan", 0, [])]).toEqual([
    true,
    true,
  ]);
  // It runs down, and then it rests. The one beside it goes on.
  show(["reactor-1"], 1);
  expect(moved("xl:rotor", 0, ["reactor-1"])).toBe(true);
  show(["reactor-1"], 3);
  expect(moved("xl:rotor", 0, ["reactor-1"])).toBe(false);
  expect(moved("xl:rotor", 1, ["reactor-1"])).toBe(true);

  const picture = scene.textures.find(
      ({ name }) => name === "station-machine-lamps",
    ) as RawTexture,
    sent = vi.spyOn(picture, "update");
  show(["reactor-1"], 0.1);
  const light = sent.mock.lastCall![0] as Uint8Array,
    wide = STATION_MACHINE_LAMPS.length * 4,
    row = (i: number) =>
      light.slice(i * wide, (i + 1) * wide).filter((_, k) => k % 4 < 3);
  // The first two machines of the plan are its first two reactors.
  expect(Math.max(...row(0))).toBe(0);
  expect(Math.max(...row(1))).toBeGreaterThan(80);
  // Neighbours in sync can share the lamp calculation. Changing the load
  // alone must separate them, even with time and speed held fixed.
  expect(row(1)).toEqual(row(2));
  machines.update(
    [{ deviceId: "reactor-2", stationId: input.id, running: true, load: 1 }],
    { dt: 0, dark: new Set(), still: true },
  );
  expect(row(1)).not.toEqual(row(2));
  machines.dispose();
  scene.getEngine().dispose();
});
