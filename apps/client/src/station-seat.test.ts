import { expect, test } from "vitest";
import { interactionLabel } from "./objects";
import { shipSeatChoice } from "./station-seat";
import type { InteractionRow } from "@sidereal/net";

const row = (placementId: string, more: Partial<InteractionRow> = {}) =>
  ({
    kind: "seat",
    placementId,
    assetId: "shipyard.equipment.crew-bunk",
    name: "Crew bunk",
    ...more,
  }) as InteractionRow;

test("a ship's bed offers lying down first and its edge as the other way", () => {
  const bed = row("prefab:mount:bunk"),
    edge = row("prefab:mount:bunk:edge-1"),
    far = row("prefab:mount:bunk:edge-2");
  const both = shipSeatChoice(edge, [edge, bed, far]);
  expect(both).toEqual({ first: bed, other: edge });
  expect([both.first!, both.other!].map(interactionLabel)).toEqual([
    "Lie down in crew bunk",
    "Sit on crew bunk",
  ]);
  // Somebody sits on the other half: only the free half is left.
  expect(shipSeatChoice(far, [far])).toEqual({ first: far, other: undefined });
});

test("a sofa and a switch have no other way", () => {
  const sofa = row("prefab:socket:sofa", {
      assetId: "shipyard.equipment.lounge-sofa",
      name: "Lounge sofa",
    }),
    second = { ...sofa, placementId: sofa.placementId + ":2" };
  expect(shipSeatChoice(sofa, [sofa, second])).toEqual({
    first: sofa,
    other: undefined,
  });
  expect(interactionLabel(sofa)).toBe("Sit on lounge sofa");
  const lamp = row("lamp", { kind: "light" });
  expect(shipSeatChoice(lamp, [lamp, sofa]).first).toBe(lamp);
});
