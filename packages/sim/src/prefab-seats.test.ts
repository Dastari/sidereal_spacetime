import { expect, test } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabWalkFrame } from "./prefab-construction";
import {
  prefabBedSeats,
  prefabBedTransitionFrame,
  prefabSofaSeats,
  qualifyPrefabBed,
} from "./prefab-seats";

test("prefab bed seats derive actual geometry and exempt only the selected bed", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog();
  const beds = prefabBedSeats(doc, catalog);
  expect(beds.length).toBeGreaterThan(0);
  const frame = prefabWalkFrame(doc, catalog);
  for (const bed of beds) {
    expect(bed.placementId).toMatch(/^prefab:(mount|socket):/);
    const transition = prefabBedTransitionFrame(frame, bed.obstacleId);
    expect(transition.obstacles.map((o) => o.id)).toEqual(
      frame.obstacles.filter((o) => o.id !== bed.obstacleId).map((o) => o.id),
    );
  }
  expect(beds.some((bed) => qualifyPrefabBed(frame, bed))).toBe(true);
  const bed = beds.find((b) => qualifyPrefabBed(frame, b))!;
  expect(qualifyPrefabBed({ ...frame, floors: [] }, bed)).toBe(false);
  expect(
    qualifyPrefabBed(
      {
        ...frame,
        obstacles: frame.obstacles.filter((o) => o.id !== bed.obstacleId),
      },
      bed,
    ),
  ).toBe(false);
  expect(
    qualifyPrefabBed(
      {
        ...frame,
        segments: [
          ...frame.segments,
          {
            id: "wall",
            a: [bed.approachX - 1, (bed.approachY + bed.seatY) / 2],
            b: [bed.approachX + 1, (bed.approachY + bed.seatY) / 2],
            halfWidthM: 0.1,
          },
        ],
      },
      bed,
    ),
  ).toBe(false);
});

test("every sofa of a ship has places that can be reached and left", () => {
  const catalog = defaultPrefabComponentCatalog();
  let sofas = 0;
  const shut: string[] = [];
  for (const doc of PREFAB_SHIPS) {
    const frame = prefabWalkFrame(doc, catalog),
      seats = prefabSofaSeats(doc, catalog);
    expect(new Set(seats.map((s) => s.placementId)).size).toBe(seats.length);
    for (const seat of seats)
      if (!qualifyPrefabBed(frame, seat))
        shut.push(`${doc.id} ${seat.placementId}`);
    sofas += seats.length / 3;
  }
  // The low table of the Wayfarer leaves no way to the far end.
  expect(shut).toEqual(["fed.m.wayfarer prefab:socket:Lounge_sofa_l:3"]);
  expect(sofas).toBeGreaterThan(8);
});

test("one lies on the mattress of a ship's bed, with the feet to its foot end", () => {
  const catalog = defaultPrefabComponentCatalog();
  for (const doc of PREFAB_SHIPS)
    for (const bed of prefabBedSeats(doc, catalog)) {
      const { x, y, facing } = bed.lie!;
      // Within the bed, and square to the way one gets in.
      expect(Math.hypot(x - bed.x, y - bed.y)).toBeLessThan(0.1);
      expect(Math.abs(Math.cos(facing - bed.facing))).toBeLessThan(1e-6);
      // The middle of the body is on the foot side of the middle of the bed.
      expect(
        (x - bed.x) * -Math.sin(facing) + (y - bed.y) * Math.cos(facing),
      ).toBeCloseTo(0.08, 5);
    }
});
