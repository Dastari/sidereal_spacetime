import { lineDesign, lineObstacles } from "@sidereal/sim/factory-line-designs";
import { footprint, walksOf } from "@sidereal/sim/factory-overhead";
import {
  FLOOR_GOODS_WAITING,
  floorGoodsBlockedByPolygons,
} from "./cargo-in-beam";
import { takeWorkshopGoods } from "./workshop-grid";
import { packWorkshopOutput } from "./station-freight";
import { stockId, stockGrade, itemKey } from "@sidereal/content/material-stock";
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
import {
  inventoryDefinition,
  isInventoryItem,
} from "@sidereal/content/inventory";
import { goesToFreight } from "@sidereal/content/factory";
import { SCRAP, scrapOf } from "@sidereal/content/recycling";
import type { Bill } from "@sidereal/content/industry-core";
import { CARGO_STANDING_OFFSET_M } from "@sidereal/sim/cargo-containers";
import {
  addBills,
  BUILD_PRICES,
  BUILD_MACHINES,
  isMachineKind,
  buildRooms,
  cargoBoxes,
  ONLY_OWNER_DISMANTLES,
  createBuildSite,
  inBox,
  readBuildEdits,
  type Box,
} from "@sidereal/sim/factory-build";
import { createFloor, type Floor } from "@sidereal/sim/factory-floor";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import { saveLine } from "@sidereal/sim/factory-line";
import {
  handLoad,
  handRoom,
  orderNeeds,
  handStock,
  handTake,
  ofHands,
} from "@sidereal/sim/factory-orders";
import { machineBudget } from "@sidereal/sim/machine-budget";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { madeLevel } from "@sidereal/content/research";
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
import { assertShipSizeAllowed } from "./hull-plans";
import { showPassing } from "./crew-work";
import { transaction } from "./inventory";
import { storeStationOutput } from "./machine-box";
import { isOwnStation } from "./own-station";
import { breakUp } from "./inventory-operations";
import { carriedGoods, changePack, goodsText, packTakes } from "./pack-goods";
import { berthClaimOf } from "./station-berths";
import { freightRow, keepFreight, takeFreight } from "./station-freight";
import { deliver } from "./station-shops";
import { takeLot } from "./goods-origin";
import { characterLevel } from "./item-gear";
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
      elsewhere: lines
        .filter((line) => line !== standing)
        .map((line) => layoutOf(line.layoutJson).layout),
      budget: machineBudget(doc, catalog),
    });
    const { layout, added, removed, back, access, problem } = site.draft(edits);
    if (problem) fail(problem);
    if (!added.length && !removed.length) fail("Nothing changes");
    if (added.length) {
      const footprints = [
        ...lineObstacles(standing?.id ?? "draft", layout, site.at).map(
          (o) => o.vertices,
        ),
        ...walksOf(layout).map((g) => {
          const b = footprint(g);
          return [
            [site.at[0] + b.x0, site.at[1] + b.y0] as const,
            [site.at[0] + b.x1, site.at[1] + b.y1] as const,
          ];
        }),
      ];
      if (floorGoodsBlockedByPolygons(db, shipId, deckId, footprints))
        fail(FLOOR_GOODS_WAITING);
    }
    if (
      edits.some((e) =>
        ["walk", "stairs", "jib", "bridge", "unmount"].includes(e.do),
      ) &&
      !instance.owner.isEqual(ctx.sender)
    )
      fail("Only the owner can fit or remove overhead equipment.");
    // Whoever may use the cargo may build here. A machine that stands is the owner's to take away.
    if (
      standing &&
      !instance.owner.isEqual(ctx.sender) &&
      layoutOf(standing.layoutJson).layout.machines.some(({ id }) =>
        back.includes(id),
      )
    )
      fail(ONLY_OWNER_DISMANTLES);
    if (standing && removed.length) {
      for (const loc of db.constructionLocation.by_instance.filter(shipId)) {
        if (!loc.gantryVisit?.startsWith(loc.visitId + "/walk/")) continue;
        const { id } = JSON.parse(
          loc.gantryVisit.slice(loc.visitId.length + 6),
        );
        if (removed.some((piece) => id === standing.id + "#" + piece))
          fail("Wait for everyone to leave the walkway.");
      }
    }
    // Check the builder's plans before taking any metal. An existing machine
    // needs no plan to run, remove or supply with a belt or tank.
    for (const { kind } of added) {
      if (isMachineKind(kind) && BUILD_MACHINES[kind].size !== "sm")
        assertShipSizeAllowed(
          ctx,
          actor.id,
          undefined,
          BUILD_MACHINES[kind].plan,
        );
    }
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
        originsJson: "",
      });
    }
    const line = db.factoryLine.id.find(lineId)!;
    if (standing && back.length && isOwnStation(db, shipId)) {
      const cargoCount = db.shipCargoContainer.count();
      const settled = settleLine(ctx, lineId, (floor) => {
        for (const { id } of floor.state.layout.machines)
          if (back.includes(id))
            storeStationOutput(ctx, line, floor, id, {
              actorId: actor.id,
              causationId: a.causationId!,
            });
      });
      if (!settled) fail("This line cannot go on");
      // New machines were checked against the old cargo. Do not let a new
      // box and a new machine claim the same floor in one set of edits.
      if (added.length && db.shipCargoContainer.count() !== cargoCount)
        fail("Collect the boxed parts before adding equipment");
    }
    const { goods, origins } = relayLine(ctx, line, layout);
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
          name: "Crate",
          at: [site.at[0] + x, site.at[1] + y],
          access: access.get(id)!,
          place,
        });
    // Numbered as the windows of the machines call them ("to Crate 2").
    const crateOf = new Map(
      [...db.factoryStore.by_line.filter(lineId)].map((row) => [
        row.storeId,
        row.containerId,
      ]),
    );
    layout.stores.forEach(({ id }, i, { length }) => {
      const container = db.inventoryContainer.id.find(crateOf.get(id) ?? "");
      const name = length > 1 ? `Crate ${i + 1}` : "Crate";
      if (container && container.name !== name)
        db.inventoryContainer.id.update({ ...container, name });
    });

    // ------------------------------------------------- the price, both ways
    const old = db.factoryBuild.lineId.find(lineId);
    const paid: Record<string, Bill> = JSON.parse(old?.paidJson ?? "{}");
    const returns = [goods, ...back.map((id) => paid[id] ?? {})];
    for (const id of back) delete paid[id];
    for (const { id, kind } of added) paid[id] = BUILD_PRICES[kind];
    const lost = Object.keys(goods).find((id) => !isInventoryItem(id));
    if (lost)
      fail(
        ofHands(lost)
          ? "Take the finished part out of the machine first"
          : "Stop its order and let the machine run empty first",
      );
    const price = addBills(added.map(({ kind }) => BUILD_PRICES[kind]));
    const change = addBills([...returns, minus(price)]);
    // New pieces are paid out of what comes back, the work of the player last.
    const left = addBills(returns);
    for (const [id, n] of Object.entries(price))
      takeLot(left, origins, { [id]: Math.min(n, left[id] ?? 0) });
    // The pack first, then the crates in this room, both ways.
    const due = payFromCrates(ctx, a, room, deckId, change);
    const taken = packTakes(ctx, a, due);
    const rest = addBills([due, minus(taken)]);
    const packed = takeLot(
      left,
      origins,
      Object.fromEntries(Object.entries(taken).filter(([, n]) => n > 0)),
    );
    const homeless = storeInCrates(ctx, a, room, deckId, rest, origins);
    if (Object.keys(homeless).length)
      fail(
        `Your pack has no room for ${goodsText(a, homeless)}` +
          (layout.stores.length ||
          !stores.some(({ storeId }) => removed.includes(storeId))
            ? ", and no crate here has either"
            : back.length > 1
              ? ". Leave one crate here until last, and they go into it"
              : ". Make room in it first"),
      );
    changePack(ctx, a, taken, "factory-building", packed);
    if (
      !layout.pieces.length &&
      !layout.machines.length &&
      !layout.stores.length &&
      !layout.overhead?.length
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

/** The cargo room that a line of this ship stands in. */
function roomOf(ctx: Context, line: Parameters<typeof middleOf>[0]) {
  const instance = ctx.db.constructionInstance.id.find(line.instanceId);
  const binding = instance && prefabBindingOf(instance);
  if (!binding) return undefined;
  const { x, y } = middleOf(line);
  return buildRooms(
    binding.doc,
    prefabComponentCatalogFor(binding.catalog),
  ).find((room) => inBox(room, x, y));
}
/** Fill a small machine. A public workshop takes eligible grid stock first.
 * A shipboard bench can use its own room. Station freight covers any shortfall. */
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
    const { line } = commanded(ctx, args, true);
    if (!units) fail("Choose what to put in");
    const before = settleLine(ctx, lineId);
    if (!before) return fail("This line cannot go on");
    // One press brings all that fits and that the order still asks for.
    const roomIn = (floor: Floor) => {
      const { room, reason } = handRoom(floor, machineId, productId);
      const needs = room && orderNeeds(floor, machineId, productId);
      return needs || !room
        ? { room: Math.min(room, needs), reason }
        : { room: 0, reason: "It has all of that for its order" };
    };
    const wanted = Math.min(units, roomIn(before).room);
    const cargo =
      wanted > carriedGoods(ctx, a, productId) &&
      line.instanceId === a.actor.shipId
        ? roomOf(ctx, line)
        : undefined;
    const due = { [productId]: -wanted };
    const left = cargo ? payFromCrates(ctx, a, cargo, line.deckId, due) : due;
    let fetched = wanted + left[productId]!;
    const stationId = readStationDeckId(line.deckId)?.stationId;
    if (stationId && wanted && lineDesign(line.designId)?.public)
      fetched = takeWorkshopGoods(
        ctx,
        a.actor,
        stationId,
        productId,
        wanted,
        a.causationId!,
      );
    const waiting =
      stationId && freightRow(ctx, a.actor.id, stationId, productId, "common");
    if (waiting) {
      const count = Math.min(
        Math.max(0, wanted - fetched - carriedGoods(ctx, a, productId)),
        waiting.quantity,
      );
      if (count) takeFreight(ctx, waiting, count);
      fetched += count;
    }
    const floor = settleLine(ctx, lineId, (now) => {
      const { room, reason } = roomIn(now);
      if (reason) fail(reason);
      const own = Math.min(
        units - fetched,
        room - fetched,
        carriedGoods(ctx, a, productId),
      );
      const n = fetched + own;
      if (!n) fail(`You carry no ${goodsText(a, { [productId]: 2 }).slice(2)}`);
      if (own) changePack(ctx, a, { [productId]: -own }, "factory-loading");
      handLoad(now, machineId, productId, n);
    });
    if (!floor) fail("This line cannot go on");
    showPassing(ctx, a.actor, "give", ofHands(productId) ?? productId);
  });
}
/** Put a worn or unwanted thing from the bag into a recycler, which counts it as scrap (#1045): one
 * piece of gear, or as much of a stack of goods as the slot takes. */
export function scrapInMachine(
  ctx: Context,
  args: Operation & { lineId: string; machineId: string; itemId: string },
) {
  const { lineId, machineId, itemId } = args;
  const request = [lineId, machineId, itemId];
  transaction(ctx, args, "scrap-in-machine", request, (a) => {
    commanded(ctx, args, true);
    const floor = settleLine(ctx, lineId, (now) => {
      const { room, reason } = handRoom(now, machineId, SCRAP);
      if (reason) fail(reason);
      const units = (id: string, n?: number) =>
        scrapOf(id, n) || fail("There is too little metal in this");
      const chosen = a.data.items.find((i) => i.id === itemId);
      const { definitionId: id = "", quantity = 1 } = chosen ?? {};
      if (id && (inventoryDefinition(id).maxStack ?? 1) > 1) {
        const key = itemKey(chosen!);
        let n = Math.min(quantity, carriedGoods(ctx, a, key));
        units(id, n);
        while (n > 1 && scrapOf(id, n) > room) n--;
        changePack(ctx, a, { [key]: -n }, "scrapped");
        handLoad(now, machineId, SCRAP, units(id, n));
        return;
      }
      const words = { done: "scrapped", reason: "scrapped" };
      const { left } = breakUp(ctx, a, itemId, words, (item) => {
        const n = units(item.definitionId);
        // Whole things only: what does not fit waits for the machine.
        if (n > room) fail("Let the machine work first, its slot is too full");
        return n;
      });
      handLoad(now, machineId, SCRAP, left);
    });
    if (!floor) fail("This line cannot go on");
  });
}
/** Goods for a belt or a bag go to the Freight exchange as they are. A gun gets its quality in the
 * hands of whoever takes it, so it does not go there. */
function sendToFreight(
  ctx: Context,
  actor: Parameters<typeof keepFreight>[1],
  line: { id: string; deckId: string },
  machineId: string,
) {
  const stationId = readStationDeckId(line.deckId)?.stationId;
  if (!stationId) return fail("Only a machine of a station sends goods there");
  const floor = settleLine(ctx, line.id, (now) => {
    const goods = handStock(now, machineId, "out");
    if (!Object.keys(goods).length) fail("Nothing lies in this slot");
    for (const [id, n] of Object.entries(goods)) {
      const good = ofHands(id) ?? id;
      if (good !== id && !goesToFreight(now.catalog.get(id)!))
        fail("Take this out by hand");
      keepFreight(
        ctx,
        actor,
        stationId,
        stockId(good),
        "common",
        n,
        undefined,
        n,
        stockGrade(good),
      );
      handTake(now, machineId, "out", { [id]: n });
    }
  });
  if (!floor) fail("This line cannot go on");
}
/** Return output to a grid, freight or the pack. Public workshops load the
 * visitor’s crates. A private station stores heavy output on its own grid.
 * A gun or garment gets its quality at the level of whoever ordered it. */
export function unloadFactoryMachine(
  ctx: Context,
  args: Operation & { lineId: string; machineId: string; slot: string },
) {
  const { lineId, machineId, slot } = args;
  if (slot !== "in" && slot !== "out" && slot !== "freight" && slot !== "grid")
    return fail("Unknown slot");
  const request = [lineId, machineId, slot];
  transaction(ctx, args, "unload-factory-machine", request, (a) => {
    const { line } = commanded(ctx, args, true);
    if (slot === "freight") return sendToFreight(ctx, a.actor, line, machineId);
    const floor = settleLine(ctx, lineId, (now) => {
      const onStation = isOwnStation(ctx.db, line.instanceId);
      const toGrid = () =>
        storeStationOutput(ctx, line, now, machineId, {
          actorId: a.actor.id,
          causationId: a.causationId!,
        });
      if (slot === "grid") {
        const stationId = readStationDeckId(line.deckId)?.stationId;
        if (stationId && lineDesign(line.designId)?.public) {
          const taken: Bill = {};
          for (const [product, count] of Object.entries(
            handStock(now, machineId, "out"),
          )) {
            const good = ofHands(product) ?? product;
            if (good !== product && !goesToFreight(now.catalog.get(product)!))
              fail("Take this out by hand");
            const loaded = packWorkshopOutput(
              ctx,
              a.actor,
              stationId,
              good,
              count,
              a.causationId!,
            );
            if (loaded) taken[product] = loaded;
          }
          if (!Object.keys(taken).length)
            fail(
              "Make room in a crate on your docked ship or station storage grid",
            );
          handTake(now, machineId, "out", taken);
          return;
        }
        if (!onStation) fail("Only a player station stores its output here");
        if (!toGrid()) fail("No heavy goods are ready");
        return;
      }
      const goods = handStock(now, machineId, slot);
      if (!Object.keys(goods).length) fail("Nothing lies in this slot");
      const things = Object.keys(goods).filter(ofHands),
        light = things.find((id) => !goesToFreight(now.catalog.get(id)!));
      if (light) {
        const id = ofHands(light)!;
        const { [light]: n = 0 } = goods;
        const { [id]: fits } = packTakes(ctx, a, { [id]: n });
        if (!fits)
          return fail("Your pack has no room: it is full or too heavy");
        const makerId =
          ctx.db.factoryOrder.id.find(`${lineId}#${machineId}`)?.characterId ??
          a.actor.id;
        deliver(
          ctx,
          a,
          {
            definitionId: id,
            level:
              now.state.plants[machineId]?.madeLevel ??
              madeLevel(characterLevel(ctx, makerId)),
          },
          fits,
          `made:${ctx.newUuidV4().toString()}`,
          false,
          {
            itemSource: CRAFTED_ITEM_SOURCE,
            rollSource: "crafted",
            reason: "made",
            makerId,
          },
        );
        handTake(now, machineId, slot, { [light]: fits });
        showPassing(ctx, a.actor, "take", id);
        return;
      }
      if (things.length) {
        if (slot === "out" && onStation) {
          toGrid();
          return;
        }
        const berth = berthClaimOf(ctx.db, line.instanceId);
        const stationId =
          readStationDeckId(line.deckId)?.stationId ??
          (berth?.phase === "docked" ? berth.stationId : undefined);
        if (!stationId)
          return fail(
            "This is too heavy to carry. Dock at a station, and it goes to the freight counter there",
          );
        for (const id of things) {
          const { [id]: n } = goods;
          keepFreight(
            ctx,
            a.actor,
            stationId,
            ofHands(id)!,
            "common",
            n!,
            undefined,
            n!,
          );
          handTake(now, machineId, slot, { [id]: n! });
        }
        return;
      }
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
      showPassing(ctx, a.actor, "take", Object.keys(taken)[0]!);
    });
    if (!floor) fail("This line cannot go on");
  });
}
