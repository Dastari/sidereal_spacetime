import { expect, it } from "vitest";
import {
  FREIGHT_COMPANIES,
  FREIGHT_LIVERIES,
  freightLook,
} from "./freight-look";

it("gives a case one look for good, and a hold full of them every colour and company", () => {
  const looks = Array.from({ length: 400 }, (_, i) => freightLook(`case-${i}`));
  expect(freightLook("case-7")).toEqual(looks[7]);
  for (const [key, all] of [
    ["livery", FREIGHT_LIVERIES.length],
    ["company", FREIGHT_COMPANIES.length],
  ] as const)
    for (let k = 0; k < all; k++) {
      const share = looks.filter((look) => look[key] === k).length / 400;
      expect(share, `${key} ${k}`).toBeGreaterThan(0.5 / all);
      expect(share, `${key} ${k}`).toBeLessThan(2 / all);
    }
});
