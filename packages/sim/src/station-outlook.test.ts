import { describe, expect, it } from "vitest";
import {
  NO_OUTLOOK,
  WHOLE_OUTLOOK,
  outlookShows,
  stationOutlook,
} from "./station-outlook";
import { stationStructure } from "./station-structure";

const station = stationStructure("keystone", 3)!,
  of = (rooms: string[], open: string[] = []) =>
    stationOutlook(station, new Set(rooms), new Set(open));

describe("what somebody inside a station sees of space (#797)", () => {
  it("is nothing from a room without glass or a way out", () => {
    expect(of(["belts"])).toEqual(NO_OUTLOOK);
    expect(outlookShows(station, of(["belts"]), [134, 230], 40)).toBe(false);
  });
  it("is what lies before the glass, however far behind the wall it ends", () => {
    const wharf = of(["wharf"]);
    expect(wharf.lines).toHaveLength(1);
    expect(outlookShows(station, wharf, [134, 230], 5)).toBe(true);
    expect(outlookShows(station, wharf, [134, -120], 40)).toBe(false);
  });
  it("counts the size of a ship that reaches past the window's wall", () => {
    const wharf = of(["wharf"]),
      [x, y, m] = wharf.lines[0]!,
      behind = [x * (m - 20), y * (m - 20)] as const;
    expect(outlookShows(station, wharf, [...behind], 5)).toBe(false);
    expect(outlookShows(station, wharf, [...behind], 40)).toBe(true);
  });
  it("has the inside of a landing bay in view, and what is before its mouth", () => {
    const h1 = of(["pad-bay-P1"]),
      points = station.rooms.get("pad-bay-P1")!.polygon,
      middle = [0, 1].map(
        (i) => points.reduce((n, p) => n + p[i]!, 0) / points.length,
      ) as [number, number],
      [x, y] = h1.lines[0]!;
    expect(outlookShows(station, h1, middle, 1)).toBe(true);
    expect(
      outlookShows(station, h1, [middle[0] + x * 150, middle[1] + y * 150], 1),
    ).toBe(true);
    expect(
      outlookShows(station, h1, [middle[0] - x * 150, middle[1] - y * 150], 1),
    ).toBe(false);
  });
  it("opens with a hatch, and is everything in its chamber", () => {
    expect(of(["street"]).lines).toEqual([]);
    expect(of(["street"], ["EVA-S"]).lines).toHaveLength(1);
    expect(outlookShows(station, WHOLE_OUTLOOK, [1e6, 0], 0)).toBe(true);
  });
  it("is the same answer for the same rooms and doors", () => {
    const rooms = new Set(["wharf"]);
    expect(stationOutlook(station, rooms, new Set(["N1"]))).toBe(
      stationOutlook(station, rooms, new Set(["N1", "some-door"])),
    );
  });
});
