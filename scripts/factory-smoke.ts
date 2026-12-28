/**
 * Machines and belts on the server (#565) over a real websocket: an operator
 * sets up the iron line on Keystone's Works floor, it makes ingots while nobody
 * looks, a client works out the same moment as the server, damage and a power
 * cut stop it, the station gives it its power, the rest of the hall stands beside
 * it, and a person carries ingots away. `drone-smoke.ts factory` runs it alone.
 */
import assert from "node:assert/strict";
import { manufacturingCatalog } from "../packages/content/src/manufacturing";
import { tables } from "../packages/net/src/generated";
import { prefabById } from "../packages/content/src/prefabs";
import { buildRooms, type BuildEdit } from "../packages/sim/src/factory-build";
import { prefabComponentCatalogFor } from "../packages/sim/src/prefab-catalog";
import { createLiveLine } from "../packages/sim/src/factory-line-client";
import { lineDesign } from "../packages/sim/src/factory-line-designs";
import { stationBreakerId } from "../packages/sim/src/station-power";
import { stationStructure } from "../packages/sim/src/station-structure";
import { STARTER_CATALOG } from "./native-starter-smoke";
import {
  leaveStationCleanly,
  placeKeystone,
  putAboard,
  stationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Connection = Awaited<ReturnType<typeof stationPlayer>>["c"];
const CARRIED = [
  tables.ownReachableCargoContainers,
  tables.ownReachableCargoItems,
  tables.ownInventoryState,
  tables.ownInventoryItems,
  tables.ownInventoryContainers,
  tables.ownCarriedInventoryRevisions,
];

/** An item into the first free place of the first of these containers that has one. */
async function moveItem(
  { db, reducers }: Connection,
  itemId: string,
  to: readonly { id: string; width: number; height: number }[],
) {
  const revision = (id: string) =>
    [...db.ownCarriedInventoryRevisions.iter()].find((r) => r.id === id)
      ?.revision ??
    db.ownReachableCargoContainers.id.find(id)?.revision ??
    db.ownReachableCargoItems.id.find(id)!.revision;
  const from = (db.ownInventoryItems.id.find(itemId) ??
    db.ownReachableCargoItems.id.find(itemId))!.containerId;
  // A drop onto a matching stack may succeed with part of the source still
  // in the pack. This check moves whole stacks, so aim at empty cells.
  const occupied = [
    ...db.ownInventoryItems.iter(),
    ...db.ownReachableCargoItems.iter(),
  ];
  let refusal: unknown;
  for (const box of to)
    for (let y = 0; y < box.height; y++)
      for (let x = 0; x < box.width; x++)
        try {
          if (
            occupied.some(
              (i) => i.containerId === box.id && i.x === x && i.y === y,
            )
          )
            continue;
          return await reducers.transferScopedCargoItem({
            operationId: crypto.randomUUID(),
            itemId,
            expectedItemRevision: revision(itemId),
            sourceContainerId: from,
            expectedSourceRevision: revision(from),
            destinationContainerId: box.id,
            expectedDestinationRevision: revision(box.id),
            expectedCharacterRevision: [...db.ownInventoryState.iter()][0]!
              .revision,
            x,
            y,
            rotated: false,
          });
        } catch (error) {
          refusal = error;
        }
  assert.fail(`not moved: ${String(refusal)}`);
}
const carriedGrids = ({ db }: Connection) =>
  [...db.ownInventoryContainers.iter()].filter(
    ({ kind, carried }) => carried && kind === "grid",
  );

/** The player builds with what that line makes (#699): a crate, then a smelter in
 * the other cargo wing. It works by hand, and goes away again for its full price. */
async function buildSmoke(
  p: Awaited<ReturnType<typeof stationPlayer>>,
  wait: Wait,
  operate: (reducer: string, ...args: (string | number)[]) => void,
  sql: (query: string) => void,
  madeBy: string,
) {
  const { db, reducers } = p.c;
  const put = (x: number, y: number) =>
    sql(
      `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${p.actor().id}'`,
    );
  const until = async (what: string, ready: () => boolean) => {
    for (let i = 0; i < 90 && !ready(); i++) {
      await sleep(1000);
      await reducers.lookAtFactory({});
    }
    assert(ready(), what);
  };
  const order = () => ({
    expectedRevision: [...db.ownInventoryState.iter()][0]!.revision,
    operationId: crypto.randomUUID(),
  });
  const carried = (id: string) =>
    [...db.ownInventoryItems.iter()]
      .filter((item) => item.definitionId === id)
      .reduce((sum, item) => sum + item.quantity, 0);
  const line = (id: string) => db.visibleFactoryLines.id.find(id)!;

  await reducers.claimStarterKit({});
  await wait(() => db.ownInventoryItems.count() > 0n, "the starter kit");

  // Metal from an operator, as long as no shop sells it.
  for (const [id, n] of [
    ["iron-ingot", 24],
    ["copper-cathode", 8],
  ] as const)
    operate(
      "operator_supply_factory_line",
      `metal-${id}-${Date.now()}`,
      madeBy,
      "goods",
      id,
      n,
    );
  let ready = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([tables.ownBuildingMetal]);
  await wait(() => ready, "metal in the crates");
  // The ore crate also appears here. Subscription order is unspecified.
  const seen = [...db.ownBuildingMetal.iter()].find(
    (c) => c.containerId === madeBy + "/goods",
  );
  assert(seen && JSON.parse(seen.goodsJson)["iron-ingot"] >= 24);

  const take = async (store: string, id: string, atLeast: number) => {
    const crateId = `${madeBy}/${store}`;
    const { origin, crates } = lineDesign("bastion-iron")!;
    const [x, y] = crates.find((crate) => crate.store === store)!.access;
    put(origin[0] + x, origin[1] + y);
    while (carried(id) < atLeast) {
      const find = () =>
        [...db.ownReachableCargoItems.iter()]
          .filter((i) => i.containerId === crateId && i.definitionId === id)
          .sort((a, b) => b.quantity - a.quantity)[0];
      await wait(() => !!find(), `${id} in reach`);
      const before = carried(id);
      await moveItem(p.c, find()!.id, carriedGrids(p.c));
      await wait(() => carried(id) > before, `${id} in the pack`);
    }
  };
  const doc = prefabById("fed.l.bastion")!;
  const room = buildRooms(
    doc,
    prefabComponentCatalogFor(STARTER_CATALOG.revision),
  ).find(({ id }) => id === "cargo-s")!;
  const door = room.doors[0]!;
  const lineId = `${p.actor().shipId}/built:${room.id}`;
  let slowest = 0;
  const build = async (edits: BuildEdit[]) => {
    put((door.x0 + door.x1) / 2, (door.y0 + door.y1) / 2);
    const began = Date.now();
    await reducers.buildFactoryLine({
      ...order(),
      roomId: room.id,
      seenJson: line(lineId)?.layoutJson ?? "",
      editsJson: JSON.stringify(edits),
    });
    slowest = Math.max(slowest, Date.now() - began);
  };
  const crate = { do: "crate", x: 2, turns: 1 } as const;
  const machine = { do: "smelter", x: 1.5, y: 5.5, turns: 1 } as const;
  await take("goods", "iron-ingot", 10);
  await assert.rejects(build([machine]), /more/);
  assert.equal(carried("iron-ingot"), 10);
  await build([{ ...crate, y: 2 }]);
  await wait(() => carried("iron-ingot") === 2, "a crate for eight ingots");

  // The new crate takes the guns and tools, which weigh too much beside a
  // smelter, and then ten ingots.
  const own = line(lineId);
  const crateHere = () =>
    [...db.ownReachableCargoContainers.iter()].find(
      (c) => c.placedObjectId.startsWith("factory:") && !c.id.includes(madeBy),
    );
  const stow = async (what: (id: string) => boolean) => {
    // In front of it, where the wing leads to the door.
    put(own.x + 2, own.y + 3.5);
    await wait(() => !!crateHere(), "the new crate in reach");
    const packs = carriedGrids(p.c).map(({ id }) => id);
    for (const { id } of [...db.ownInventoryItems.iter()].filter(
      (i) =>
        !i.equipmentSlot &&
        packs.includes(i.containerId) &&
        what(i.definitionId),
    )) {
      await moveItem(p.c, id, [crateHere()!]);
      await wait(() => !db.ownInventoryItems.id.find(id), "stowed");
    }
  };
  await stow((id) => id !== "iron-ingot");
  await take("goods", "iron-ingot", 8);
  await stow((id) => id === "iron-ingot");
  await take("goods", "copper-cathode", 4);
  await take("goods", "iron-ingot", 10);

  // Carried metal goes first; the crate in the room pays the rest.
  const inCrates = (): number =>
    [...db.ownBuildingMetal.iter()]
      .filter((c) => c.x > room.x0 && c.x < room.x1)
      .reduce((n, c) => n + (JSON.parse(c.goodsJson)["iron-ingot"] ?? 0), 0);
  const [iron, copper] = ["iron-ingot", "copper-cathode"].map(carried);
  const stored = inCrates();
  assert(iron! < 16 && iron! + stored >= 16, `${iron} and ${stored} ingots`);
  await build([machine]);
  await wait(() => carried("iron-ingot") === 0, "a smelter, paid");
  await wait(() => inCrates() === iron! + stored - 16, "the rest from a crate");
  assert.equal(carried("copper-cathode"), copper! - 4);

  // By hand, without a belt.
  await take("ore", "iron-ore", 10);
  const row = line(lineId);
  const mine = {
    lineId,
    machineId: JSON.parse(row.layoutJson).machines[0].id as string,
  };
  put(row.x + 3.4, row.y + 5.5);
  await wait(() => Math.abs(p.at()[1] - row.y - 5.5) < 0.1, "at the smelter");
  await reducers.loadFactoryMachine({
    ...order(),
    ...mine,
    productId: "iron-ore",
    units: 10,
  });
  await reducers.orderFactoryMachine({
    ...mine,
    productId: "iron-ingot",
    batches: 1,
  });
  await until(
    "a batch made by hand",
    () =>
      JSON.parse(line(lineId).stateJson).orders?.[mine.machineId]?.done === 1,
  );
  const before = carried("iron-ingot");
  await wait(
    () => !JSON.parse(line(lineId).stateJson).plants[mine.machineId].job,
    "the smelter at rest",
  );
  await reducers.unloadFactoryMachine({ ...order(), ...mine, slot: "out" });
  await wait(() => carried("iron-ingot") === before + 8, "eight ingots");

  // The full price comes back, what the pack cannot hold into the crate, which stays.
  const all = (id: string): number =>
    carried(id) +
    [...db.ownBuildingMetal.iter()]
      .filter((c) => c.x > room.x0 && c.x < room.x1)
      .reduce((n, c) => n + (JSON.parse(c.goodsJson)[id] ?? 0), 0);
  const had = [all("iron-ingot"), all("copper-cathode")];
  await build([{ do: "take", x: 1, y: 5 }]);
  await wait(
    () =>
      all("iron-ingot") === had[0]! + 16 &&
      all("copper-cathode") === had[1]! + 4,
    "iron and copper given back",
  );
  assert.equal(JSON.parse(line(lineId).layoutJson).machines.length, 0);
  return {
    builtAndTakenAway: true,
    paidFromCrate: 16 - iron!,
    slowestBuildMs: slowest,
  };
}

/** A line in the hold of a new player's Bastion. The starter ship is a Bastion
 * while this runs; `restore` sets the usual one again. */
export async function shipFactorySmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  starter: (prefabId: string) => void,
  restore: () => void,
  sql: (query: string) => void,
) {
  starter("fed.l.bastion");
  const p = await stationPlayer(client, wait, "Hold Check").finally(restore);
  const op = `hold-${Date.now()}`;
  const { db, reducers } = p.c;
  let placedLineId = "";
  let removedLine = false;
  try {
    const shipId = p.actor().shipId;
    const lineId = `${shipId}/bastion-iron`;
    let ready = false;
    p.c
      .subscriptionBuilder()
      .onApplied(() => (ready = true))
      .subscribe([tables.visibleFactoryLines, ...CARRIED]);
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
    return {
      placeMs,
      ingotsAboard: stock.goods.stock["iron-ingot"],
      ...(await buildSmoke(p, wait, operate, sql, lineId)),
    };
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
  let placedLineId = "";
  let removedLine = false;
  try {
    operate("operator_set_station_tester", op + "-tester", p.actor().id, true);
    if (db.visibleStations.count() === 0n) {
      // Allow factorySmoke to run cleanly even if an earlier station step failed or ran in another group.
      const ship = db.visibleShipMotion.shipId.find(p.actor().shipId);
      if (ship) placeKeystone(operator, ship, ship.systemId, [p.actor().id]);
    }
    await wait(() => db.visibleStations.count() === 1n, "station seen");
    const { stationId } = [...db.visibleStations.iter()][0]!;
    let ready = false;
    p.c
      .subscriptionBuilder()
      .onApplied(() => (ready = true))
      .subscribe([
        tables.visibleFactoryLines,
        tables.ownStationPower,
        ...CARRIED,
      ]);
    await wait(() => ready, "factory views");
    await reducers.claimStarterKit({});
    await wait(() => db.ownInventoryContainers.count() > 0n, "a pack");
    await putAboard(operator, p, wait, stationId);

    const design = lineDesign("keystone-iron")!,
      plan = stationStructure("keystone", 3)!,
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
    placedLineId = lineId;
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

    const until = async (what: string, ready: () => boolean) => {
      for (let i = 0; i < 40 && !ready(); i++) {
        await sleep(1000);
        await reducers.lookAtFactory({});
      }
      assert(ready(), what);
    };
    // The station gives what the line draws, and no more once it stands still.
    const works = () =>
      [...db.ownStationPower.iter()][0]!.sections.find(
        ({ id }) => id === "works",
      )!.demandW;
    // Between two batches there is none, and only a look brings the line to now.
    await until("a batch in the smelter", () => !!running().plants.smelter.job);
    const busyW = works();

    // Stop the line, then order one batch of copper (#698).
    const MACHINE = { lineId, machineId: "smelter" };
    assert.equal(line()!.mayOrder, true);
    await reducers.changeFactoryOrder({ ...MACHINE, change: "stop" });
    await until("the last batch done", () => !running().plants.smelter.job);
    await wait(() => works() < busyW, "less power for a line at rest");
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

    // The rest of the hall: two belt lines, the benches and the hand recycler for everybody.
    const rest = [
      "frames",
      "cells",
      "benches",
      "bench-recycler",
      "bench-composite",
      "bench-heavy",
    ].map((id) => `keystone-${id}`);
    for (const id of rest)
      operate("operator_place_factory_line", `${op}-${id}`, stationId, id);
    await wait(
      () => db.visibleFactoryLines.count() === BigInt(1 + rest.length),
      "the whole hall",
    );
    for (const row of db.visibleFactoryLines.iter())
      assert.equal(JSON.parse(row.stateJson).powered, true, row.id);
    for (const id of rest)
      operate(
        "operator_remove_factory_line",
        `${op}-${id}-gone`,
        `${stationId}/${id}`,
      );
    await wait(() => db.visibleFactoryLines.count() === 1n, "one line again");

    // The refinery next door, with the whole Works at once on one section.
    const refinery = ["sheets", "press", "glass", "crystals"].map(
      (id) => `keystone-${id}`,
    );
    for (const id of refinery)
      operate("operator_place_factory_line", `${op}-${id}`, stationId, id);
    const [hallX, hallY] = [ox + 9.5, oy - 1],
      [roomX, roomY] = lineDesign("keystone-sheets")!.origin;
    put(roomX - ox - 5, roomY - oy + 10);
    await wait(
      () =>
        db.visibleFactoryLines.count() === 4n &&
        !db.visibleFactoryLines.id.find(lineId),
      "the refinery, and not the hall behind its wall",
    );
    for (const row of db.visibleFactoryLines.iter())
      assert.equal(JSON.parse(row.stateJson).powered, true, row.id);
    for (const id of refinery)
      operate(
        "operator_remove_factory_line",
        `${op}-${id}-gone`,
        `${stationId}/${id}`,
      );
    put(hallX - ox, hallY - oy);
    await wait(() => !!line(), "back in the hall");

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
    await moveItem(p.c, stack.id, carriedGrids(p.c));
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
    removedLine = true;
    await wait(() => db.visibleFactoryLines.count() === 0n, "line gone");
    return {
      ingotsWhileAway: stock(second, "goods", "iron-ingot"),
      clientForecastEqualsServer: true,
      damageHeldTheOrder: true,
      copperOrdered: true,
      carried,
    };
  } finally {
    if (placedLineId && !removedLine) {
      try {
        operate(
          "operator_remove_factory_line",
          op + "-remove-cleanup",
          placedLineId,
        );
      } catch {
        // Best-effort cleanup on fault.
      }
    }
    await leaveStationCleanly(operator, p, wait);
    p.c.disconnect();
  }
}
