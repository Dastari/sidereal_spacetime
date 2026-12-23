import { expect, it } from "vitest";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { createPractice, practiceItems, racks } from "./arena-practice";
import { cover, dummies, EDGE, spawn, stepArena } from "./crew-arena";

const start = spawn("Range");
const north = { x: 0, y: 1 };
const dummy = dummies[1];

it("offers every beam and pellet profile once, including aliases with distinct stock", () => {
  const guns = Object.keys(LAB_WEAPONS).filter(
    (id) =>
      !["thrown", "melee"].includes(LAB_WEAPONS[id].mode ?? "beam") &&
      !id.startsWith("unique-"),
  );
  expect(racks.flat().sort()).toEqual(guns.sort());
  const session = createPractice(dummies, cover);
  for (const id of guns) {
    expect(practiceItems.get(id)?.crewItemId).toBeTruthy();
    expect(
      session.fire(id, 0, start, north).some((ray) => ray.target === 1),
    ).toBe(true);
    session.resetTargets();
  }
  expect(session.status("scanner", 1)).toBeUndefined();
  expect(session.fire("grenade", 1, start, north)).toEqual([]);
  expect(session.fire("pistol", 250, start, { x: 0, y: 0 })).toEqual([]);
  expect(session.status("pistol", 250)?.loaded).toBe(11);
});

it("uses deck-space direction, distance, nearest target and arena cover", () => {
  const session = createPractice([dummy, { x: 0, y: start.y + 1 }], []);
  expect(session.fire("rifle", 0, start, north)[0]).toMatchObject({
    target: 1,
    damage: 20,
    y: start.y + 0.7,
  });
  expect(session.fire("rifle", 250, start, { x: 1, y: 0 })[0]).toMatchObject({
    target: undefined,
    damage: 0,
    x: EDGE,
  });
  const covered = createPractice([{ x: 2, y: 9 }], cover);
  expect(covered.fire("pistol", 0, { x: 2, y: 3 }, north)[0]).toMatchObject({
    target: undefined,
    y: 4.8,
  });
  const far = createPractice([dummy], []);
  expect(far.fire("stun-gun", 0, { x: 0, y: -9 }, north)[0]).toMatchObject({
    target: undefined,
    y: 3,
  });
});

it("charges once for multiple rays and clamps damage until a target reset", () => {
  const session = createPractice([dummy], []);
  const close = { x: 0, y: dummy.y - 1 };
  const rays = session.fire("shotgun", 0, close, north);
  expect(rays).toHaveLength(8);
  expect(session.hp).toEqual([44]);
  expect(
    session
      .fire("shotgun", 800, close, north)
      .reduce((sum, ray) => sum + ray.damage, 0),
  ).toBe(44);
  expect(session.hp).toEqual([0]);
  expect(
    session
      .fire("shotgun", 1600, close, north)
      .every((ray) => ray.target === undefined),
  ).toBe(true);
  session.resetTargets();
  expect(session.hp).toEqual([100]);
  expect(session.status("shotgun", 1600)?.loaded).toBe(2);
});

it("preserves cooldowns and finite reserves across item swaps and waiting", () => {
  const session = createPractice([], []);
  expect(session.reload("pistol", 0)).toBe(false);
  for (let i = 0; i < 12; i++) {
    expect(session.fire("pistol", i * 250, start, north)).toHaveLength(1);
    expect(session.fire("pistol", i * 250 + 249, start, north)).toHaveLength(0);
  }
  expect(session.status("compact-pistol", 3000)?.loaded).toBe(12);
  expect(session.fire("pistol", 60000, start, north)).toEqual([]);
  expect(session.reload("pistol", 60000)).toBe(true);
  expect(session.status("pistol", 60100)).toMatchObject({
    loaded: 0,
    reserve: 0,
    reloading: true,
  });
  expect(session.fire("pistol", 61199, start, north)).toEqual([]);
  expect(session.fire("pistol", 61200, start, north)).toHaveLength(1);
  expect(session.reload("pistol", 62000)).toBe(false);
  expect(session.take("pistol", 1)).toBe(false);
  expect(session.take("pistol", 0)).toBe(true);
  expect(session.reload("pistol", 62000)).toBe(true);
});

it("keeps batteries separate from rounds, limits crate stock and isolates sessions", () => {
  const session = createPractice([], []);
  const id = "rail-rifle";
  for (const time of [0, 1500, 3000]) session.fire(id, time, start, north);
  expect(session.status(id, 60000)).toMatchObject({
    loaded: 0,
    shotCost: 40,
    supply: "battery",
  });
  expect(session.reload(id, 60000)).toBe(true);
  expect(session.status(id, 62600)?.loaded).toBe(60);
  expect(session.take(id, 0)).toBe(false);
  const count = session.crates[1];
  for (let i = 0; i < count; i++) expect(session.take(id, 1)).toBe(true);
  expect(session.take(id, 1)).toBe(false);
  expect(session.status(id, 62600)?.reserve).toBe(count);
  expect(createPractice([], []).crates[1]).toBe(count);
});

it("shares live positions across walking and hits without moving other sessions", () => {
  const session = createPractice(dummies, cover);
  const other = createPractice(dummies, cover);
  for (let n = 0; n < 60; n++) session.advanceTargets(1 / 60, 1, start);
  const { x, y } = session.targets[1];
  expect(x).toBeLessThan(-0.9);
  expect(other.targets[1].x).toBe(0);
  expect(dummy.x).toBe(0);
  expect(session.fire("rifle", 0, start, north)[0].target).toBeUndefined();
  expect(
    session.fire("rifle", 500, start, { x, y: y - start.y })[0].target,
  ).toBe(1);
  function approach(fromX: number) {
    let p = { x: fromX, y: start.y };
    for (let n = 0; n < 20; n++)
      p = stepArena(p, 0, 1, true, false, 0.1, session.obstacles);
    return p;
  }
  expect(approach(x).y).toBeLessThan(y - dummy.depth / 2);
  expect(approach(0).y).toBeGreaterThan(y);
  session.resetTargets();
  expect(session.targets[1].x).toBe(0);
  expect(session.hp[1]).toBe(100);
  expect(session.clearTargets(dummy).y).toBeLessThan(y - dummy.depth / 2 - 0.3);
  expect(session.clearTargets(start)).toEqual(start);
  expect(approach(0).y).toBeLessThan(y);
});

it("scales target movement with elapsed time, pauses in place and respects each lane", () => {
  const fast = createPractice(dummies, cover),
    normal = createPractice(dummies, cover);
  for (let n = 0; n < 120; n++) {
    fast.advanceTargets(1 / 24, 2, start);
    for (let f = 0; f < 5; f++) normal.advanceTargets(1 / 60, 1, start);
    fast.targets.forEach(({ x }, i) => {
      expect(x).toBeCloseTo(normal.targets[i].x, 8);
      expect(Math.abs(x - dummies[i].x)).toBeLessThanOrEqual(1);
    });
  }
  const paused = fast.targets.map(({ x }) => x);
  fast.advanceTargets(0.1, 0, start);
  expect(fast.targets.map(({ x }) => x)).toEqual(paused);
  fast.advanceTargets(0.1, 1, start);
  expect(fast.targets.map(({ x }) => x)).not.toEqual(paused);
});

it("stops a moving base before it overlaps crew and freezes lowered targets", () => {
  const session = createPractice(dummies, cover);
  const crew = { x: -0.8, y: dummy.y };
  for (let n = 0; n < 20; n++) {
    session.advanceTargets(0.1, 2, crew);
    expect(session.targets[1].x - crew.x).toBeGreaterThanOrEqual(
      dummy.width / 2 + 0.3,
    );
  }
  for (let n = 0; n < 5; n++) session.fire("rifle", n * 500, start, north);
  expect(session.hp[1]).toBe(0);
  const { x } = session.targets[1];
  session.advanceTargets(0.1, 2, start);
  expect(session.targets[1].x).toBe(x);
});
