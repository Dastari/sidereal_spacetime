import { describe, expect, it } from "vitest";
import { voxelCrewOutfitFor } from "./crew-voxel-bundle";

describe("pressure outfit presentation", () => {
  it("unknown and wrong-slot uniform IDs leave privacy body visible", () => {
    expect(voxelCrewOutfitFor({ uniform: "missing" }).suit).toBe(false);
    expect(voxelCrewOutfitFor({ uniform: "wardrobe-suit-helmet" }).suit).toBe(
      false,
    );
    expect(voxelCrewOutfitFor({ uniform: "wardrobe-suit-body" }).suit).toBe(
      true,
    );
  });
});
