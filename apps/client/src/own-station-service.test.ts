import { it, expect } from "vitest";
import { coreInstructions } from "./own-station-service";
import { sharedCatalog } from "@sidereal/content/manufacturing";
it("lists the actual station core inputs and where to place the packed core", () => {
  const products = sharedCatalog();
  const rows = coreInstructions();
  const bill = Object.entries(
    products.get("item:station-core")!.recipe!.inputs,
  );
  expect(bill.length).toBeGreaterThan(0);
  for (const [id, n] of bill)
    expect(rows).toContainEqual({
      kind: "text",
      text: `${products.get(id)!.name} × ${n.toLocaleString("en-AU")}`,
    });
  expect(rows.at(-1)).toMatchObject({
    text: expect.stringContaining("Place station core"),
  });
});
