import { expect, it } from "vitest";
import { NamePlacement, placeNames } from "./name-placement";

function body(id: string, x: number, head: number, distance: number) {
  return Object.assign(new NamePlacement(id), {
    x,
    aboveX: x,
    head,
    chest: head + 31,
    foot: head + 60,
    y: head - 24,
    radius: 12,
    halfWidth: 44,
    halfHeight: 10,
    distance,
  });
}

it("favours the nearest or pointed body without cycling during small movements", () => {
  const a = body("a", 200, 100, 2),
    b = body("b", 270, 100, 3),
    c = body("c", 406, 100, 4);
  const all = [b, c, a];
  placeNames(all, 0, 0, 1);
  expect([a.opacity, b.opacity, c.opacity]).toEqual([1, 0, 1]);
  for (let i = 0; i < 100; i++) {
    b.distance = 2 + 0.1 * Math.sin(i);
    b.aboveX = b.x = 290 + Math.sin(i);
    all.reverse();
    placeNames(all, 0, 0, 0.016);
    expect(a.chosen).toBe(true);
    expect(b.chosen).toBe(false);
  }
  b.aboveX = b.x = 270;
  b.distance = 3;
  placeNames(all, b.x, 120, 0.04);
  expect(a.opacity).toBeGreaterThan(0);
  expect(a.opacity).toBeLessThan(1);
  for (let i = 0; i < 20; i++) placeNames(all, b.x, 120, 0.016);
  expect([a.opacity, b.opacity, c.opacity]).toEqual([0, 1, 1]);
  placeNames(all, 0, 0, 1);
  expect([a.opacity, b.opacity]).toEqual([1, 0]);
});
it("protects the face in the next row even when its name loses", () => {
  const front = body("a", 200, 120, 2),
    back = body("b", 200, 96, 3),
    other = body("c", 282, 96, 1);
  placeNames([front, back, other], 0, 0, 1);
  expect([front.chosen, back.chosen, other.chosen]).toEqual([
    false,
    false,
    true,
  ]);
  placeNames([front], 0, 0, 1);
  expect(front.chosen).toBe(true);
});

it("uses a stable second anchor for the pointed body and only moves while invisible", () => {
  const front = body("a", 200, 120, 2),
    back = body("b", 200, 96, 3);
  const all = [front, back];
  placeNames(all, 0, 0, 1);
  expect([front.lower, front.opacity, back.opacity]).toEqual([true, 1, 1]);
  back.aboveX = back.x += 180;
  placeNames(all, 200, 144, 0.05);
  expect(front.lower).toBe(true);
  placeNames([front], 0, 0, 0.05);
  expect(front.lower).toBe(true);
  expect(front.opacity).toBeLessThan(1);
  placeNames([front], 0, 0, 0.05);
  expect(front.opacity).toBe(0);
  placeNames([front], 0, 0, 0.05);
  expect(front.lower).toBe(false);
  expect(front.opacity).toBeGreaterThan(0);
});

it("fits the pointed name into the clear strip in a middle row", () => {
  const front = body("a", 200, 147, 2),
    middle = body("b", 200, 100, 3),
    back = body("c", 200, 76, 4);
  // The front person's shoulders fill thirty pixels on the page.
  front.radius = 15.2;
  middle.chest = 126.63;
  for (let i = 0; i < 24; i++)
    placeNames([front, middle, back], 200, 109, 0.016);
  expect(middle.hovered).toBe(true);
  expect(middle.opacity).toBe(1);
  expect(middle.lower).toBe(true);
  expect(middle.centre + middle.halfHeight).toBeLessThanOrEqual(
    front.head - front.radius / 2,
  );
});

it("keeps the nearest name through a fade when a second row arrives", () => {
  const near = body("near", 200, 120, 2);
  const neighbour = body("neighbour", 290, 120, 2.1);
  const behind = body("behind", 200, 96, 4);
  placeNames([near], 0, 0, 1);
  const rows = [near, neighbour, behind];
  for (let i = 0; i < 20; i++) {
    placeNames(rows, 0, 0, 0.016);
    expect(rows[0]).toBe(near);
  }
  expect(near.lower).toBe(true);
  expect(near.opacity).toBe(1);
});
