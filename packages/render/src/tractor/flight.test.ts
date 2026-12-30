import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { expect, it } from "vitest";
import { pickupPose, routedDrone } from "../salvage-drones";
import { createDronePoses } from "../utility-drones";
import { placeOnWay } from "./way";

it("carries one real load in, waits empty, leaves through the opening and clears the roof before descending", () => {
  const poses = createDronePoses();
  const point = (x: number, h: number, s: number) => ({ x, y: 2, h, s });
  const hull = Matrix.RotationY(Math.PI / 2);
  hull.setTranslationFromFloats(30, 1, -10);
  const crossing = [point(13, 1.65, 0), point(10, 1.65, 1), point(7, 1.2, 2)];
  const sample = (
    phase: "hold" | "inside" | "exit_hold" | "exit" | "return_bay",
    points: typeof crossing,
    t: number,
  ) => {
    const carrying = phase === "inside" || phase === "hold";
    const drone = routedDrone(
      { phase, points, startedMs: 1000, carrying },
      hull,
      1000 + t * 1000,
    );
    expect(drone.gripping).toBe(carrying);
    expect(drone).not.toHaveProperty("load");
    const pose = poses.step({ ...drone, id: "port/1" }, 0.016, true);
    expect(pose.at).toEqual(drone.at);
    return pose.at;
  };
  expect(sample("hold", [crossing[0]!], 42)).toEqual([28, 2.65, -23]);
  for (const t of [0, 0.35, 1, 1.25, 2]) {
    const cargo = placeOnWay(
      crossing.map((p) => ({ ...p, h: p.h - 1.2 })),
      t,
      { x: 0, y: 0, h: 0 },
      0,
    );
    const drone = sample("inside", crossing, t);
    expect(drone[2]).toBeCloseTo(-10 - cargo.x);
    expect(drone[1]).toBeCloseTo(1 + cargo.h + 1.2);
  }
  expect(sample("exit_hold", [crossing[2]!], 42)).toEqual([28, 2.2, -17]);
  const exit = [...crossing].reverse().map((p, s) => ({ ...p, s }));
  expect(sample("exit", exit, 1)).toEqual([28, 2.65, -20]);
  const home = [
    point(13, 1.65, 0),
    point(13, 8, 1),
    point(2, 8, 3),
    point(2, 4, 4),
  ];
  expect(sample("exit", exit, 2)).toEqual(sample("return_bay", home, 0));
  expect(sample("return_bay", home, 2)).toEqual([28, 9, -17.5]);
  expect(sample("return_bay", home, 5)).toEqual([28, 5, -12]);
});

it("lifts from the fitted bay and waits at the pile for the next server tick", () => {
  const flight = {
    shipId: "s",
    mountId: "drones",
    slot: 0,
    salvageId: "crate",
    bayX: 1,
    bayY: 2,
    fromX: 1,
    fromY: 2,
    targetX: 21,
    targetY: 2,
    startMicros: 0n,
    arriveMicros: 1_000_000n,
    departMicros: 3_000_000n,
    returnMicros: 4_000_000n,
    launch: { bay: 4.5, cruise: 7.2 },
  };
  expect(pickupPose(flight, 0n).z).toBe(4.5);
  expect(pickupPose(flight, 500_000n).z).toBeCloseTo(7.2);
  expect(pickupPose(flight, 999_999n).z).toBeCloseTo(1.2);
  expect(pickupPose(flight, 3_150_000n)).toMatchObject({
    phase: "gathering",
    x: 21,
    z: 1.2,
  });
  for (const salvageId of ["load:crate:1", "load:item:2"]) {
    const wrapped = { ...flight, salvageId };
    expect(pickupPose(wrapped, 3_150_000n)).toMatchObject({
      phase: "gathering",
      x: 21,
      z: 1.2,
    });
    expect(pickupPose(wrapped, 3_750_000n).phase).toBe("returning");
  }
  expect(pickupPose(flight, 3_750_000n).phase).toBe("returning");
});
