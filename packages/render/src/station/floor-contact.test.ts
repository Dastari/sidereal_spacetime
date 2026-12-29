import { expect, it } from "vitest";
import { wearMap } from "@sidereal/content/surface-wear";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { markFloor, stationSurface, wetFloor } from "./floor-contact";

it("uses the rotated floor, deck and kit strips, including glass in a grate run", () => {
  const floor = [
    [20, 4],
    [20, 14],
    [10, 14],
    [10, 4],
  ] as const;
  const mark = markFloor(floor);
  mark("grating", 1, 2, 0, 3);
  mark("glass", 4, 2, 0, 1);
  mark("casting", 6, 7, Math.PI, 3, 2);
  const station = {
    roomAt: (deck: number) =>
      deck === 2
        ? { drawnFloors: [floor] }
        : { drawnFloors: [], mood: { wall: "rock", floor: "grate" } },
  } as unknown as CompiledStation;
  expect(stationSurface(station, 2, 17.5, 7)).toBe("grating");
  expect(stationSurface(station, 2, 17.5, 8.5)).toBe("glass");
  expect(stationSurface(station, 2, 14, 8.5)).toBe("casting");
  expect(stationSurface(station, 2, 17, 7)).toBe("deckplate");
  expect(stationSurface(station, 1, 17, 7, true)).toBe("stone");
  expect(stationSurface(station, 1, 17, 7)).toBe("grating");
});
it("reads the painted water at the foot in mesh coordinates", () => {
  const map = wearMap(
    {
      look: { dirt: 1 },
      areas: [
        {
          look: { wet: 1 },
          shape: {
            way: [
              [2, -8],
              [5, -8],
            ],
            wideM: 2,
          },
        },
      ],
    },
    [0, -12, 12, 0],
  );
  expect(wetFloor(map, 3, 8)).toBe(true);
  expect(wetFloor(map, 3, 5)).toBe(false);
  expect(wetFloor(undefined, 3, 8)).toBe(false);
});
