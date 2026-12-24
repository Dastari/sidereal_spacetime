import { expect, it } from "vitest";
import {
  CATHEDRAL_PLAN,
  CRESCENT_PLAN,
  MULE_PLAN,
  SHARD_PLAN,
} from "@sidereal/content/prefabs";
import {
  prefabWakePoint,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { every } from "@sidereal/content/test-every";
import { blockedDoors, walkPlan } from "./ship-plan-walk";

type Place = [string, [number, number] | null];
const catalog = defaultPrefabComponentCatalog();

/** A tour through each of the Aurelian, Frontier and Vitreous ships: it starts where people wake and calls at every place of work. */
const TOURS: [ShipPrefabDocumentV1, Place[]][] = [
  [
    CRESCENT_PLAN,
    [
      ["bunk", null],
      ["envoy's desk", [21, 3.5]],
      ["helm", [23.4, 0]],
      ["command seat", [23, 2]],
      ["galley", [20.6, -3.4]],
      ["suits", [17.8, -2.6]],
      ["airlock", [15.4, -3]],
      ["tree", [12.2, -5.8]],
      ["garden under the glass", [8.2, -6.6]],
      ["sick bed", [7.6, -3.4]],
      ["fuel", [1, -2.5]],
      ["reactor", [5.5, 0]],
      ["life support", [2.6, 3.4]],
      ["round table", [10.25, 2.25]],
      ["glass of the reception", [9, 7]],
      ["washroom", [15.2, 2.4]],
    ],
  ],
  [
    CATHEDRAL_PLAN,
    [
      ["bunk", null],
      ["washroom", [12, 5]],
      ["ward", [9.4, 4]],
      ["engineer's place", [6, 6.2]],
      ["reactor", [7, 0]],
      ["fuel", [5.8, -6.4]],
      ["forge", [10, -6.4]],
      ["reliquary", [15, -5]],
      ["reception", [22, -4.6]],
      ["entry", [29, -3.4]],
      ["suits", [30.6, -6.4]],
      ["airlock", [28, -6.6]],
      ["sick bed", [34, -4]],
      ["fire control", [38.4, -3]],
      ["helm", [39.4, 0]],
      ["command seat", [38.4, 3]],
      ["envoy", [34.4, 4]],
      ["refectory", [29, 3]],
      ["choir", [22, 7.4]],
      ["crossing", [22, 0]],
      ["garden hall", [15, 1.4]],
    ],
  ],
  [
    MULE_PLAN,
    [
      ["bunk", null],
      ["helm", [25.4, 0]],
      ["airlock", [21.6, -3]],
      ["suits", [18.4, -2.4]],
      ["workbench", [15, -3.6]],
      ["ore bay", [9, -4]],
      ["fuel", [2.6, -3.2]],
      ["reactor", [4.6, -0.6]],
      ["life support", [1.6, 3.2]],
      ["engineer's place", [3.7, 3.4]],
      ["cargo bay", [9, 4]],
      ["kitchen", [16.8, 3.6]],
      ["washroom", [18.5, 2.5]],
    ],
  ],
  [
    SHARD_PLAN,
    [
      ["bunk", null],
      ["washroom", [10, 4]],
      ["table", [12, 4.6]],
      ["guests' place at the bow", [17.4, 0]],
      ["helm", [21.4, 0]],
      ["airlock", [13.6, -4]],
      ["sick bed", [10.6, -4]],
      ["plants", [6.4, -4.4]],
      ["fuel", [4.5, -3.4]],
      ["reactor", [4.6, 0]],
      ["life support", [3.6, 4.4]],
      ["choir", [7.4, 0]],
      ["crystal", [12.4, 0]],
    ],
  ],
];
it("wakes people beside a bunk on every ship", () =>
  every(TOURS, (ship) => {
    expect(ship.wakeBeside, ship.id).toMatch(/^bunk/);
    expect(prefabWakePoint(ship, catalog), ship.id).toBeTruthy();
  }));

it("lets people through every inner door", () =>
  every(TOURS, (ship) => {
    expect(blockedDoors(ship), ship.id).toEqual([]);
  }));

it("leads from place to place on every ship", () =>
  every(
    TOURS.flatMap(([ship, tour]) => {
      const wake = prefabWakePoint(ship, catalog)!;
      return tour
        .slice(1)
        .map(
          ([name, at], i) =>
            [
              ship.id,
              `${tour[i][0]} to ${name}`,
              ship,
              tour[i][1] ?? wake,
              at!,
            ] as const,
        );
    }),
    (_id, _name, ship, from, to) => {
      expect(walkPlan(ship, from, to)).toBeGreaterThan(0);
    },
  ));
