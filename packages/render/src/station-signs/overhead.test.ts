import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { roomIcon } from "@sidereal/content/station-sign-icons";
import { stationSigns } from "@sidereal/content/station-wayfinding";
import { stationFloor } from "@sidereal/sim/station-floor-signs";
import type { SignAtlas } from "./atlas";
import { floorPrint, floorRuns } from "./floor";
import {
  boardFacings,
  overheadSign,
  signHides,
  type SignCover,
} from "./overhead";
import { SignQuads } from "./quads";

const cover: SignCover = { at: [10, 10], facing: 0, width: 8, height: 2 };

it("gives way only to people it really hides from the camera", () => {
  // In front of it, right under it, behind it, and far behind.
  expect(signHides(cover, [10, 8])).toBe(false);
  expect(signHides(cover, [10, 10.5])).toBe(false);
  expect(signHides(cover, [10, 13])).toBe(true);
  expect(signHides(cover, [10, 18])).toBe(false);
  // Beside it.
  expect(signHides(cover, [16, 13])).toBe(false);
});
it("turns with the camera", () => {
  const east = { ...cover, facing: 1 as const };
  expect(signHides(east, [13, 10])).toBe(true);
  expect(signHides(east, [10, 13])).toBe(false);
});

it("never turns the blank back of a standing board to the player", () => {
  // Its front is read looking north, its back looking south.
  expect(boardFacings(0, 0)).toEqual([0]);
  expect(boardFacings(0, 2)).toEqual([2]);
  // Along its length the camera may be on either side.
  expect(boardFacings(0, 1)).toEqual([0, 2]);
  expect(boardFacings(0, 3)).toEqual([0, 2]);
  expect(boardFacings(90, 3)).toEqual([3]);
  expect(boardFacings(90, 0)).toEqual([3, 1]);
});

it("shows the approved medical mark and no cross or plus anywhere", () => {
  const drawn: string[] = [];
  const uv = [0, 0, 1, 1] as [number, number, number, number];
  const atlas: SignAtlas = {
    icon: (name) => (drawn.push(`icon ${name}`), uv),
    mark: (name) => (drawn.push(`mark ${name}`), uv),
    glyph: (_, char) => (
      drawn.push(`letter ${char}`),
      { uv, x: 0, y: 0, w: 0.5, h: 1, advance: 0.5 }
    ),
    cap: () => 0.7,
  };
  const out = new SignQuads(atlas);
  const { frames, prints, runs } = stationFloor(plan);
  for (const print of prints) floorPrint(out, print, 0);
  floorRuns(out, runs, 0);
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  for (const sign of stationSigns(plan))
    for (const view of [0, 1, 2, 3] as const)
      overheadSign(
        out,
        sign,
        view,
        rooms.get(sign.room)!.rect,
        0,
        "#ffffff",
        (id) => roomIcon(rooms.get(id)!),
        frames.get(sign.id),
      );
  expect(drawn).toContain("mark medical");
  expect(drawn).not.toContain("letter +");
  expect(drawn.filter((d) => /cross|plus/.test(d))).toEqual([]);
});
