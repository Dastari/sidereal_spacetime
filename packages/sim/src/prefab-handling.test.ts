import { describe, expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import {
  PREFAB_SHIPS,
  prefabById,
  SHIP_PLANS,
} from "@sidereal/content/prefabs";
import {
  installedPropulsion,
  prefabStats,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabHandling } from "./prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";

/**
 * Owner, 2026-09-29: "Ships engines/reactors need to power the ships so they feel snappy to move
 * around (at least as the basic starter ship sizes etc)". Proposed handling envelope (not
 * owner-approved), measured through the real pilot guidance and allocator at 60 Hz:
 *
 * | S class (starters)              | target          |
 * |---------------------------------|-----------------|
 * | 0 -> 28.5 m/s (95 % of cruise)  | <= 5 s          |
 * | stop from 30 m/s, keys released | <= 9 s          |
 * | 90 degree turn from rest        | <= 2.5 s        |
 * | peak yaw rate                   | >= 55 deg/s     |
 * | yaw rate while at cruise        | >= 45 deg/s     |
 *
 * M and L hulls stay heavier: every one is slower than every S hull on each measure.
 *
 * FLIGHT-IFCS (2026-09-29): the turn numbers are earned by torque. Facing and speed are separate
 * pilot intents and every heading change comes from the allocated actuator wrench, so a ship only
 * meets the yaw targets when its RCS placement gives it the torque (`prefab-ifcs.test.ts`).
 */
const catalog = defaultPrefabComponentCatalog();
const deg = (r: number) => (r * 180) / Math.PI;
const handling = new Map(
  [...PREFAB_SHIPS, ...SHIP_PLANS].map(
    (p) => [p.id, prefabHandling(p, catalog)] as const,
  ),
);
const small = PREFAB_SHIPS.filter((p) => p.sizeClass === "S");
const large = PREFAB_SHIPS.filter((p) => p.sizeClass !== "S");

describe("prefab handling envelope (catalog revision 4, proposed)", () => {
  for (const p of [
    ...small,
    ...SHIP_PLANS.filter((p) => /^X?S$/.test(p.sizeClass)),
  ])
    it(`${p.id} (${p.sizeClass}) accelerates, turns and stops snappily with budgets closing`, () => {
      const h = handling.get(p.id)!;
      expect(h.zeroToCruiseS).toBeLessThanOrEqual(5);
      expect(h.stopS).toBeLessThanOrEqual(9);
      expect(h.turn90S).toBeLessThanOrEqual(2.5);
      expect(deg(h.yawRateRadS)).toBeGreaterThanOrEqual(55);
      expect(deg(h.cruiseTurnRadS)).toBeGreaterThanOrEqual(45);
      // The profile caps must not clip what the drives provide.
      expect(h.envelope.forward).toBeLessThanOrEqual(
        PREFAB_FLIGHT_PROFILE.maxAcceleration,
      );
      const stats = prefabStats(p, catalog);
      expect(stats.powerBalanceW).toBeGreaterThanOrEqual(0);
      expect(stats.heatBalanceW).toBeLessThanOrEqual(0);
    });

  it("Wren, the starter, meets the envelope with margin", () => {
    const h = handling.get("fed.s.wren-plan")!;
    expect(h.envelope.forward).toBeGreaterThanOrEqual(6);
    expect(h.envelope.reverse).toBeGreaterThanOrEqual(4);
    expect(h.zeroToCruiseS).toBeLessThanOrEqual(4.5);
    expect(h.stopS).toBeLessThanOrEqual(7.5);
    expect(h.stopDistanceM).toBeLessThanOrEqual(120);
    expect(h.turn90S).toBeLessThanOrEqual(2.2);
  });

  it("M and L hulls stay heavier than every S hull", () => {
    const worstSmall = {
      zero: Math.max(...small.map((p) => handling.get(p.id)!.zeroToCruiseS)),
      stop: Math.max(...small.map((p) => handling.get(p.id)!.stopS)),
      turn: Math.max(...small.map((p) => handling.get(p.id)!.turn90S)),
      fwd: Math.min(...small.map((p) => handling.get(p.id)!.envelope.forward)),
    };
    for (const p of large) {
      const h = handling.get(p.id)!;
      expect(h.zeroToCruiseS, p.id).toBeGreaterThan(worstSmall.zero);
      expect(h.stopS, p.id).toBeGreaterThan(worstSmall.stop);
      expect(h.turn90S, p.id).toBeGreaterThan(worstSmall.turn);
      expect(h.envelope.forward, p.id).toBeLessThan(worstSmall.fwd);
    }
  });
});

it("preserves the installed drive and RCS ratings of saved Bastion r4 hulls", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.l.bastion")!;
  const rating = installedPropulsion({ ...doc, revision: 4 })!;
  expect(rating.revision).toBe("bastion-propulsion-v2");
  expect(rating.scale("ion-drive.xl")).toBe(1.5);
  expect(rating.scale("ion-drive.xl", true)).toBe(8);
  expect(rating.scale("rcs.sm")).toBe(6);
});

it("Bastion hauls its full dry mass and has counter-thrust on both yaw axes", () => {
  const h = handling.get("fed.l.bastion")!;
  expect(h.massKg).toBe(139695);
  expect(h.zeroToCruiseS).toBeLessThan(6.5);
  expect(h.stopS).toBeLessThan(12);
  expect(h.stopDistanceM).toBeLessThan(180);
  expect(h.turn90S).toBeLessThan(2.5);
  expect(h.envelope.left).toBeGreaterThan(4);
  expect(h.envelope.right).toBeGreaterThan(4);
  expect(h.envelope.forward).toBeCloseTo(4.624, 2);
  expect(h.envelope.angularPositive).toBeGreaterThan(0.6);
  expect(h.envelope.angularNegative).toBeGreaterThan(0.6);
});

it("the new ships speed up, stop and turn like those before them", () =>
  every(
    [
      ["au.s.lumen-plan", "au.s.lumen"],
      ["fed.s.petrel-plan", "fed.s.petrel-fleet"],
      ["fed.s.wren-plan", "fed.s.wren"],
      ["cw.s.patrol-plan", "cw.s.patrol"],
      ["rj.s.jackal-plan", "rj.s.jackal"],
      ["fed.m.wayfarer-plan", "fed.m.wayfarer"],
      ["rj.m.marauder-plan", "rj.m.marauder"],
      ["fed.m.crest-plan", "fed.m.crest"],
      ["cw.m.cutter-plan", "cw.m.cutter"],
      ["fed.m.heron-plan", "fed.m.heron-fleet"],
      ["au.m.crescent-plan", "au.m.crescent"],
      ["ind.m.mule-plan", "ind.m.mule"],
      ["cry.m.shard-plan", "cry.m.shard"],
      ["fed.l.kestrel-plan", "fed.l.kestrel-fleet"],
      ["fed.l.albatross-plan", "fed.l.albatross-fleet"],
      ["fed.l.bastion-plan", "fed.l.bastion"],
      ["rj.l.maw-plan", "rj.l.maw"],
      ["au.l.cathedral-plan", "au.l.cathedral"],
    ],
    (planId, todayId) => {
      const [plan, today] = [planId, todayId].map((id) => {
        const ship = prefabById(id)!;
        return handling.get(id) ?? prefabHandling(ship, catalog);
      });
      expect(plan.zeroToCruiseS).toBeLessThanOrEqual(
        today.zeroToCruiseS * 1.02,
      );
      expect(plan.stopS).toBeLessThanOrEqual(today.stopS * 1.02);
      expect(plan.turn90S).toBeLessThanOrEqual(today.turn90S * 1.05);
    },
  ));
