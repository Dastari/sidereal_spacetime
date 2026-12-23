import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  FURNISH_TAG_PLACES,
  stationFurnishTags,
} from "./station-furnish-signs";

const tags = stationFurnishTags(plan, KEYSTONE_FURNISH);
const of = (room: string) =>
  tags.filter((t) => t.room === room).map(({ text }) => text);

it("numbers every locker of a room once", () => {
  for (const [room, rows] of Object.entries(KEYSTONE_FURNISH.rooms)) {
    const lockers = rows.filter(([piece]) => piece === "locker.row.2").length;
    const numbers = tags
      .filter((t) => t.room === room && t.at[2] === 1.44)
      .map(({ text }) => Number(text));
    expect(numbers, room).toEqual(
      Array.from({ length: lockers * 4 }, (_, i) => i + 1),
    );
  }
});

it("numbers the firing lanes on both sides of what divides them", () => {
  const lanes = tags.filter(({ room, at }) => room === "range" && at[2] > 1.6);
  expect(lanes.map(({ text }) => text)).toEqual(
    // From the first divider to the last.
    ["1", "1", "2", "2", "3", "3", "4", "4"],
  );
  // Both numbers of a lane look at each other across it.
  for (const n of ["1", "2", "3", "4"]) {
    const [a, b] = lanes.filter(({ text }) => text === n);
    expect(b!.at[1]).toBeGreaterThan(a!.at[1]);
    expect(Math.cos(a!.turn - b!.turn)).toBeCloseTo(-1);
  }
});

it("names the guard booth, the cells and the checkpoint gate", () => {
  expect(of("security")).toContain("SECURITY");
  expect(of("fcheck")).toContain("CREW CHECKPOINT");
  expect(of("vault")).toEqual(expect.arrayContaining(["CELL 1", "CELL 2"]));
});

it("puts each plate on its piece, just clear of the front", () => {
  const { pieces } = JSON.parse(
    readFileSync("scripts/art_library/station_furnish/pieces.json", "utf8"),
  ) as {
    pieces: {
      id: string;
      bounds: [number[], number[]];
      sockets?: { name: string; at: number[]; size?: number[] }[];
    }[];
  };
  for (const [id, places] of Object.entries(FURNISH_TAG_PLACES)) {
    const { bounds, sockets = [] } = pieces.find((p) => p.id === id)!;
    const marked = sockets.filter(({ name }) => name.startsWith("sign."));
    for (const { at, size, flat } of places) {
      expect(at[2] - (flat ? 0 : size[1] / 2), id).toBeGreaterThan(0);
      expect(at[2], id).toBeLessThan(bounds[1][2]! + 0.02);
      if (flat) expect(at[2], id).toBeGreaterThan(bounds[1][2]! - 0.001);
      if (marked.length)
        expect(
          marked.some(
            (s) => Math.hypot(...at.map((v, i) => v - s.at[i]!)) < 0.03,
          ),
          id,
        ).toBe(true);
    }
  }
});
