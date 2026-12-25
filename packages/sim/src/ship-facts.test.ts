import { expect, it } from "vitest";
import { HULL_PLAN_SHIPS, type HullPlanId } from "@sidereal/content/hull-plans";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SHIP_STARTS } from "@sidereal/content/ship-starts";
import { YARD_SHIPS } from "@sidereal/content/yard-ships";
import { shipFactsAndLine } from "./ship-facts";

it("the hull plans promise what the ships of their size have", () => {
  const catalog = defaultPrefabComponentCatalog(),
    all = [...new Set([...YARD_SHIPS, ...SHIP_STARTS])]
      .map((id) => prefabById(id)!)
      .filter(
        ({ faction }) => faction !== prefabById("rj.s.jackal-plan")!.faction,
      )
      .map((doc) => shipFactsAndLine(doc, catalog));
  const rank = ["nothing", "smelter", "line"] as const;
  for (const size of ["XS", "S", "M", "L", "XL"] satisfies HullPlanId[]) {
    const ships = all.filter((s) => s.size === size),
      span = (key: "beds" | "cargoM2" | "guns") => [
        Math.min(...ships.map((s) => s[key])),
        Math.max(...ships.map((s) => s[key])),
      ];
    expect(HULL_PLAN_SHIPS[size], size).toEqual(
      ships.length
        ? {
            ...{ beds: span("beds"), cargoM2: span("cargoM2") },
            ...{ guns: span("guns") },
            cruiseMs: Math.max(...ships.map((s) => s.cruiseMs)),
            line: rank[Math.max(...ships.map((s) => rank.indexOf(s.line!)))],
          }
        : undefined,
    );
  }
});
