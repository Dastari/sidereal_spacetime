import { expect, test } from "vitest";
import { checkAccess, WATCHED_TABLES } from "./access-marks";
import { gameView } from "./auth";
import { hasAcceptedAuthoredFlight } from "./construction-flight-views";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { ownWorldAdmission, visibleShipIds } from "./shared-world-views";

test("what a person may see is remembered for their views, and a lost right counts at once", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PIN);
  const alice = w.connectDevPlayer("marks-alice"),
    { shipId, characterId } = w.enterPlayer(alice, "Alice"),
    { db } = w.harness as any,
    actor = db.character.id.find(characterId);
  w.stepWorldTicks(21);
  const view = (of: any) =>
    gameView(of)({ db, sender: alice.identity } as never) as any[];
  const sees = () => ({
    admission: view(ownWorldAdmission).map((r) => r.shipId),
    ships: view(visibleShipIds),
    flight: view((ctx: any) =>
      hasAcceptedAuthoredFlight(ctx, actor) ? [1] : [],
    ).length,
  });
  const all = { admission: [shipId], ships: [shipId], flight: 1 };
  const write = (run: (db: any) => void) =>
    w.harness.withReducerTx(alice.auth, (ctx) => run(ctx.db));
  const marks = () =>
    JSON.stringify(
      [...db.viewMark.iter()]
        .filter((r: any) => /^(who|aboard)\|/.test(r.id))
        .map((r: any) => `${r.id} ${r.mark}`),
    );
  expect(sees()).toEqual(all);

  // Whoever writes one of the rows moves a mark, also with the same content.
  for (const name of WATCHED_TABLES) {
    const row = [...db[name].iter()][0];
    if (!row) continue;
    const key = Object.keys(row).find((k) => db[name][k]?.update)!,
      before = marks();
    write((db) => db[name][key].update({ ...row }));
    expect(marks(), name).not.toBe(before);
  }
  expect(sees()).toEqual(all);

  // Each right taken away, and given back.
  for (const [name, key, id] of [
    ["gameShipAccess", "shipId", shipId],
    ["constructionFlightBinding", "shipId", shipId],
    ["constructionLocation", "characterId", characterId],
    ["worldAdmission", "characterId", characterId],
    ["characterPlace", "id", characterId],
    ["gameReadAccess", "owner", alice.identity],
  ] as const) {
    const row = db[name][key].find(id),
      lost = name.startsWith("character")
        ? { ...row, connected: false }
        : name === "gameReadAccess"
          ? { ...row, allowed: false }
          : undefined;
    write((db) =>
      lost ? db[name][key].update(lost) : db[name][key].delete(id),
    );
    expect(sees(), name).not.toEqual(all);
    write((db) => (lost ? db[name][key].update(row) : db[name].insert(row)));
    expect(sees(), name).toEqual(all);
  }

  // A row changed by hand moves no mark: the views keep their answer, and the check finds it.
  const check = () =>
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      for (let second = 0; second < 10; second++)
        checkAccess(ctx.db, [actor], second);
    });
  check();
  expect(sees()).toEqual(all);
  const access = db.gameShipAccess.shipId.find(shipId),
    before = marks();
  db.gameShipAccess.shipId.update({ ...access, lifecycle: "revoked" });
  expect(sees()).toEqual(all);
  check();
  expect(marks()).not.toBe(before);
  expect(sees().flight).toBe(0);
});
