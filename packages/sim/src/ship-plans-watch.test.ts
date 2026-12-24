import { describe, expect, it } from "vitest";
import { LANTERN_PLAN, LONG_WATCH_PLAN } from "@sidereal/content/prefabs";
import {
  prefabWakePoint,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { blockedDoors, walkPlan } from "./ship-plan-walk";

type Place = [string, [number, number] | null];
const catalog = defaultPrefabComponentCatalog();

/** A tour through each of the ships of the Common Watch: it starts where people wake and calls at every place of work. */
const TOURS: [ShipPrefabDocumentV1, Place[]][] = [
  [
    LANTERN_PLAN,
    [
      ["bunk", null],
      ["table", [7, 1.2]],
      ["washroom", [9, 3]],
      ["helm", [11.2, 0]],
      ["airlock", [8.4, -2.6]],
      ["cell", [5.6, -2.4]],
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
      ["briefing table", [15.5, 2.6]],
      ["armory", [18.6, 3]],
      ["command seat", [21, 2]],
      ["helm", [23.4, 0]],
      ["sensors", [21.9, -2]],
      ["airlock", [18, -3]],
      ["custody desk", [14.8, -2.2]],
      ["second cell", [11, -2.4]],
      ["first cell", [9, -2.4]],
      ["sick bed", [6.4, -2.6]],
      ["reactor", [4.5, 0]],
      ["engineer's place", [3.7, 3.4]],
    ],
  ],
];
describe.each(TOURS.map(([ship, tour]) => [ship.id, ship, tour] as const))(
  "aboard %s",
  (_, ship, tour) => {
    const wake = prefabWakePoint(ship, catalog)!;
    it("you wake beside a bunk", () => {
      expect(ship.wakeBeside).toMatch(/^bunk/);
      expect(wake).toBeTruthy();
    });
    it("every inner door lets you through", () => {
      expect(blockedDoors(ship)).toEqual([]);
    });
    const legs = tour
      .slice(1)
      .map(
        ([name, at], i) => [tour[i][0], name, tour[i][1] ?? wake, at!] as const,
      );
    it.each(legs)(
      "you can walk from the %s to the %s",
      (_from, _to, from, to) => {
        expect(walkPlan(ship, from, to)).toBeGreaterThan(0);
      },
    );
  },
);
