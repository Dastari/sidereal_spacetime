import { expect, test } from "vitest";
import { STARTING_CREDITS } from "./currencies";
import { fuelOffers, fuelPrice } from "./ship-fuel";

test("a pump offers a quarter, the whole tank, or what the money buys", () => {
  expect([fuelPrice(400), fuelPrice(1400), fuelPrice(1)]).toEqual([
    100, 350, 1,
  ]);
  const kinds = (...args: [number, number, number, number?]) =>
    fuelOffers(...args).map(({ kind, litres, credits }) => [
      kind,
      litres,
      credits,
    ]);
  // Somebody new fills a medium tank and has money left.
  expect(kinds(1400, 1260, STARTING_CREDITS)).toEqual([
    ["part", 350, 88],
    ["full", 1260, 315],
  ]);
  expect(kinds(1400, 1260, 101)).toEqual([
    ["part", 350, 88],
    ["affordable", 404, 101],
  ]);
  expect(kinds(1400, 1260, 20)).toEqual([["affordable", 80, 20]]);
  expect(kinds(1400, 1260, 0)).toEqual([]);
  expect(kinds(1400, 0, 500)).toEqual([]);
  // A depot whose supply ship has not come yet.
  expect(kinds(1400, 1260, 500, 200.5)).toEqual([["left", 200, 50]]);
  expect(kinds(1400, 1260, 500, 0)).toEqual([]);
});
