import { expect, it } from "vitest";
import { composeDebris, MAX_PILE_TRIANGLES } from "./salvage-debris";

it("puts a pile together from what was destroyed, the same for everybody", () => {
  const of = (piece: string) => (/^(beam|chunk|hull-d)/.test(piece) ? 30 : 150),
    pile = (debris: object, id: string) => composeDebris(debris, id, of),
    gun = pile({ gun: 26 }, "a"),
    all = pile({ hull: 200, engine: 300, gun: 90, glass: 20 }, "a");
  expect(pile({ gun: 26 }, "a")).toEqual(gun);
  expect(pile({ gun: 26 }, "b")).not.toEqual(gun);
  expect(gun[0]!.piece).toMatch(/^gun/);
  expect(all[0]!.piece).toMatch(/^engine|^pipe/);
  for (const kind of ["hull", "gun", "glass"])
    expect(all.some(({ piece }) => piece.startsWith(kind))).toBe(true);
  expect(all.length).toBeGreaterThan(gun.length);
  expect(
    all.reduce((sum, { piece }) => sum + of(piece), 0),
  ).toBeLessThanOrEqual(MAX_PILE_TRIANGLES);
  // A pile from before this was stored is hull.
  expect(pile({}, "a")[0]!.piece).toMatch(/^hull/);
});
