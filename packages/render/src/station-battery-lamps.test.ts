import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { hostedStation } from "@sidereal/sim/station-structure";
import { expect, test } from "vitest";
import { machineKitUrl } from "./machine-kit/pieces";
import {
  attachStationBatteryLamps,
  type StationBatteryRow,
} from "./station-battery-lamps";
import { readRuntimeKit } from "./station-furnish/furnish-test-kit";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";

test("the bars of a station battery follow its charge between two rows of the server", async () => {
  const scene = new Scene(new NullEngine()),
    node = new TransformNode("plant", scene),
    input = {
      id: "keystone",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    },
    station = hostedStation({ ...input, stationId: input.id })!,
    lamps = attachStationBatteryLamps(
      scene,
      {
        input,
        station,
        rooms: {
          node: (id) => (id === "plant" ? node : undefined),
          visible: new Set(["plant"]),
          onVisible: () => () => {},
          onCut: () => () => {},
        },
      },
      async (id) => readRuntimeKit(machineKitUrl(id))[0],
    );
  const row: StationBatteryRow = {
    deviceId: "battery-1",
    stationId: "keystone",
    charge: 1,
    perSecond: -0.01,
    sinceMicros: 0n,
    working: true,
  };
  const show = (seconds: number, change: Partial<StationBatteryRow> = {}) =>
    lamps.update([{ ...row, ...change }], {
      dt: 0.05,
      nowMs: seconds * 1000,
      dark: new Set(),
    });
  show(0);
  await new Promise((done) => setTimeout(done));
  // Bars that burn: each is on four faces with ten triangles.
  const lit = (seconds: number, change?: Partial<StationBatteryRow>) => {
    show(seconds, change);
    const mesh = scene.getMeshByName("station-battery:battery-1") as Mesh;
    return mesh.isVisible ? mesh.subMeshes[0]!.indexCount / (4 * 10 * 3) : 0;
  };
  expect([0, 50, 75, 90, 99, 100, 500].map((s) => lit(s))).toEqual([
    6, 3, 2, 1, 1, 0, 0,
  ]);
  const foot = () =>
    scene.getMeshByName("station-battery:battery-1:foot")!.isVisible;
  expect([lit(0, { working: false }), foot()]).toEqual([0, true]);
  expect([lit(0), foot()]).toEqual([6, false]);
  scene.getEngine().dispose();
});
