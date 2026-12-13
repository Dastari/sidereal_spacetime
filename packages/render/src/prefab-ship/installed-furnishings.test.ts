import { it, expect } from "vitest";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import { prefabById } from "@sidereal/content/prefabs";
import { installedFurnishings } from "./installed-furnishings";
import { readFileSync } from "node:fs";
import { readWayfarerAuthoredStudy } from "@sidereal/content/wayfarer-authored-study";
const load = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../../assets/runtime/ship-study/wayfarer-authored-r001/${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
const study = readWayfarerAuthoredStudy(
  load("manifest"),
  load("layout"),
  load("descriptor"),
);
const pieces = new Map(study.pieces.map((p) => [p.id, p]));
const doc = prefabById("fed.m.crest")!;
const item = {
  deckIndex: 0,
  placementId: "item",
  objectId: ROOM_PROPS[0].id,
  x: 15,
  y: 8,
  yaw: 0,
};
it("grounds every offered model, centres the art and fits each rotated footprint", () => {
  for (const p of ROOM_PROPS)
    for (const yaw of [0, 0.35, Math.PI / 2]) {
      const {
        rows: [row],
        reservations: [r],
      } = installedFurnishings(
        doc,
        [{ ...item, yaw, objectId: p.id, footprintM: [...p.size] }],
        pieces,
        0,
      );
      expect(row?.piece, p.id).toBe("prop.props_" + p.source);
      const { boundsMin: min, boundsMax: max } = pieces.get(row.piece)!;
      const m = row.matrix;
      expect(m[2][3] + min[2] * m[2][2]).toBeCloseTo(
        G.deck.floorTopTexels * TEXEL,
      );
      expect(row.region).toBe("lounge");
      for (const i of [0, 1]) {
        const values = [min[0], max[0]].flatMap((x) =>
          [min[1], max[1]].map((y) => m[i][0] * x + m[i][1] * y + m[i][3]),
        );
        expect((Math.max(...values) + Math.min(...values)) / 2).toBeCloseTo(
          i ? 8 : 15,
        );
        expect(Math.min(...values)).toBeGreaterThanOrEqual(r.at[i] - 1e-6);
        expect(Math.max(...values)).toBeLessThanOrEqual(
          r.at[i] + r.size[i] + 1e-6,
        );
      }
    }
});
it("filters by deck and reserves unrecognized designs without loading arbitrary assets", () => {
  expect(installedFurnishings(doc, [item], pieces, 1).rows).toEqual([]);
  const unknown = installedFurnishings(
    doc,
    [{ ...item, objectId: "unknown.design" }],
    pieces,
    0,
  );
  expect(unknown.rows[0].piece).toBe("prop.props_workrooms.crate_small_white");
  expect(unknown.reservations[0].size).toEqual([1, 1]);
  const upper = installedFurnishings(
    { ...doc, decks: [...doc.decks, { ...doc.decks[0], index: 1 }] },
    [{ ...item, deckIndex: 1 }],
    pieces,
    1,
  );
  const projected = installedFurnishings(
    doc,
    [{ ...item, deckIndex: 1 }],
    pieces,
    1,
  );
  expect(
    upper.rows[0].matrix[2][3] - projected.rows[0].matrix[2][3],
  ).toBeCloseTo(G.deck.pitchTexels * TEXEL);
});

it("keeps dressing reservations above the fitted bed and below the infusion rail", () => {
  const { rows, reservations } = installedFurnishings(
    doc,
    [
      {
        ...item,
        objectId: "shipyard.equipment.medical-bed",
        x: 5.5,
        y: 0.86,
        footprintM: [2.125, 1.125],
      },
    ],
    pieces,
    0,
  );
  const bed = pieces.get(rows[0].piece)!;
  const reserved = reservations[0].heightTexels * TEXEL;
  expect(reserved).toBeGreaterThanOrEqual(
    (bed.boundsMax[2] - bed.boundsMin[2]) * rows[0].matrix[2][2],
  );
  expect(reserved).toBeLessThan(0.9);
});
