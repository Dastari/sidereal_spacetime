import { expect, it } from "vitest";
import { towRefusal, type TowFacts } from "./ship-tow";

const fine: TowFacts = {
  gate: true,
  destroyed: false,
  airless: false,
  pending: false,
  flies: true,
  switchedOff: false,
  overloaded: false,
};
it("tows only what cannot leave by itself, whatever the player switches", () => {
  const refusal = (change: Partial<TowFacts>) =>
    towRefusal({ ...fine, ...change });
  expect(refusal({})).toContain("can fly");
  expect(refusal({ flies: false })).toBeUndefined();
  expect(refusal({ flies: false, switchedOff: true })).toContain(
    "Switch it on",
  );
  expect(refusal({ flies: false, overloaded: true })).toContain("more power");
  expect(refusal({ flies: false, pending: true })).toContain("Wait");
  // Without a gate even a sound ship cannot get home.
  expect(refusal({ gate: false, pending: true })).toBeUndefined();
  expect(refusal({ destroyed: true, switchedOff: true })).toBeUndefined();
});
