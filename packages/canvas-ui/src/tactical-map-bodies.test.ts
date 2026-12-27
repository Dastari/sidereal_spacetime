import { expect, it, vi } from "vitest";
import { chartPortraits, layoutBodies } from "./tactical-map-bodies";

const body = {
  id: "body",
  name: "Bise",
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
it("a planet on the map has its bright side towards its star", () => {
  const star = { ...body, id: "star", kind: "star", x: 420, y: 500 },
    marks = layoutBodies([body, star], (p) => p, 800, 600);
  expect(marks.find((m) => m.id === "body")?.light).toEqual({ x: 0.6, y: 0.8 });
  expect(marks.find((m) => m.id === "star")?.light).toBeUndefined();
  expect(layoutBodies([body], (p) => p, 800, 600)[0].light).toBeUndefined();
});
it("paints the light on a planet once for a direction, not again for each picture of the map", () => {
  const nothing = () => {},
    context = new Proxy({} as Record<string, unknown>, {
      get: (own, name) =>
        own[name as string] ??
        (name === "createRadialGradient"
          ? () => ({ addColorStop: nothing })
          : nothing),
    }),
    createElement = vi.fn(() => ({ getContext: () => context }));
  vi.stubGlobal(
    "Image",
    class {
      complete = true;
      naturalWidth = 512;
    },
  );
  vi.stubGlobal("document", { createElement });
  try {
    const portrait = chartPortraits({ invalidate: nothing } as never),
      from = (angle: number) =>
        portrait(body.appearance, 18, 30, {
          x: Math.cos(angle),
          y: Math.sin(angle),
        });
    expect(from(1)).toBe(from(1.001));
    expect(createElement).toHaveBeenCalledTimes(1);
    expect(from(2)).not.toBe(from(1));
    // Without a star it is the picture itself.
    portrait(body.appearance, 18, 30);
    expect(createElement).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
