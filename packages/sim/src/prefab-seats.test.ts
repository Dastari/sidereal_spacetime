import { expect, test } from "vitest";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  prefabById,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabPilotChair,
  prefabWakePoint,
} from "@sidereal/content/ship-prefab";
import { prefabToShipMetres, prefabWalkFrame } from "./prefab-construction";
import { walkFrom } from "./ship-build-check";
import {
  prefabBedSeats,
  prefabBedTransitionFrame,
  prefabSeats,
  prefabSofaSeats,
  qualifyPrefabBed,
  shipSeatPose,
  walksToSeat,
} from "./prefab-seats";

test("prefab bed seats derive actual geometry and exempt only the selected bed", () => {
  const doc = prefabById("fed.s.wren")!;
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

test("one can walk to the free side of every seat and bed of a ship plan", () => {
  const catalog = defaultPrefabComponentCatalog();
  for (const doc of SHIP_PLANS) {
    const frame = prefabWalkFrame(doc, catalog),
      start =
        prefabWakePoint(doc, catalog) ?? prefabPilotChair(doc, catalog)!.at,
      reached = walkFrom(frame, prefabToShipMetres(doc)([start[0], start[1]])),
      shut = prefabSeats(doc, catalog).filter(
        (seat) =>
          qualifyPrefabBed(frame, seat) &&
          !reached.some(
            ([x, y]) =>
              Math.hypot(x - seat.approachX, y - seat.approachY) < 0.2,
          ),
      );
    expect(
      shut.map(({ placementId }) => placementId),
      doc.id,
    ).toEqual([]);
  }
});

test("one can lie on every bed of a ship plan, and sits down from any side of a table", () => {
  const catalog = defaultPrefabComponentCatalog(),
    shut: string[] = [];
  for (const doc of SHIP_PLANS) {
    const frame = prefabWalkFrame(doc, catalog);
    for (const seat of prefabSeats(doc, catalog))
      if (shipSeatPose(seat) === "lie" && !qualifyPrefabBed(frame, seat))
        shut.push(`${doc.id} ${seat.placementId}`);
  }
  expect(shut).toEqual([]);
  // The mess table of the Bastion: from the far side of it round its end, but not through a wall.
  const doc = prefabById("fed.l.bastion-plan")!,
    frame = prefabWalkFrame(doc, catalog),
    table = prefabSeats(doc, catalog).filter(
      ({ assetId }) => assetId === "cabin.mess.3",
    ),
    [seat] = table,
    way = (from: readonly [number, number], to = seat!) =>
      walksToSeat(frame, from, [to.approachX, to.approachY], to.obstacleId);
  const across = table.filter(
    ({ obstacleId, approachX, approachY }) =>
      obstacleId === seat!.obstacleId &&
      Math.hypot(approachX - seat!.approachX, approachY - seat!.approachY) >
        1.5,
  );
  expect(across.length).toBeGreaterThan(0);
  expect(across.some((s) => way([s.approachX, s.approachY]))).toBe(true);
  expect(way([seat!.approachX + 20, seat!.approachY])).toBe(false);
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

test("two sit on the edge of every ship's bed, and who lies there takes both places", () => {
  const catalog = defaultPrefabComponentCatalog();
  const shut: string[] = [];
  let beds = 0;
  for (const doc of PREFAB_SHIPS) {
    const frame = prefabWalkFrame(doc, catalog),
      seats = prefabSeats(doc, catalog);
    expect(new Set(seats.map((s) => s.placementId)).size).toBe(seats.length);
    for (const bed of prefabBedSeats(doc, catalog)) {
      beds++;
      const lying = seats.find((s) => s.placementId === bed.placementId)!,
        edges = seats.filter((s) => s.shares?.includes(bed.placementId));
      // The bed keeps the id it had, so whoever lies there stays there.
      expect(lying).toMatchObject(bed);
      expect(edges.map((s) => s.placementId)).toEqual(lying.shares);
      expect(edges).toHaveLength(2);
      const [a, b] = edges as [(typeof edges)[0], (typeof edges)[0]];
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.75);
      for (const edge of edges) {
        // They look out of the bed, to where one comes from.
        const look = [-Math.sin(edge.facing), Math.cos(edge.facing)] as const,
          out = [bed.approachX - bed.x, bed.approachY - bed.y] as const;
        expect(
          (look[0] * out[0] + look[1] * out[1]) / Math.hypot(...out),
        ).toBeGreaterThan(0.99);
        if (qualifyPrefabBed(frame, bed) && !qualifyPrefabBed(frame, edge))
          shut.push(`${doc.id} ${edge.placementId}`);
      }
    }
  }
  expect(beds).toBeGreaterThan(8);
  expect(shut).toEqual([]);
});
