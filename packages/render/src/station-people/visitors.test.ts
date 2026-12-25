import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationPosts } from "@sidereal/sim/station-posts";
import { visitorBerth } from "@sidereal/sim/station-shuttles";
import { stationStructure } from "@sidereal/sim/station-structure";
import { roundTimes, visitorGate } from "@sidereal/sim/station-visitors";
import { expect, it } from "vitest";
import type { PersonSpot } from "./people";
import { attachStationVisitors } from "./visitors";

it("goes aboard and comes out of a ship at the gate, and waits there without one", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    { id, round } = stationPosts(station.plan).find(
      (post) => post.round && visitorBerth(station, post.round),
    )! as { id: string; round: Parameters<typeof visitorGate>[0] },
    gate = visitorGate(round),
    hall = station.roomAt(gate.deck, gate.x, gate.y)!.id,
    room = new TransformNode("hall", scene),
    spots: PersonSpot[] = [];
  let ship = false;
  const visitors = attachStationVisitors(
      scene,
      {
        station,
        rooms: { visible: new Set([hall]), node: () => room },
      } as unknown as Parameters<typeof attachStationVisitors>[1],
      { add: (spot) => (spots.push(spot), () => {}) },
      { pose: async () => undefined, wake: () => undefined } as never,
      () => ship,
    ),
    n = stationPosts(station.plan)
      .filter((post) => post.round)
      .findIndex((post) => post.id === id);
  /** Metres beyond the gate; undefined when they are not on the station. */
  const out = (ms: number) => {
    visitors.follow(ms);
    const spot = spots[n]!;
    return spot.room
      ? (spot.at[0] - gate.x) * -Math.sin(gate.facing) +
          (spot.at[1] - gate.y) * Math.cos(gate.facing)
      : undefined;
  };
  try {
    const { startMs, lengthMs, periodMs } = roundTimes(round, Date.now()),
      end = startMs + lengthMs;
    expect(out(end - 500)).toBeLessThan(0);
    expect(out(end + 1000)).toBe(0);
    expect(out(end + 60_000)).toBe(0);
    ship = true;
    expect(out(end + 62_000)).toBeCloseTo(2.5);
    expect(spots[n]!.free!.walks).toBe(true);
    ship = false;
    expect(out(end + 64_000)).toBeCloseTo(5);
    expect(out(end + 67_000)).toBeUndefined();

    const next = startMs + periodMs;
    expect(out(next - 4000)).toBeUndefined();
    ship = true;
    expect(out(next - 4000)).toBeCloseTo(5);
    expect(out(next - 1000)).toBeCloseTo(1.25);
    expect(out(next + 1000)).toBeLessThan(0);
  } finally {
    visitors.dispose();
    scene.dispose();
    engine.dispose();
  }
});
