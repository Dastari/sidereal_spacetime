import { berthOpensToSpace } from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import {
  stationDoorSigns,
  stationSigns,
} from "@sidereal/content/station-wayfinding";
import { stationStructure } from "./station-structure";
import { wallPrintsOf } from "./station-wall-signs";

it("prints nothing behind a large wall screen", () => {
  const { plan, furnish } = stationStructure("keystone", 3)!;
  const behind = wallPrintsOf(plan, furnish).flatMap((p) => {
    const along = p.facing % 2 ? 1 : 0;
    return (furnish!.rooms[p.room] ?? [])
      .filter(
        ([piece, ...at]) =>
          /^(chart\.orbit|screen\.wall\.[24])$/.test(piece) &&
          Math.abs((at[1 - along] as number) - p.at[1 - along]!) < 1 &&
          Math.abs((at[along] as number) - p.at[along]!) < p.width / 2 + 2,
      )
      .map(() => p.id);
  });
  expect(behind).toEqual([]);
});

it("prints no room name across the way to a ship or to the next wing", () => {
  const across = ["keystone", "tumbe"].flatMap((id) => {
    const { plan, furnish } = stationStructure(id, 3)!;
    const ways = [
      ...plan.berths.filter((b) => !berthOpensToSpace(b.kind)),
      ...plan.joints.flatMap((j) => [j.a, j.b]),
    ];
    return wallPrintsOf(plan, furnish).flatMap((p) =>
      ways
        .filter(
          ({ room, at }) =>
            room === p.room &&
            Math.hypot(at[0] - p.at[0], at[1] - p.at[1]) < p.width / 2 + 1.5,
        )
        .map(() => p.id),
    );
  });
  expect(across).toEqual([]);
});

it("no hanging sign covers the name over a door when north is up", () => {
  const { plan } = stationStructure("keystone", 3)!;
  const names = stationDoorSigns(plan).filter((door) => door.facing === 0);
  const over = stationSigns(plan)
    .filter((sign) => sign.across[0] === 0)
    .flatMap((sign) =>
      names
        .filter(
          (door) =>
            door.from === sign.room &&
            Math.abs(door.at[0] - sign.at[0]) <
              (sign.columns * sign.cellWidth) / 2 &&
            door.at[1] > sign.at[1] &&
            door.at[1] - sign.at[1] < 5,
        )
        .map((door) => `${sign.id} before ${door.name}`),
    );
  expect(over).toEqual([]);
});
