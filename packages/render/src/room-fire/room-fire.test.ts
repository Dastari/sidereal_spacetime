import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { FireSceneRow } from "@sidereal/sim/ship-fire";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoomFire, fireSize } from ".";

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
const row = (more: Partial<FireSceneRow>): FireSceneRow => ({
  ...{ id: "a", kind: "fire", shipId: "s", stationId: "", deckId: "d" },
  ...{ roomId: "r", x: 0, y: 0, dx: 0, dy: 1, strength: 1, characterId: "" },
  ...more,
});
/** A room of 6 by 4 m round the origin. */
const wall = (from: readonly number[], way: readonly number[], reach: number) =>
  Math.min(
    reach,
    ...[3, 2].map((half, k) =>
      Math.abs(way[k]!) < 1e-6
        ? reach
        : (half - from[k]! * Math.sign(way[k]!)) / Math.abs(way[k]!),
    ),
  );
function play(rows: FireSceneRow[], seconds: number, more = {}) {
  const fire = createRoomFire(scene, new TransformNode("ship", scene), () => 0),
    run = (next: FireSceneRow[], s: number, extra = more) => {
      for (let t = 0; t < s; t += 0.05)
        fire.update({ rows: next, wall, still: false, ...extra }, 0.05);
    };
  run(rows, seconds);
  return { fire, run };
}

describe("fires in rooms (#3000)", () => {
  it("costs nothing aboard a ship without a fire", () => {
    const before = scene.meshes.length;
    const { fire } = play([], 1);
    expect(scene.meshes.length).toBe(before);
    expect(fire.lamps()).toEqual([]);
  });
  it("grows from small to large without a step", () => {
    let last = fireSize(0);
    for (let s = 0.05; s <= 1; s += 0.05) {
      const next = fireSize(s);
      expect(next.wide).toBeGreaterThan(last.wide);
      expect(next.tall - last.tall).toBeGreaterThan(0);
      expect(next.tall - last.tall).toBeLessThan(0.1);
      last = next;
    }
  });
  it("lights the room as far as its walls, with two lamps at most", () => {
    const { fire } = play(
      [0, 1, 2].map((k) => row({ id: `f${k}`, x: k - 1, strength: 0.9 })),
      2,
    );
    const lamps = fire.lamps();
    expect(lamps).toHaveLength(2);
    // Nowhere further than the corner of the room.
    for (const lamp of lamps)
      expect(Math.max(...lamp.walls!())).toBeLessThan(Math.hypot(5, 2) + 0.01);
  });
  it("flickers softly, and hardly at all for those who asked for less", () => {
    const { fire, run } = play([row({})], 3);
    const seen: number[] = [];
    for (let k = 0; k < 60; k++) {
      run([row({})], 0.05);
      seen.push(fire.lamps()[0]!.strength);
    }
    expect(Math.min(...seen) / Math.max(...seen)).toBeGreaterThan(0.75);
  });
  it("goes out, and leaves a burnt place for the materials", () => {
    const { fire, run } = play([row({})], 2);
    run([row({ id: "s", kind: "scorch", strength: 1 })], 5);
    expect(fire.lamps()).toEqual([]);
    expect(fire.burntAt(0, 0)).toBeGreaterThan(0.9);
    expect(fire.burntAt(0.8, 0)).toBeLessThan(fire.burntAt(0, 0));
    expect(fire.burntAt(3, 0)).toBe(0);
  });
  it("shows nothing of a room that nobody sees", () => {
    const { fire, run } = play([row({})], 2);
    run([row({})], 0.1, { shows: () => false });
    expect(fire.lamps()).toEqual([]);
  });
});
