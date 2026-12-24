import { describe, expect, it } from "vitest";
import {
  BASTION_PLAN,
  CREST_PLAN,
  KESTREL_PLAN,
  PETREL_PLAN,
  prefabById,
} from "@sidereal/content/prefabs";
import {
  prefabStats,
  prefabWakePoint,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { every } from "@sidereal/content/test-every";
import { prefabHandling } from "./prefab-handling";
import { blockedDoors, walkPlan } from "./ship-plan-walk";

type Place = [string, [number, number] | null];
const catalog = defaultPrefabComponentCatalog();

/** A tour through each of the Federation ships: it starts where people wake and calls at every place of work. */
const TOURS: [ShipPrefabDocumentV1, Place[]][] = [
  [
    PETREL_PLAN,
    [
      ["bunk", null],
      ["washroom", [9, 3.4]],
      ["galley", [11, 4.6]],
      ["table", [14.8, 1.9]],
      ["helm", [14.9, 0]],
      ["sensors", [13.9, -3]],
      ["airlock", [10.6, -3.6]],
      ["lab", [7.4, -4.4]],
      ["fuel", [1, -1.5]],
      ["reactor", [3.5, 0]],
    ],
  ],
  [
    CREST_PLAN,
    [
      ["bunk", null],
      ["washroom", [10, 2.4]],
      ["mess", [16.5, 2.5]],
      ["captain's desk", [18.4, 2.6]],
      ["command seat", [21, 2]],
      ["helm", [23.4, 0]],
      ["sensors", [21.9, -2]],
      ["airlock", [18, -3]],
      ["hold", [14, -3]],
      ["workbench", [11, -3.4]],
      ["sick bed", [6.4, -2.6]],
      ["reactor", [4.5, 0]],
      ["engineer's place", [3.7, 3.4]],
    ],
  ],
  [
    KESTREL_PLAN,
    [
      ["bunk", null],
      ["washroom", [12, 3.4]],
      ["kitchen", [16, 4.6]],
      ["mess", [19, 2.5]],
      ["holding cell", [21.4, 2.6]],
      ["captain", [24.5, 2.2]],
      ["map table", [28.9, 1.4]],
      ["command seat", [30, 0]],
      ["helm", [32.9, 0]],
      ["fire control", [31.9, -2]],
      ["sensors", [25.5, -2.2]],
      ["sick bed", [22, -3]],
      ["boarding lock", [18, -3.4]],
      ["armory", [14.6, -3.6]],
      ["stores", [9, -3]],
      ["fuel", [4.4, -2.5]],
      ["reactor", [5.5, 0]],
    ],
  ],
  [
    BASTION_PLAN,
    [
      ["bunk", null],
      ["washroom", [13.8, 6.5]],
      ["other bunks", [17, 7]],
      ["lounge", [22.2, 5]],
      ["captain", [27.4, 5.4]],
      ["map table", [32, 1.5]],
      ["command seat", [33.2, 1]],
      ["sensors", [34.4, 3]],
      ["helm", [36.4, 0]],
      ["fire control", [34.4, -3]],
      ["sick bed", [27, -5.2]],
      ["airlock", [22.8, -7]],
      ["armory", [19, -7]],
      ["workbench", [15.4, -8]],
      ["hold", [11, -7]],
      ["starboard way", [19, -3]],
      ["long table", [27.3, 0]],
      ["port way", [19, 3]],
      ["shield", [16, 1.5]],
      ["magazines", [10.7, -0.6]],
      ["reactor", [7, 0]],
      ["engineer's place", [7.2, 5.4]],
    ],
  ],
];
it("wakes people beside a bunk on every federation ship", () =>
  every(
    TOURS.map(([ship]) => [ship.id, ship] as const),
    (_id, ship) => {
      expect(ship.wakeBeside).toMatch(/^bunk/);
      expect(prefabWakePoint(ship, catalog)).toBeTruthy();
    },
  ));

it("lets people through every inner door on every federation ship", () =>
  every(
    TOURS.map(([ship]) => [ship.id, ship] as const),
    (_id, ship) => {
      expect(blockedDoors(ship)).toEqual([]);
    },
  ));

it("leads from place to place on every federation ship", () =>
  every(
    TOURS.flatMap(([ship, tour]) => {
      const wake = prefabWakePoint(ship, catalog)!;
      return tour
        .slice(1)
        .map(
          ([name, at], i) =>
            [
              `${ship.id}: ${tour[i][0]} -> ${name}`,
              ship,
              tour[i][1] ?? wake,
              at!,
            ] as const,
        );
    }),
    (_label, ship, from, to) => {
      expect(walkPlan(ship, from, to)).toBeGreaterThan(0);
    },
  ));

it("the Bastion speeds up, stops and turns like the ship it replaces", () => {
  const today = prefabById("fed.l.bastion")!;
  const now = prefabHandling(today, catalog);
  const plan = prefabHandling(BASTION_PLAN, catalog);
  expect(prefabStats(BASTION_PLAN, catalog).accelerationMs2).toBeGreaterThan(3);
  expect(plan.zeroToCruiseS).toBeLessThanOrEqual(now.zeroToCruiseS);
  expect(plan.stopS).toBeLessThanOrEqual(now.stopS);
  expect(plan.turn90S).toBeLessThanOrEqual(now.turn90S * 1.05);
});
