import { readFileSync } from "node:fs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { loadAtlasPiece } from "../atlas-pieces";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, test, vi } from "vitest";
import { attachStationCranes, cranesNow } from "../cranes";
import { MachineState } from "../machine-state";
import { createStationKit } from "../station-kit/kit-file";
import { createStationGeometry } from "../station/geometry";
import { stationRoomRow, type StationMaterials } from "../station/materials";
import { stationFurnishRow } from "./furnish";
import { readRuntimeKit } from "./furnish-test-kit";
import {
  createStationPlant,
  stationPlantLevel,
  stationPlantIcon,
} from "./plant";
import { plantJoint } from "./plant-motion";

const gate = vi.hoisted(() => ({ OPEN_TECHNOLOGY: 1 }));
vi.mock("@sidereal/content/technology-open", () => gate);
const dir = "/assets/station/technology-r001/";
const keystone = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const kinds = [
  "hoist.9",
  "crane.jib",
  "crane.trolley",
  "board.main",
  "exchanger",
] as const;
test("closed levels use the old station and ask for no plant files", () => {
  const scene = new Scene(new NullEngine()),
    ready = vi.fn();
  gate.OPEN_TECHNOLOGY = 1;
  expect(stationPlantLevel({})).toBe(1);
  expect(stationPlantIcon("crane.jib", 5)).toBeUndefined();
  expect(
    createStationPlant(
      scene,
      { ...keystone, plan: { ...keystone.plan, plantTechnology: 5 } },
      vi.fn(),
      { kit: createStationKit([], stationFurnishRow), ready },
    ),
  ).toBeUndefined();
  expect(ready).not.toHaveBeenCalled();
  scene.dispose();
});
// Compare complete assemblies, including the parts that T1 draws separately.
// The two XL exchangers are welded into the T1 plinth.
const baseline = JSON.parse(
  readFileSync(
    new URL(
      "../../../../scripts/art_library/station_furnish/pieces.json",
      import.meta.url,
    ),
    "utf8",
  ),
).pieces as { id: string; lod1: { triangles: number } }[];
const cost = (...ids: string[]) =>
  ids.reduce(
    (n, id) => n + baseline.find((p) => p.id === id)!.lod1.triangles,
    0,
  );
const xl = readRuntimeKit(dir + "plinths.glb").find(
  (p) => p.id === "plinth.xl.base",
)!;
const farLimit = {
  "crane.jib": cost(
    "crane.jib.mast",
    "crane.jib.arm",
    "crane.jib.trolley",
    "crane.grab",
    "crane.rope",
  ),
  "crane.trolley": cost("crane.trolley", "crane.grab", "crane.rope"),
  "hoist.9": cost("hoist.9"),
  "board.main": cost("board.main"),
  exchanger:
    (cost("plinth.xl") -
      xl.lods[1]!.solid!.reduce((n, m) => n + m.indices.length / 3, 0)) /
    xl.sockets!.length,
};
test.each([2, 3, 4, 5] as const)(
  "T%i kit, clearance, fault poses and scoped heat",
  (level) => {
    gate.OPEN_TECHNOLOGY = 5;
    for (const kind of kinds) {
      const base = kind + ".t" + level;
      expect(stationPlantIcon(kind, level)).toBe(dir + base + ".png");
      const pieces = readRuntimeKit(dir + base + ".glb");
      const tris = [0, 1].map((lod) =>
        pieces.reduce(
          (sum, p) =>
            sum +
            (p.lods[lod]?.solid ?? []).reduce(
              (n, m) => n + m.indices.length / 3,
              0,
            ),
          0,
        ),
      );
      expect(tris[1], base).toBeLessThanOrEqual(farLimit[kind]);
      expect(tris[1]).toBeGreaterThan(0);
      expect(tris[1]).toBeLessThan(tris[0]!);
      const keys = pieces.map((p) => p.id.slice(base.length + 1));
      for (const piece of pieces)
        expect(piece.sockets?.[0]?.name).toBe("pivot");
      expect(
        pieces.some((p) => p.lods[0]?.solid?.some((m) => m.slot === "accent")),
      ).toBe(true);
      if (kind === "board.main") {
        const screens = keys.filter((k) => k.startsWith("bus"));
        for (const screen of screens)
          expect(
            keys.filter((k) => k.startsWith("meter" + screen.slice(3) + "-")),
          ).toHaveLength(level + 3);
      }
      if (kind === "hoist.9") {
        const grab = pieces.find((p) => p.id.endsWith(".grab"))!;
        const bottom = Math.min(
          ...grab.lods[0]!.solid!.flatMap((p) =>
            p.positions.filter((_, i) => i % 3 === 2),
          ),
        );
        expect(bottom + grab.sockets![0]!.at[2]).toBeCloseTo(1.86);
      }
      const sample = new MachineState();
      for (const phase of [
        "off",
        "starting",
        "idle",
        "working",
        "overloaded",
        "damaged",
        "broken",
        "repaired",
      ] as const) {
        const controls = {
          state:
            phase === "off"
              ? ("off" as const)
              : phase === "overloaded"
                ? ("overload" as const)
                : ("running" as const),
          paused: false,
          damage: new Map([
            ["", phase === "broken" ? 1 : phase === "damaged" ? 0.5 : 0],
          ]),
          machines: new Map([["", { load: phase === "working" ? 1 : 0 }]]),
        };
        for (let i = 0; i < (phase === "idle" ? 60 : 1); i++)
          sample.advance(controls, undefined, 0.1);
        expect(sample.phase).toBe(phase);
        const joints = keys.map((key) => plantJoint(key, sample, 0.6));
        expect(
          joints.every((j) => j.motion.asArray().every(Number.isFinite)),
        ).toBe(true);
        const hot = keys.filter((_, i) => joints[i]!.heat);
        const visible = keys.filter((_, i) => joints[i]!.visible);
        if (phase !== "overloaded") expect(hot).toEqual([]);
        else if (kind === "exchanger") expect(hot).toEqual(["coolant"]);
        else if (kind === "board.main")
          expect(hot.every((k) => /^(bus|contact)/.test(k))).toBe(true);
        else expect(hot).toContain("winch");
        if (kind === "board.main") {
          expect(visible).toContain(phase === "broken" ? "burnt" : "breaker");
          expect(visible).not.toContain(
            phase === "broken" ? "breaker" : "burnt",
          );
        } else if (kind === "exchanger") expect(visible).toContain("impeller");
        else expect(visible).toContain("grab");
      }
    }
  },
);

test("the catalogue assembles the full switchboard without the burnt alternate bay", async () => {
  const scene = new Scene(new NullEngine());
  const id = "board.main.t5";
  const raw = readFileSync(
    new URL(
      "../../../../assets/runtime/station/technology-r001/" + id + ".glb",
      import.meta.url,
    ),
  );
  const atlas = await loadAtlasPiece(scene, raw, { set: "station", id });
  const pieces = readRuntimeKit(dir + id + ".glb");
  const indices = pieces
    .filter((p) => !p.id.endsWith(".burnt"))
    .flatMap((p) => p.lods[0]!.solid!)
    .reduce((sum, p) => sum + p.indices.length, 0);
  expect(atlas.meshes.reduce((sum, m) => sum + m.getTotalIndices(), 0)).toBe(
    indices,
  );
  expect(atlas.meshes.some((m) => m.position.x > 1.5)).toBe(true);
  atlas.dispose();
  scene.dispose();
});

test("room files, anchored exchangers, reactor power, and the shared crane trip", async () => {
  gate.OPEN_TECHNOLOGY = 5;
  const scene = new Scene(new NullEngine()),
    node = new TransformNode("plant", scene);
  const station = {
    ...keystone,
    plan: { ...keystone.plan, plantTechnology: 5 as const },
  };
  const visible = new Set(["plant"]);
  const view = {
    input: {
      id: "keystone",
      planId: station.plan.id,
      planRevision: station.plan.revision,
    },
    station,
    rooms: {
      node: (id: string) => (visible.has(id) ? node : undefined),
      visible,
      onVisible: () => () => {},
      onCut: () => () => {},
    },
    materials: {
      solid: new PBRMaterial("solid", scene),
    } as unknown as StationMaterials,
  };
  const kit = createStationKit([], stationFurnishRow),
    requested: string[] = [];
  const fallback = vi.fn();
  const plant = createStationPlant(scene, station, fallback, {
    kit,
    ready: (urls) => {
      requested.push(...urls);
      kit.add(urls.flatMap(readRuntimeKit));
      return true;
    },
  })!;
  plant.ready("plant");
  expect(requested).toHaveLength(4);
  expect(requested.some((url) => url.includes("crane"))).toBe(false);
  const geometry = createStationGeometry(
    stationRoomRow(
      station.plan,
      station.plan.rooms.find((r) => r.id === "plant")!,
    ),
  );
  for (const row of station.furnish!.rooms.plant!)
    if (["board.main", "plinth.xl", "plinth.xxl", "hoist.9"].includes(row[0]))
      plant.dress(geometry, geometry, { row });
  expect(fallback).not.toHaveBeenCalled();
  expect(geometry.build("base", scene)!.getTotalIndices()).toBeGreaterThan(
    10000,
  );
  const mesh = (suffix: string) =>
    scene.meshes.find((m) => m.name.endsWith(suffix)) as Mesh;
  plant.update(
    view,
    [{ deviceId: "reactor-2", stationId: "keystone", running: false, load: 0 }],
    new Set(),
    Infinity,
  );
  expect(mesh(".gauge").thinInstanceCount).toBe(4);
  const fans = mesh(".impeller");
  expect(fans.thinInstanceCount).toBe(8);
  expect(
    fans.thinInstanceGetWorldMatrices()[0]!.getTranslation().x,
  ).toBeCloseTo(161.3);
  plant.update(view, [], new Set(["plant"]), Infinity);
  expect(mesh(".gauge").isEnabled()).toBe(false);
  visible.clear();
  visible.add("factory");
  plant.ready("factory");
  const original = ["crane", "cargo"].flatMap((name) =>
    readRuntimeKit("/assets/station/furnish-r008/" + name + ".glb"),
  );
  const cranes = attachStationCranes(
    scene,
    view,
    async (id) => original.find((p) => p.id === id),
    plant,
  );
  cranes.update([], [], 0);
  await vi.waitFor(() =>
    expect(cranes.update([], [], 0) || !!mesh(":jib-winch")).toBe(true),
  );
  const row = {
    craneId: "factory-bridge-crane",
    on: true,
    powered: true,
    note: "",
    stage: "carry",
    startMicros: 0n,
    pausedMicros: 0n,
    restX: 124,
    restY: 50,
    fromX: 124,
    fromY: 50,
    toX: 142,
    toY: 60,
  };
  const show = (now: bigint) => {
    const { shown, crates } = cranesNow(station.plan, [row], now);
    cranes.update(shown, crates, 0.1);
    const pose = shown[0]!.pose;
    expect(
      mesh(":grab").thinInstanceGetWorldMatrices()[0]!.getTranslation().y,
    ).toBeCloseTo(pose.hookM);
    expect(mesh(":jib-grab").thinInstanceCount).toBe(1);
    expect(mesh(":winch").thinInstanceCount).toBe(1);
    return shown[0]!;
  };
  expect(show(5000000n).pose.holds).toBe(true);
  row.pausedMicros = 5000000n;
  row.note = "people";
  expect(show(9000000n).phase).toBe("error");
  expect(show(12000000n).pose).toEqual(show(9000000n).pose);
  row.powered = false;
  expect(show(13000000n).phase).toBe("off");
  cranes.dispose();
  plant.dispose();
  scene.dispose();
});

test("repeated gantry and crane pieces have lighter far meshes", () => {
  for (const group of ["gantry", "crane"]) {
    const pieces = readRuntimeKit(
      "/assets/station/furnish-r008/" + group + ".glb",
    );
    for (const piece of pieces) {
      const count = (lod: number) =>
        piece.lods[lod]!.solid!.reduce((n, p) => n + p.indices.length / 3, 0);
      expect(count(1), piece.id).toBeGreaterThan(0);
      expect(count(1), piece.id).toBeLessThan(count(0));
    }
  }
});
