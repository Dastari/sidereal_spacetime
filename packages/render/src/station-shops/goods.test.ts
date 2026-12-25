import { expect, it } from "vitest";
import { seatGood } from "./goods";

it("lays a long engine along its stand at its real size (#885)", () => {
  const engine: [number, number, number] = [2, 1.92, 4.63],
    stand: [number, number, number] = [5.1, 2.9, 2.1];
  expect(seatGood(engine, stand, "flat", false, true).size).toEqual([
    4.63, 1.92, 2,
  ]);
  // Goods on a shelf still show their front.
  expect(seatGood(engine, stand, "flat").size[2]).toBeCloseTo(2.1);
});
