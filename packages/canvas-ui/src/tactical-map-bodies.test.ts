import { expect, it } from "vitest";
import { layoutBodies } from "./tactical-map-bodies";

const body = {
  id: "body",
  name: "Pelagic",
  kind: "planet",
  x: 120,
  y: 100,
  appearance: "temperate-r003",
};
const moon = {
  ...body,
  id: "moon",
  x: 132,
  appearance: "temperate-moon-1-r002",
};
it("resolves a charted primary before its moons and separates them on zoom without moving either waypoint", () => {
  const marks = layoutBodies([moon, body], (p) => p, 400, 300);
  expect(marks).toHaveLength(1);
  expect(marks[0]).toMatchObject({
    point: body,
    nearby: 1,
    asset: { style: "temperate" },
  });
  const close = layoutBodies(
    [moon, body],
    (p) => ({ x: 100 + (p.x - 120) * 10, y: 100 }),
    400,
    300,
  );
  expect(close.map((m) => m.point)).toEqual([body, moon]);
  expect(close[1].asset?.style).toBe("moon");
});
it("does not synthesize unobserved bodies or use an arbitrary appearance as a URL", () => {
  expect(layoutBodies([], (p) => p, 800, 600)).toHaveLength(0);
  const rows = layoutBodies(
    [
      { ...body, x: -300 },
      { ...moon, x: NaN },
      { ...body, appearance: "../../unknown" },
    ],
    (p) => p,
    800,
    600,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].asset).toBeUndefined();
});
