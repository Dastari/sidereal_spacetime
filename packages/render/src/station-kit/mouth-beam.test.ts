import { expect, it } from "vitest";
import type { StationSink } from "../station/geometry";
import { composeFacade } from "./facade";
import { stampFacade } from "./facade-pieces";
import type { StationKit } from "./kit-file";

it("draws the beam over the mouth of a bay apart, so that it can open with the roof (#931)", () => {
  const facade = composeFacade({
      length: 40,
      decks: [
        [
          { from: 0, to: 8, behind: "service", room: "store" },
          { from: 8, to: 32, behind: "mouth", room: "h1" },
          { from: 32, to: 40, behind: "service", room: "store" },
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
