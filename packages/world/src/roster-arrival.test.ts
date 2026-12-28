import { expect, test } from "vitest";
import { ENTRY_BEAM_MS } from "@sidereal/sim/body";
import { arriveFromRoster, visibleActiveEffects } from "./index";
import { createWorldTestContext } from "./module-test-harness";

test("Play marks the accepted body once per page, with no movement or signal on a different ship", () => {
  const w = createWorldTestContext(),
    { harness } = w;
  w.configureStarterPrefab();
  const alice = w.connectDevPlayer("alice"),
    bob = w.connectDevPlayer("bob");
  const a = w.enterPlayer(alice, "Alice"),
    b = w.enterPlayer(bob, "Bob");
  const show = (characterId: string) =>
    harness.withReducerTx(alice.auth, (ctx) =>
      arriveFromRoster(ctx, { characterId }),
    );
  const seen = (player: typeof alice) =>
    visibleActiveEffects(harness.viewContext(player.auth));
  const pose = () => harness.db.character.id.find(a.characterId)!;
  const before = pose();
  expect(seen(alice)).toEqual([]);
  show(b.characterId);
  expect(seen(bob)).toEqual([]);
  expect(harness.db.rosterArrival.count()).toBe(0n);
  show(a.characterId);
  expect(seen(alice)).toMatchObject([
    { effect: "arrival", targetId: a.characterId },
  ]);
  expect(seen(bob)).toEqual([]);
  expect(pose()).toEqual(before);
  w.advanceMicros(BigInt(ENTRY_BEAM_MS) * 1000n);
  w.stepWorldTicks(1);
  expect(seen(alice)).toEqual([]);
  show(a.characterId);
  expect(seen(alice)).toEqual([]);
  w.disconnectPlayer(alice);
  expect(harness.db.rosterArrival.count()).toBe(0n);
});
