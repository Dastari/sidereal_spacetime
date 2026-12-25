/**
 * Players build production lines in the cargo rooms of their ship (#699), and use
 * the hand slots of small machines. The client sends what it wants to change; the
 * rules of `@sidereal/sim/factory-build` check it here again, against the deck as
 * it is now. Pieces and their price change in one transaction.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { isInventoryItem } from "@sidereal/content/inventory";
import type { Bill } from "@sidereal/content/industry-core";
import { CARGO_STANDING_OFFSET_M } from "@sidereal/sim/cargo-containers";
import {
  addBills,
  BUILD_PRICES,
  buildRooms,
  cargoBoxes,
  createBuildSite,
  inBox,
  readBuildEdits,
  type Box,
} from "@sidereal/sim/factory-build";
import { createFloor } from "@sidereal/sim/factory-floor";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import { saveLine } from "@sidereal/sim/factory-line";
import {
  handLoad,
  handRoom,
  handStock,
  handTake,
} from "@sidereal/sim/factory-orders";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { payFromCrates, storeInCrates } from "./building-metal";
import { canAccessShipCargo } from "./cargo-containers";
import { prefabBindingOf } from "./combat-damage";
import { constructionCollision } from "./construction-doors";
import { layoutOf } from "./factory-floor-space";
import {
  addCrate,
  commanded,
  dropCrate,
  dropLine,
  middleOf,
  peopleOnDeck,
  relayLine,
  settleLine,
} from "./factory-lines";
import { transaction } from "./inventory";
import { carriedGoods, changePack, goodsText, packTakes } from "./pack-goods";
import { usableNow } from "./ship-stores-fit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Operation = { expectedRevision: bigint; operationId: string };

const fail = (message: string): never => {
  throw new SenderError(message);
};
const minus = (bill: Bill): Bill =>
  Object.fromEntries(Object.entries(bill).map(([id, n]) => [id, -n]));

export function buildFactoryLine(
  ctx: Context,
  args: Operation & { roomId: string; editsJson: string; seenJson: string },
) {
  const { roomId, editsJson } = args;
  transaction(ctx, args, "build-factory-line", [roomId, editsJson], (a) => {
    const { db } = ctx;
    const { actor } = a;
    const { shipId } = actor;
    const edits = readBuildEdits(editsJson);
    const instance = db.constructionInstance.id.find(shipId);
    const binding = instance && prefabBindingOf(instance);
    const at = db.constructionLocation.characterId.find(actor.id);
    if (!instance || !binding || at?.instanceId !== shipId)
      return fail("You are not aboard a ship");
    const deckId = instance.spawnDeckId;
    const deck = db.constructionDeck.id.find(deckId);
    if (
      !deck ||
      !canAccessShipCargo(
        ctx,
        shipId,
        actor,
        ctx.timestamp.microsSinceUnixEpoch,
      )
    )
      return fail("You need access to the cargo of this ship");
    const { doc, catalog } = binding;
    const room = buildRooms(doc, prefabComponentCatalogFor(catalog)).find(
      ({ id }) => id === roomId,
    );
    if (!room) return fail("Lines stand in cargo rooms");
    if (at.deckId !== deckId || !inBox(room, actor.localX, actor.localY))
      fail("Go into the cargo room first");

    // Up to now first: people take goods out of the state that they see.
    const lines = [...db.factoryLine.by_instance.filter(shipId)];
    const standing = lines.find((line) => {
      const { x, y } = middleOf(line);
      return line.deckId === deckId && inBox(room, x, y);
    });
    if ((standing?.layoutJson ?? "") !== args.seenJson)
      fail("Somebody changed this line. Look at it again");
    if (standing && !settleLine(ctx, standing.id))
      fail("This line cannot go on");

    const collision = constructionCollision(ctx, instance, deckId);
    const own = standing && `factory:${standing.id}:`;
    const other = ({ id }: { id: string }) => !own || !id.startsWith(own);
    const people = peopleOnDeck(ctx, shipId, deckId);
    const lockers = [...db.instanceInventoryBinding.by_instance.filter(shipId)]
      .map((b) => db.inventoryContainerScope.containerId.find(b.containerId))
      .flatMap((scope): Box[] =>
        scope?.deckId === deckId
          ? [
              {
                x0: scope.accessX,
                y0: scope.accessY,
                x1: scope.accessX,
                y1: scope.accessY,
              },
            ]
          : [],
      );
    const others = lines
      .filter((line) => line !== standing)
      .map((line) => layoutOf(line.layoutJson).layout);
    const site = createBuildSite({
      room,
      line: standing && {
        x: standing.x,
        y: standing.y,
        layout: layoutOf(standing.layoutJson).layout,
      },
      frame: {
        ...collision,
        obstacles: collision.obstacles.filter(other),
        segments: collision.segments.filter(other),
      },
      builder: [actor.localX, actor.localY],
      people: people.map(({ x, y }) => [x, y]),
      things: [
        ...cargoBoxes(
          doc,
          [...db.shipCargoContainer.by_ship.filter(shipId)].filter(
            (row) => row.deckId === deckId,
          ),
        ),
        ...lockers,
      ],
      elsewhere: {
        machines: others.reduce((n, { machines }) => n + machines.length, 0),
        belts: others.reduce((n, { pieces }) => n + pieces.length, 0),
      },
    });
    const { layout, added, removed, back, access, problem } = site.draft(edits);
    if (problem) fail(problem);
    if (!added.length && !removed.length) fail("Nothing changes");
    const usable = usableNow(ctx, instance, deckId);

    // ---------------------------------------------------------- the new line
    const place = {
      instanceId: shipId,
      deckId,
      elevationM: deck.elevation + CARGO_STANDING_OFFSET_M,
      revision: instance.revision,
    };
    const lineId = standing?.id ?? `${shipId}/built:${roomId}`;
    if (!standing) {
      const empty = emptyLayout(0, 0);
      db.factoryLine.insert({
        id: lineId,
        instanceId: shipId,
        deckId,
        designId: "built",
        name: "Production line",
        x: site.at[0],
        y: site.at[1],
        layoutJson: JSON.stringify(empty),
        createdMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
      db.factoryRun.insert({
        lineId,
        stateJson: saveLine(createFloor(new Map(), empty, {}, {})),
        stockJson: "{}",
        savedMicros: ctx.timestamp.microsSinceUnixEpoch,
        restMicros: 0n,
        turns: [],
        coolTurns: [],
      });
    }
    const line = db.factoryLine.id.find(lineId)!;
    const { goods, crafted } = relayLine(ctx, line, layout);
    const stores = [...db.factoryStore.by_line.filter(lineId)];
    for (const { storeId, containerId } of stores) {
      if (removed.includes(storeId)) {
        for (const _ of db.inventoryItemMembership.by_root.filter(containerId))
          fail("Take the goods out of the crate first");
        dropCrate(ctx, containerId);
        continue;
      }
      // The way to a crate can change with what stands around it.
      const scope = db.inventoryContainerScope.containerId.find(containerId)!;
      const [accessX, accessY] = access.get(storeId)!;
      if (scope.accessX !== accessX || scope.accessY !== accessY)
        db.inventoryContainerScope.containerId.update({
          ...scope,
          accessX,
          accessY,
          revision: scope.revision + 1n,
        });
    }
    for (const { id, x, y } of layout.stores)
      if (added.some((piece) => piece.id === id))
        addCrate(ctx, {
          containerId: ctx.newUuidV4().toString(),
          lineId,
          storeId: id,
          name: "Line crate",
          at: [site.at[0] + x, site.at[1] + y],
          access: access.get(id)!,
          place,
        });

    // ------------------------------------------------- the price, both ways
    const old = db.factoryBuild.lineId.find(lineId);
    const paid: Record<string, Bill> = JSON.parse(old?.paidJson ?? "{}");
    const returns = [goods, ...back.map((id) => paid[id] ?? {})];
    for (const id of back) delete paid[id];
    for (const { id, kind } of added) paid[id] = BUILD_PRICES[kind];
    const lost = Object.keys(goods).find((id) => !isInventoryItem(id));
    if (lost) fail("Stop its order and let the machine run empty first");
    const change = addBills([
      ...returns,
      ...added.map(({ kind }) => minus(BUILD_PRICES[kind])),
    ]);
    // The pack first, then the crates in this room, both ways.
    const sourceOf = (id: string) =>
      crafted.has(id) ? CRAFTED_ITEM_SOURCE : undefined;
    const due = payFromCrates(ctx, a, room, deckId, change);
    const taken = packTakes(ctx, a, due);
    const rest = addBills([due, minus(taken)]);
    const homeless = storeInCrates(ctx, a, room, deckId, rest, sourceOf);
    if (Object.keys(homeless).length)
      fail(
        `Your pack has no room for ${goodsText(a, homeless)}, and no crate here has either`,
      );
    changePack(ctx, a, taken, "factory-building", sourceOf);
    if (
      !layout.pieces.length &&
      !layout.machines.length &&
      !layout.stores.length
    )
      dropLine(ctx, line);
    else {
      const row = { lineId, paidJson: JSON.stringify(paid) };
      if (old) db.factoryBuild.lineId.update(row);
      else db.factoryBuild.insert(row);
      settleLine(ctx, lineId, () => {});
    }
    const still = usableNow(ctx, instance, deckId);
    for (const id of usable)
      if (!still.has(id)) fail("Nobody could reach what stands behind it.");
  });
}

/** Put goods from a pack into a small machine: as much as the slot takes. */
export function loadFactoryMachine(
  ctx: Context,
  args: Operation & {
    lineId: string;
    machineId: string;
    productId: string;
    units: number;
  },
) {
  const { lineId, machineId, productId, units } = args;
  const request = [lineId, machineId, productId, units];
  transaction(ctx, args, "load-factory-machine", request, (a) => {
    commanded(ctx, args, true);
    if (!units) fail("Choose what to put in");
    const floor = settleLine(ctx, lineId, (now) => {
      const { room, reason } = handRoom(now, machineId, productId);
      if (reason) fail(reason);
      const n = Math.min(units, room, carriedGoods(ctx, a, productId));
      if (!n) fail(`You carry no ${goodsText(a, { [productId]: 2 }).slice(2)}`);
      changePack(ctx, a, { [productId]: -n }, "factory-loading");
      handLoad(now, machineId, productId, n);
    });
    if (!floor) fail("This line cannot go on");
  });
}
/** Take goods out of a slot of a small machine: as much as the pack takes. */
export function unloadFactoryMachine(
  ctx: Context,
  args: Operation & { lineId: string; machineId: string; slot: string },
) {
  const { lineId, machineId, slot } = args;
  if (slot !== "in" && slot !== "out") return fail("Unknown slot");
  const request = [lineId, machineId, slot];
  transaction(ctx, args, "unload-factory-machine", request, (a) => {
    commanded(ctx, args, true);
    const floor = settleLine(ctx, lineId, (now) => {
      const goods = handStock(now, machineId, slot);
      if (!Object.keys(goods).length) fail("Nothing lies in this slot");
      const taken = packTakes(ctx, a, goods);
      if (!Object.keys(taken).length)
        fail("Your pack has no room: it is full or too heavy");
      changePack(
        ctx,
        a,
        taken,
        "factory-unloading",
        slot === "out" ? CRAFTED_ITEM_SOURCE : undefined,
      );
      handTake(now, machineId, slot, taken);
    });
    if (!floor) fail("This line cannot go on");
  });
}
