import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationCratePose, type StationCargoRow } from "./cargo";

describe("stationCratePose", () => {
  it("draws a crate inside a moving cargo lift cabin at the cabin's interpolated height (#588)", () => {
    const row: StationCargoRow = {
      containerId: "crate-1",
      bayId: "C1",
      sizeClass: "cargo-crate-medium",
      place: "lift",
      slotX: 70,
      slotY: 110,
      slotTurns: 0,
      emitterId: "cargo-lift-1",
      holdX: 59,
      holdY: 136,
      holdZ: 0,
      holdTurn: 0,
      doorX: 2,
      doorY: 1,
      atSeconds: 0,
      markSeconds: 100,
      heading: 1,
    };
    const start = stationCratePose(plan, row, 100).pose;
    const mid = stationCratePose(plan, row, 102.8).pose;
    const end = stationCratePose(plan, row, 110).pose;
    expect(start).toMatchObject({ x: 59, y: 136, z: 0 });
    expect(mid.x).toBe(59);
    expect(mid.y).toBe(136);
    expect(mid.z).toBeLessThan(-1);
    expect(mid.z).toBeGreaterThan(-4);
    expect(end).toMatchObject({ x: 59, y: 136, z: -5 });
  });
});
