import { expect, it } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { haulOutlook, haulsOf } from "./station-orders";
const atCounter = (rows: unknown[]) =>
  ({
    db: {
      visibleStationHauls: { iter: () => rows },
      visibleStationDeliveries: {
        iter: () => [
          { route: "metal", arrivesMicros: 100n },
          { route: "parts", arrivesMicros: 20_000_000n },
          { route: "metal", arrivesMicros: 122_000_000n },
        ],
      },
    },
  }) as unknown as DbConnection;
it("shows a return load only as a lead, never as one's own crate or an action", () => {
  const c = atCounter([
    {
      fromName: "Tumbe",
      state: "return",
      definitionId: "water-ice",
      credits: 48n,
      quantity: 120,
      deposit: 432n,
    },
  ]);
  expect(haulsOf(c, 2000)).toEqual([]);
  const tip = haulOutlook(c, "keystone", 2000);
  expect(tip?.title).toContain("Tumbe");
  expect(tip?.detail).toMatch(/120 kg.*48 cr.*432 cr/);
});
it("suggests the next relevant supply visit when both counters are empty", () => {
  const tip = haulOutlook(atCounter([]), "keystone", 2000);
  expect(tip?.title).toContain("2 min");
  expect(tip?.detail).toMatch(/iron/i);
  expect(tip?.detail).not.toMatch(/ice/i);
});
