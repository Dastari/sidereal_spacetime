import { expect, it } from "vitest";
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import {
  STATION_NAME,
  stationPlanErrors,
} from "@sidereal/content/station-plan";
import { hostedStation, nameHomeStations } from "./station-structure";
import { stationRoofs } from "./station-hull";
import { stationRoofPrints, stationWallPrints } from "./station-wall-signs";

const row = (stationId: string, name: string) => ({
    stationId,
    name,
    planId: HOME_PAD_PLAN.id,
    planRevision: HOME_PAD_PLAN.revision,
  }),
  compiled = (stationId: string) => {
    const station = hostedStation(row(stationId, ""));
    if (!station) throw Error("The landing pad of a home has no walls");
    return station;
  };

it("says the name that the owner gave on the roof, at the doors and in the hangar", () => {
  expect(stationPlanErrors(HOME_PAD_PLAN)).toEqual([]);
  nameHomeStations([row("pad-a", "Copper Yard · Hangar")]);
  const a = compiled("pad-a"),
    b = compiled("pad-b");
  expect(stationRoofPrints(a.plan).map(({ text }) => text)).toEqual([
    "COPPER YARD",
    "P1",
  ]);
  expect(a.plan.fixtures.filter((f) => f.text === "Copper Yard")).toHaveLength(
    2,
  );
  expect(
    stationWallPrints(a.plan, a.furnish).some(
      ({ room, name }) => room === "own-hangar-P1" && name === "Copper Yard",
    ),
  ).toBe(true);
  // Somebody else's pad does not take it over, and none shows the empty place for a name.
  for (const { plan } of [a, b])
    expect(JSON.stringify(plan)).not.toContain(STATION_NAME);
  expect(JSON.stringify(b.plan)).not.toContain("Copper Yard");
  nameHomeStations([row("pad-a", "Two Rivers · Hangar")]);
  expect(compiled("pad-a").plan.name).toBe("Two Rivers");
});

it("prints every name that a ship may have, on the roof and clear of the pad's number", () => {
  const [x0, y0, x1, y1] = HOME_PAD_PLAN.rooms.find(
    ({ id }) => id === "pad-bay-P1",
  )!.rect;
  for (const name of [
    "A",
    "Home",
    "Copper Yard",
    "Wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww",
    "The Wandering Lighthouse of Old Saint Bartholome",
  ]) {
    const prints = stationRoofPrints({ ...HOME_PAD_PLAN, name });
    expect(
      prints
        .filter(({ kind }) => kind === "name")
        .map(({ text }) => text)
        .join(" "),
    ).toBe(name.toUpperCase());
    const rows = prints
      .map(({ at: [x, y], width, depth }) => {
        expect(x - width / 2).toBeGreaterThan(x0 + 1);
        expect(x + width / 2).toBeLessThan(x1 - 1);
        return [y - depth / 2, y + depth / 2] as const;
      })
      .sort(([a], [b]) => a - b);
    expect(rows[0]![0]).toBeGreaterThan(y0 + 1);
    expect(rows.at(-1)![1]).toBeLessThan(y1 - 1);
    rows.slice(1).forEach(([low], i) => {
      expect(low).toBeGreaterThan(rows[i]![1]);
    });
  }
});

it("has no roof of its own over the threshold inside the core", () => {
  expect(stationRoofs(HOME_PAD_PLAN).map(({ id }) => id)).not.toContain(
    "core-door",
  );
});
