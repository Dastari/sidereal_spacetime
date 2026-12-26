import { test, expect } from "vitest";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { addToCrate, itemsIn } from "./factory-lines";
import { saveCharacter } from "./character-place";
import { BUILD_PRICES } from "@sidereal/sim/factory-build";

test("Pausing, delivering and dismantling a crane in transit conserve grid stock", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(
    SHIP_PLAN_PINS.find((p) => p.prefabId === "fed.l.albatross-plan")!,
  );
  const player = w.connectDevPlayer("builder");
  const { shipId, characterId } = w.enterPlayer(player, "Builder");
  const { harness: h } = w,
    db = h.db;
  const act = (fn: (ctx: any) => void) => h.withReducerTx(player.auth, fn);
  const deckId = db.constructionInstance.id.find(shipId)!.spawnDeckId;
  let operations = 0;
  const operation = () => ({
    operationId: "build-test-" + ++operations,
    expectedRevision: db.inventoryState.characterId.find(characterId)!.revision,
  });
  act((ctx) =>
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId),
      localX: -4,
      localY: -14,
    }),
  );
  const place = (x: number, y: number, sizeClass: string) => {
    const ids = new Set(
      [...db.shipCargoContainer.by_ship.filter(shipId)].map((c) => c.id),
    );
    const args = {
      ...operation(),
      shipId,
      deckId,
      sizeClass,
      x,
      y,
      quarterTurns: 0,
      label: "",
      expectedRevision: db.ship.id.find(shipId)!.revision,
    };
    act((ctx) => world.placeCargoContainer(ctx, args));
    return [...db.shipCargoContainer.by_ship.filter(shipId)].find(
      (c) => !ids.has(c.id),
    )!.id;
  };
  const fromId = place(10, 5, "cargo-crate-small"),
    toId = place(12, 5, "cargo-crate-small"),
    stock = place(18, 4, "cargo-crate-large");
  act((ctx) => {
    for (const [id, n] of Object.entries(BUILD_PRICES.jib))
      expect(addToCrate(ctx, stock, id, n)).toBe(n);
    expect(addToCrate(ctx, fromId, "iron-ore", 15)).toBe(15);
  });
  const line = () => [...db.factoryLine.by_instance.filter(shipId)][0];
  const build = (kind: string) => {
    const args = {
      ...operation(),
      roomId: "hp",
      editsJson: JSON.stringify([{ do: kind, x: 3, y: 4, turns: 0 }]),
      seenJson: line()?.layoutJson ?? "",
    };
    act((ctx) => world.buildFactoryLine(ctx, args));
  };
  build("jib");
  const l = line()!,
    craneId = JSON.parse(l.layoutJson).overhead[0].id;
  const order = (on: boolean, keep: number) => {
    const args = {
      ...operation(),
      lineId: l.id,
      craneId,
      fromId,
      toId,
      keep,
      on,
      goods: "iron-ore",
      seenJson: l.layoutJson,
    };
    act((ctx) => world.setFactoryCrane(ctx, args));
  };
  const step = () => w.stepWorldTicks(5);
  const job = () => [...db.factoryCrane.iter()][0]!;
  const until = (stage: string) => {
    for (let i = 0; i < 160; i++) {
      step();
      if (JSON.parse(job().runJson).stage === stage) return;
    }
    throw Error(JSON.stringify(job()));
  };
  const counts = () => {
    let totals: number[] = [];
    act((ctx) => {
      totals = [fromId, toId].map((id) =>
        itemsIn(ctx, id)
          .filter((i) => i.definitionId === "iron-ore")
          .reduce((n, item) => n + (item.quantity ?? 1), 0),
      );
    });
    return totals;
  };
  w.stepShipPowerTicks(5);
  order(true, 5);
  until("carry");
  order(false, 5);
  expect(job().active).toBe(0);
  const stopped = job().runJson;
  step();
  expect(JSON.parse(stopped).pausedMicros).not.toBe("0");
  expect(job().runJson).toBe(stopped);
  expect(counts()).toEqual([15, 0]);
  order(true, 5);
  until("back");
  expect(counts()).toEqual([5, 10]);
  until("");
  expect(job().active).toBe(0);
  order(true, 0);
  until("carry");
  build("unmount");
  expect(job()).toBeUndefined();
  expect(counts()).toEqual([5, 10]);
}, 60000);
