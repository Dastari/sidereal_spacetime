/**
 * Machines and belts that work while nobody is there (#565).
 *
 * Nothing here runs in the world step. A line is saved with the time of its
 * state. Looking at it, opening its crates, a power change or its own timer runs
 * the rules of `@sidereal/sim/factory-line` from that time to now, at a bounded
 * cost. The goods in its crates are ordinary items, never a second copy.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { createFloor, type Floor } from "@sidereal/sim/factory-floor";
import {
  advanceFloor,
  loadLine,
  saveLine,
  STEP_BUDGET,
  TICK_MICROS,
  ticksBetween,
  ticksToRest,
  type LineState,
  type LineStock,
} from "@sidereal/sim/factory-line";
import {
  LINE_CRATE,
  lineDesign,
  lineObstacles,
} from "@sidereal/sim/factory-line-designs";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import {
  readStationDeckId,
  stationDeckId,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { commitPin, itemDefinitions } from "./item-definitions";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { layoutOf } from "./factory-floor-space";
import { stationLinePowered } from "./factory-station-power";
import { wakeAt } from "./factory-timer";
import { stepStationPower } from "./station-power";
import {
  stationPeople,
  stationPlace,
  stationSight,
  type StationReadContext,
} from "./station-visit";
import { stationStructureFor } from "./station-plans";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type LineRow = NonNullable<ReturnType<Db["factoryLine"]["id"]["find"]>>;
type RunRow = NonNullable<ReturnType<Db["factoryRun"]["lineId"]["find"]>>;
type Definitions = ReturnType<typeof itemDefinitions>;

const fail = (message: string): never => {
  throw new SenderError(message);
};
let catalogue: ReturnType<typeof manufacturingCatalog> | undefined;
const catalog = () => (catalogue ??= manufacturingCatalog());
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;

// ----------------------------------------------------------------- the crates

function itemsIn(ctx: Pick<Context, "db">, containerId: string) {
  return [...ctx.db.inventoryItemMembership.by_container.filter(containerId)]
    .map(({ itemId }) => ctx.db.inventoryItem.id.find(itemId))
    .filter((item): item is NonNullable<typeof item> => !!item);
}
type Item = ReturnType<typeof itemsIn>[number];
/** Goods that go through each crate: what it gives out, or what machines make.
 * No crate does both, and nothing else arrives; the tests of the designs hold
 * them to that. */
function goodsOf({ plants, bins }: Pick<LineState, "plants" | "bins">) {
  const made = [...new Set(Object.values(plants).map(({ target }) => target))];
  return (storeId: string) => {
    const lanes = bins[storeId]?.lanes;
    return lanes ? [...new Set(lanes.flat())] : made;
  };
}
function crateOf(ctx: Context, defs: Definitions, containerId: string) {
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container) throw new Error("Lost crate " + containerId);
  const items = itemsIn(ctx, containerId);
  const taken = new Set<string>();
  for (const item of items) {
    const { width, height } = defs.item(item);
    const [w, h] = item.rotated ? [height, width] : [width, height];
    for (let dx = 0; dx < w; dx++)
      for (let dy = 0; dy < h; dy++)
        taken.add(item.x + dx + "," + (item.y + dy));
  }
  // Bags in the crate hold things too.
  let massKg = 0;
  let count = 0;
  for (const { itemId } of ctx.db.inventoryItemMembership.by_root.filter(
    containerId,
  )) {
    const item = ctx.db.inventoryItem.id.find(itemId);
    count++;
    if (item) massKg += defs.item(item).massKg * (item.quantity ?? 1);
  }
  const free = Math.min(
    container.width * container.height - taken.size,
    SCOPED_INVENTORY_LIMITS.items - count,
  );
  return {
    container,
    items,
    taken,
    free,
    spareKg: container.maxMassKg - massKg,
  };
}
type Crate = ReturnType<typeof crateOf>;
/** What a line may count on: its goods in the crate, and room for more. */
function stockOf(crate: Crate, defs: Definitions, goods: readonly string[]) {
  const stock: Record<string, number> = {};
  let room = 0;
  for (const id of goods) {
    const { maxStack = 1 } = defs.preview(id);
    const mine = crate.items.filter((item) => item.definitionId === id);
    const held = mine.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
    if (held) stock[id] = held;
    // With one kind of goods, stacks that are not full count as well.
    if (goods.length === 1) room += mine.length * maxStack - held;
  }
  const stack = Math.min(...goods.map((id) => defs.preview(id).maxStack ?? 1));
  const heavy = Math.max(...goods.map((id) => defs.preview(id).massKg));
  room += Math.max(0, crate.free - (goods.length - 1)) * stack;
  room = Math.min(room, Math.floor(crate.spareKg / heavy + 1e-6));
  const total = Object.values(stock).reduce((sum, n) => sum + n, 0);
  return { stock, capacity: total + Math.max(0, room) };
}
/** Make the items in a crate agree with what the line did. No revision changes:
 * a person who moves a stack at the same time is checked against the items. */
function writeCrate(
  ctx: Context,
  defs: Definitions,
  crate: Crate,
  before: Record<string, number>,
  after: Record<string, number>,
) {
  const { container, items, taken } = crate;
  const put = (item: Item, quantity: number) =>
    ctx.db.inventoryItem.id.update({ ...item, quantity });
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    let change = (after[id] ?? 0) - (before[id] ?? 0);
    const mine = items.filter((item) => item.definitionId === id);
    if (change < 0) {
      // Small stacks go first, so that cells come free.
      mine.sort((a, b) => (a.quantity ?? 1) - (b.quantity ?? 1));
      for (const item of mine) {
        if (!change) break;
        const n = Math.min(-change, item.quantity ?? 1);
        change += n;
        if (n < (item.quantity ?? 1)) put(item, (item.quantity ?? 1) - n);
        else {
          ctx.db.inventoryItem.id.delete(item.id);
          ctx.db.inventoryItemMembership.itemId.delete(item.id);
          ctx.db.inventoryItemPin.itemId.delete(item.id);
        }
      }
      if (change) throw new Error("Line took more than its crate held");
      continue;
    }
    if (!change) continue;
    const { maxStack = 1 } = defs.preview(id);
    for (const item of mine) {
      const n = Math.min(change, maxStack - (item.quantity ?? 1));
      if (n > 0) put(item, (item.quantity ?? 1) + n);
      change -= Math.max(0, n);
    }
    for (let y = 0; y < container.height && change; y++)
      for (let x = 0; x < container.width && change; x++) {
        if (taken.has(x + "," + y)) continue;
        taken.add(x + "," + y);
        const quantity = Math.min(change, maxStack);
        change -= quantity;
        const itemId = ctx.newUuidV4().toString();
        defs.stage(itemId, id);
        ctx.db.inventoryItem.insert({
          id: itemId,
          characterId: "",
          definitionId: id,
          containerId: container.id,
          equipmentSlot: "",
          x,
          y,
          rotated: false,
          quantity,
        });
        commitPin(ctx, defs, itemId);
        ctx.db.inventoryItemMembership.insert({
          itemId,
          revision: 1n,
          containerId: container.id,
          rootContainerId: container.id,
          rootCharacterId: "",
        });
      }
    if (change) throw new Error("Line made more than its crate can hold");
  }
}

// ------------------------------------------------------------------ the state

function openLine(ctx: Context, line: LineRow, run: RunRow) {
  const defs = itemDefinitions(ctx);
  const { layout } = layoutOf(line.layoutJson);
  const goods = goodsOf(JSON.parse(run.stateJson));
  const stock: LineStock = {};
  const crates = new Map<string, Crate>();
  for (const { storeId, containerId } of ctx.db.factoryStore.by_line.filter(
    line.id,
  )) {
    const crate = crateOf(ctx, defs, containerId);
    crates.set(storeId, crate);
    stock[storeId] = stockOf(crate, defs, goods(storeId));
  }
  const floor = loadLine(catalog(), layout, run.stateJson, stock);
  return { defs, floor, stock, crates };
}
const stockJson = ({ state }: Floor) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(state.bins).map(([id, { stock, capacity }]) => [
        id,
        { stock, capacity },
      ]),
    ),
  );
/** Power of the place now. */
const powered = (ctx: Context, line: LineRow) =>
  !readStationDeckId(line.deckId) || stationLinePowered(ctx, line);

/** Run a floor from one moment to another. Power that came or went on the way
 * counts from its own moment on. What the step budget leaves stays for later. */
function replay(floor: Floor, run: RunRow, now: bigint) {
  const turns = [...run.turns];
  let at = run.savedMicros;
  let budget = STEP_BUDGET;
  for (;;) {
    const [turn] = turns;
    const until = turn && turn.atMicros < now ? turn.atMicros : now;
    const ticks = ticksBetween(at, until);
    const done = advanceFloor(floor, ticks, { budget });
    at += BigInt(done.ticks) * TICK_MICROS;
    budget -= done.steps;
    if (done.ticks < ticks) return { at, turns, behind: true };
    if (!turn) return { at, turns, behind: false };
    floor.state.powered = turn.on;
    turns.shift();
  }
}

/**
 * Bring a line up to now, then let `change` alter it. A line whose saved state
 * cannot be read is left alone: its crates still open, and the log says why.
 * Returns the floor as it is now.
 */
export function settleLine(
  ctx: Context,
  lineId: string,
  change?: (floor: Floor) => void,
): Floor | undefined {
  const line = ctx.db.factoryLine.id.find(lineId);
  if (!line) return undefined;
  // Nobody counts the power of an empty station. This notes each change on the
  // line, with its time.
  if (readStationDeckId(line.deckId)) stepStationPower(ctx, line.instanceId);
  const run = ctx.db.factoryRun.lineId.find(lineId);
  if (!run) return undefined;
  let open: ReturnType<typeof openLine>;
  let done: ReturnType<typeof replay>;
  try {
    open = openLine(ctx, line, run);
    done = replay(open.floor, run, nowOf(ctx));
  } catch (error) {
    console.error(`Factory line ${lineId} cannot go on: ${String(error)}`);
    return undefined;
  }
  const { defs, floor, stock, crates } = open;
  for (const [id, crate] of crates)
    writeCrate(ctx, defs, crate, stock[id]!.stock, floor.state.bins[id]!.stock);
  const { at, turns, behind } = done;
  let turned = turns.length < run.turns.length;
  if (!behind) {
    // The same already, unless a new plan put the room into another section.
    const on = powered(ctx, line);
    turned ||= floor.state.powered !== on;
    floor.state.powered = on;
  }
  change?.(floor);
  ctx.db.factoryRun.lineId.update({
    lineId,
    stateJson: saveLine(floor),
    stockJson: stockJson(floor),
    savedMicros: at,
    turns,
    restMicros: change || turned || behind ? 0n : run.restMicros,
  });
  if (change || turned || behind) wakeAt(ctx, lineId, nowOf(ctx) + SOON_MICROS);
  return floor;
}

// ------------------------------------------------------------------- the timer

/** After a change, the next stop is worked out this much later, not in the
 * transaction of the person who made the change. */
const SOON_MICROS = 200_000n;
/** Look again at a line whose stop is too far off to work out in one go. */
const UNKNOWN_REST_MICROS = 600_000_000n;

/** The timer of a line: it stops now, or somebody changed it a moment ago. */
export function wakeLine(ctx: Context, { wake }: { wake: { lineId: string } }) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity)) fail("Server schedule only");
  const { lineId } = wake;
  const floor = settleLine(ctx, lineId);
  const run = ctx.db.factoryRun.lineId.find(lineId);
  // Without a floor it cannot go on; behind, the next timer is set already.
  if (!floor || !run || run.restMicros) return;
  if (ticksBetween(run.savedMicros, nowOf(ctx))) return;
  const line = ctx.db.factoryLine.id.find(lineId)!;
  const ticks = ticksToRest(openLine(ctx, line, run).floor, STEP_BUDGET);
  const rest =
    ticks === undefined ? 0n : run.savedMicros + BigInt(ticks) * TICK_MICROS;
  ctx.db.factoryRun.lineId.update({ ...run, restMicros: rest });
  if (ticks === undefined)
    wakeAt(ctx, lineId, nowOf(ctx) + UNKNOWN_REST_MICROS);
  else if (rest > nowOf(ctx)) wakeAt(ctx, lineId, rest);
}

// --------------------------------------------------- calls from other parts

/** Before anybody moves items in or out of these containers. */
export function beforeCrateChange(
  ctx: Context,
  containerIds: readonly (string | undefined)[],
) {
  const lines = new Set<string>();
  for (const id of containerIds) {
    const store = id && ctx.db.factoryStore?.containerId.find(id);
    if (store) lines.add(store.lineId);
  }
  for (const lineId of lines) settleLine(ctx, lineId, () => {});
}
// ---------------------------------------------------------------------- people

/** The middle of a line, which decides the room it is seen from. */
function middleOf(line: LineRow) {
  const { bounds } = layoutOf(line.layoutJson).layout;
  return {
    deck: readStationDeckId(line.deckId)!.deck,
    x: line.x + (bounds.x0 + bounds.x1) / 2,
    y: line.y + (bounds.y0 + bounds.y1) / 2,
  };
}
function* linesInView(ctx: ViewContext & StationReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const place = actor && stationPlace(ctx, actor);
  if (!place) return;
  const near = [
    ...ctx.db.factoryLine.by_instance.filter(place.stationId),
  ].filter(({ deckId }) => deckId === place.deckId);
  // Nothing on this deck: the position stays unread.
  if (!near.length) return;
  const { sees } = stationSight(ctx, place);
  for (const line of near) if (sees(middleOf(line))) yield line;
}
export function visibleFactoryLines(ctx: ViewContext) {
  const out = [];
  for (const { createdMicros: _, ...line } of linesInView(ctx)) {
    const run = ctx.db.factoryRun.lineId.find(line.id);
    if (!run) continue;
    out.push({
      ...line,
      stateJson: run.stateJson,
      stockJson: run.stockJson,
      savedMicros: run.savedMicros,
      cratesJson: JSON.stringify(
        Object.fromEntries(
          [...ctx.db.factoryStore.by_line.filter(line.id)].map(
            ({ storeId, containerId }) => [storeId, containerId],
          ),
        ),
      ),
    });
  }
  return out;
}
/** A person looks at the lines around them: bring the crates up to now. A line
 * that has come to rest costs nothing. */
export function lookAtFactory(ctx: Context) {
  for (const line of linesInView(ctx)) {
    const run = ctx.db.factoryRun.lineId.find(line.id);
    if (!run || nowOf(ctx) - run.savedMicros < 1_000_000n) continue;
    const resting =
      run.restMicros && run.savedMicros >= run.restMicros && !run.turns.length;
    if (resting && JSON.parse(run.stateJson).powered === powered(ctx, line))
      continue;
    settleLine(ctx, line.id);
  }
}

// -------------------------------------------------------------------- operator

function record(
  ctx: Context,
  args: { operationId: string },
  kind: string,
  run: () => unknown,
) {
  requireShipOperator(ctx);
  const request = archiveJson(args);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const summary = run();
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(summary),
    createdMicros: nowOf(ctx),
  });
}
const lineIdOf = (stationId: string, designId: string) =>
  `${stationId}/${designId}`;

/** Set up a line on a station. The station owns it and everything in it. */
export function placeFactoryLine(
  ctx: Context,
  args: { operationId: string; stationId: string; designId: string },
) {
  record(ctx, args, "place-factory-line", () => {
    const { db } = ctx;
    const host = db.stationPlanHost.stationId.find(args.stationId);
    const station = host && stationStructureFor(db, host);
    const design = lineDesign(args.designId);
    if (!station) return fail("Unknown station");
    const room = design && station.rooms.get(design.room);
    if (!design || design.planId !== host.planId || !room)
      return fail("No such line for this station");
    const id = lineIdOf(args.stationId, design.id);
    if (db.factoryLine.id.find(id)) fail("This line is already there");
    const wing = station.plan.wings.find((w) => w.id === room.wing)!;
    if (wing.angleDeg) fail("Lines stand in wings that are not turned");
    const [x, y] = wingToStation(wing, design.origin);
    const deckId = stationDeckId(args.stationId, room.deck);
    const own = lineObstacles(id, design.layout, [x, y]);
    const xs = own.flatMap(({ vertices }) => vertices.map(([px]) => px));
    const ys = own.flatMap(({ vertices }) => vertices.map(([, py]) => py));
    for (const person of stationPeople(ctx, args.stationId))
      if (
        person.deck === room.deck &&
        person.x > Math.min(...xs) - 0.5 &&
        person.x < Math.max(...xs) + 0.5 &&
        person.y > Math.min(...ys) - 0.5 &&
        person.y < Math.max(...ys) + 0.5
      )
        fail("Someone stands there");
    const elevationM = station.decks.get(room.deck)!.elevationM;
    const bins: Floor["state"]["bins"] = {};
    for (const crate of design.crates) {
      const containerId = `${id}/${crate.store}`;
      const at = design.layout.stores.find((s) => s.id === crate.store)!;
      db.inventoryContainer.insert({
        id: containerId,
        characterId: "",
        parentItemId: "",
        kind: "grid",
        name: crate.name,
        ...LINE_CRATE,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        shipId: args.stationId,
        localX: x + at.x,
        localY: y + at.y,
        carried: false,
      });
      db.inventoryContainerScope.insert({
        containerId,
        rootContainerId: containerId,
        revision: 1n,
        rootKind: "instance",
        rootCharacterId: "",
        instanceId: args.stationId,
        deckId,
        placedObjectId: `factory:${containerId}`,
        instanceRevision: 1n,
        definitionRevision: "factory-crate",
        accessX: x + crate.access[0],
        accessY: y + crate.access[1],
        accessZ: elevationM,
        lifecycle: "active",
      });
      db.stationContainerPolicy.insert({
        containerId,
        stationId: args.stationId,
        roomId: room.id,
        transferPolicy: crate.policy,
        unitPriceCredits: 0n,
        lesseeCharacterId: "",
        revision: 1n,
        updatedMicros: nowOf(ctx),
      });
      db.factoryStore.insert({
        containerId,
        lineId: id,
        storeId: crate.store,
      });
      bins[crate.store] = { stock: {}, capacity: 0, lanes: crate.lanes };
    }
    const floor = createFloor(catalog(), design.layout, design.orders, bins);
    db.factoryLine.insert({
      id,
      instanceId: args.stationId,
      deckId,
      designId: design.id,
      name: design.name,
      x,
      y,
      layoutJson: JSON.stringify(design.layout),
      createdMicros: nowOf(ctx),
    });
    db.factoryRun.insert({
      lineId: id,
      stateJson: saveLine(floor),
      stockJson: "{}",
      savedMicros: nowOf(ctx),
      restMicros: 0n,
      turns: [],
    });
    settleLine(ctx, id, () => {});
    return { lineId: id };
  });
}
/** Take a line away with everything in it. All of it belongs to the station. */
export function removeFactoryLine(
  ctx: Context,
  args: { operationId: string; lineId: string },
) {
  record(ctx, args, "remove-factory-line", () => {
    const { db } = ctx;
    const floor = settleLine(ctx, args.lineId);
    const line = db.factoryLine.id.find(args.lineId);
    if (!line) return fail("No such line");
    if (!readStationDeckId(line.deckId)) fail("Not a line of a station");
    for (const store of [...db.factoryStore.by_line.filter(args.lineId)]) {
      const { containerId } = store;
      const members = [
        ...db.inventoryItemMembership.by_root.filter(containerId),
      ];
      // A bag somebody left in a crate is theirs, not the station's.
      if (members.some(({ containerId: inside }) => inside !== containerId))
        fail("Empty the bags in the crates first");
      for (const { itemId } of members) {
        db.inventoryItem.id.delete(itemId);
        db.inventoryItemPin.itemId.delete(itemId);
        db.inventoryItemMembership.itemId.delete(itemId);
      }
      db.stationContainerPolicy.containerId.delete(containerId);
      db.inventoryContainerScope.containerId.delete(containerId);
      db.inventoryContainer.id.delete(containerId);
      db.factoryStore.containerId.delete(containerId);
    }
    const wake = db.factoryWake.lineId.find(args.lineId);
    if (wake) db.factoryWake.scheduledId.delete(wake.scheduledId);
    db.factoryRun.lineId.delete(args.lineId);
    db.factoryLine.id.delete(args.lineId);
    return { line, last: floor && saveLine(floor) };
  });
}
/** Put goods into a crate of a line: how a station gets its ore for now. */
export function supplyFactoryLine(
  ctx: Context,
  args: {
    operationId: string;
    lineId: string;
    storeId: string;
    definitionId: string;
    quantity: number;
  },
) {
  record(ctx, args, "supply-factory-line", () => {
    let added = 0;
    const floor = settleLine(ctx, args.lineId, (now) => {
      const store = [...ctx.db.factoryStore.by_line.filter(args.lineId)].find(
        ({ storeId }) => storeId === args.storeId,
      );
      const bin = now.state.bins[args.storeId];
      if (!store || !bin?.lanes?.flat().includes(args.definitionId))
        return fail("This crate does not take these goods");
      added = Math.min(
        args.quantity,
        bin.capacity - Object.values(bin.stock).reduce((sum, n) => sum + n, 0),
      );
      if (added <= 0) return fail("The crate is full");
      const defs = itemDefinitions(ctx);
      const after = {
        ...bin.stock,
        [args.definitionId]: (bin.stock[args.definitionId] ?? 0) + added,
      };
      writeCrate(
        ctx,
        defs,
        crateOf(ctx, defs, store.containerId),
        bin.stock,
        after,
      );
      bin.stock = after;
    });
    if (!floor) fail("No such line");
    return { added };
  });
}
/** Break or repair a machine by hand, until shots can do it. */
export function setFactoryMachineDamaged(
  ctx: Context,
  args: {
    operationId: string;
    lineId: string;
    machineId: string;
    damaged: boolean;
  },
) {
  record(ctx, args, "damage-factory-machine", () => {
    const floor = settleLine(ctx, args.lineId, ({ state }) => {
      if (!state.plants[args.machineId]) fail("No such machine");
      const others = (state.broken ?? []).filter((id) => id !== args.machineId);
      state.broken = args.damaged ? [...others, args.machineId] : others;
      if (args.damaged) state.status[args.machineId] = "damaged";
      else if (state.status[args.machineId] === "damaged")
        state.status[args.machineId] = state.plants[args.machineId].job
          ? "working"
          : "starved";
    });
    if (!floor) fail("No such line");
    return { machine: args.machineId, damaged: args.damaged };
  });
}
