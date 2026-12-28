import { expect, it } from "vitest";
import { stationStructure } from "@sidereal/sim/station-structure";
import { flightWheelZoom } from "./camera";
import { createHangarZoom, roomFillsView } from "./hangar-zoom";

it("shows all of a hangar round the ship and hardly more, on every screen and at every turn", () => {
  const { plan } = stationStructure("keystone", 3)!,
    room = plan.rooms.find(
      ({ id }) => id === plan.berths.find(({ id }) => id === "P1")!.hangar,
    )!,
    wing = plan.wings.find(({ id }) => id === room.wing)!,
    [x0, y0, x1, y1] = room.rect,
    [w, d] = [x1 - x0, y1 - y0],
    // The wings of this station stand straight.
    at = [wing.origin[0] + (x0 + x1) / 2, wing.origin[1] + (y0 + y1) / 2];
  expect(wing.angleDeg).toBe(0);
  const most = (heading: number, aspect: number) => {
    const c = Math.cos(heading),
      s = Math.sin(heading);
    return roomFillsView(
      plan,
      room.id,
      { x: 500, y: -40, heading },
      { x: 500 + at[0]! * c - at[1]! * s, y: -40 + at[0]! * s + at[1]! * c },
      aspect,
    )!;
  };
  for (const aspect of [16 / 9, 2744 / 986, 9 / 16]) {
    expect(most(0, aspect)).toBeCloseTo(Math.max(d / 2, w / 2 / aspect) * 1.05);
    expect(most(Math.PI / 2, aspect)).toBeCloseTo(
      Math.max(w / 2, d / 2 / aspect) * 1.05,
    );
  }
  expect(
    roomFillsView(
      plan,
      "nowhere",
      { x: 0, y: 0, heading: 0 },
      { x: 0, y: 0 },
      1,
    ),
  ).toBeUndefined();
});

it("goes no farther out than the hangar while its hatch is shut, and gives the own zoom back", () => {
  const view = createHangarZoom(),
    dt = 1 / 60;
  let own = 600;
  const run = (most: number | undefined, seconds: number) => {
    const all: number[] = [];
    for (let t = 0; t < seconds; t += dt) all.push(view.frame(own, most, dt));
    return all;
  };
  const smooth = (all: number[]) =>
    Math.max(...all.slice(1).map((z, i) => Math.abs(Math.log(z / all[i]!))));
  expect(run(undefined, 0.1).at(-1)).toBe(600);
  const down = run(40, 2);
  expect(down.at(-1)).toBeCloseTo(40);
  expect(smooth(down)).toBeLessThan(0.06);
  // The wheel answers at once, but not past the hangar.
  own = view.wheel(own, (z) => flightWheelZoom(z, 300, true));
  expect(view.frame(own, 40, dt)).toBeCloseTo(40);
  own = view.wheel(own, (z) => flightWheelZoom(z, -300, true));
  expect(view.frame(own, 40, dt)).toBeLessThan(30);
  const up = run(undefined, 2);
  expect(up[0]).toBeLessThan(30);
  expect(up.at(-1)).toBe(600);
  expect(smooth(up)).toBeLessThan(0.08);
  // Outside the wheel is the player's own again.
  own = view.wheel(own, (z) => flightWheelZoom(z, -300, true));
  expect(view.frame(own, undefined, dt)).toBeCloseTo(600 * Math.exp(-0.6));
});

it("leaves a closer view alone, and is there at once for who wakes up in the hangar", () => {
  const view = createHangarZoom();
  expect(view.frame(300, 40, 0, true)).toBeCloseTo(40);
  const near = createHangarZoom();
  expect(near.frame(25, 40, 1)).toBe(25);
  expect(near.frame(25, 40, 1)).toBe(25);
  expect(near.frame(25, undefined, 0.5)).toBe(25);
});
