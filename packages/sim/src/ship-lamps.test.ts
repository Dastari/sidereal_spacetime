import { expect, it } from "vitest";
import { SHIP_LAMPS } from "@sidereal/content/ship-lamps";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { shipLampPlaces, turnLamp } from "./ship-lamps";

it("gives every ship front lights on both sides of its middle and one spot light", () => {
  for (const plan of [prefabById("fed.s.wren-plan")!, ...SHIP_PLANS]) {
    const lamps = shipLampPlaces(plan, prefabComponentCatalogAt(4)),
      front = lamps.filter((l) => l.spec.kind === "front");
    expect(front.length, plan.id).toBeGreaterThanOrEqual(
      plan.sizeClass === "L" ? 4 : 2,
    );
    const across = front.map((l) => l.head[1]),
      middle = (Math.min(...across) + Math.max(...across)) / 2;
    expect(across.filter((y) => y > middle + 0.4).length, plan.id).toBe(
      front.length / 2,
    );
    expect(lamps.length - front.length, plan.id).toBe(1);
  }
});

it("turns a spot light on a side the long way round, never through the hull", () => {
  const port = { spec: SHIP_LAMPS["spot-light.sm"]!, out: Math.PI / 2 },
    limit = (100 * Math.PI) / 180;
  let at = Math.PI / 2 + limit;
  const seen: number[] = [];
  for (let i = 0; i < 200; i++) {
    at = turnLamp(port, at, -0.1, 0.05);
    seen.push(at);
  }
  // It ends as near to the pointer as it can get, a little to starboard of ahead.
  expect(at).toBeCloseTo(-0.1);
  // Behind the hull is what lies more than the limit away from straight out.
  for (const a of seen)
    expect(
      Math.abs(Math.atan2(Math.sin(a - port.out), Math.cos(a - port.out))),
    ).toBeLessThanOrEqual(limit + 1e-9);
});
