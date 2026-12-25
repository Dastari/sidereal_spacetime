import { expect, test } from "vitest";
import { stillOffered, type ShipRearm } from "./ship-rearm";

test("a depot with too few rounds sells those it has, for their price", () => {
  const seen: ShipRearm = {
    ...{ shipId: "s", bank: "guns", left: 0, spares: 0 },
    ...{ quote: 3600, price: 1520, short: { here: 380, wanted: 900 } },
    ...{ stationId: "depot", stationName: "Depot", credits: 2000n },
    ...{ canTest: false, unlimited: false },
  };
  // The server checks the whole quote, the money only has to cover what is there.
  const press = {
    shipId: "s",
    bank: "guns",
    source: "station",
    stationId: "depot",
    expectedPrice: seen.quote,
  } as const;
  expect(stillOffered(seen, press)).toBe(true);
  expect(stillOffered({ ...seen, credits: 1519n }, press)).toBe(false);
  expect(stillOffered({ ...seen, price: 0 }, press)).toBe(false);
  expect(stillOffered({ ...seen, quote: 3500 }, press)).toBe(false);
});
