import { cabinPiece } from "@sidereal/content/cabin-furniture";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { every } from "@sidereal/content/test-every";
import { expect, it } from "vitest";
import { cabinFittings, FITTINGS, standsAt } from "./cabin-life";

it("water runs for whoever stands in front of a tap, not beside or behind it", () => {
  const catalog = defaultPrefabComponentCatalog(),
    pieces = ["fed.s.wren-plan", "fed.m.wayfarer-plan", "cw.m.cutter-plan"]
      .flatMap((id) => cabinFittings(prefabById(id)!, catalog))
      .filter((piece) => piece.fittings.water);
  expect(new Set(pieces.map((p) => p.design)).size).toBeGreaterThan(3);
  for (const piece of pieces) {
    const m = piece.matrix.m,
      // Right of the middle and in front of it, as ship metres.
      at = (side: number, ahead: number) => ({
        x: m[12]! + side * m[0]! + ahead * m[8]!,
        y: -(m[14]! + side * m[2]! + ahead * m[10]!),
      });
    expect(standsAt(piece, at(0, piece.front + 0.4))).toBe(true);
    expect(standsAt(piece, at(0, piece.front + 1.2))).toBe(false);
    expect(standsAt(piece, at(0, -piece.front - 0.4))).toBe(false);
    expect(standsAt(piece, at(piece.half + 0.4, piece.front + 0.4))).toBe(
      false,
    );
  }
});

it("taps, pots and plates are on the piece they belong to", () =>
  every(Object.entries(FITTINGS), (design, { water, pots, plates }) => {
    const [wide, deep, high] = cabinPiece(design)!.texels.map((n) => n / 16);
    for (const [x, y, z] of [
      ...(water?.from ?? []),
      ...(pots ?? []),
      ...(plates ?? []),
    ]) {
      expect(Math.abs(x)).toBeLessThan(wide! / 2);
      expect(Math.abs(z)).toBeLessThan(deep! / 2);
      expect(y).toBeLessThan(high!);
      expect(water?.to ?? 0).toBeLessThan(y);
    }
  }));
