import { expect, it } from "vitest";
import { stationStructure } from "./station-structure";
import { wallPrintsOf } from "./station-wall-signs";

it("prints no room name behind a wall chart", () => {
  const { plan, furnish } = stationStructure("keystone", 1)!;
  const behind = wallPrintsOf(plan, furnish)
    .filter((p) => !p.bare)
    .flatMap((p) => {
      const along = p.facing % 2 ? 1 : 0;
      return furnish!.rooms[p.room]!.filter(
        ([piece, ...at]) =>
          piece === "chart.orbit" &&
          Math.abs((at[1 - along] as number) - p.at[1 - along]!) < 1 &&
          Math.abs((at[along] as number) - p.at[along]!) < p.width / 2 + 2,
      ).map(() => p.id);
    });
  expect(behind).toEqual([]);
});
