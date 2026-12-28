import { expect, it } from "vitest";
import { markerBounds } from "../edge-markers";
import { overlaps } from "../layout";
import { talkMarker } from "./quest-marker";

it("keeps TALK by the bartender when the player, speech and E fill the aisle (#2798)", () => {
  const person = { x: 458, y: 260, w: 18, h: 32 };
  const avoid = [
    { x: 470, y: 240, w: 20, h: 40 },
    { x: 420, y: 126, w: 224, h: 72 },
    { x: 480, y: 273, w: 168, h: 36 },
  ];
  expect(talkMarker(person, [], 960, 540)).toMatchObject({ x: 467 });
  const at = talkMarker(person, avoid, 960, 540)!;
  const mark = markerBounds({ ...at, label: "Talk" });
  for (const r of [person, ...avoid]) expect(overlaps(mark, r)).toBe(false);
  expect(mark.x + mark.w).toBe(person.x - 6);
  expect(mark.y + mark.h / 2).toBe(person.y + person.h / 2);
  expect(
    talkMarker(person, [{ x: 0, y: 0, w: 960, h: 540 }], 960, 540),
  ).toBeUndefined();
});

it("keeps the mark of the way off the words of a door sign", () => {
  const texts = { label: "To the general store", waypoint: true };
  for (const [sign, side] of [
    [{ x: 480, y: 200, w: 140, h: 34 }, "over"],
    // At the upper edge there is only room beside it.
    [{ x: 480, y: 12, w: 140, h: 34 }, "beside"],
  ] as const) {
    const at = talkMarker(sign, [], 960, 540, texts)!,
      mark = markerBounds({ ...at, ...texts });
    expect(overlaps(mark, sign)).toBe(false);
    if (side === "over") expect(mark.y + mark.h).toBe(sign.y - 6);
    else expect(mark.x + mark.w).toBe(sign.x - 6);
  }
});
