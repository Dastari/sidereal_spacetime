import { expect, it } from "vitest";
import { gameViewKeys, GAME_VIEW_KEYS } from "./game-subscriptions";
import { tables } from "./generated";
it("keeps the complete production actor baseline and conditional review view", () => {
  expect(GAME_VIEW_KEYS).toContain("visibleGroundItems");
  expect(GAME_VIEW_KEYS).toContain("ownShipCargoContainers");
  expect(GAME_VIEW_KEYS).toContain("ownShipAtmosphere");
  expect(GAME_VIEW_KEYS).toContain("ownReachableCargoSlotPolicies");
  expect(GAME_VIEW_KEYS).not.toContain("ownGroundItems");
  expect(GAME_VIEW_KEYS).toContain("visibleShipMountTraces");
  expect(GAME_VIEW_KEYS).toContain("visibleShipBarrels");
  expect(GAME_VIEW_KEYS).toContain("ownShipDefense");
  expect(GAME_VIEW_KEYS).toContain("ownShipRearm");
  expect(GAME_VIEW_KEYS).toContain("ownRearmStation");
  expect(GAME_VIEW_KEYS).toContain("ownShipWeapons");
  expect(GAME_VIEW_KEYS).toContain("ownMissileLock");
  expect(tables.ownShipManifest).toBeDefined();
  expect(gameViewKeys()).not.toContain("ownShipManifest");
  expect(GAME_VIEW_KEYS).toContain("ownShipMountSlots");
  expect(GAME_VIEW_KEYS.length).toBe(68);
  expect(new Set(GAME_VIEW_KEYS).size).toBe(68);
  for (const key of gameViewKeys()) expect(tables[key]).toBeDefined();
  expect(gameViewKeys()).not.toContain("ownConstructionGrants");
  const review = gameViewKeys(true);
  expect(review.length).toBe(69);
  expect(review.filter((k) => k !== "ownConstructionGrants")).toEqual(
    gameViewKeys(),
  );
  expect(review.indexOf("ownConstructionGrants")).toBe(
    review.indexOf("ownIdentityLinks") - 1,
  );
  expect(gameViewKeys()).not.toContain("ownWorldAdmission");
});
