import { expect, test } from "vitest";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { JETS, markNow } from "./view-marks";

test("a parked ship that waits to be weighed again keeps its list of engines and wakes nobody who watches flames", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PIN);
  const ships = ["a", "b", "c", "d"].map(
      (name) =>
        w.enterPlayer(w.connectDevPlayer("weigh-" + name), "Crew " + name)
          .shipId,
    ),
    { db } = w.harness as any;
  w.stepWorldTicks(40);
  const engines = () =>
      ships.map((id) =>
        [...db.actuatorOutput.by_ship.filter(id)].map((r: any) => r.id).sort(),
      ),
    before = engines(),
    flames = markNow(db, JETS);
  expect(before.every((ids) => ids.length > 0)).toBe(true);
  // Only two ships are weighed in one step.
  w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
    for (const shipId of ships)
      if (!ctx.db.constructionFlightDirty.shipId.find(shipId))
        ctx.db.constructionFlightDirty.insert({ shipId, revision: 1n });
  });
  w.stepWorldTicks(1);
  expect(db.constructionFlightDirty.count()).toBe(2n);
  expect(engines()).toEqual(before);
  w.stepWorldTicks(3);
  expect(db.constructionFlightDirty.count()).toBe(0n);
  expect(engines()).toEqual(before);
  expect(markNow(db, JETS)).toBe(flames);
});
