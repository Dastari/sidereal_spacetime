import { describe, expect, it } from "vitest";
import {
  beyondFrame,
  plateMetres,
  STATION_JOINT,
  stationWallParts,
} from "./station-walls";

const { postM, frameM } = STATION_JOINT,
  right = Math.PI / 2,
  wall = (from: number, length: number, glass = false) => ({
    ...{ from: [from, 0] as const, length, glass },
  }),
  side = (
    walls: ReturnType<typeof wall>[],
    openings: { at: number; width: number; framed?: boolean }[] = [],
  ) => ({
    ...{ normal: [0, 1] as const, turn: 0, walls },
    openings: openings.map(({ at, width, framed = true }) => ({
      ...{ at: [at, 0] as const, width, framed },
    })),
  }),
  corners = (...at: number[]) =>
    at.map((x) => ({ at: [x, 0] as const, angle: right })),
  spans = (...of: Parameters<typeof stationWallParts>) =>
    stationWallParts(...of).map(({ from, length }) =>
      [from[0], from[0] + length].map((v) => Math.round(v * 1000) / 1000),
    );

describe("walls of a station room", () => {
  it("stop at the posts in the corners", () => {
    expect(spans(side([wall(0, 10)]), corners(0, 10))).toEqual([
      [postM, 10 - postM],
    ]);
  });
  it("stop at the frame of a door, and right at a window", () => {
    const walls = [wall(0, 4), wall(6, 4)];
    expect(spans(side(walls, [{ at: 5, width: 2 }]), [])).toEqual([
      [0, 4 - frameM],
      [6 + frameM, 10],
    ]);
    expect(
      spans(side(walls, [{ at: 5, width: 2, framed: false }]), []),
    ).toEqual([
      [0, 4],
      [6, 10],
    ]);
  });
  it("leave out what lies between a post and a frame", () => {
    expect(
      spans(side([wall(0, 0.5)], [{ at: 1.5, width: 2 }]), corners(0)),
    ).toEqual([]);
  });
  it("give a short rest of a wall to the wall beside it", () => {
    const [only, ...more] = stationWallParts(
      side([wall(0, 1), wall(1, 9)]),
      corners(0, 10),
    );
    expect(more).toEqual([]);
    expect(only).toMatchObject({ wall: 1, metres: 10 });
    expect(only!.length).toBeCloseTo(10 - 2 * postM);
    // Glass is another wall.
    expect(
      stationWallParts(side([wall(0, 1, true), wall(1, 9)]), []),
    ).toHaveLength(2);
  });
  it("end behind the front of a frame that stands in the corner", () => {
    expect(
      spans(side([wall(0, 5)]), [{ at: [0, 0], angle: right, frameM: 0.48 }]),
    ).toEqual([[0.46, 5]]);
    // In a wide corner the far edge of the wall comes out sooner.
    const [near, far] = beyondFrame((120 * Math.PI) / 180, 0.48);
    expect(near).toBeLessThan(far);
  });
  it("never leave a sliver of a plate", () => {
    for (let whole = 0.5; whole <= 40; whole += 0.5)
      for (const taken of [0, postM, postM + frameM, 2 * postM]) {
        const left = whole - taken;
        if (left < 0.5) continue;
        const each = left / plateMetres(whole, left);
        expect(each).toBeGreaterThan(0.49);
        expect(each).toBeLessThan(1.5);
      }
  });
});
