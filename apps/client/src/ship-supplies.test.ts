import { expect, test } from "vitest";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import { DEPOT_PLAN } from "@sidereal/content/service-depots";
import { refillHere, suppliesAt } from "./ship-supplies";

test("Buy refill counts and prices only the rounds that the depot still has", () => {
  const missile = shipAmmoItemId("missile-std"),
    torpedo = shipAmmoItemId("torpedo-hvy"),
    need = JSON.stringify({ [missile]: 10, [torpedo]: 1 });
  const at = (missiles: number) =>
    suppliesAt(
      {
        planId: DEPOT_PLAN,
        suppliesJson: JSON.stringify([
          [missile, missiles, "0"],
          [torpedo, 0, "0"],
        ]),
      },
      0,
    );
  expect(refillHere(7840, need, at(4))).toEqual({
    ...{ quote: 7840, price: 4 * 340 },
    short: { here: 4, wanted: 11 },
  });
  expect(refillHere(7840, need, at(0))).toMatchObject({ price: 0 });
  // A place without shelves sells without end.
  expect(
    refillHere(7840, need, suppliesAt({ planId: "", suppliesJson: "[]" }, 0)),
  ).toEqual({ quote: 7840, price: 7840 });
});
