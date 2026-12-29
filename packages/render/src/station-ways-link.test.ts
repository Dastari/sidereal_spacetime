import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import {
  stationDeckElevation,
  stationDeckId,
} from "@sidereal/sim/station-structure";
import { callStationLift } from "@sidereal/sim/station-lift";
import { liftOf } from "@sidereal/sim/station-ways";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import { createStationVessel } from "./station/vessel";

/** The station as the game draws it, with one player on it and no screen. */
function visit(deck: number, x: number, y: number) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new ArcRotateCamera(
    "camera",
    Math.PI / 2,
    0.95,
    30,
    Vector3.Zero(),
    scene,
  );
  const world = new StationWaysDouble(),
    { plan } = world.station;
  world.add("me", deck, x, y);
  const vessel = createStationVessel(
    scene,
    new TransformNode("ship", scene),
    { id: "s", planId: plan.id, planRevision: plan.revision },
    { localMs: () => Number(world.now) / 1000 },
  );
  const look = () => {
    const me = world.people.get("me")!,
      displayed = { localX: me.x, localY: me.y, heading: 0 },
      state = {
        constructionDeckId: stationDeckId("s", me.deck),
        ...displayed,
        stationWays: { visit: "me/s/1", deck: me.deck, ...world.rows() },
      };
    vessel.begin(state, displayed, 0.05);
    const z = vessel.standing(displayed)!;
    const changed = vessel.update(state, displayed, camera, 0.05);
    return { me, z, changed, rooms: new Set(vessel.station.rooms.visible) };
  };
  return { world, vessel, look, plan, engine };
}

it("shows the way up a stair without a gap, a jump or a floor over the head", () => {
  const { world, vessel, look, plan } = visit(2, 118, 61.5);
  let last = look();
  const decks = new Set<number>();
  world.walkTo("me", 118, 74, {
    each() {
      const now = look();
      expect(now.rooms.size).toBeGreaterThan(0);
      expect(now.z - last.z).toBeGreaterThanOrEqual(-1e-9);
      expect(now.z - last.z).toBeLessThan(0.3);
      for (const id of now.rooms) {
        const { deck } = world.station.rooms.get(id)!;
        decks.add(deck);
        // A floor may be drawn above the feet only when the head is through it.
        expect(stationDeckElevation(plan, deck) - now.z).toBeLessThan(1.7);
      }
      // The feet get the step under the body, at most one step below it.
      if (now.me.y > 62) {
        const step = vessel.groundAt(now.me.x, now.me.y, now.z)!;
        expect(now.z - step(now.me.x, -now.me.y)).toBeGreaterThan(-1e-6);
        expect(now.z - step(now.me.x, -now.me.y)).toBeLessThan(0.18);
      }
      last = now;
    },
  });
  expect(vessel.groundAt(130, 70, 0)).toBeUndefined();
  expect(last.z).toBeCloseTo(5, 6);
  expect([...decks].sort()).toEqual([2, 3]);
  vessel.dispose();
});

it("keeps the feet below and the climber above at one floor point", () => {
  const { vessel, look } = visit(2, 118, 69.6);
  expect(look().z).toBe(0);
  for (const z of [0, 3.3]) {
    expect(vessel.heightOf(118, 69.6, z)).toBeCloseTo(z);
    expect(vessel.shows(118, 69.6, z)).toBe(true);
  }
  expect(vessel.groundAt(118, 69.6, 0)).toBeUndefined();
  expect(vessel.groundAt(118, 69.6, 3.3)).toBeDefined();
  vessel.dispose();
});
it("rides the cabin down past the decks, and others ride at its height", () => {
  const { world, vessel, look } = visit(3, 118, 92.4);
  const id = "l1-lift-2",
    shaft = world.ways.shafts.get(id)!;
  world.lifts.set(
    id,
    callStationLift(shaft.spec, liftOf(shaft, world.live), 1, false, world.now),
  );
  // Fetch the cabin to deck 3 first: it comes for the one who waits there.
  world.people.delete("me");
  const wait = (deck: number) => {
    for (let i = 0; i < 1200; i++) {
      world.step();
      const state = world.lifts.get(id)!;
      if (state.phase === "open" && state.to === deck) return;
    }
    throw Error(`The lift did not come to deck ${deck}`);
  };
  wait(1);
  world.lifts.set(
    id,
    callStationLift(shaft.spec, liftOf(shaft, world.live), 3, false, world.now),
  );
  wait(3);
  world.add("me", 3, 118, 92.4);
  world.lifts.set(
    id,
    callStationLift(shaft.spec, liftOf(shaft, world.live), 1, true, world.now),
  );
  const heights: number[] = [];
  for (let i = 0; i < 1200 && world.people.get("me")!.deck !== 1; i++) {
    world.step();
    const { me, z, rooms } = look();
    heights.push(z);
    expect(rooms.size, `rooms at ${z}`).toBeGreaterThan(0);
    // The stored height of another rider is still that of deck 3.
    const stored = me.deck === 1 ? -5 : 5;
    expect(vessel.heightOf(me.x + 0.5, me.y, stored)).toBe(z);
    const box = { localX: me.x - 0.5, localY: me.y, elevationM: stored };
    expect(vessel.carry([box])[0]?.elevationM).toBeCloseTo(z, 6);
  }
  expect(heights[0]).toBeCloseTo(5, 3);
  expect(heights.at(-1)).toBeCloseTo(-5, 3);
  for (let i = 1; i < heights.length; i++) {
    expect(heights[i]!).toBeLessThanOrEqual(heights[i - 1]! + 1e-9);
    expect(heights[i - 1]! - heights[i]!).toBeLessThan(0.25);
  }
  vessel.dispose();
});

it("leaves out what lies or stands on a deck that is not drawn", () => {
  const { world, vessel, look } = visit(2, 130, 80);
  world.step();
  look();
  const at = { localX: 113.4, localY: 80 },
    here = { ...at, elevationM: 0 },
    above = { ...at, elevationM: 5 };
  const rows = [here];
  expect(vessel.carry(rows)).toBe(rows);
  expect(vessel.carry([here, above])).toEqual([here]);
  expect(vessel.heightOf(113.4, 80, 0)).toBe(0);
  expect(vessel.heightOf(113.4, 80, 5)).toBeUndefined();
  vessel.dispose();
});

it("touches nothing while everybody stands still", () => {
  const { world, vessel, look } = visit(2, 130, 80);
  for (let i = 0; i < 80; i++) (world.step(), look());
  for (let i = 0; i < 20; i++) {
    world.step();
    expect(look().changed).toBe(false);
  }
  vessel.dispose();
});
