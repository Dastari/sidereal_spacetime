import { every } from "@sidereal/content/test-every";
import { expect, it } from "vitest";
import {
  prefabById,
  publishedPrefab,
  SHIP_PLANS,
} from "@sidereal/content/prefabs";
import { prefabStats, prefabWakePoint } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canReachOnDeck } from "./construction-collision";
import { prefabToShipMetres, prefabWalkFrame } from "./prefab-construction";
import { planRectToShip, prefabShipObjects } from "./prefab-deck-objects";
import { prefabHandling } from "./prefab-handling";
import { walkFrom } from "./ship-build-check";

const catalog = defaultPrefabComponentCatalog();
const BAYS = [
  ["ind.m.mule-plan", "drone-bay.md", 3n],
  ["fed.l.albatross-plan", "drone-bay.md", 2n],
  ["fed.l.bastion-plan", "drone-bay.lg", 2n],
] as const;
const bayOf = (id: string) =>
  prefabById(id)!.mounts.filter(({ component }) =>
    component.startsWith("drone-bay."),
  );

it("only the Mule, the Albatross and the Bastion have a drone bay (owner, 2026-12-26)", () => {
  expect(
    SHIP_PLANS.flatMap(({ id }) => bayOf(id).map((m) => [id, m.component])),
  ).toEqual(expect.arrayContaining(BAYS.map(([id, bay]) => [id, bay])));
  expect(SHIP_PLANS.flatMap(({ id }) => bayOf(id))).toHaveLength(BAYS.length);
});

it("one walks to each drone bay and reaches it", () =>
  every(
    BAYS.map(([id]) => id),
    (id) => {
      const doc = prefabById(id)!,
        frame = prefabWalkFrame(doc, catalog),
        start = prefabWakePoint(doc, catalog)!,
        bay = prefabShipObjects(doc, catalog).find(
          ({ sourceId }) => sourceId === "drones",
        )!,
        [min, , max] = planRectToShip(doc, [
          ...([bay.min[0], bay.min[1], bay.max[0], bay.max[1]] as const),
        ]),
        from = { shipId: frame.shipId, deckId: frame.deckId };
      const near = walkFrom(
        frame,
        prefabToShipMetres(doc)([start[0], start[1]]),
      ).some(([x, y]) => {
        const to: [number, number] = [
          Math.max(min[0], Math.min(max[0], x)),
          Math.max(min[1], Math.min(max[1], y)),
        ];
        return (
          Math.hypot(to[0] - x, to[1] - y) < 1.8 &&
          canReachOnDeck(
            frame,
            { ...from, position: [x, y] },
            { ...from, position: to },
            1.8,
          )
        );
      });
      expect(near).toBe(true);
    },
  ));

it("each ship flies as well as before with its bay", () =>
  every(BAYS, (id, _, before) => {
    const [old, now] = [
      { ...publishedPrefab(id, before)!, revision: Number(before) },
      prefabById(id)!,
    ].map((doc) => ({
      ...prefabHandling(doc, catalog),
      ...prefabStats(doc, catalog),
    }));
    for (const key of ["zeroToCruiseS", "stopS", "turn90S"] as const)
      // The shield that came later (#1881) weighs 0.4 t: nobody notices that much.
      expect(now[key], key).toBeLessThanOrEqual(old[key] * 1.01);
    expect(now.powerBalanceW).toBeGreaterThan(0);
    expect(now.heatBalanceW).toBeLessThan(0);
  }));
