import { expect, it } from "vitest";
import { LANTERN_PLAN, LONG_WATCH_PLAN } from "@sidereal/content/prefabs";
import {
  prefabWakePoint,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { every } from "@sidereal/content/test-every";
import { blockedDoors, walkPlan } from "./ship-plan-walk";

type Place = [string, [number, number] | null];
const catalog = defaultPrefabComponentCatalog();

/** A tour through each of the ships of the Common Watch: it starts where people wake and calls at every place of work. */
const TOURS: [ShipPrefabDocumentV1, Place[]][] = [
  [
    LANTERN_PLAN,
    [
      ["bunk", null],
      ["table", [7, 0.8]],
      ["washroom", [9, 2.5]],
      ["helm", [11.2, 0]],
      ["airlock", [8.4, -2.6]],
      ["cell", [6.25, -2.5]],
      ["fuel", [2.6, -2.3]],
      ["reactor", [3.4, 2.4]],
      ["kitchen", [6.7, 0.35]],
    ],
  ],
  [
    LONG_WATCH_PLAN,
    [
      ["bunk", null],
      ["washroom", [10, 2.4]],
      ["briefing table", [16.5, 2.5]],
      ["armory", [18.6, 3]],
      ["command seat", [21, 2]],
      ["helm", [23.4, 0]],
      ["sensors", [21.9, -2]],
      ["airlock", [18, -3]],
      ["custody desk", [15.5, -2.25]],
      ["second cell", [11.25, -2.5]],
      ["first cell", [8.75, -2.5]],
      ["sick bed", [6.4, -2.6]],
      ["reactor", [4.5, 0]],
      ["engineer's place", [3.7, 3.4]],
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
