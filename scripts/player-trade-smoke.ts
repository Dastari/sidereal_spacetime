import assert from "node:assert/strict";
import { tables } from "../packages/net/src/generated";
import { inventoryDefinition } from "../packages/content/src/inventory";
import { itemSize } from "../packages/sim/src/inventory";
import {
  stationPlayer,
  placeKeystone,
  putAboard,
  type StationPlayer,
} from "./station-smoke";
import type { ownerSql } from "./lifecycle-smoke";

/** Two real sessions. The operator stages the room, expiry, goods and full bag. Read
 * balances independently of client replication, including after disconnect. */
export async function playerTradeSmoke(
  client: Parameters<typeof stationPlayer>[0],
  wait: Parameters<typeof stationPlayer>[1],
  operator: Parameters<typeof placeKeystone>[0],
  sql: ReturnType<typeof ownerSql>,
  write: (query: string) => string,
) {
  const a = await stationPlayer(client, wait, "Trade One"),
    b = await stationPlayer(client, wait, "Trade Two");
  const spy = await client();
  const trade = (p: StationPlayer) => [...p.c.db.ownPlayerTrade.iter()][0];
  const items = (p: StationPlayer) => [...p.c.db.ownInventoryItems.iter()];
  const item = (p: StationPlayer, model: string) =>
    items(p).find((i) => i.definitionId === model)!;
  const sums = () => {
    const units = new Map<string, number>();
    let credits = 0n;
    for (const p of [a, b]) {
      const where = " WHERE character_id = '" + p.actor().id + "'";
      for (const i of sql(
        ["definition_id", "quantity"],
        "inventory_item" + where,
      )) {
        const key = String(i.definition_id);
        units.set(key, (units.get(key) ?? 0) + Number(i.quantity));
      }
      credits += BigInt(
        String(sql(["credits"], "character_wallet" + where)[0]!.credits),
      );
    }
    return { units, credits };
  };
  const send = (
    p: StationPlayer,
    action: string,
    amount = 0n,
    itemId = "",
    revision = trade(p)!.revision,
  ) =>
    p.c.reducers.updatePlayerTrade({
      id: trade(p)!.id,
      revision,
      action,
      amount,
      itemId,
    });
  const request = async () => {
    await a.c.reducers.requestPlayerTrade({ characterId: b.actor().id });
    await wait(() => !!trade(b)?.expires, "trade request");
    await send(b, "join");
    await wait(() => trade(a)?.revision === 2n, "same trade");
  };
  const review = async () => {
    await wait(
      () =>
        trade(a)?.revision === trade(b)?.revision &&
        trade(a)!.unlock < BigInt(Date.now()) * 1000n,
      "review time",
    );
  };
  try {
    await spy.connection.reducers.enterLab({ name: "Trade Observer" });
    for (const c of [a.c, b.c, spy.connection]) {
      let ready = false;
      c.subscriptionBuilder()
        .onApplied(() => (ready = true))
        .subscribe([
          tables.ownPlayerTrade,
          tables.ownCharacterWallet,
          tables.ownChat,
        ]);
      await wait(() => ready, "trade subscription");
    }
    const home = [...a.c.db.visibleShipMotion.iter()].find(
      (m) => m.shipId === a.actor().shipId,
    )!;
    placeKeystone(operator, home, home.systemId, [a.actor().id, b.actor().id]);
    await wait(() => !!a.c.db.visibleStations.count(), "trade station");
    const station = [...a.c.db.visibleStations.iter()][0]!.stationId;
    for (const p of [a, b]) {
      await putAboard(operator, p, wait, station);
      await p.c.reducers.claimStarterKit({});
    }
    const before = sums();
    const wallet = (p: StationPlayer) =>
      [...p.c.db.ownCharacterWallet.iter()][0]!.credits;
    const opening = wallet(a);
    const invite = () =>
      a.c.reducers.requestPlayerTrade({ characterId: b.actor().id });
    const chat = async (p: StationPlayer, channel: string, target: string) => {
      await p.c.reducers.sendChat({ channel, target, body: "", replyTo: "" });
      await new Promise((resolve) => setTimeout(resolve, 550));
    };
    await chat(b, "ignore", a.name);
    await assert.rejects(invite(), /That player is unavailable/);
    await chat(a, "trade", b.name);
    await wait(
      () =>
        [...a.c.db.ownChat.iter()].some(
          (line) => line.body === "That player is unavailable.",
        ),
      "ignored request",
    );
    assert(!trade(b));
    await chat(b, "unignore", a.name);
    await chat(a, "trade", b.name.toUpperCase());
    await wait(() => !!trade(b)?.expires, "decline request");
    await send(b, "cancel");
    await wait(() => !!trade(a)?.message.includes("declined"), "declined");
    await assert.rejects(invite(), /That player is unavailable/);
    // Decline is directional. The other player can still initiate.
    await b.c.reducers.requestPlayerTrade({ characterId: a.actor().id });
    await wait(() => !!trade(b)?.expires, "expire request");
    write(`UPDATE player_trade SET expires = 1 WHERE id = '${trade(b)!.id}'`);
    await wait(() => !!trade(a)?.message.includes("expired"), "expired");
    write(
      `UPDATE trade_decline SET expires = 1 WHERE pair = '${a.actor().id}:${b.actor().id}'`,
    );
    await request();
    const restricted = item(a, "scanner").id;
    write(
      `INSERT INTO item_binding (item_id, character_id, cause, bound_micros) VALUES ('${restricted}', '${a.actor().id}', 'pickup', 1)`,
    );
    await assert.rejects(send(a, "item", 1n, restricted), /unbound/);
    write(`DELETE FROM item_binding WHERE item_id = '${restricted}'`);
    const pin = "inventory_item_pin WHERE item_id = '" + restricted + "'";
    const origin = sql(["source"], pin)[0]!.source;
    write(
      `UPDATE inventory_item_pin SET source = 'quest' WHERE item_id = '${restricted}'`,
    );
    await assert.rejects(send(a, "item", 1n, restricted), /unbound/);
    write(
      `UPDATE inventory_item_pin SET source = '${origin}' WHERE item_id = '${restricted}'`,
    );
    await assert.rejects(send(a, "credits", before.credits + 1n), /Not enough/);
    await assert.rejects(send(a, "item", 1n, item(a, "field-pack").id));
    await assert.rejects(send(a, "item", 1n, item(b, "scanner").id));
    await assert.rejects(
      b.c.reducers.requestPlayerTrade({ characterId: a.actor().id }),
    );
    assert.equal(spy.connection.db.ownPlayerTrade.count(), 0n);
    const stack = item(a, "ammo-mag-sidearm");
    await send(a, "item", 1n, stack.id);
    await assert.rejects(send(a, "accept"), /Check both/);
    await review();
    const stale = trade(a)!.revision;
    await send(b, "accept");
    await send(a, "credits", 15n);
    await assert.rejects(send(a, "accept", 0n, "", stale), /changed/);
    assert(!trade(a)!.theirs.accepted);
    const inventory = () => [...a.c.db.ownInventoryState.iter()][0]!;
    const spare = { x: 0, y: 0, rotated: false };
    await a.c.reducers.splitInventoryStack({
      itemId: stack.id,
      splitQuantity: 1,
      destinationContainerId: inventory().pocketsId,
      ...spare,
      expectedRevision: inventory().revision,
      operationId: "trade-split",
    });
    await wait(() => !trade(a)!.mine.items.length, "split invalidates offer");
    await send(a, "item", 1n, stack.id);
    await review();
    await send(b, "accept");
    await a.c.reducers.moveInventoryItem({
      itemId: stack.id,
      containerId: inventory().pocketsId,
      ...spare,
      x: 1,
      expectedRevision: inventory().revision,
      operationId: "trade-move",
    });
    await wait(
      () => !trade(a)!.mine.items.length && !trade(a)!.theirs.accepted,
      "moved item clears both",
    );
    assert.deepEqual(sums(), before);
    const scanner = item(a, "scanner");
    await send(a, "item", 1n, scanner.id);
    await wait(() => trade(b)?.revision === trade(a)?.revision, "new offer");
    await send(b, "item", 1n, item(b, "ammo-mag-sidearm").id);
    await send(b, "credits", 5n);
    await review();
    const id = trade(a)!.id;
    await Promise.all([send(a, "accept"), send(b, "accept")]);
    await wait(
      () => !!trade(a)?.message && !!trade(b)?.message,
      "both receipts",
    );
    assert.match(trade(a)!.message, /Trade complete/);
    assert.equal(sql(["id"], "trade_record WHERE id = '" + id + "'").length, 1);
    assert.equal(wallet(a), opening - 10n);
    assert(items(b).some((i) => i.id === scanner.id));
    assert.deepEqual(sums(), before);
    await assert.rejects(send(a, "accept"));
    assert.equal(spy.connection.db.ownPlayerTrade.count(), 0n);

    await request();
    await send(b, "credits", 10n);
    await review();
    await send(a, "accept");
    await send(b, "accept");
    await wait(() => wallet(a) === opening, "one-sided gift");
    assert.deepEqual(sums(), before);

    // Fill all free cells in both pockets and pack. The first leg (credits)
    // must not commit when the second leg cannot be placed.
    const boxes = [...b.c.db.ownInventoryContainers.iter()].filter(
      (c) => c.carried && c.kind === "grid",
    );
    let n = 0;
    for (const box of boxes) {
      const occupied = items(b).filter((i) => i.containerId === box.id);
      for (let x = 0; x < box.width; x++)
        for (let y = 0; y < box.height; y++) {
          if (
            occupied.some((i) => {
              const size = itemSize(
                { ...i, equipmentSlot: "" },
                inventoryDefinition(i.definitionId)!,
              );
              return (
                x >= i.x &&
                x < i.x + size.width &&
                y >= i.y &&
                y < i.y + size.height
              );
            })
          )
            continue;
          write(
            `INSERT INTO inventory_item (id, character_id, definition_id, container_id, equipment_slot, x, y, rotated, quantity, grade) VALUES ('full-${++n}', '${b.actor().id}', 'ammo-mag-sidearm', '${box.id}', '', ${x}, ${y}, false, 1, 1)`,
          );
        }
    }
    assert(n > 0);
    const full = sums();
    await request();
    await send(a, "credits", 100n);
    await send(a, "item", 1n, item(a, "medkit").id);
    await review();
    await send(a, "accept");
    await send(b, "accept");
    await wait(() => !!trade(a)?.message, "full bags");
    assert.match(trade(a)!.message, /Not enough room/);
    assert.equal(wallet(a), opening);
    assert.deepEqual(sums(), full);
    await request();
    await send(a, "credits", 100n);
    await review();
    await send(a, "accept");
    b.c.disconnect();
    await wait(() => !!trade(a)?.message, "disconnect");
    assert.match(trade(a)!.message, /disconnected/);
    assert.equal(wallet(a), opening);
    assert.deepEqual(sums(), full);
  } finally {
    a.c.disconnect();
    if (b.c.isActive) b.c.disconnect();
    spy.connection.disconnect();
  }
}
