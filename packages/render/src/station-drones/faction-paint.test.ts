import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import "@babylonjs/loaders/glTF";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { PATTERN_ATTRIBUTE } from "../surface-pattern";
import { droneBar } from "./faction-paint";
import type { DroneRow } from "./motion";
import { droneModelUrl } from "./scene";
import { createStationDrones } from "./view";

const row = (change: Partial<DroneRow> = {}): DroneRow => ({
  id: "a",
  droneType: "trooper",
  x: 10,
  y: 20,
  yaw: 0,
  aim: 0,
  ducked: false,
  intent: "calm",
  health: 100,
  maxHealth: 100,
  guard: 0,
  shotSequence: 0,
  hitSequence: 0,
  raysJson: "[]",
  ...change,
});
const fileOf = (type: "scout" | "trooper" | "shield") =>
  "data:model/gltf-binary;base64," +
  readFileSync(
    new URL(
      "../../../../assets/runtime" + droneModelUrl(type).replace("/assets", ""),
      import.meta.url,
    ),
  ).toString("base64");

test("a patrol drone wears its colours, checks and light bar beside a plain one", async () => {
  const scene = new Scene(new NullEngine());
  const meshes: Mesh[] = [];
  const view = createStationDrones(scene, new TransformNode("root", scene), {
    modelUrl: (type) => fileOf(type as "trooper"),
    onMesh: (mesh) => meshes.push(mesh),
  });
  const types = ["scout", "trooper", "shield"] as const;
  const rows = types.flatMap((droneType) => [
    row({ id: droneType, droneType, guard: 1 }),
    row({
      id: `w-${droneType}`,
      droneType,
      guard: 1,
      paint: "security",
      signal: "patrol",
    }),
  ]);
  view.update(rows, 0, 0);
  await expect
    .poll(() => meshes.filter((m) => m.name.endsWith(".body1")).length, {
      timeout: 10_000,
    })
    .toBeGreaterThan(40);
  view.update(rows, 100, 0.1);
  const marks = (name: string) =>
    scene.meshes
      .filter((m) => m.name.startsWith(name) && !m.name.endsWith("1"))
      .flatMap((m) => {
        const at = m.getVerticesData(PATTERN_ATTRIBUTE);
        return at?.some((v) => v > 0) ? [m.name.slice(name.length)] : [];
      });
  for (const type of types) expect(marks(`station-drone:${type}:`)).toEqual([]);
  expect({
    scout: marks("station-drone:scoutsecurity:"),
    trooper: marks("station-drone:troopersecurity:"),
    shield: marks("station-drone:shieldsecurity:"),
  }).toMatchInlineSnapshot(`
    {
      "scout": [],
      "shield": [
        "guard.c.body",
        "guard.l.body",
        "guard.r.body",
      ],
      "trooper": [
        "back.body",
        "chest.body",
      ],
    }
  `);
  const bars = scene.meshes.find((m) => m.name === "signal-light-bars") as Mesh;
  expect(bars.thinInstanceCount).toBe(3);
  view.dispose();
  expect(scene.getMeshByName("signal-light-bars")).toBeNull();
});

test("the bar sits behind the middle with its red lamp on the drone's left", () => {
  const m = droneBar("trooper")!.m;
  // Where one metre along the bar goes: its left is the drone's -x.
  expect(m[0]).toBeLessThan(0);
  expect(m[14]).toBeGreaterThan(0);
  expect(droneBar("brute")).toBeUndefined();
  expect(SHIP_THEMES.security.pattern?.cell.drone).toBe(0.04);
});
