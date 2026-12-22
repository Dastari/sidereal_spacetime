import { expect, it } from "vitest";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { schemes } from "./gear-paint-controls";

it("offers players every faction's colours except a secret one", () => {
  const secret = Object.values(SHIP_THEMES).filter((t) => t.secret);
  expect(secret.map((t) => t.id)).toEqual(["covert"]);
  const names = schemes.map((s) => s.name);
  expect(names).toContain("Federation");
  expect(names).toHaveLength(Object.keys(SHIP_THEMES).length - secret.length);
  for (const { label } of secret) expect(names).not.toContain(label);
});
