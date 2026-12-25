import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DRONE_BASE_PROFILES,
  droneSpecFor,
} from "@sidereal/content/drone-rules";
import { buildDroneSceneState, weldPost } from "@sidereal/sim/ship-build-queue";
import {
  ARM,
  createDronePoses,
  DRONE_BUILDS,
  DRONE_SHAPE,
  droneBuild,
  levelPips,
  reachFor,
  type UtilityDrone,
} from "./pose";

interface Node {
  name: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  extras?: { tags?: string };
}
interface File {
  nodes: Node[];
  meshes: { primitives: { indices: number }[] }[];
  accessors: { count: number }[];
}
const model = (build: string): File => {
  const file = readFileSync(
      `assets/runtime/station/drones-r001/builder-${build}.glb`,
    ),
    size = file.readUInt32LE(12);
  return JSON.parse(file.subarray(20, 20 + size).toString());
};
const nodes = (build: string) => model(build).nodes;
const count = (all: Node[], tag: string) =>
  all.filter((n) => n.extras?.tags?.split(" ").includes(tag)).length;

describe("builder drones", () => {
  it("shows on the model how much each quality lifts", () => {
    let fans = 0;
    for (const build of DRONE_BUILDS) {
      const all = nodes(build);
      expect(count(all, "claw") / 2, build).toBe(
        DRONE_BASE_PROFILES[build].carryItems,
      );
      expect(count(all, "beacon"), build).toBeGreaterThan(0);
      expect(count(all, "spin")).toBeGreaterThanOrEqual(fans);
      fans = count(all, "spin");
      // The arm is as long as the numbers that aim it.
      const fore = all.find((n) => n.extras?.tags === "fore")!,
        tip = all.find((n) => n.extras?.tags === "tip")!;
      expect(Math.hypot(...fore.translation!)).toBeCloseTo(ARM.upper, 3);
      expect(Math.hypot(...tip.translation!)).toBeCloseTo(ARM.fore, 3);
    }
    expect(droneBuild("station")).toBe("common");
  });

  it("stays light enough for eight of them around one ship", () => {
    for (const build of DRONE_BUILDS) {
      const { nodes, meshes, accessors } = model(build),
        triangles = { near: 0, far: 0 };
      for (const { name, mesh } of nodes)
        if (mesh !== undefined)
          for (const { indices } of meshes[mesh]!.primitives)
            triangles[/\.(body|light)1$/.test(name) ? "far" : "near"] +=
              accessors[indices]!.count / 3;
      expect(triangles.far, build).toBeGreaterThan(1_000);
      expect(triangles.far / triangles.near, build).toBeLessThan(0.5);
    }
  });

  it("lights one more lamp at each level that carries more", () => {
    for (const level of [1, 25, 26, 50, 51, 60])
      expect(levelPips("rare", level), `level ${level}`).toBe(
        1 + droneSpecFor("rare", level).carryItems - 3,
      );
    expect(levelPips("station")).toBe(0);
  });

  it("puts the torch on the seam and burns only there", () => {
    const { arm, reached } = reachFor([0.1, -0.2, -0.28]);
    expect(reached).toBe(true);
    // Forward again: shoulder, elbow, tip.
    const [turn, lift, elbow] = arm,
      flat = ARM.upper * Math.cos(lift) + ARM.fore * Math.cos(lift + elbow),
      y = ARM.upper * Math.sin(lift) + ARM.fore * Math.sin(lift + elbow);
    expect(-Math.sin(turn) * flat).toBeCloseTo(0.1, 2);
    expect(y).toBeCloseTo(-0.2, 2);
    expect(-Math.cos(turn) * flat).toBeCloseTo(-0.28, 2);
    expect(reachFor([0, -0.9, -0.5]).reached).toBe(false);

    for (const [i, build] of DRONE_BUILDS.entries())
      for (const crew of [1, 4]) {
        const post = weldPost([0, 0, 1], [1.2, 1.2, 2], 1, i, crew),
          poses = createDronePoses(),
          drone: UtilityDrone = {
            id: build,
            quality: build,
            task: "weld",
            at: [post.position[0], post.position[2], -post.position[1]],
            seam: [post.seam[0], post.seam[2], -post.seam[1]],
          };
        let pose = poses.step(drone, 1 / 30);
        expect(pose.burning).toBe(false);
        for (let k = 0; k < 90; k++) pose = poses.step(drone, 1 / 30);
        expect(pose.burning, `${build} of ${crew}`).toBe(true);
        expect(pose.fold).toBe(0);
        for (let k = 0; k < 90; k++)
          pose = poses.step({ ...drone, task: "charge" }, 1 / 30);
        expect(pose.burning).toBe(false);
        expect(pose.fold).toBeGreaterThan(0.99);
      }
  });

  it("shuts the claws on what the drone really carries", () => {
    const poses = createDronePoses(),
      step = (load?: number) => {
        let pose;
        for (let k = 0; k < 60; k++)
          pose = poses.step(
            { id: "a", at: [0, 0, 0], task: "gather", quality: "rare", load },
            1 / 30,
          );
        return pose!;
      };
    expect(step().open).toBeGreaterThan(0.95);
    const one = step(1);
    expect(one.open).toBeLessThan(0.02);
    // The press comes down farther on a thin load.
    expect(one.press).toBeGreaterThan(step(5).press);
  });

  it("gives drones that weld together room for their lift rings", () => {
    const state = buildDroneSceneState(
      {
        droneCount: 8,
        droneTier: "legendary",
        droneLevel: 60,
        status: "active",
        currentTarget: [6, 0, 2.5],
        supplyOrigin: [2, 0, 2.5],
        stepUnits: 400,
        stepKind: "install",
        stepCommands: [
          { do: "place", id: "a", what: "battery.sm", at: [0, 0] },
        ],
        stepStartedMicros: 0n,
        stepFinishesMicros: 100_000_000n,
      },
      30_000,
      30_000_000n,
    );
    const busy = state.flights.filter((f) => f.phase === "welding");
    expect(busy.length).toBeGreaterThan(1);
    for (const f of busy) {
      expect(f.seam).toBeDefined();
      for (const other of busy)
        if (other !== f)
          expect(
            Math.hypot(
              f.position[0] - other.position[0],
              f.position[1] - other.position[1],
            ),
          ).toBeGreaterThan(DRONE_SHAPE.legendary.wide * 0.85);
    }
    expect(state.flights.every((f) => f.level === 60)).toBe(true);
    // A machine travels in a crate, not as sheets.
    expect(
      state.flights
        .filter((f) => f.carryingPiece)
        .every((f) => f.load === "crate"),
    ).toBe(true);
  });
});
