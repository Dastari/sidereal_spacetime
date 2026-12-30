import { expect, test } from "vitest";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { placeOnStation, returnToShip } from "./station-plan-host";
import { shipMotionOf } from "./ship-motion";
import { competingSale } from "./captain-memory";
import { stationPlaceOf } from "./station-visit";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { stepCaptains } from "./captains";
import { visibleCaptains } from "./captain-places";
import {
  startTalk,
  chooseDialogue,
  ownDialogue,
  stepTalks,
} from "./rules/dialogues";

test("a visit shows only the room, a captain can tell their history without naming a restricted port", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const s = w.connectDevPlayer("visiting-trader");
  const { characterId, shipId } = w.enterPlayer(s, "Traveler");
  const run = <T>(f: (ctx: any) => T) => w.harness.withReducerTx(s.auth, f);
  const npcId = "captain.redwing";
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    for (const plan of [KEYSTONE_PLAN, TUMBE_PLAN]) {
      const hidden = plan === KEYSTONE_PLAN;
      ctx.db.stationPlanHost.insert({
        stationId: plan.id,
        planId: plan.id,
        name: hidden ? "Undisclosed" : plan.name,
        planRevision: plan.revision,
        systemId: shipMotionOf(ctx.db, shipId)!.systemId,
        factionId: "",
        x: hidden ? 15000 : 5000,
        y: 5000,
        heading: 0,
        stage: hidden ? "testers" : "public",
        revision: 1n,
        updatedMicros: 0n,
      });
    }
    stepCaptains(ctx, undefined);
    const row = ctx.db.merchantCaptain.id.find(npcId)!;
    ctx.db.merchantCaptain.id.update({
      ...row,
      home: KEYSTONE_PLAN.id,
      from: KEYSTONE_PLAN.id,
      item: "glass",
    });
  });
  expect(run(visibleCaptains)).toEqual([]);
  expect(
    run((ctx) =>
      placeOnStation(ctx, characterId, "tumbe", { deck: 2, x: 19.9, y: 11.55 }),
    ),
  ).toBe(true);
  expect(run(visibleCaptains).map((c) => c.npcId)).toContain(npcId);
  run((ctx) => startTalk(ctx, { npcId }));
  const say = (choice: number) =>
    run((ctx) =>
      chooseDialogue(ctx, { choice, serial: ownDialogue(ctx)[0]!.serial }),
    );
  say(1);
  expect(run(ownDialogue)[0]?.text).toMatch(/glass/i);
  expect(run(ownDialogue)[0]?.text).not.toContain("Undisclosed");
  say(1);
  say(2);
  say(1);
  expect([...w.harness.db.captainMemory.iter()]).toMatchObject([
    { volunteer: true },
  ]);
  // While the captain is incoming, only the keeper of the actual
  // counter can report having seen this player sell a competing load.
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const row = ctx.db.merchantCaptain.id.find(npcId)!;
    ctx.db.merchantCaptain.id.update({ ...row, stage: "flight", quantity: 1 });
  });
  expect(run(visibleCaptains)).toEqual([]);
  run((ctx) => stepTalks(ctx, "tumbe"));
  expect(run(ownDialogue)).toEqual([]);
  expect(() => run((ctx) => startTalk(ctx, { npcId }))).toThrow("closer");
  const sold = () =>
    run((ctx) =>
      competingSale(ctx, "tumbe", "outpost-trader", "glass", characterId),
    );
  sold();
  expect([...w.harness.db.captainMemory.iter()]).toMatchObject([{ event: "" }]);
  run((ctx) => {
    const at = stationPlaceOf(ctx, characterId)!;
    const keeper = npcPlaces(at.station).get("tumbe.outpost-trader")!;
    const [x, y] = keeper.desks[0]!;
    placeOnStation(ctx, characterId, "tumbe", { deck: keeper.deck, x, y });
  });
  sold();
  expect([...w.harness.db.captainMemory.iter()]).toMatchObject([
    { event: "rival", volunteer: true },
  ]);
  expect(run((ctx) => returnToShip(ctx, characterId))).toBe(true);
  expect(run(visibleCaptains)).toEqual([]);
  expect(run(ownDialogue)).toEqual([]);
}, 120000);
