import { expect, it } from "vitest";
import { freePlace } from "./free-place";

it("finds a place clear of the docking panel, else the one that covers least (#1589)", () => {
  const size = { w: 500, h: 60 },
    columns = [18, 390, 762],
    room = [100, 480] as const,
    berth = { x: 12, y: 102, w: 292, h: 170 },
    tracker = { x: 728, y: 60, w: 260, h: 120 };
  expect(freePlace(size, columns, room, [undefined])).toMatchObject({
    x: 18,
    y: 100,
  });
  expect(freePlace(size, columns, room, [berth])).toMatchObject({
    x: 390,
    y: 100,
  });
  // Under the list of tasks, still beside the docking panel.
  const { x, y } = freePlace(size, columns, room, [berth, tracker]);
  expect([x, y >= 188 && y < 200]).toEqual([390, true]);
  const all = { x: 0, y: 0, w: 1280, h: 400 };
  expect(freePlace(size, columns, [100, 300], [all, berth])).toMatchObject({
    x: 390,
  });
});
