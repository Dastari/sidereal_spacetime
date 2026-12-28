import { expect, test } from "vitest";
import { ownRosterEquipment } from "./index";
import { freshProgress } from "./progression";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";

test("roster shows only the owner's levels without disclosing XP", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PIN);
  const alice = world.connectDevPlayer("roster-level"),
    bob = world.connectDevPlayer("other-roster-level");
  const { characterId } = world.enterPlayer(alice, "Alice");
  const { harness } = world;
  const roster = () => ownRosterEquipment(harness.viewContext(alice.auth));
  expect(roster()).toMatchObject([{ characterId, level: 1 }]);
  harness.db.characterProgress.insert({
    ...freshProgress(characterId),
    experience: 100000n,
  });
  expect(roster()[0]!.level).toBeGreaterThan(1);
  expect(roster()[0]).not.toHaveProperty("experience");
  expect(ownRosterEquipment(harness.viewContext(bob.auth))).toEqual([]);
});
