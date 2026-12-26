import { placeTheme } from "@sidereal/content/world-screens";
import { expect, test } from "vitest";
import { stationPageScreens } from "./page-screens";
import { stationStructure } from "./station-structure";

test("a board on a wall hangs beside the doors and never in one", () => {
  const station = stationStructure("keystone", 1)!,
    boards = stationPageScreens(station).filter((p) => p.mount === "wall");
  expect(boards.length).toBeGreaterThan(0);
  for (const { id, room, at, widthM } of boards)
    for (const door of station.plan.doors) {
      if (door.a !== room && door.b !== room) continue;
      const free = (widthM + door.width) / 2,
        [along, across] =
          door.axis === "x"
            ? [at[0] - door.at[0], at[1] - door.at[1]]
            : [at[1] - door.at[1], at[0] - door.at[0]];
      expect(
        Math.abs(along) >= free || Math.abs(across) > 1,
        `${id} in the door ${door.id}`,
      ).toBe(true);
    }
});

test("a room may look different from its station, and whoever runs it comes before the station", () => {
  const pirates = { screenTheme: "riftjack" } as const;
  expect(placeTheme(pirates, { district: "works" })).toBe("riftjack");
  expect(placeTheme(pirates, { factionId: "security" })).toBe("security");
  expect(placeTheme(pirates, { district: "medical" })).toBe("medical");
  expect(placeTheme(pirates, { screenTheme: "market" })).toBe("market");
  expect(placeTheme(undefined, undefined)).toBe("plain");
});

test("every panel on the walls of both stations has a page and looks into its room", () => {
  for (const id of ["keystone", "tumbe"]) {
    const station = stationStructure(id, 1)!,
      panels = stationPageScreens(station).filter((p) => p.mount === "panel");
    expect(panels.length).toBeGreaterThan(3);
    for (const { id, deck, room, at, facingDeg } of panels) {
      const turn = (facingDeg * Math.PI) / 180,
        before = station.roomAt(
          deck,
          at[0] + Math.sin(turn) * 0.8,
          at[1] + Math.cos(turn) * 0.8,
        );
      expect(before?.id, id).toBe(room);
    }
  }
});
