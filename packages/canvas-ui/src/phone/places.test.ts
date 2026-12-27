import { afterEach, expect, it, vi } from "vitest";
import { roomsAt, roomChoices, decks } from "./places";
import { kitFixture } from "../kit/test-fixture";
import type { MapArea } from "../kit/data/map-view";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("resolves a crowded tap only among visible, selectable rooms", () => {
  const room = (id: string, x: number): MapArea => ({
    id,
    press: true,
    loops: [
      [
        [x, 0],
        [x + 8, 0],
        [x + 8, 8],
        [x, 8],
      ],
    ],
  });
  const areas = [
    room("hall", 10),
    room("lift", 0),
    { ...room("closed", 2), press: false },
    { ...room("behind", 1), shown: 0 },
    room("far", 54),
  ];
  const found = roomsAt(areas, [4, 4], 1);
  expect(found.map((a) => a.id)).toEqual(["lift", "hall"]);
  expect(roomsAt(areas, [4, 4], 0.1)).toEqual([areas[1]]);
  const f = kitFixture(390, 844),
    choose = vi.fn();
  f.ui.draw = () =>
    roomChoices(f.ui, { x: 18, y: 90, w: 354, h: 600 }, found, choose);
  f.paint();
  expect(f.find("station-pick-hall").rect.h).toBe(48);
  f.click("station-pick-hall");
  expect(choose).toHaveBeenCalledWith("hall");
});
it("uses deck steps instead of squeezing more levels into the header", () => {
  const f = kitFixture(390, 844),
    change = vi.fn();
  f.ui.draw = () =>
    decks(f.ui, { x: 18, y: 90, w: 180, h: 48 }, [4, 3, 2, 1, -1], 2, change);
  f.paint();
  f.click("station-map-step-1");
  expect(change).toHaveBeenCalledWith(1);
});
