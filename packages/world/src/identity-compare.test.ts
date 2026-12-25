import { Identity } from "spacetimedb";
import { expect, test } from "vitest";
import { quickIdentities } from "./identity-compare";

test("identities are compared by their numbers and not by text (#616)", () => {
  const [a, same, other] = [7n, 7n, 7n + (1n << 255n)].map(
    (n) => new Identity(n),
  );
  quickIdentities(a);
  a.toHexString = () => {
    throw Error("written as text");
  };
  expect(a.isEqual(same)).toBe(true);
  expect(a.isEqual(other)).toBe(false);
});
