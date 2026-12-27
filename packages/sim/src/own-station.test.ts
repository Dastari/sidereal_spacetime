import { expect, it } from "vitest";
import { STATION_CORE_PLAN, STATION_PLANS } from "@sidereal/content/prefabs";
import { OWN_STATION } from "@sidereal/content/own-station";
import { prefabStats, validateShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { roundStationPlace, stationPlaceProblem } from "./own-station";
import {
  compilePrefabShipSystems,
  shipSystemsAvailability,
} from "./prefab-ship-systems";
import { shipBuildProblems } from "./ship-build-check";
import { blockedDoors, piecesOutOfReach } from "./ship-plan-walk";

const catalog = defaultPrefabComponentCatalog();

it("a station that one can own is whole, every door and thing can be reached, and nothing pushes it", () => {
  expect(STATION_PLANS.map(({ id }) => id)).toContain(OWN_STATION.prefabId);
  for (const plan of [STATION_CORE_PLAN, ...STATION_PLANS]) {
    expect(plan.station).toBe(true);
    expect(validateShipPrefab(plan, catalog)).toEqual([]);
    expect(shipBuildProblems(plan, catalog)).toEqual([]);
    expect(blockedDoors(plan)).toEqual([]);
    expect(piecesOutOfReach(plan)).toEqual([]);
    // It lives on the sun: there is power for all of it, and nothing waits for fuel it has no tank for.
    const systems = compilePrefabShipSystems(plan, "ship-components-v1@4"),
      hungry = Object.entries(shipSystemsAvailability(systems)).filter(
        ([, part]) => part.fuel < 1 || part.power < 1,
      );
    expect(hungry).toEqual([]);
    // A ship docks on two sides, and freight has a door of its own.
    const locks = plan.mounts.filter(({ component }) =>
      /^(airlock\.exterior|cargo-door)/.test(component),
    );
    expect(locks.length).toBeGreaterThanOrEqual(
      plan === STATION_CORE_PLAN ? 1 : 3,
    );
  }
  const [plan] = STATION_PLANS;
  const engine = { ...plan!.mounts[0]!, id: "x", component: "ion-drive.md" };
  expect(
    validateShipPrefab(
      { ...plan!, mounts: [...plan!.mounts, engine] },
      catalog,
    ).some(({ code }) => code === "station.engine"),
  ).toBe(true);
});

it("stands only in free space within range of the pilot", () => {
  const yard = { x: 5_000, y: 5_000 },
    blocks = [
      { name: "Keystone", ...yard, radiusM: 1_300 },
      { name: "a jump gate", x: 9_000, y: 5_000, radiusM: 1_400 },
    ],
    why = (x: number, y: number) => stationPlaceProblem({ x, y }, yard, blocks);
  expect(why(6_000, 5_000)).toBe("Too close to Keystone");
  expect(why(7_900, 5_500)).toBe("Too close to a jump gate");
  expect(why(5_000, 5_000 + OWN_STATION.farM + 1)).toMatch(/Too far/);
  expect(why(Number.NaN, 0)).toBeTruthy();
  expect(why(5_000, 8_000)).toBeUndefined();
  expect(roundStationPlace({ x: -12, y: 5_031 })).toEqual({ x: 0, y: 5_050 });
});

it("cools a fresh station core, and nothing that has no pump", () => {
  const stats = prefabStats(STATION_CORE_PLAN, catalog),
    dry = prefabStats(
      {
        ...STATION_CORE_PLAN,
        mounts: STATION_CORE_PLAN.mounts.filter(
          (m) => catalog.get(m.component)?.id !== "coolant-pump.sm",
        ),
      },
      catalog,
    );
  expect(stats.heatUsableW).toBeGreaterThan(stats.heatGenerationW);
  expect(dry.heatUsableW).toBe(0);
  expect(dry.heatDissipationW).toBeGreaterThan(0);
});
