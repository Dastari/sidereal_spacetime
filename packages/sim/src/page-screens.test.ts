import { canvasPixels, fitScreen } from "@sidereal/content/screen-fit";
import { SCREEN_GLASS } from "@sidereal/content/station-screen-glass";
import { placeTheme } from "@sidereal/content/world-screens";
import { expect, test } from "vitest";
import { stationPageScreens } from "./page-screens";
import { stationStructure } from "./station-structure";

test("a board on a wall hangs beside the doors and never in one", () => {
  const station = stationStructure("keystone", 3)!,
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

test("a page has the shape of its glass on every screen of the game", () => {
  const glasses = [
    ...Object.entries(SCREEN_GLASS).map(([id, glass]) => ({ id, ...glass })),
    ...["keystone", "tumbe"].flatMap((id) =>
      stationPageScreens(stationStructure(id, 1)!),
    ),
    // Shapes that no part has yet.
    { id: "door sign", widthM: 0.5, heightM: 0.16 },
    { id: "square", widthM: 0.3, heightM: 0.3 },
    { id: "pillar", widthM: 0.4, heightM: 1.7 },
  ];
  for (const glass of glasses)
    for (const use of ["room", "use"] as const) {
      const shape = glass.widthM / glass.heightM,
        canvas = canvasPixels(glass, use),
        page = fitScreen(glass, use);
      expect(
        Math.abs(canvas.width / canvas.height / shape - 1),
        `${glass.id} ${use}`,
      ).toBeLessThan(0.01);
      expect(page.width / page.height).toBeCloseTo(shape, 5);
    }
});
