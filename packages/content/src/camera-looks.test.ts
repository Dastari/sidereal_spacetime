import { expect, test } from "vitest";
import { cameraLook } from "./camera-looks";
import { SHIP_PLANS } from "./prefabs";
import { readShipPrefab } from "./ship-prefab";

test("pictures look as the faction has them, then as the place, then as the one camera", () => {
  expect(cameraLook({}, undefined)).toBe("colour");
  expect(cameraLook({}, "federation")).toBe("colour");
  expect(cameraLook({}, "riftjack")).toBe("phosphor");
  const place = { cameraLook: "dusk" } as const;
  expect(cameraLook(place, "riftjack")).toBe("dusk");
  expect(cameraLook(place, "riftjack", { look: "colour" })).toBe("colour");
  // From a plan that somebody wrote by hand.
  expect(cameraLook({ cameraLook: "sepia" as never }, undefined)).toBe(
    "colour",
  );
});
test("a ship keeps the look that is set for it, and takes no other word", () => {
  const plan = structuredClone(SHIP_PLANS[0]!) as object;
  expect(readShipPrefab({ ...plan, cameraLook: "dusk" }).cameraLook).toBe(
    "dusk",
  );
  expect(readShipPrefab(plan)).not.toHaveProperty("cameraLook");
  expect(() => readShipPrefab({ ...plan, cameraLook: "sepia" })).toThrow(
    /cameraLook/,
  );
});
