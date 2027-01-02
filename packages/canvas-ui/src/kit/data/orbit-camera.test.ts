import { expect, it } from "vitest";
import { fitOrbit, orbitFrame, zoomOrbit } from "./orbit-camera";

const view = {
    x: 40,
    y: -20,
    z: 5,
    yaw: -0.5,
    pitch: 0.6,
    span: 120,
    lens: 26,
  },
  rect = { x: 30, y: 50, w: 900, h: 600 },
  limits = [14, 900] as const;

it("finds the place on a floor that a pixel shows", () => {
  for (const camera of [view, { ...view, yaw: 0, pitch: 1.5707, lens: 4 }]) {
    const frame = orbitFrame(camera, rect),
      at = frame.pixel(55, -31, 8)!,
      [x, y] = frame.place(...at, 8)!;
    expect(x).toBeCloseTo(55, 1);
    expect(y).toBeCloseTo(-31, 1);
  }
});
it("fits what it is told to show, wherever that lies, and can still come closer", () => {
  const points = [-400, -300].flatMap((x) =>
      [250, 290].flatMap((y) => [0, 40].map((z) => [x, y, z] as const)),
    ),
    camera = fitOrbit(view, rect, rect, points, limits),
    { pixel } = orbitFrame(camera, rect),
    at = points.map((p) => pixel(...p)!);
  for (const [x, y] of at) {
    expect(x).toBeGreaterThan(rect.x - 2);
    expect(x).toBeLessThan(rect.x + rect.w + 2);
    expect(y).toBeGreaterThan(rect.y - 2);
    expect(y).toBeLessThan(rect.y + rect.h + 2);
  }
  // As large as it looks: the span is that of the points and not of some other distance.
  expect(camera.span).toBeGreaterThan(40);
  expect(camera.span).toBeLessThan(160);
});
it("comes closer to what is under the pointer", () => {
  const at = { x: 700, y: 400 },
    before = orbitFrame(view, rect).place(at.x, at.y, view.z)!,
    [x, y] = orbitFrame(zoomOrbit(view, rect, 0.9, limits, at), rect).place(
      at.x,
      at.y,
      view.z,
    )!;
  expect(Math.hypot(x - before[0], y - before[1])).toBeLessThan(1.5);
});
