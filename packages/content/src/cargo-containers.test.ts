import { expect, test } from "vitest";
import { CARGO_CONTAINER_SPECS } from "./cargo-containers";
test("dry freight scales both limits with its external volume", () => {
  for (const c of Object.values(CARGO_CONTAINER_SPECS)) {
    if (c.freightKind !== "dry") continue;
    expect(c.volumeM3).toBe(c.footprintCellsX * c.footprintCellsY * c.heightM);
    expect(c.gridWidth * c.gridHeight).toBe(c.slotCount);
    expect(c.slotCount).toBe(32 * c.volumeM3);
    expect(c.maxMassKg).toBe(600 * c.volumeM3);
  }
});
