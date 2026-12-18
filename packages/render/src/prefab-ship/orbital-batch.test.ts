import { expect, it } from "vitest";
import { orbitalBatchRegions } from "./orbital-batch";

function part(piece: string, region: string, role = "equipment", x = 0, y = 0) {
  return {
    object: piece + ":" + region,
    piece,
    region,
    role,
    matrix: [
      [1, 0, 0, x],
      [0, 1, 0, y],
    ],
  };
}

it("shares static panels and furnishings without sharing the PBR atlas with native finishes", () => {
  const rows = [
    part("tile", "a", "hull", -3),
    part("tile", "b", "hull", 27),
    part("tile", "c", "hull", 28),
    part("tile", "d", "hull", 0, 28),
    part("original", "a", "hull"),
    part("tile", "e", "roof"),
    part("prop.props_quarters.desk", "a"),
    part("prop.props_quarters.desk", "b"),
  ];
  const groups = orbitalBatchRegions(
    rows,
    new Map([["tile", true]]),
    () => false,
  );
  expect(groups.get(rows[0].object)).toBe(groups.get(rows[1].object));
  expect(groups.get(rows[6].object)).toBe(groups.get(rows[7].object));
  expect(new Set(groups.values()).size).toBe(6);
});
it("retains receiver groups even when an emitter is encountered last, plus floor chunks and each moving assembly", () => {
  const rows = [
    part("prop.props_quarters.desk", "a"),
    part("prop.props_quarters.desk", "b"),
    part("reactor.lg", "one"),
    part("reactor.lg", "two"),
    part("tile", "a", "floor"),
    part("tile", "b", "floor"),
    part("lamp", "b"),
  ];
  const groups = orbitalBatchRegions(
    rows,
    new Map(),
    (piece) => piece === "lamp",
  );
  expect(groups.get(rows[1].object)).toBe("equipment:b");
  expect(groups.get(rows[6].object)).toBe("equipment:b");
  expect(new Set(groups.values()).size).toBe(6);
});

it("batches static utility, marking, dorsal, access and general prop equipment in 32m cells", () => {
  const rows = [
    part("utility.straight", "a", "equipment", 1, 2),
    part("marking.stripe", "b", "equipment", 4, 5),
    part("dorsal.sump", "c", "equipment", 6, 3),
    part("access.seal", "d", "equipment", 2, 1),
    part("prop.chair", "e", "equipment", 3, 2),
    part("module.battery.sm", "f", "equipment", 5, 4),
  ];
  const groups = orbitalBatchRegions(rows, new Map(), () => false);
  expect(new Set(groups.values()).size).toBe(1);
});
