import { expect, it } from "vitest";
import { bagSources } from "./bag";
import type { InventoryState } from "../inventory";
it("starts on the worn pack and keeps other people's storage separate", () => {
  const s = {
    items: [{ id: "worn", equipmentSlot: "back" }],
    containers: [
      { kind: "grid", carried: true, id: "pockets", parentItemId: "" },
      { kind: "grid", id: "shelf" },
      { kind: "grid", id: "pack", parentItemId: "worn" },
    ],
  } as unknown as InventoryState;
  expect(bagSources(s).map((c) => c.id)).toEqual(["pack", "pockets"]);
});
