import { expect, it } from "vitest";
import {
  FED_SENTINEL,
  SHIP_PLANS,
  STATION_CORE_PLAN,
  STATION_PLANS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { structureDecals } from "./marks";

it("a gun hoist displaces the words on the old wall, keeping the buttress names and free slogans", () => {
  const catalog = defaultPrefabComponentCatalog();
  const fort = buildStructure(structureOfShip(FED_SENTINEL, catalog));
  const marks = structureDecals(fort);
  expect(marks.some((d) => d.kind === "slogan")).toBe(false);
  expect(marks.filter((d) => d.kind === "name")).toHaveLength(4);
  let free = 0;
  for (const d of [...STATION_PLANS, STATION_CORE_PLAN, ...SHIP_PLANS]) {
    const built = buildStructure(structureOfShip(d, catalog));
    const words = built.names.filter((n) => n.what === "slogan");
    if (!words.length) continue;
    free += words.length;
    expect(
      structureDecals(built).filter((n) => n.kind === "slogan"),
      d.id,
    ).toHaveLength(words.length);
  }
  expect(free).toBeGreaterThan(0);
});
