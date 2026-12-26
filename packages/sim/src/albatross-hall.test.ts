import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { holdSegments, holdTread } from "./gantry";
import { prefabWalkFrame } from "./prefab-construction";
import { sweepDeckCircle } from "./construction-collision";
import { planToShipMetres, shipToPlanMetres } from "./prefab-deck-objects";
import { blockedDoors, piecesOutOfReach } from "./ship-plan-walk";

it("both old cargo grids and every door still serve the one deck", () => {
  const doc = prefabById("fed.l.albatross-plan")!;
  expect(doc.decks.map((d) => d.index)).toEqual([0]);
  expect(doc.rooms.filter((r) => r.tallHold).map((r) => r.id)).toEqual(["hp"]);
  expect(prefabCargoGrids(doc).map((g) => g.rect)).toEqual([
    [8, -9, 26, -3],
    [8, 3, 26, 9],
  ]);
  expect(blockedDoors(doc)).toEqual([]);
  expect(piecesOutOfReach(doc)).toEqual([]);
});
it("walks up the port stair, along the full gantry and back, or below it through the middle door", () => {
  const doc = prefabById("fed.l.albatross-plan")!;
  const local = planToShipMetres(doc),
    plan = shipToPlanMetres(doc);
  const deck = prefabWalkFrame(doc, defaultPrefabComponentCatalog());
  let position = local([7.6, 1.875]),
    height = 0;
  function walk(dx: number, dy: number, n: number) {
    for (let i = 0; i < n; i++) {
      const frame = {
        ...deck,
        segments: [...deck.segments, ...holdSegments(height > 0, local)],
        ...(height > 0 && { obstacles: [] }),
      };
      position = sweepDeckCircle(
        frame,
        { shipId: deck.shipId, deckId: deck.deckId, position: [...position] },
        [-dy, dx],
        0.3,
      ).position;
      height = holdTread(...plan(position), height > 0);
    }
  }
  walk(0.1, 0, 14);
  expect(height).toBeGreaterThan(1);
  walk(0.1, 0, 165);
  expect(plan(position)[0]).toBeCloseTo(25.5);
  expect(height).toBe(3);
  walk(-0.1, 0, 179);
  expect(height).toBe(0);
  expect(plan(position)[0]).toBeCloseTo(7.6);
  position = local([17, 0]);
  walk(0, 0.1, 36);
  expect(height).toBe(0);
  expect(plan(position)[1]).toBeCloseTo(3.6);
});
