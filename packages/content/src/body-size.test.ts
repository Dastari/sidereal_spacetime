import { expect, it } from "vitest";
import { drawnSize } from "./body-size";
import { economySettings, withEconomyFactors } from "./economy-factors";
import home from "./systems/home.json";
import acubens from "./systems/acubens.json";

it.each([
  [3, 1.8, 1],
  [5, 2.5, 1.2],
  [8, 3.5, 1.4],
])(
  "keeps the chart clear at star ×%s, planet ×%s, moon ×%s",
  (star, planet, moon) => {
    const factors = Object.fromEntries(
      Object.entries({ star, planet, moon }).map(([key, value]) => {
        const setting = economySettings.get("setting:space:body-size:" + key)!;
        expect(setting.description).toBeTruthy();
        return [setting.id, { price: setting.factor(value) }];
      }),
    );
    withEconomyFactors(factors, () => {
      for (const system of [home, acubens]) {
        const bodies = system.bodies.map((b) => {
          const { radius, height } = drawnSize(b);
          const scale =
            b.kind === "star"
              ? star
              : b.appearance.includes("moon")
                ? moon
                : planet;
          expect(radius).toBeCloseTo(b.radius * scale);
          expect(height + radius).toBeLessThanOrEqual(-180);
          return { ...b, radius };
        });
        bodies.forEach((b, i) => {
          for (const a of bodies.slice(0, i))
            expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(
              a.radius + b.radius,
            );
        });
      }
    });
  },
);
it("defaults to B without changing the stored radius or the flight plane", () => {
  const body = Object.freeze({
    kind: "star",
    appearance: "star-white-r001",
    radius: 72,
    height: -160,
  });
  expect(drawnSize(body)).toEqual({ radius: 360, height: -720 });
  expect(drawnSize({ ...body, kind: "asteroid", height: 0 })).toEqual({
    radius: 72,
    height: 0,
  });
});
