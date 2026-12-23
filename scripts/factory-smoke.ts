/**
 * Machines and belts on the server (#565) over a real websocket: an operator
 * sets up the iron line on Keystone's Works floor, it makes ingots while nobody
 * looks, a client works out the same moment as the server, damage and a power
 * cut stop it, and a person carries ingots away. `drone-smoke.ts factory` runs it alone.
 */
import assert from "node:assert/strict";
import { manufacturingCatalog } from "../packages/content/src/manufacturing";
import { tables } from "../packages/net/src/generated";
import { createLiveLine } from "../packages/sim/src/factory-line-client";
import { lineDesign } from "../packages/sim/src/factory-line-designs";
import { stationBreakerId } from "../packages/sim/src/station-power";
import { stationStructure } from "../packages/sim/src/station-structure";
import { stationPlayer, type placeKeystone } from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A line in the hold of a new player's Bastion. The starter ship is a Bastion
 * while this runs; `restore` sets the usual one again. */
export async function shipFactorySmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  starter: (prefabId: string) => void,
  restore: () => void,
) {
  starter("fed.l.bastion");
  const p = await stationPlayer(client, wait, "Hold Check").finally(restore);
  const op = `hold-${Date.now()}`;
  const { db, reducers } = p.c;
  try {
    const shipId = p.actor().shipId;
    const lineId = `${shipId}/bastion-iron`;
    let ready = false;
    p.c
      .subscriptionBuilder()
      .onApplied(() => (ready = true))
      .subscribe([tables.visibleFactoryLines]);
    await wait(() => ready, "factory view");
    const operate = (reducer: string, ...args: (string | number)[]) =>
      operator(reducer, ...args.map((arg) => JSON.stringify(arg)));
    const began = Date.now();
    operate(
      "operator_place_factory_line",
      op + "-place",
      shipId,
      "bastion-iron",
    );
    const placeMs = Date.now() - began;
    operate(
      "operator_supply_factory_line",
      op + "-ore",
      lineId,
      "ore",
      "iron-ore",
      400,
    );
    const line = () => db.visibleFactoryLines.id.find(lineId);
    await wait(() => !!line(), "the line aboard");
    await wait(() => JSON.parse(line()!.stateJson).powered, "power aboard");
    const first = line()!;
    await sleep(26_000);
    await reducers.lookAtFactory({});
    await wait(() => line()!.savedMicros > first.savedMicros, "brought to now");
    const now = line()!;
    const stock = JSON.parse(now.stockJson);
    assert(stock.goods.stock["iron-ingot"] > 0, "ingots aboard");
    assert.deepEqual(
      createLiveLine(manufacturingCatalog(), first, now.savedMicros).floor.state
        .bins.goods!.stock,
      stock.goods.stock,
    );
    return { placeMs, ingotsAboard: stock.goods.stock["iron-ingot"] };
  } finally {
    p.c.disconnect();
  }
}

/** Needs a station that is there already, as the other station checks leave it. */
export async function factorySmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  sql: (query: string) => void,
) {
  const p = await stationPlayer(client, wait, "Works Check");
  const op = `factory-${Date.now()}`;
  const operate = (reducer: string, ...args: (string | number | boolean)[]) =>
    operator(reducer, ...args.map((arg) => JSON.stringify(arg)));
  const { db, reducers } = p.c;
  try {
    operate("operator_set_station_tester", op + "-tester", p.actor().id, true);
    await wait(() => db.visibleStations.count() === 1n, "station seen");
    const { stationId } = [...db.visibleStations.iter()][0]!;
    let ready = false;
    p.c
      .subscriptionBuilder()
      .onApplied(() => (ready = true))
      .subscribe([
        tables.visibleFactoryLines,
        tables.ownReachableCargoContainers,
        tables.ownReachableCargoItems,
        tables.ownInventoryState,
        tables.ownInventoryItems,
        tables.ownInventoryContainers,
        tables.ownCarriedInventoryRevisions,
      ]);
    await wait(() => ready, "factory views");
    await reducers.claimStarterKit({});
    await wait(() => db.ownInventoryContainers.count() > 0n, "a pack");
    await reducers.enterStation({ stationId });
    await wait(() => p.actor().shipId === stationId, "aboard");

    const design = lineDesign("keystone-iron")!,
      plan = stationStructure("keystone", 1)!,
      room = plan.rooms.get("factory")!,
      [ox, oy] = design.origin,
      z = plan.decks.get(room.deck)!.elevationM;
    const put = (x: number, y: number) => {
      sql(
        `UPDATE station_visit SET deck = ${room.deck}, z = ${z}, link_id = '' WHERE character_id = '${p.actor().id}'`,
      );
      sql(
        `UPDATE character SET local_x = ${ox + x}, local_y = ${oy + y} WHERE id = '${p.actor().id}'`,
      );
    };
    const lineId = `${stationId}/${design.id}`;
    operate("operator_place_factory_line", op + "-place", stationId, design.id);
    const supply = (n: number) =>
      operate(
        "operator_supply_factory_line",
        op + "-ore-" + n,
        lineId,
        "ore",
        "iron-ore",
        n,
      );
    supply(200);
    assert.equal(db.visibleFactoryLines.count(), 0n, "seen from another deck");

    // Nobody is near for a while; then somebody comes.
    // The first ingot is in its crate after 21 seconds.
    await sleep(26_000);
    put(9.5, -1);
    const line = () => db.visibleFactoryLines.id.find(lineId);
    await wait(() => !!line(), "the line in view");
    const first = line()!;
    await reducers.lookAtFactory({});
    await wait(() => line()!.savedMicros > first.savedMicros, "brought to now");
    const second = line()!;
    const stock = (row: typeof first, store: string, id: string): number =>
      JSON.parse(row.stockJson)[store].stock[id] ?? 0;
    assert(stock(second, "goods", "iron-ingot") > 0, "ingots while away");
    // What a client draws from the old row is what the server worked out.
    const forecast = createLiveLine(
      manufacturingCatalog(),
      first,
      second.savedMicros,
    ).floor.state;
    assert.equal(
      forecast.bins.goods!.stock["iron-ingot"],
      stock(second, "goods", "iron-ingot"),
    );
    assert.equal(
      forecast.bins.ore!.stock["iron-ore"],
      stock(second, "ore", "iron-ore"),
    );

    // Machines are solid: a walk into the smelter ends at its side.
    for (let i = 0; i < 40; i++) {
      await p.push(0, 1);
      await sleep(50);
    }
    await p.push(0, 0);
    assert(p.at()[1] < oy + 3.5, `walked into the smelter: ${p.at()}`);

    // Damage holds the order where it is; repair lets it go on.
    operate(
      "operator_damage_factory_machine",
      op + "-hit",
      lineId,
      "smelter",
      true,
    );
    await wait(
      () => JSON.parse(line()!.stateJson).broken?.[0] === "smelter",
      "damage shows",
    );
    const held = JSON.parse(line()!.stateJson).plants.smelter.job;
    await sleep(3000);
    await reducers.lookAtFactory({});
    assert.deepEqual(JSON.parse(line()!.stateJson).plants.smelter.job, held);
    operate(
      "operator_damage_factory_machine",
      op + "-mend",
      lineId,
      "smelter",
      false,
    );
    await wait(
      () => !JSON.parse(line()!.stateJson).broken?.length,
      "repair shows",
    );

    // The breaker of the Works stops the line by itself, and starts it again.
    const breaker = (off: boolean) =>
      operate(
        "operator_set_station_fault",
        op + (off ? "-dark" : "-light"),
        stationId,
        "off",
        stationBreakerId("works"),
        off,
      );
    const running = () => JSON.parse(line()!.stateJson);
    breaker(true);
    await wait(() => running().powered === false, "no power");
    const paused = running().plants.smelter;
    await sleep(3000);
    await reducers.lookAtFactory({});
    assert.deepEqual(running().plants.smelter, paused);
    breaker(false);
    await wait(() => running().powered === true, "power again");

    // Stop the line, then order one batch of copper (#698).
    const MACHINE = { lineId, machineId: "smelter" };
    assert.equal(line()!.mayOrder, true);
    await reducers.changeFactoryOrder({ ...MACHINE, change: "stop" });
    const until = async (what: string, ready: () => boolean) => {
      for (let i = 0; i < 40 && !ready(); i++) {
        await sleep(1000);
        await reducers.lookAtFactory({});
      }
      assert(ready(), what);
    };
    await until("the last batch done", () => !running().plants.smelter.job);
    await reducers.orderFactoryMachine({
      ...MACHINE,
      productId: "copper-cathode",
      batches: 1,
    });
    await assert.rejects(
      reducers.orderFactoryMachine({
        ...MACHINE,
        productId: "iron-ingot",
        batches: 1,
      }),
    );
    operate(
      "operator_supply_factory_line",
      op + "-copper",
      lineId,
      "ore",
      "copper-ore",
      30,
    );
    await until(
      "copper in the crate",
      () => stock(line()!, "goods", "copper-cathode") === 8,
    );
    assert.deepEqual(running().orders.smelter, { batches: 1, done: 1 });
    assert.equal(running().status.smelter, "idle");
    assert(JSON.parse(line()!.stockJson).ore.other["iron-ore"] > 0);

    // Take a stack of ingots out of the crate into the pack.
    const [goodsX, goodsY] = design.crates.find(
      ({ store }) => store === "goods",
    )!.access;
    put(goodsX, goodsY + 0.6);
    const crateId = `${lineId}/goods`;
    await wait(
      () =>
        [...db.ownReachableCargoContainers.iter()].some(
          (c) => c.id === crateId,
        ),
      "crate in reach",
    );
    const stack = [...db.ownReachableCargoItems.iter()].find(
      (i) => i.containerId === crateId && i.definitionId === "iron-ingot",
    )!;
    assert(stack, "ingots in the crate");
    const revision = (id: string) =>
      [...db.ownCarriedInventoryRevisions.iter()].find((r) => r.id === id)
        ?.revision ?? 1n;
    let taken = false,
      refusal: unknown;
    for (const pack of db.ownInventoryContainers.iter())
      for (let y = 0; y < pack.height && !taken; y++)
        for (let x = 0; x < pack.width && !taken; x++)
          if (pack.kind === "grid")
            try {
              const from = [...db.ownReachableCargoContainers.iter()].find(
                (c) => c.id === crateId,
              )!;
              await reducers.transferScopedCargoItem({
                operationId: crypto.randomUUID(),
                itemId: stack.id,
                expectedItemRevision: stack.revision,
                sourceContainerId: crateId,
                expectedSourceRevision: from.revision,
                destinationContainerId: pack.id,
                expectedDestinationRevision: revision(pack.id),
                expectedCharacterRevision: [...db.ownInventoryState.iter()][0]!
                  .revision,
                x,
                y,
                rotated: false,
              });
              taken = true;
            } catch (error) {
              refusal = error;
            }
    assert(taken, `no ingots taken: ${String(refusal)}`);
    await wait(
      () =>
        [...db.ownInventoryItems.iter()].some(
          (i) => i.definitionId === "iron-ingot",
        ),
      "ingots in the pack",
    );
    const carried = [...db.ownInventoryItems.iter()].find(
      (i) => i.definitionId === "iron-ingot",
    )!.quantity;
    operate("operator_remove_factory_line", op + "-remove", lineId);
    await wait(() => db.visibleFactoryLines.count() === 0n, "line gone");
    return {
      ingotsWhileAway: stock(second, "goods", "iron-ingot"),
      clientForecastEqualsServer: true,
      damageHeldTheOrder: true,
      copperOrdered: true,
      carried,
    };
  } finally {
    p.c.disconnect();
  }
}
