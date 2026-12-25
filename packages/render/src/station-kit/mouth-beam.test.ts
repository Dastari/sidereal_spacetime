import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { compileStation } from "@sidereal/sim/station-structure";
import { stationFronts } from "../station/facades";
import type { StationSink } from "../station/geometry";
import { composeFacade } from "./facade";
import { stampFacade } from "./facade-pieces";
import type { StationKit } from "./kit-file";

it("draws the beam over the mouth of a bay apart, so that it can open with the roof (#931)", () => {
  const facade = composeFacade({
      length: 40,
      decks: [
        [
          { from: 0, to: 8, behind: "freight", room: "store" },
          { from: 8, to: 32, behind: "mouth", room: "h1" },
          { from: 32, to: 40, behind: "freight", room: "store" },
        ],
      ],
      ends: ["free", "free"],
    }),
    drawn = (
      layer: "solid" | "beam",
      room?: (id: string | undefined) => boolean,
    ) => {
      const out: [id: string, at: number][] = [];
      stampFacade(
        {
          stamp: (_: StationSink, id: string, at: number) => out.push([id, at]),
          has: () => false,
        } as unknown as StationKit,
        {} as StationSink,
        facade,
        layer,
        { room },
      );
      return out;
    },
    beams = drawn("beam", (id) => id === "h1"),
    rest = drawn("solid", (id) => id !== "h1");
  expect(beams.length).toBeGreaterThan(0);
  expect(beams.every(([id]) => id.startsWith("facade.mouth."))).toBe(true);
  // The front has none of them, and nothing is lost.
  expect(rest.filter(([id]) => id.startsWith("facade.mouth."))).toEqual([]);
  expect(beams.length + rest.length).toBe(facade.parts.length);
  expect(drawn("beam", (id) => id === "h2")).toEqual([]);
});

it("keeps the roof edge of the silo hall out of the floor of the hangar above it (#931)", () => {
  const station = compileStation(KEYSTONE_PLAN),
    hangar = station.rooms.get("h1")!,
    xs = hangar.polygon.map(([x]) => x),
    ys = hangar.polygon.map(([, y]) => y),
    within = (v: number, all: number[]) =>
      v > Math.min(...all) + 1 && v < Math.max(...all) - 1,
    floor = station.decks.get(hangar.deck)!.elevationM;
  const through = stationFronts(station, new Map(), new Set())
    .filter(({ elevationM }) => elevationM < floor)
    .flatMap(({ at, turn, facade }) =>
      facade.parts
        .filter(({ id }) => id.startsWith("facade.cornice."))
        .map(({ at: start, length }) => start + length / 2)
        .filter(
          (d) =>
            within(at[0] + d * Math.cos(turn), xs) &&
            within(at[1] + d * Math.sin(turn), ys),
        ),
    );
  expect(through).toEqual([]);
});
